import { CASE_META } from '../cases/public'

type Technique = { t: string; cmd: string; body: string }

/** The skills each case trains, keyed by case id, in the order a trainee meets them. Generic on purpose: they say
 *  how a technique works, never which file in the case it applies to. */
const BY_CASE: Record<string, Technique[]> = {
  insider: [
    { t: 'Listing deleted entries', cmd: 'fls -r -d /', body: 'Walks every directory and adds the inodes flagged deleted whose parent is that directory. Deleted rows get a star, and (realloc) warns that some of their blocks were reused.' },
    { t: 'Inode recovery', cmd: 'icat <inode>', body: "Reads the data through the inode's block pointers even though the bitmap calls those blocks free, then saves it to /recovered with its SHA-256." },
    { t: 'Shell-history epochs', cmd: 'date -d @<epoch>', body: 'With HISTTIMEFORMAT set, bash writes a #<epoch> line before each command. Those are Unix seconds in UTC, so a recovered .bash_history is a timeline on its own.' },
  ],
  ransomware: [
    { t: 'Partial overwrites', cmd: 'istat <inode>', body: 'When a later file is allocated onto freed blocks, istat names the blocks that now belong to another inode. The recovered file is part original, part somebody else.' },
    { t: 'Signature carving', cmd: 'blkls, then carve', body: 'blkls lists free blocks that still hold data. carve scans them at block boundaries for JPEG (FF D8 FF to FF D9), PDF (%PDF- to %%EOF) and ZIP (PK 03 04 to the end record). Carved files keep their content but lose their name and times.' },
    { t: 'Deletion (C) times', cmd: 'istat <inode>', body: 'Deleting a file updates its inode change time, so C on a deleted inode says when it was removed. Zip entries carry their own DOS times, in local wall-clock time with no timezone.' },
  ],
  fraud: [
    { t: 'Timestomp detection', cmd: 'istat <inode>', body: 'Anti-forensics tools rewrite the $STANDARD_INFORMATION times a user can reach, but not the $FILE_NAME copy the filesystem keeps. $SI times earlier than the $FN created time give the forgery away.' },
    { t: 'EXIF, GPS and timezones', cmd: 'exif <file>', body: "DateTimeOriginal is the camera's local clock with no zone. GPSDateTime is UTC from the satellites. Reading the wrong one, or forgetting British Summer Time, moves an event by an hour." },
    { t: 'Data hidden after EOI', cmd: 'carve <file>', body: "Image viewers stop at a JPEG's end-of-image marker, so anything appended after FF D9 is invisible. carve on a single file finds the zip or PDF tucked in behind it." },
  ],
}

export default function Techniques() {
  return (
    <div className="grid gap-px overflow-hidden rounded-md border border-line bg-line lg:grid-cols-3">
      {CASE_META.map((c, i) => (
        <div key={c.id} className="bg-panel p-6">
          <p className="font-mono text-xs text-faint">
            CASE {String(i + 1).padStart(2, '0')} · {c.title}
          </p>
          <ol className="mt-5 space-y-6">
            {(BY_CASE[c.id] ?? []).map((x) => (
              <li key={x.t}>
                <h3 className="font-semibold">{x.t}</h3>
                <code className="mt-2 inline-block rounded bg-raised px-1.5 py-0.5 font-mono text-[12.5px] text-amber">{x.cmd}</code>
                <p className="mt-2 text-sm leading-relaxed text-mute">{x.body}</p>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  )
}
