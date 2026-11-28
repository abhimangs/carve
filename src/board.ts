// The leaderboard wire contract, shared by the browser, the Pages Function and the vite dev shim so the three
// cannot drift. It pulls in no case data: the only import is a type, and the values are constants and cleanName.
import type { Score } from './score'

export type Row = { name: string; score: number; timeMs: number; at: number }

/** Everything the debrief needs. `Score.sources` is omitted because it just repeats `per[].source`. */
export type Graded = Pick<Score, 'total' | 'parts' | 'per' | 'decoys' | 'hintPenalty' | 'decoyPenalty'>

/** `recorded` is false when the run was graded but not put on the board, which is also the no-name case. */
export type PostResult = { result: Graded; recorded: boolean; rank: number | null; rows: Row[] }

/** Leaderboard display name: NFC, so a decomposed "Zoë" stays "Zoë"; letters with their combining marks (\p{M}, which
 *  Devanagari and other scripts need: "अभिषेक" used to lose its vowel signs), digits, space and . _ -; trimmed after
 *  the 20-character cut so it cannot end in a space. */
export const cleanName = (raw: unknown) =>
  String(raw ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20)
    .trim()

export const LB_PER_MIN = 10
export const LB_MIN_MS = 5_000
export const LB_MAX_MS = 6 * 60 * 60 * 1000
