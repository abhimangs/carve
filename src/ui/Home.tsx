import { ArrowRight, Trophy } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { CASE_META, loadImage, type CaseMeta, type Loaded } from '../cases/public'
import { fmtTime } from '../fs/bytes'
import { BS, NBLOCKS } from '../fs/reader'
import { W } from '../score'
import { Difficulty } from './bits'
import BlockMap from './BlockMap'
import CommandRef from './CommandRef'
import ScoreExample from './ScoreExample'
import Techniques from './Techniques'

type Preview = { shot: number; rows: { ino: number; path: string; when: string; realloc: boolean }[]; img: string; bytes: string }

/** Real output from case 1's prebuilt disk image: deleted inodes and a recovered screenshot. Nothing here is mocked. */
function useRealPreview() {
  const [p, setP] = useState<Preview | null>(null)
  useEffect(() => {
    let url = ''
    let dead = false
    loadImage(CASE_META[0]!.id)
      .then(({ disk }: Loaded) => {
        if (dead) return
        const del = disk.inodes().filter((n) => n.deleted)
        const shot = del.find((n) => n.name.endsWith('.jpg'))
        if (!shot) throw new Error('case 1 has no deleted screenshot to preview')
        const data = disk.read(shot.ino)
        url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'image/jpeg' }))
        setP({
          shot: shot.ino,
          rows: del.map((n) => ({ ino: n.ino, path: disk.path(n.ino), when: fmtTime(n.ctime).slice(5, 16), realloc: disk.overwritten(n.ino).length > 0 })),
          img: url,
          bytes: [...data.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join(' '),
        })
      })
      .catch(() => {
        if (!dead) setP(null)
      })
    return () => {
      dead = true
      URL.revokeObjectURL(url)
    }
  }, [])
  return p
}

export default function Home({ onStart, busy, error, onDismissError }: { onStart: (c: CaseMeta) => void; busy: string | null; error: string | null; onDismissError: () => void }) {
  const preview = useRealPreview()
  return (
    <div id="top" className="h-full overflow-auto motion-safe:scroll-smooth">
      <nav aria-label="Primary" className="sticky top-0 z-10 border-b border-line/70 bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-8 px-6">
          <a href="#top" className="font-mono text-sm font-bold tracking-[0.25em] text-amber">
            CARVE
          </a>
          <ul className="hidden items-center gap-6 text-sm text-mute lg:flex">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="transition hover:text-ink">
                  {label}
                </a>
              </li>
            ))}
          </ul>
          <a href="https://github.com/abhimangs/carve" className="ml-auto text-sm text-mute hover:text-ink">
            Source
          </a>
        </div>
      </nav>

      <main>
        <section className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-6 pb-20 pt-12 lg:grid-cols-[1.05fr_1fr] lg:pt-20">
          <div className="rise">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber">Digital forensics trainer</p>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.05] tracking-tight md:text-6xl">
              Recover what was deleted. <span className="text-mute">Prove what happened.</span>
            </h1>
            <p className="mt-6 max-w-[46ch] text-lg leading-relaxed text-mute">Real byte-level disk images, opened right in your browser. Recover deleted files, expose forged timestamps, rebuild the timeline, get scored.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                onClick={() => onStart(CASE_META[0]!)}
                disabled={!!busy}
                className="inline-flex items-center gap-2 rounded-md bg-amber px-5 py-3 font-semibold text-bg transition hover:brightness-110 disabled:opacity-60"
              >
                {busy === CASE_META[0]!.id ? 'Loading image' : 'Start first case'} <ArrowRight weight="bold" aria-hidden />
              </button>
              <a href="#cases" className="rounded-md border border-line px-5 py-3 text-ink transition hover:border-mute">
                All cases
              </a>
            </div>
            {error && (
              <div role="alert" className="mt-6 flex items-start gap-3 rounded-md border border-bad/40 bg-panel px-4 py-3">
                <p className="min-w-0 flex-1 text-sm text-ink">{error}</p>
                <button onClick={onDismissError} className="shrink-0 text-xs text-mute hover:text-ink">
                  Dismiss
                </button>
              </div>
            )}
          </div>

          <figure className="rise overflow-hidden rounded-md border border-line bg-panel" style={{ ['--i' as string]: 2 }}>
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 font-mono text-xs text-mute">
              <span className="shrink-0">
                <span className="text-ok">examiner@carve</span>:/$ fls -r -d /
              </span>
              <span className="min-w-0 truncate text-faint">{CASE_META[0]!.label}.img</span>
            </div>
            <div className="min-h-[164px] px-4 py-3 font-mono text-[12.5px] leading-6">
              {preview ? preview.rows.map((r) => (
                <div key={r.ino} className="flex gap-3 truncate">
                  <span className="text-bad">r/r *</span>
                  <span className="w-6 text-right text-mute">{r.ino}</span>
                  <span className="truncate text-bad">{r.path}</span>
                  <span className="ml-auto shrink-0 text-faint">rm {r.when}</span>
                </div>
              )) : (
                <div className="h-[140px] animate-pulse rounded bg-raised" aria-label="Loading preview" />
              )}
            </div>
            <div className="grid grid-cols-[auto_1fr] gap-4 border-t border-line bg-bg/60 p-4">
              {preview ? (
                <img src={preview.img} alt="Screenshot recovered from a deleted inode in case 1" className="h-[105px] w-[180px] rounded border border-line object-cover" />
              ) : (
                <div className="h-[105px] w-[180px] animate-pulse rounded bg-raised" />
              )}
              <div className="min-w-0 self-center font-mono text-xs leading-relaxed text-mute">
                <div className="text-ink">icat {preview?.shot} recovered a deleted screenshot</div>
                <div className="mt-2 break-all text-[11px]">
                  <span className="bg-amber/20 text-amber">{preview?.bytes.slice(0, 8)}</span>
                  {preview?.bytes.slice(8)}
                </div>
                <div className="mt-1 text-faint">JPEG magic bytes, read straight from unallocated blocks</div>
              </div>
            </div>
            <figcaption className="sr-only">Live output from the first case's disk image.</figcaption>
          </figure>
        </section>

        <section id="cases" className="mx-auto max-w-7xl scroll-mt-20 px-6 py-16">
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">
            {CASE_META.length} case files, rising difficulty
          </h2>
          <p className="mt-3 max-w-[68ch] leading-relaxed text-mute">
            Each case replays a scripted incident onto a fresh {IMAGE_KIB} KiB CarveFS image: files are created, edited, deleted,
            wiped and backdated in order, byte by byte. You get the image and the brief below, nothing else. Every case
            also plants decoys, deleted files that look relevant and are not, so tagging everything costs points.
          </p>
          <div className="mt-10 space-y-6">
            {CASE_META.map((c, i) => {
              const b = bestOf(c.id)
              return (
                <article key={c.id} aria-labelledby={`case-${c.id}`} className="rise overflow-hidden rounded-md border border-line bg-panel" style={{ ['--i' as string]: i }}>
                  <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line px-6 py-4">
                    <span className="font-mono text-xs text-faint">CASE {String(i + 1).padStart(2, '0')}</span>
                    <h3 id={`case-${c.id}`} className="text-xl font-semibold">
                      {c.title}
                    </h3>
                    <Difficulty d={c.difficulty} />
                    <span className="font-mono text-xs text-faint">
                      {c.label}.img · {IMAGE_KIB} KiB
                    </span>
                    {b !== null && (
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs text-mute">
                        <Trophy aria-hidden /> best {b}/100
                      </span>
                    )}
                    <button
                      onClick={() => onStart(c)}
                      disabled={!!busy}
                      className="inline-flex items-center gap-2 rounded-md border border-line px-4 py-2 text-sm font-medium transition hover:border-amber hover:text-amber disabled:opacity-60 sm:ml-auto"
                    >
                      {busy === c.id ? 'Loading image' : 'Open case'} <ArrowRight aria-hidden />
                      <span className="sr-only">{c.title}</span>
                    </button>
                  </header>
                  <div className="grid grid-cols-1 gap-8 px-6 py-6 lg:grid-cols-[1.5fr_1fr]">
                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-faint">Brief</h4>
                      <div className="mt-2 space-y-3 text-[15px] leading-relaxed text-mute">
                        {c.brief.map((p, k) => (
                          <p key={k} className={k === 0 ? 'text-ink/90' : undefined}>
                            {p}
                          </p>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-6">
                      <div>
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-faint">Objectives</h4>
                        <ul className="mt-2 space-y-2 text-sm leading-relaxed text-mute">
                          {c.objectives.map((o, k) => (
                            <li key={k} className="relative pl-4 before:absolute before:left-0 before:text-amber before:content-['›']">
                              {o}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-faint">You will practise</h4>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {c.skill.map((s) => (
                            <li key={s} className="rounded-full border border-line px-2.5 py-1 font-mono text-[11px] text-mute">
                              {s}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>

        <section id="how" className="mx-auto grid max-w-7xl grid-cols-1 scroll-mt-20 gap-12 px-6 py-16 lg:grid-cols-[1fr_1fr]">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">How a case plays</h2>
            <ol className="mt-8 space-y-7">
              {STEPS.map(([t, d], i) => (
                <li key={t} className="grid grid-cols-[2rem_1fr] gap-3">
                  <span className="font-mono text-sm text-amber">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <h3 className="font-semibold">{t}</h3>
                    <p className="mt-1.5 max-w-[60ch] leading-relaxed text-mute">{d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="grid grid-cols-2 gap-px self-start overflow-hidden rounded-md border border-line bg-line">
            {(
              [
                [String(W.recovery), 'Recovery', 'evidence found'],
                [String(W.order), 'Ordering', 'event pairs in true order'],
                [String(W.time), 'Timestamps', `true UTC time within ${W.tolerance} s`],
                [String(W.precision), 'Precision', 'evidence over everything tagged'],
              ] as const
            ).map(([n, t, d]) => (
              <div key={t} className="bg-panel p-6">
                <div className="font-mono text-4xl font-bold text-ink">{n}</div>
                <div className="mt-2 font-medium">{t}</div>
                <div className="mt-0.5 text-sm text-mute">{d}</div>
              </div>
            ))}
            <p className="col-span-2 bg-panel px-6 pb-5 text-sm text-faint">
              Then −{W.decoy} per decoy tagged, −{W.hint} per written hint and −{W.question} per mentor question. Grading
              happens on the server, so the score you see is the score that counts.
            </p>
          </div>
        </section>

        <section id="scoring" className="mx-auto grid max-w-7xl grid-cols-1 scroll-mt-20 gap-12 px-6 py-16 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Scoring, in full</h2>
            <p className="mt-3 max-w-[60ch] leading-relaxed text-mute">
              Every rule exists to reward real forensic reasoning and make guessing a losing strategy. The numbers below
              come from the same constants the grader uses.
            </p>
            <dl className="mt-8 space-y-6">
              {RULES.map(([t, d]) => (
                <div key={t}>
                  <dt className="font-semibold">{t}</dt>
                  <dd className="mt-1.5 max-w-[60ch] leading-relaxed text-mute">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="lg:pt-12">
            <ScoreExample />
          </div>
        </section>

        <section id="inside" className="mx-auto grid max-w-7xl grid-cols-1 scroll-mt-20 gap-12 px-6 py-16 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber">Inside the image</p>
            <h2 className="mt-4 text-2xl font-semibold tracking-tight md:text-3xl">Every case is a real disk, down to the byte</h2>
            <p className="mt-4 max-w-[60ch] leading-relaxed text-mute">
              CarveFS is a small ext-style filesystem: {NBLOCKS} blocks of {BS} bytes. The map is drawn from the same image file
              the workspace opens, by reading its bitmap and every inode's block pointers. Nothing about it is stored separately.
            </p>
            <dl className="mt-8 space-y-6">
              {LAYERS.map(([t, d, cmd]) => (
                <div key={t}>
                  <dt className="font-semibold">{t}</dt>
                  <dd className="mt-1.5 max-w-[60ch] leading-relaxed text-mute">
                    {d} <code className="whitespace-nowrap rounded bg-raised px-1.5 py-0.5 font-mono text-[12.5px] text-amber">{cmd}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="lg:pt-10">
            <BlockMap />
          </div>
        </section>
        <section id="techniques" className="mx-auto max-w-7xl scroll-mt-20 px-6 py-16">
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Nine techniques, three per case</h2>
          <p className="mt-3 max-w-[68ch] leading-relaxed text-mute">
            The cases are ordered so each one adds a layer: first reading what deletion leaves, then what overwriting and
            wiping take away, then what a suspect did on purpose to mislead you. These are the moves an examiner uses on
            real NTFS and ext4 volumes, scaled down to an image small enough to read by hand.
          </p>
          <div className="mt-10">
            <Techniques />
          </div>
        </section>
        <section id="commands" className="mx-auto max-w-7xl scroll-mt-20 px-6 py-16">
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">A Sleuth Kit-style shell</h2>
          <p className="mt-3 max-w-[68ch] leading-relaxed text-mute">
            The commands are named and behave like the ones examiners use on real images (fls, istat, icat, blkls), and
            every one reads the raw bytes of the image. This list is the shell's own help table, so it is always current.
          </p>
          <div className="mt-10">
            <CommandRef />
          </div>
        </section>
        <section id="faq" className="mx-auto grid max-w-7xl grid-cols-1 scroll-mt-20 gap-12 px-6 py-16 lg:grid-cols-[1fr_2fr]">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Questions</h2>
            <p className="mt-3 max-w-[40ch] leading-relaxed text-mute">The short answers. The source has the long ones.</p>
          </div>
          <div className="divide-y divide-line border-y border-line">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium marker:hidden">
                  {q}
                  <span aria-hidden className="font-mono text-faint transition group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 max-w-[70ch] leading-relaxed text-mute">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-6 py-12 text-sm sm:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <span className="font-mono text-sm font-bold tracking-[0.25em] text-amber">CARVE</span>
            <p className="mt-3 max-w-[40ch] leading-relaxed text-mute">A practice range for deleted-file recovery, metadata analysis and forensic timelines, on real byte-level disk images.</p>
            <p className="mt-4 text-faint">All cases are fictional. No real case data is used.</p>
          </div>
          <nav aria-label="Sections">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-faint">On this page</h2>
            <ul className="mt-3 space-y-2">
              {SECTIONS.map(([id, label]) => (
                <li key={id}>
                  <a href={`#${id}`} className="text-mute hover:text-ink">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-faint">Project</h2>
            <ul className="mt-3 space-y-2">
              {LINKS.map(([label, href]) => (
                <li key={href}>
                  <a href={href} className="text-mute hover:text-ink">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </footer>
    </div>
  )
}

const IMAGE_KIB = (NBLOCKS * BS) / 1024

const STEPS: [title: string, body: string][] = [
  ['Read the brief', 'Who is involved, what is alleged, and any timezone you need to know. Everything else has to come out of the image.'],
  ['Investigate', 'A terminal, a file explorer and a hex and metadata viewer, side by side. Clicking in the explorer types the real command into the terminal, so the mouse teaches the keyboard.'],
  ['Recover and tag', 'icat and carve save what you find to /recovered. tag hashes a file with SHA-256 and pins it to the evidence board; the server matches evidence by that hash, so what you name a file does not matter.'],
  ['Order and timestamp', 'Drag the cards into the order things happened. For each one, pick the time you trust from the fields Carve found in it (inode MACB and $FN times, EXIF, docx and zip times, history epochs), or type one in UTC.'],
  ['Submit and debrief', 'The server grades the run. You get the true timeline, where each correct time comes from and why it matters, the decoys you fell for, an AI mentor review, and a place on the leaderboard.'],
]

const RULES: [title: string, body: string][] = [
  [`Recovery, ${W.recovery} points`, `Split evenly across the evidence items. An item counts when a file with exactly its SHA-256 is on your board, so a partial or wrong recovery does not.`],
  [`Timeline order, ${W.order} points`, `Every pair of evidence items is a question: which came first? A pair only scores once both items are recovered and placed, and every pair stays in the denominator, so ordering two files cannot earn the full ${W.order}.`],
  [`Timestamp accuracy, ${W.time} points`, `Split across the items. A time scores if it is within ±${W.tolerance} s of the truth and was read from a field the case names. A plausible time from the wrong field earns nothing; a time you type yourself is judged on the clock alone.`],
  [`Precision, ${W.precision} points`, `Evidence found divided by everything on your board that the case knows about. Each decoy also costs a flat ${W.decoy} on top, so a decoy on the board always costs more than leaving it off.`],
  ['Help', `Each written hint costs ${W.hint} and each answered mentor question costs ${W.question}. The server counts them itself, per case and per day, so the penalty cannot be under-reported. The total never drops below 0.`],
]

/** What each layer of the image leaves for an examiner, and the command that reads it. */
const LAYERS: [title: string, body: string, cmd: string][] = [
  ['Deleting a file is mostly bookkeeping', 'The directory entry goes and the bitmap bits are cleared, but the inode and its data blocks stay exactly where they were. The inode still knows its name and parent, so the full path can be rebuilt.', 'fls -r -d /'],
  ['Recovery follows the inode', 'As long as nothing has reused the blocks, reading them through the old block pointers gives back the whole file, byte for byte.', 'icat <inode>'],
  ['Later writes reuse freed blocks', 'A new file can be allocated onto a deleted one. The old inode still points at those blocks, so you get a partial file with somebody else\'s bytes in the middle.', 'istat <inode>'],
  ['A wiped inode leaves only the data', 'With the inode zeroed there is no name, no size and no timestamps. Signature carving finds the file by its header and footer bytes instead.', 'carve'],
]


/** In-page sections, in page order. The nav renders straight from this list. */
const SECTIONS: [id: string, label: string][] = [
  ['cases', 'Cases'],
  ['how', 'How it works'],
  ['scoring', 'Scoring'],
  ['inside', 'Inside the image'],
  ['techniques', 'Techniques'],
  ['commands', 'Commands'],
  ['faq', 'FAQ'],
]

const REPO = 'https://github.com/abhimangs/carve'
const LINKS: [label: string, href: string][] = [
  ['Source on GitHub', REPO],
  ['Report a problem', `${REPO}/issues`],
  ['The CS-01 brief', `${REPO}/blob/main/PROBLEM_STATEMENT.txt`],
]

const FAQ: [q: string, a: string][] = [
  ['Is any of this real case data?', 'No. Every person, company, message and file is invented. Each case is a script of filesystem operations that is replayed into a fresh image, so nothing comes from a real device.'],
  ['Can I use my own tools on the image?', `Yes. The workspace header has a download button for the raw ${IMAGE_KIB} KiB .img. Open it in xxd or any hex editor: block 0 is the superblock, block 1 the bitmap, blocks 2 to 17 the inode table (128 bytes each), and data starts at block 18.`],
  ['Why does the workspace need a wide screen?', 'The terminal, the file explorer and the viewer sit side by side, which needs at least 1024 pixels. On a phone you can read everything on this page, but the cases open on a laptop or desktop.'],
  ['Will the AI mentor just give me the answers?', `It can see the answer key, but it is told to coach one step at a time from what your session shows, and to give the full solution only if you ask for it outright. Every answered question costs ${W.question} points, and a question that fails is not charged.`],
  ['Is my progress saved?', 'Yes, in this browser: your tags, timeline, revealed hints and mentor chat are kept per case. A session older than six hours is dropped when you reopen the case, because the server would not accept a run that long.'],
  ['How do you stop cheating?', 'The answer key, the decoy list and the hint text never reach the browser: it gets the image and a short manifest. Every submission is graded again on the server, which also counts the hints and mentor questions itself instead of trusting the page.'],
  ['What does the leaderboard keep?', 'The top 20 runs per case, one per name, keeping each name\'s best score; a tie goes to the faster run. Names can be up to 20 letters, digits, spaces, dots, dashes or underscores, in any script.'],
  ['Is it open source?', 'Yes. The filesystem, the carver, the file formats, the shell, the cases and the grader are all in the repository linked below.'],
]

const bestOf = (id: string) => {
  try {
    return Number(localStorage.getItem(`carve:best:${id}`)) || null
  } catch {
    return null
  }
}
