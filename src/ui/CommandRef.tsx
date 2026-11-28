import { HELP } from '../term/commands'

/** HELP rows grouped by what they are for. A command missing from this map still shows, in the last group, so a new
 *  command can never silently drop off the page. */
const GROUP: Record<string, string> = {
  fls: 'Find and recover',
  istat: 'Find and recover',
  icat: 'Find and recover',
  blkls: 'Find and recover',
  carve: 'Find and recover',
  ls: 'Look around',
  cd: 'Look around',
  cat: 'Look around',
  file: 'Look around',
  hexdump: 'Look around',
  strings: 'Look around',
  grep: 'Look around',
  exif: 'Metadata and time',
  unzip: 'Metadata and time',
  date: 'Metadata and time',
  sha256sum: 'Metadata and time',
  tag: 'Evidence and session',
  open: 'Evidence and session',
  clear: 'Evidence and session',
  whoami: 'Evidence and session',
}
const ORDER = ['Find and recover', 'Look around', 'Metadata and time', 'Evidence and session']

const groups = ORDER.map((g) => ({ g, rows: HELP.filter(([c]) => (GROUP[c.split(' ')[0]!] ?? 'Evidence and session') === g) })).filter((x) => x.rows.length)

const FIRST: [cmd: string, note: string][] = [
  ['fls -r -d /', 'every deleted entry, with its inode number'],
  ['istat <inode>', 'its MACB and $FN times, and which blocks it used'],
  ['icat <inode>', 'recover it to /recovered/<inode>_<name>'],
  ['file /recovered/<inode>_<name>', 'what it really is, from its magic bytes'],
  ['tag /recovered/<inode>_<name>', 'hash it and put it on the evidence board'],
]

export default function CommandRef() {
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.35fr_1fr]">
      <div className="grid gap-px self-start overflow-hidden rounded-md border border-line bg-line sm:grid-cols-2">
        {groups.map(({ g, rows }) => (
          <div key={g} className="bg-panel p-5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-faint">{g}</h3>
            <dl className="mt-3 space-y-2.5">
              {rows.map(([c, d]) => (
                <div key={c}>
                  <dt className="font-mono text-[12.5px] text-amber">{c}</dt>
                  <dd className="text-[13px] leading-snug text-mute">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <div className="space-y-6">
        <div className="overflow-hidden rounded-md border border-line bg-bg">
          <div className="border-b border-line px-4 py-2.5 font-mono text-xs text-faint">your first five minutes</div>
          <ol className="space-y-2 p-4 font-mono text-[12.5px] leading-relaxed">
            {FIRST.map(([c, n]) => (
              <li key={c}>
                <div>
                  <span className="text-ok">$</span> <span className="text-ink">{c}</span>
                </div>
                <div className="pl-4 text-faint">{n}</div>
              </li>
            ))}
          </ol>
        </div>
        <ul className="space-y-2 text-sm leading-relaxed text-mute">
          <li>
            <span className="font-mono text-ink">Tab</span> completes commands and paths, <span className="font-mono text-ink">↑ ↓</span> walk the history.
          </li>
          <li>
            <span className="font-mono text-ink">Ctrl+Shift+C</span> or right-click copies, <span className="font-mono text-ink">Ctrl+V</span> pastes, and a pasted block runs one line at a time.
          </li>
          <li>Clicking a file in the explorer types the matching command into the terminal, so the mouse teaches you the keyboard.</li>
        </ul>
      </div>
    </div>
  )
}
