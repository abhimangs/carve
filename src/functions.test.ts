// Drives the real Pages Functions with an in-memory KV and a stub AI binding. The Workers types are not
// loaded here (tests are excluded from both tsconfigs), so the handlers are called through `any`.
import { describe, expect, test } from 'bun:test'
import * as HINT from '../functions/api/hint'
import * as LB from '../functions/api/leaderboard'
import * as MENTOR from '../functions/api/mentor'
import { CASES, loadCase } from './cases'

type Res = { status: number; body: any }

function mkEnv(over: { ai?: () => Promise<unknown>; daily?: string } = {}) {
  const store = new Map<string, string>()
  const kv = {
    store,
    async get(k: string, type?: string) {
      const v = store.get(k)
      return v === undefined ? null : type === 'json' ? JSON.parse(v) : v
    },
    async put(k: string, v: string) {
      store.set(k, v)
    },
  }
  let aiCalls = 0
  const AI = {
    async run() {
      aiCalls++
      return over.ai ? over.ai() : { response: 'fallback answer' }
    },
  }
  return { env: { LEADERBOARD: kv, AI, OPENROUTER_API: '', MENTOR_MODEL: 'z-ai/glm-5.3-flash', MENTOR_DAILY_USD: over.daily }, store, ai: () => aiCalls }
}

let ipSeq = 0
const req = (path: string, body: unknown, ip = `10.0.0.${++ipSeq}`) =>
  new Request('https://carve.test' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) })
const call = async (fn: unknown, env: unknown, r: Request): Promise<Res> => {
  const res: Response = await (fn as (x: unknown) => Promise<Response>)({ request: r, env })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const usage = (store: Map<string, string>) => [...store].filter(([k]) => k.startsWith('usage:')).reduce((n, [, v]) => n + Number(v), 0)

async function perfect(id: string) {
  const { key } = await loadCase(CASES.find((c) => c.id === id)!)
  const ev = [...key.evidence].sort((a, b) => a.truth - b.truth)
  return { tagged: ev.map((e) => e.sha), timeline: ev.map((e) => ({ sha: e.sha, t: e.truth })), hints: 0, questions: 0 }
}

describe('mentor charges', () => {
  test('the automatic debrief is free, so a perfect run still posts 100', async () => {
    const { env, store } = mkEnv()
    const ip = '192.0.2.1'
    const sub = await perfect('insider')
    const d = await call(MENTOR.onRequestPost, env, req('/api/mentor', { caseId: 'insider', mode: 'debrief', summary: 'Score 100/100.' }, ip))
    expect(d.status).toBe(200)
    expect(usage(store)).toBe(0)
    const posted = await call(LB.onRequestPost, env, req('/api/leaderboard', { caseId: 'insider', name: 'alice', submission: sub, timeMs: 600_000 }, ip))
    expect(posted.body.result.total).toBe(100)
  })

  test('an answered question is charged once', async () => {
    const { env, store } = mkEnv()
    const r = await call(MENTOR.onRequestPost, env, req('/api/mentor', { caseId: 'insider', mode: 'hint', question: 'What is an inode?' }))
    expect(r.status).toBe(200)
    expect(usage(store)).toBe(1)
  })

  test('a failed call is not charged', async () => {
    const { env, store } = mkEnv({ ai: async () => Promise.reject(new Error('AI down')) })
    const r = await call(MENTOR.onRequestPost, env, req('/api/mentor', { caseId: 'insider', mode: 'hint', question: 'help' }))
    expect(r.status).toBe(503)
    expect(usage(store)).toBe(0)
  })

  test('malformed lists in the body are ignored instead of throwing', async () => {
    const { env } = mkEnv()
    for (const body of [
      { caseId: 'insider', history: 'x' },
      { caseId: 'insider', history: [null, { role: 'user', content: 'hi' }] },
      { caseId: 'insider', context: { shas: 'abc' } },
      { caseId: 'insider', context: { commands: [null, 'x', { cmd: 'ls' }] } },
      { caseId: 'insider', context: { recovered: 'x', tagged: 7 } },
      { caseId: 'insider', context: 'not an object' },
    ]) {
      const r = await call(MENTOR.onRequestPost, env, req('/api/mentor', body))
      expect(r.status).toBe(200)
    }
  })
})

describe('mentor budget', () => {
  test('MENTOR_DAILY_USD="0" means no OpenRouter spend, not a $1 default', async () => {
    const { env, store } = mkEnv({ daily: '0' })
    env.OPENROUTER_API = 'sk-test'
    const calls: string[] = []
    const real = globalThis.fetch
    globalThis.fetch = (async (u: string) => (calls.push(String(u)), new Response('{}', { status: 500 }))) as unknown as typeof fetch
    try {
      const r = await call(MENTOR.onRequestPost, env, req('/api/mentor', { caseId: 'insider', mode: 'hint', question: 'help' }))
      expect(r.body.via).toBe('workers-ai')
      expect(calls).toHaveLength(0)
      expect(usage(store)).toBe(1)
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('hints', () => {
  test('in order: reveal, refetch for free, jump ahead gets 409 with the count', async () => {
    const { env, store } = mkEnv()
    const ip = '192.0.2.50'
    const h = (index: number) => call(HINT.onRequestPost, env, req('/api/hint', { caseId: 'insider', index }, ip))
    expect((await h(0)).status).toBe(200)
    expect((await h(0)).status).toBe(200) // already paid: free
    const ahead = await h(3)
    expect(ahead.status).toBe(409)
    expect(ahead.body.seen).toBe(1)
    expect((await h(1)).status).toBe(200)
    expect([...store].find(([k]) => k.startsWith('hints:'))?.[1]).toBe('2')
    expect((await h(99)).status).toBe(400) // past the end is the only 400
  })

  test('refetching a paid hint does not use up the daily quota', async () => {
    const { env } = mkEnv()
    const ip = '192.0.2.51'
    expect((await call(HINT.onRequestPost, env, req('/api/hint', { caseId: 'insider', index: 0 }, ip))).status).toBe(200)
    const dailyKey = (store: Map<string, string>) => [...store].find(([k]) => k.startsWith('rl:hint:d:'))?.[1]
    expect(dailyKey((env.LEADERBOARD as unknown as { store: Map<string, string> }).store)).toBe('1')
    await call(HINT.onRequestPost, env, req('/api/hint', { caseId: 'insider', index: 0 }, ip))
    expect(dailyKey((env.LEADERBOARD as unknown as { store: Map<string, string> }).store)).toBe('1')
  })
})
