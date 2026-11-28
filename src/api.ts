// Every network call the browser makes. Kept out of the components so `bun run dev`'s vite shim is the only other
// implementation and neither has to import a component to make a request.
import { LB_MAX_MS, LB_MIN_MS, type PostResult, type Row } from './board'
import type { Submission } from './score'

export type { PostResult, Row } from './board'

export class ApiError extends Error {
  status: number
  /** The parsed JSON error body, for endpoints that explain themselves (a 409 from /api/hint carries `seen`). */
  data: Record<string, unknown>
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

const post = async (path: string, body: unknown, ms: number) => {
  let r: Response
  try {
    r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection.')
  }
  const data = (await r.json().catch(() => ({}))) as { error?: string } & Record<string, unknown>
  if (!r.ok) throw new ApiError(r.status, data.error || `Server returned ${r.status}`, data)
  return data
}

export type MentorCtx = {
  cwd: string
  commands: { cmd: string; out: string }[]
  recovered: string[]
  tagged: string[]
  /** SHA-256 of everything on the evidence board, so the server can work out what is already found. */
  shas: string[]
}

/** `degraded` means the mentor answered from Workers AI because OpenRouter was over budget or failing. */
export const askMentor = (body: { caseId: string; mode: 'hint' | 'debrief'; question?: string; history?: { role: 'user' | 'assistant'; content: string }[]; context?: MentorCtx; summary?: string }) =>
  post('/api/mentor', body, 35000) as Promise<{ answer: string; via: string; degraded?: boolean }>

export const fetchHint = (caseId: string, index: number) => post('/api/hint', { caseId, index }, 10_000) as Promise<{ hint: string; index: number }>

/** Fetch hint `index`. When the server has counted fewer reveals than this session has (a new UTC day or IP, or a lost
 *  KV write), it answers 409 with its own count, and the missing indices are fetched in order first so its counter,
 *  which is what the leaderboard grades, matches the penalty the trainee is shown. */
export async function hintAt(caseId: string, index: number): Promise<string> {
  try {
    return (await fetchHint(caseId, index)).hint
  } catch (e) {
    const seen = e instanceof ApiError && e.status === 409 ? e.data.seen : undefined
    if (typeof seen !== 'number' || !Number.isInteger(seen) || seen < 0 || seen >= index) throw e
    for (let k = seen; k < index; k++) await fetchHint(caseId, k)
    return (await fetchHint(caseId, index)).hint
  }
}

export const getBoard = async (caseId: string) => {
  const r = await fetch(`/api/leaderboard?case=${encodeURIComponent(caseId)}`, { signal: AbortSignal.timeout(8000) })
  return r.ok ? ((await r.json()) as Row[]) : []
}

/** Grades server-side. Omit `name` to grade without touching the leaderboard, which is what Submit does. */
export const grade = (caseId: string, submission: Submission, timeMs: number, name?: string) =>
  post('/api/leaderboard', { caseId, submission, timeMs: Math.min(LB_MAX_MS, Math.max(LB_MIN_MS, Math.round(timeMs))), ...(name ? { name } : {}) }, 15000) as Promise<PostResult>
