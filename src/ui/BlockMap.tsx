import { useEffect, useMemo, useState } from 'react'
import { CASE_META, loadImage } from '../cases/public'
import { BITMAP_BLK, BS, DATA_BLK, type Disk, NBLOCKS } from '../fs/reader'

type Kind = 'super' | 'bitmap' | 'itable' | 'live' | 'deleted' | 'realloc' | 'residue' | 'empty'
type Cell = { kind: Kind; ino?: number; was?: number }

/** Every block falls in exactly one bucket. Colours stay on the theme tokens: amber is the thing to look for. */
const KINDS: { k: Kind; label: string; cls: string; what: string }[] = [
  { k: 'super', label: 'Superblock', cls: 'bg-ink', what: 'Block 0. Magic bytes CARVEFS1, the volume label and the geometry.' },
  { k: 'bitmap', label: 'Block bitmap', cls: 'bg-ink/60', what: 'Block 1. One bit per block, set while a live file owns it.' },
  { k: 'itable', label: 'Inode table', cls: 'bg-ink/30', what: `Blocks 2 to ${DATA_BLK - 1}. 64 inodes of 128 bytes: size, times, name, parent, block pointers.` },
  { k: 'live', label: 'Live file data', cls: 'bg-info/70', what: 'Allocated and owned by a file that ls can still see.' },
  { k: 'deleted', label: 'Deleted, still intact', cls: 'bg-amber', what: 'Free in the bitmap, but a deleted inode still points here. icat reads it back.' },
  { k: 'realloc', label: 'Reallocated', cls: 'bg-bad', what: "A deleted file's block that a later write took over. Recovery is partial." },
  { k: 'residue', label: 'Unallocated residue', cls: 'bg-ok/70', what: 'Free and not zero, and no inode points here. Only carving finds it.' },
  { k: 'empty', label: 'Empty', cls: 'bg-raised', what: 'Free and all zeroes.' },
]
const BY_KIND = Object.fromEntries(KINDS.map((k) => [k.k, k])) as Record<Kind, (typeof KINDS)[number]>

/** Classify all 512 blocks straight from the image bytes: the bitmap plus every inode's block pointers. */
function classify(disk: Disk): Cell[] {
  const owner = new Map<number, number>()
  const dead = new Map<number, number>()
  for (const n of disk.inodes()) for (const b of n.blocks) (n.allocated ? owner : dead).set(b, n.ino)
  return Array.from({ length: NBLOCKS }, (_, b): Cell => {
    if (b === 0) return { kind: 'super' }
    if (b === BITMAP_BLK) return { kind: 'bitmap' }
    if (b < DATA_BLK) return { kind: 'itable' }
    const alloc = disk.blockAllocated(b)
    if (alloc && dead.has(b)) return { kind: 'realloc', ino: owner.get(b), was: dead.get(b) }
    if (alloc) return { kind: 'live', ino: owner.get(b) }
    if (dead.has(b)) return { kind: 'deleted', was: dead.get(b) }
    return { kind: disk.block(b).some((x) => x !== 0) ? 'residue' : 'empty' }
  })
}

// One fetch per image per page view; the bytes are immutable, so the parsed Disk can be shared.
const cache = new Map<string, Promise<Disk>>()
const diskOf = (id: string) => {
  let p = cache.get(id)
  if (!p) {
    p = loadImage(id).then((l) => l.disk)
    p.catch(() => cache.delete(id)) // a failed fetch must not stick
    cache.set(id, p)
  }
  return p
}

const describeCell = (b: number, c: Cell) => {
  const where = `Block ${b} · offset 0x${(b * BS).toString(16).padStart(5, '0')}`
  const who =
    c.kind === 'realloc'
      ? `now inode ${c.ino}, was deleted inode ${c.was}`
      : c.kind === 'deleted'
        ? `deleted inode ${c.was}`
        : c.kind === 'live' && c.ino
          ? `inode ${c.ino}`
          : ''
  return { where, label: BY_KIND[c.kind].label, who, what: BY_KIND[c.kind].what }
}

export default function BlockMap() {
  const [id, setId] = useState(CASE_META[0]!.id)
  const [cells, setCells] = useState<{ id: string; cells: Cell[] } | null>(null)
  const [failed, setFailed] = useState<{ id: string; msg: string } | null>(null)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    let dead = false
    diskOf(id)
      .then((d) => {
        if (!dead) setCells({ id, cells: classify(d) })
      })
      .catch((e) => {
        if (!dead) setFailed({ id, msg: e instanceof Error ? e.message : 'Could not load the image.' })
      })
    return () => {
      dead = true
    }
  }, [id])

  const ready = cells?.id === id ? cells.cells : null
  const err = failed?.id === id ? failed.msg : null
  const counts = useMemo(() => {
    const m = new Map<Kind, number>()
    for (const c of ready ?? []) m.set(c.kind, (m.get(c.kind) ?? 0) + 1)
    return m
  }, [ready])
  const meta = CASE_META.find((c) => c.id === id)!
  const info = ready && hover !== null ? describeCell(hover, ready[hover]!) : null
  const summary = ready ? KINDS.map((k) => `${counts.get(k.k) ?? 0} ${k.label.toLowerCase()}`).join(', ') : ''

  return (
    <div className="rounded-md border border-line bg-panel">
      <div role="tablist" aria-label="Case image" className="flex flex-wrap gap-1 border-b border-line p-2">
        {CASE_META.map((c) => (
          <button
            key={c.id}
            role="tab"
            aria-selected={c.id === id}
            onClick={() => {
              setId(c.id)
              setHover(null)
            }}
            className={`rounded px-3 py-1.5 font-mono text-xs transition ${c.id === id ? 'bg-raised text-ink' : 'text-mute hover:text-ink'}`}
          >
            {c.label}.img
          </button>
        ))}
      </div>

      <div className="p-4 sm:p-5">
        {err ? (
          <p role="alert" className="text-sm text-bad">
            {err}
          </p>
        ) : (
          <div
            role="img"
            aria-label={ready ? `Block map of ${meta.label}.img, ${NBLOCKS} blocks: ${summary}.` : 'Loading block map'}
            className="grid grid-cols-[repeat(32,minmax(0,1fr))] gap-[2px]"
            onMouseLeave={() => setHover(null)}
          >
            {(ready ?? Array.from({ length: NBLOCKS }, () => null)).map((c, b) => (
              <div
                key={b}
                onMouseEnter={() => setHover(b)}
                className={`aspect-square rounded-[1px] ${c ? BY_KIND[c.kind].cls : 'bg-raised motion-safe:animate-pulse'} ${hover === b ? 'outline outline-1 outline-ink' : ''}`}
              />
            ))}
          </div>
        )}

        <div aria-live="polite" className="mt-4 min-h-[3.25rem] rounded border border-line bg-bg px-3 py-2 font-mono text-xs leading-relaxed">
          {info ? (
            <>
              <div className="text-ink">
                {info.where} · <span className="text-amber">{info.label}</span>
                {info.who && <span className="text-mute"> · {info.who}</span>}
              </div>
              <div className="text-faint">{info.what}</div>
            </>
          ) : (
            <div className="text-faint">
              {meta.label}.img · {NBLOCKS} blocks × {BS} B, parsed from the real image. Hover a block to see what it holds.
            </div>
          )}
        </div>

        <ul className="mt-4 grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
          {KINDS.map((k) => (
            <li key={k.k} className="flex items-center gap-2" title={k.what}>
              <span className={`h-3 w-3 shrink-0 rounded-[2px] ${k.cls}`} aria-hidden />
              <span className="text-mute">{k.label}</span>
              <span className="ml-auto font-mono text-faint">{ready ? (counts.get(k.k) ?? 0) : '…'}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
