// Drives the real Pages Functions with an in-memory KV and a stub AI binding. The Workers types are not
// loaded here (tests are excluded from both tsconfigs), so the handlers are called through `any`.
import { describe, expect, test } from 'bun:test'
import * as HINT from '../functions/api/hint'
import * as LB from '../functions/api/leaderboard'
import * as MENTOR from '../functions/api/mentor'
import { CASES, loadCase } from './cases'

type Res = { status: number; body: any }

function mkEnv(over: { ai?: () => Promise<unknown>; daily?: string; failGet?: (k: string) => boolean } = {}) {
  const store = new Map<string, string>()
  const kv = {
    store,
    async get(k: string, type?: string) {
      if (over.failGet?.(k)) throw new Error('KV get failed')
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

describe('leaderboard', () => {
  const post = (env: unknown, body: Record<string, unknown>, ip = '192.0.2.80') => call(LB.onRequestPost, env, req('/api/leaderboard', { caseId: 'insider', timeMs: 600_000, ...body }, ip))

  test('names keep combining marks and NFC, and cannot end in a space', async () => {
    const { env } = mkEnv()
    const sub = await perfect('insider')
    const a = await post(env, { name: 'अभिषेक', submission: sub }, '192.0.2.81')
    expect(a.body.rows.map((r: { name: string }) => r.name)).toContain('अभिषेक')
    const z = await post(env, { name: 'Zoe\u0308', submission: sub }, '192.0.2.82')
    expect(z.body.rows.map((r: { name: string }) => r.name)).toContain('Zoë')
    const s = await post(env, { name: 'abcdefghijklmnopqrs tuv', submission: sub }, '192.0.2.83')
    expect(s.body.rows.map((r: { name: string }) => r.name)).toContain('abcdefghijklmnopqrs')
  })

  test('a name with no letters or digits is a 400, not a silent grade-only', async () => {
    const { env } = mkEnv()
    const r = await post(env, { name: '🔥🔥', submission: await perfect('insider') })
    expect(r.status).toBe(400)
  })

  test('below the top 20: not recorded, no rank, nothing written', async () => {
    const { env, store } = mkEnv()
    const sub = await perfect('insider')
    store.set('lb:insider', JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ name: `p${i}`, score: 100, timeMs: 60_000, at: i }))))
    const before = store.get('lb:insider')
    const weak = { ...sub, tagged: sub.tagged.slice(0, 1), timeline: sub.timeline.slice(0, 1) }
    const r = await post(env, { name: 'late', submission: weak })
    expect(r.status).toBe(200)
    expect(r.body.recorded).toBe(false)
    expect(r.body.rank).toBeNull()
    expect(store.get('lb:insider')).toBe(before)
  })

  test('KV read failures: grading still works, posting refuses instead of wiping the board', async () => {
    const { env, store } = mkEnv({ failGet: () => true })
    const sub = await perfect('insider')
    const g = await post(env, { submission: sub })
    expect(g.status).toBe(200)
    expect(g.body.result.total).toBe(100)
    const p = await post(env, { name: 'alice', submission: sub })
    expect(p.status).toBe(503)
    expect(store.has('lb:insider')).toBe(false)
    const list = await call(LB.onRequestGet, env, new Request('https://carve.test/api/leaderboard?case=insider'))
    expect(list.status).toBe(200)
    expect(list.body).toEqual([])
  })
})

describe('mentor answer key', () => {
  test('names real paths and inodes, never a case-script alias', async () => {
    for (const id of ['insider', 'fraud']) {
      const l = await loadCase(CASES.find((c) => c.id === id)!)
      const block = MENTOR.evidenceBlock(l, new Set())
      expect(block).not.toContain('old-history')
      const hist = l.disk.inodes().find((n) => n.deleted && n.name === '.bash_history')!
      expect(block).toContain(`inode ${hist.ino} (was ${l.disk.path(hist.ino)})`)
      expect(block).toContain(`icat ${hist.ino}`)
    }
  })
})
