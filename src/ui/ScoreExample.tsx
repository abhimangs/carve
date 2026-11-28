import type { Key } from '../cases'
import { fmtTime } from '../fs/bytes'
import { W, score, type Submission } from '../score'

// A made-up four-item case, graded by the real score(). Nothing here comes from a real case's key.
const sha = (c: string) => c.repeat(64)
const at = (hhmm: string) => Date.parse(`2025-03-13T${hhmm}:00Z`) / 1000
const item = (id: string, event: string, hhmm: string, timeSource: string) => ({
  id,
  label: event,
  find: { path: '/demo' },
  event,
  t: new Date(at(hhmm) * 1000).toISOString(),
  timeSource,
  why: '',
  sha: sha(id),
  truth: at(hhmm),
})
const KEY: Key = {
  evidence: [
    item('a', 'Offer letter downloaded', '18:30', 'Inode birth time (B)'),
    item('b', 'Client list zipped', '23:02', 'Inode birth time (B)'),
    item('c', 'Archive uploaded', '23:03', 'The #epoch line in shell history'),
    item('d', 'Upload screenshot taken', '23:04', 'Inode birth time (B)'),
  ],
  decoys: [{ sha: sha('e'), label: 'shopping list', why: '' }],
}

const RUN: Submission = {
  tagged: [sha('a'), sha('b'), sha('c'), sha('e')],
  timeline: [
    { sha: sha('b'), t: at('23:02') + 20, source: '$SI Created (B)' },
    { sha: sha('a'), t: at('18:30'), source: '$SI Modified (M)' },
    { sha: sha('c'), t: at('22:03'), source: 'history: curl -T q3_clients.zip' },
    { sha: sha('e'), t: null },
  ],
  hints: 1,
  questions: 0,
}

const ROWS: [what: string, verdict: string][] = [
  ['Client list zipped, birth time, 20 s off', 'right field, inside ±60 s: time scores'],
  ['Offer letter, modified time, exact', 'right time from a field the case does not name: no time points'],
  ['Upload, history epoch, an hour off', 'right field, wrong hour: no time points'],
  ['Shopping list', 'a decoy: costs precision and a flat 3'],
  ['Upload screenshot', 'never recovered: no recovery, and its pairs cannot score'],
]

const r = score(KEY, RUN)
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))

export default function ScoreExample() {
  return (
    <div className="rounded-md border border-line bg-panel">
      <div className="border-b border-line px-5 py-3">
        <h3 className="font-semibold">A worked example</h3>
        <p className="mt-1 text-sm text-mute">
          Four evidence items and one decoy, graded by the same <code className="font-mono text-[12.5px] text-amber">score()</code> the server runs. Board order, top to bottom:
        </p>
      </div>
      <ol className="divide-y divide-line text-sm">
        {ROWS.map(([what, verdict], i) => (
          <li key={what} className="grid gap-1 px-5 py-2.5 sm:grid-cols-[1.1fr_1fr] sm:gap-4">
            <span className="text-ink/90">
              <span className="mr-2 font-mono text-xs text-faint">{i < RUN.timeline.length ? String(i + 1).padStart(2, '0') : '--'}</span>
              {what}
            </span>
            <span className="text-mute">{verdict}</span>
          </li>
        ))}
      </ol>
      <dl className="border-t border-line px-5 py-4 font-mono text-[12.5px]">
        {r.parts.map((p) => (
          <div key={p.name} className="flex flex-wrap items-baseline gap-x-3 py-0.5">
            <dt className="w-36 shrink-0 text-mute">{p.name}</dt>
            <dd className="w-20 shrink-0 text-ink">
              {fmt(p.pts)} / {p.max}
            </dd>
            {/* Wraps under the row on phones: a nowrap note here used to widen the whole page past the viewport. */}
            <dd className="w-full text-faint sm:w-auto sm:min-w-0 sm:flex-1 sm:truncate">{p.note}</dd>
          </div>
        ))}
        <div className="flex items-baseline gap-3 py-0.5 text-bad">
          <dt className="w-36 shrink-0">Decoy</dt>
          <dd>−{fmt(r.decoyPenalty)}</dd>
        </div>
        <div className="flex items-baseline gap-3 py-0.5 text-bad">
          <dt className="w-36 shrink-0">Help</dt>
          <dd>
            −{fmt(r.hintPenalty)} <span className="text-faint">({RUN.hints} hint × {W.hint})</span>
          </dd>
        </div>
        <div className="mt-2 flex items-baseline gap-3 border-t border-line pt-2">
          <dt className="w-36 shrink-0 text-ink">Total</dt>
          <dd className="text-lg font-bold text-amber">{r.total} / 100</dd>
        </div>
      </dl>
      <p className="border-t border-line px-5 py-3 text-xs text-faint">True times in this example run from {fmtTime(KEY.evidence[0]!.truth)} to {fmtTime(KEY.evidence[3]!.truth)}.</p>
    </div>
  )
}
