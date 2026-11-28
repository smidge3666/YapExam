You are building Phase 3 of the attached spec (latest version in the repo;
the Phase 2 report is attached for context). Do not reopen Phase 1 or
Phase 2 decisions.

---
### OVERRIDES (owner decisions that supersede this prompt)
The following sections of this prompt are **overridden by [`docs/handoff/decisions.md`](handoff/decisions.md)**.
Where this prompt and that file conflict, **decisions.md wins**.

| Prompt section | Overridden by decisions.md | Decision summary |
|---|---|---|
| § BOXES (bullet 3) | §11 | Option 2: box encloses question text + own diagram; distant marks labels stay outside as metadata. |
| § SCHEMAS ("Bahagian A / B / C") | §13 | Sejarah K2 is **A/B only**; no universal section inventory. |
| § SESSION SCREEN ("Analysis is NEVER automatic") | §10, §15b.4 | **Both PDFs initialise at session creation**; one **confirm dialog** before first analysis with [Start analysis] / [Not now]. |
| (no section) | §15b.3 | **Per-slot page ranges** on session screen (default all); stored in manifest; out-of-range pages never rasterised; changing range makes analysis stale. |
| (no section) | §9 | Scheme already prints maximum marks; extract and classify, never invent; preserve both sources on mismatch. |
| (no section) | §3 | Null mark values (printed label, unparseable value) → page error after retry cap, never guessed, failed pages re-runnable. Applies to **both question paper AND marking scheme**. |
| (no section) | §8 | Missing provider/model/schema/PDF blocks only Analyze (with reason); CRUD still works. |
| (no section) | §2 | `heading_pattern` matched **line-wise** (any line of a multi-line heading). |
| (no section) | §4 | Rasterisation in renderer, separate instance, one page at a time, memory measured. |
| (no section) | §14 | `roleOverrides` built as documented; "Use global (default)" clears the override. |
| (no section) | §15b.5 | YAML dependency: **`yaml@2.8.1`, exact-pinned** (registry-verified). |
| (no section) | §15b.6 | `imageBytesCap` = **3 000 000 B**; one re-render at 1024 px, then visible `image_too_large` error. |
| (no section) | §15b.1 | Timeout: hard **60 000 ms**, warn at **40 000 ms** (to be validated at Gate 5). |
| (no section) | §15b.7 | **Staleness = PDF replaced/removed OR page range changed**; schema edit = local host normaliser re-run (no model call); prompt edit = promptHash + banner. |

---

FIRST, before any work: save this prompt word for word to
docs/phase3-prompt.md. Create docs/phase3-progress.md: a checklist of steps
0-7 with status, commit hash and open questions. Add a "Current task:
Phase 3" note to AGENTS.MD telling any new session to read both files, the
latest master-spec.md and `git log -10` before doing anything. Update the
progress file before every report. At the start of each gate, say in one
line which step you are on.

SCOPE: Phase 3 only: a Pi Durable Harness per session; page analysis
(hybrid, below); schema section parsing; question boxes and overlay; a
session screen to manage PDFs and run analysis; an explorer status icon.
Out of scope: answer input, voice, pi-listen, Deepgram, Formatter, Grader,
Checker, Judge API, agent log PANEL (agent-log.jsonl IS in scope, rule 13),
grading colours, scroll sync, clicking a box to answer (click only
selects/highlights), Recent-sessions data. Add only dependencies Phase 3
genuinely needs (likely a YAML parser), exact-pinned, each justified.

Read the full spec first, especially section 4A, 7, 9, 10, 13, 16, 20, 21
and 22 (rules 2-6, 12-14, 16-19, 21). Where the spec disagrees with an
installed package, the package wins; record every conflict in 4A BEFORE
building on it (rule 19). Pi Durable 1.5.2 is experimental: read its real
Task, Harness and Document types before designing.

DESIGN DECISIONS (challenge only with measurements):
- HYBRID ANALYSIS. The owner's papers are mixed: some PDFs have selectable
  text, some are scans, and one PDF may mix both. Decide per PAGE by a
  deterministic text-layer check. Digital pages: use the PDF's own text,
  font and position data for the transcript, bold/underline markers and box
  coordinates, because that is exact and free; a model is used only for
  structure the data cannot give. Scanned pages: send the page image to the
  vision model. Both paths must produce the same output shape. The probe
  decides the final routing rules.
- Vision transcribes and locates; it never interprets or grades (section 10).
- BOXES cover the sub-part's question text plus its own diagrams and its
  [marks] label, NOT the printed answer lines. A stimulus shared by several
  sub-parts is linked by stimulus id and is not inside any box unless it is
  specific to that sub-part (state this assumption in the report). Roman
  numerals group under their parent a/b/c box.
- CROSS-PAGE QUESTIONS: one question id, one box per page fragment, marks
  stored once on the question and never per fragment, so totals cannot
  double count. Stitching is a deterministic, idempotent, checkpointed step.
- Boxes use Phase 2's coordinate convention (top-left origin, PDF points at
  scale 1, page-relative). Model boxes arrive normalised 0-1 and are
  converted. The overlay is a separate instance-scoped layer inside the
  existing page wrapper, virtualization-safe (survives page release, zoom,
  resize), question viewer only.
- MODEL CALLS run in MAIN only. Keys never reach the renderer. Page images
  and full model output are never logged (sizes, counts, token usage,
  redacted summaries only). First settle whether pi-ai@1.5.2's model
  catalog accepts a user-supplied OpenAI-compatible base URL plus a key held
  in main. If not, main makes the HTTP calls inside the Task; show how
  replay is handled. Rule 17: a crash between a model reply and its commit
  may re-pay for at most that one page; report it, never claim exactly-once.
- ROLE RESOLUTION: effective model for a role = the subject's override if
  set, else the global assignment. Add a per-subject override control with a
  "Use global (default)" option. Configuration only; no default model.
  If discovery says the model has no image input, warn; if unknown, allow.
- ROLE PROMPT FILES: bundled default at resources/agents/vision.md plus an
  optional user copy at <userData>/agents/vision.md that takes priority
  (same shadowing as schemas), read fresh at every Task invocation. Record
  prompt hash, model id and render settings with each committed page so a
  mid-run edit is visible.
- SCHEMAS: zero hardcoded section names. Read the real headings from the
  papers in paper-pdfs/ (Biologi and Sejarah); the owner says both use
  "Bahagian A / B / C". If Sejarah differs, STOP and ask. heading_pattern
  accepts a string or a list (backward compatible), matched
  case-insensitively and tolerant of extra whitespace. Fill only the
  frontmatter Phase 3 reads in spm-science.md and spm-sejarah.md. Prove the
  interpreter with a made-up non-SPM schema ("Part I / Part II"). Invalid
  YAML = toast + log, analysis blocked, session state preserved (section 21).
- SESSION SCREEN (reuse the existing import dialog/screen): question slot,
  scheme slot, and per slot a Remove action that deletes only the session's
  copy (the owner's original file is never touched; verify byte-identical).
  Removal is immediate with no confirm dialog (consistent with section 7),
  but the control says beforehand that analysis will need re-running.
  Close any viewer holding that file BEFORE unlinking (same EBUSY hazard as
  Phase 2). The screen also holds the Analyze section: page counts, how many
  pages are digital vs scanned, estimated model calls and tokens (cost only
  if the endpoint reports pricing; never invent one), a Start button, a
  progress line (pages done/total), a Stop button that keeps committed
  pages and stays resumable, and a re-run that creates a NEW analysis
  without overwriting the old one. Analysis is NEVER automatic. With no
  provider, no vision model, a missing PDF or an invalid schema, Analyze is
  disabled with the reason shown, while import and remove still work.
- EXPLORER ICON: a page icon on every session row opens the session screen.
  Red = not analyzed (also incomplete or stale); grey = analysis complete
  and current. Add a distinct in-progress state. Never colour alone: also a
  tooltip and accessible label, in English and Bahasa Melayu through the
  shared language module. Analysis is tied to the sha256 of both PDFs;
  removing or replacing either makes it stale (icon red, overlay hidden, old
  data kept until a new analysis commits or the session is deleted). Report
  these as assumptions.

WORK IN THIS ORDER, STOPPING AT EACH GATE TO REPORT:

0. PRE-FLIGHT. Clean working tree. Confirm the master spec contains: the
   definition of "released" (leaving the prefetch zone plus hysteresis); the
   Phase 2 memory results as measurements only (500 MiB target dropped by
   owner) with cleaned and real-use numbers side by side incl. the 646.6 MiB
   pass-10 spike; separate GPU and software frame-time results with software
   p95 open; and the app-language contract (key, values, fallback, separate
   from BM/DLP medium) implemented as ONE shared module with the viewer
   strings using it. Confirm docs/phase2-viewer-measurements.md has the
   cleaned 10-pass table, GPU run and leak test restored and the
   unfinished throttling note fixed. Remove "pairing heuristic" from
   architecture.md. Document the per-subject-override-else-global rule in
   model-providers.md. Unify localStorage key names in one module. Fix
   anything missing and report.

1. PROBE (go/no-go, throwaway script, no Harness yet). Use the model I
   configured for the vision role on real pages from paper-pdfs/: a digital
   scheme page with bold/underlined terms, a SCANNED scheme page if one
   exists, a question page with sub-parts and marks, and a page with a
   diagram. If no real scanned page exists, simulate one by rasterising a
   digital page and say plainly that it is a simulation. Test the vision
   path at TWO render resolutions. Test the digital path from the PDF's own
   data. Report, with raw output attached and no summarising away
   failures: (a) fraction of real bold/underlined terms caught or invented,
   per path; (b) question numbers, [marks], headings verbatim?; (c) diagrams
   as <figure> placeholders; (d) annotated PNGs with boxes drawn, saved to
   a gitignored local folder so I can look; (e) tokens, latency, cost per
   page and projected cost of a 40-page paper. If markers or boxes are
   unusable on either path, STOP and give options. Never commit real papers.

2. SPIKE + CONTRACT. Show me before continuing: Pi Durable facts for this
   phase (every Document declares scope, history, fork, checkpointWhen
   explicitly, with the reason, section 4A.4); one checkpointed Task unit
   PER PAGE so a crash never re-pays for finished pages; the model-call
   path decision; how page data reaches main (measure; do not weaken the
   sandbox or add native modules without numbers) and the render
   resolution, memory-bounded for a budget laptop; IPC channels and payload
   types in src/shared; schema parser interface; ONE config module (render
   resolution, pages per call, concurrency, timeout, retry cap, backoff,
   low-confidence threshold, image size cap, each justified);
   structured-output validation (malformed model JSON rejected and retried
   up to the cap, then settles as a page error, never guessed); the error
   taxonomy (401/429/5xx, timeout, malformed output, low confidence, missing
   provider/model), each = toast AND log line; analysis status states and
   how staleness is detected.

3. BUILD. Schema parser; role prompt loading; one Harness per session over
   the session's SQLite file; page analysis producing per page: transcript
   (Markdown with <b>/<u>), question blocks with boxes, question numbers,
   marks, section tag (verbatim heading or "unspecified"), stimulus
   references, figure placeholders. Scheme is transcribed and stored keyed
   by question number. Documents are never mutated after commit. Close the
   Harness on session switch AND before session/subject deletion (SQLite
   handle = same EBUSY hazard); guard against opening one session twice
   (section 4A.7). Every Task transition goes to agent-log.jsonl.
   Pairing verification (Phase 2 left it "unknown"): after both PDFs are
   analysed compare question numbers and mark totals, set the manifest
   pairing field, raise a non-blocking notification on mismatch, and check
   detected marks against any total the paper prints.

4. UI. Session screen, explorer icon, and overlay (subtle boxes, section
   tag shown, click = select/highlight) exactly as specified above. The
   overlay must survive scroll, zoom, resize and page release/re-render
   without drift or leaked DOM. Re-run the Phase 2 scroll/leak harness with
   the overlay present and report it.

5. MEASURE (the gate). No adjectives without numbers.
   - On my real Biologi AND Sejarah papers with schemes: a table of EVERY
     detected sub-part (page, number, marks, section tag), counts found vs
     expected, mark totals per section vs printed totals.
   - Kill test: SIGKILL mid-analysis, reopen, confirm it resumes at the
     correct page and report model calls before vs after (finished pages
     must not be re-sent).
   - No-provider test; non-SPM schema test; Stop and resume test.
   - PDF removal test: viewer closes first, no EBUSY on this host (say
     plainly Windows is untested), analysis goes stale, icon turns red,
     original file byte-identical.
   - 20 open/close cycles: Harness handles, workers and heap return to
     baseline; deleting an analysed session still works.
   - Phase 1/2 suites still pass (30 unit, 22 smoke, 17 Phase 2 plus new).
   - A short manual checklist for me.

6. SPEC HOUSEKEEPING (spec first, rule 19): bump the version, changelog,
   new 4A subsections for every package/spec conflict, mark the Phase 3
   gate, update docs/architecture.md, docs/session-model.md, and a new
   docs/vision.md.

7. REPORT-ONLY (no install, no code): check the package registry and report
   whether `pi-listen` and any Judge-like grading primitive actually exist,
   with versions and exports (rule 18).

RULES: no default models; no role prompts or schema rules in TypeScript; no
magic numbers outside the config module; no weakening of security defaults;
every CSP change documented; commit at each gate. **Owner additions
(2026-11-23):** the shell follows the Learn Harness sidebar (sidebar with
`SESSIONS` and a reserved `PRACTICE` row, search over the session list, no
kind filter); Settings → Schemas is a **list of the schema `.md` files on disk
with an inline editor**, never a dropdown; and those `.md` files are
**human-readable English documents** — only the frontmatter keys code actually
reads may appear in them, and the prose must explain each key, the matching
rule and what the file does not decide. See decisions §31. If the spec is ambiguous,
list the ambiguity and your assumption instead of guessing silently. Known
items to report: shared-stimulus handling; in-progress icon; staleness
behaviour; cost estimate availability; where pages are rasterised;
question-to-scheme drift flagging; which YAML dependency.

DELIVERABLE: analyse my real Biologi and Sejarah papers, see every
mark-bearing sub-part boxed with the correct section tag, manage the PDFs
from the session screen, and kill the app mid-analysis and have it resume
without re-paying for finished pages. End with what is done, what you
assumed, and what you would change in the spec.
