# Desktop architecture — through Phase 4b

Phase 1 built the Electron shell, local explorer and provider configuration; Phase 2 added the PDF viewer; Phase 3 shipped Unified Vision analysis. The [master spec](../master-spec.md) is authoritative. See the [Phase 3 contract](phase3-contract.md) for interfaces and [foundation validation](foundation-validation.md) for Phase 1–2 reproduction and upgrade checks.

## Process boundary

- **Main** owns filesystem access, credentials, provider requests, SQLite, the PDF protocol and validated IPC handlers. The React **renderer** is sandboxed, context-isolated and has no Node or filesystem access. **Preload** exposes only the typed allowlist in [`src/shared/ipc.ts`](../src/shared/ipc.ts), not raw `ipcRenderer`. Failed operations return a structured result and surface a safe notification and log entry.
- Keep web security on; no Node integration, insecure content, arbitrary navigation or new windows. The production PDF.js allowances are local `question:` connections, `blob:` workers and `wasm-unsafe-eval` for WebAssembly, **not** general `unsafe-eval`. See spec §4A.9 for the exact boundary.
- Pi Durable loads through [`src/app/main/durable.ts`](../src/app/main/durable.ts), the sole lazy ESM runtime boundary for the Harness, SQLite, and typed document/task/registry helpers. Existing Vision kinds, addresses and phases are unchanged. ESM static imports worked in the spike, but CommonJS could not load the Chord `context` subpath. The SQLite adapter uses experimental `node:sqlite` (Node ≥ 22.19). The verified versions and recovery procedure are in [validation](foundation-validation.md#pi-durable-recovery).

## Local storage and sessions

```text
userData/
  providers.json                 provider metadata; no plaintext secrets
  settings.json                  global role routing
  deepgram-settings.json           explicitly selected STT profile only
  keys/deepgram-stt.bin           async safeStorage ciphertext; never returned
  keys/<providerId>.bin           safeStorage blobs
  schemas/*.md                    user schemas shadow bundled files by stem
  agents/{vision,formatter}.md    optional user overrides of bundled role prompts
  logs/main.log                   redacted JSONL
  subjects/<subjectId>/
    subject.json                  medium, schema, model selections and overrides
    sessions/<sessionId>/
      session.json                copied file metadata and pairing summary
      question.pdf
      scheme.pdf
      analysis-v5.sqlite          Unified Vision and committed answers, opened on demand
      session.sqlite              If present: historical hybrid evidence; never resumed by v5
      agent-log.jsonl             Phase 3 task lifecycle log
      session-log.jsonl           allowlisted voice/Formatter metadata only
```

One main process owns a `userData` directory. IDs are validated 32-character lowercase hex before path construction. JSON writes use a temporary file and rename. The OS picker keeps source paths in main and returns slot-bound selection tokens. On creation the store checks both explicit slots, extension, PDF signature, size (non-empty, at most 200 MiB) and that the selections are different files. It copies them to fixed names, then writes the session manifest with file sizes and SHA-256 hashes. Originals are never modified or removed. Session and subject deletion is immediate, with the consequence shown before the click; tear down viewers and the open Harness before removing local copies. Windows file locking is not yet verified.

Recovered idle work is presented as stopped/continuable without rewriting its durable running/stopping label. Main retries status reads if runner/admission revisions change, so a completed run cannot acquire a false Continue action from an older snapshot. Only explicit Continue schedules recovery of the same run.

The selected session releases its Harness and PDF readers on Close or switch before another session opens. The explorer can read stored status without keeping an idle SQLite handle; estimates count selected pages locally and cancel when the screen closes. The build stages PDF.js cMaps, standard fonts and WASM before bundling, so the first clean build includes them.

## Unified Vision analysis

Both slots use the same path. A separate renderer-side PDF.js reader rasterizes one selected page at a time; main loads the Vision prompt fresh, supplies context only from the immediately preceding committed page in the same slot and run, invokes the configured model, and validates and commits the result. No native/digital extraction path. Main joins the selected committed evidence by `unitId` into flat `GradableUnit`s. The question pane draws one normalized click region per current-run fragment; selecting a region selects the unit, not a separate answer or mark allocation. Replacing/removing a PDF or changing the range makes the run stale and hides its overlay without deleting its evidence.

Pairing comes from committed evidence, never filenames. Incomplete coverage (including an empty slot) is `unknown`; complete coverage is `suspicious` if any unit drifts and otherwise `paired`. The analysis manifest is authoritative, and `session.json` carries a summary mirror. See contract §§3, 10, 12 and 16.

## Providers, schemas and shell

Settings → Providers also exposes a dedicated write-only Deepgram input. Save clears it before IPC. Only explicit Test uses the fixed auth endpoint; opening the tab never makes a network request. Weak Linux basic_text storage is allowed with a warning; encryption unavailable is not a plaintext fallback. Phase 4b uses the selected profile and encrypted credential only in main. Bootstrap does not expose data or schema directory paths.

The explorer and PDF imports work with zero providers. The Settings gear opens Appearance,
Providers, Models and Schemas. The sidebar lists sessions directly (search filters them); it is
the only session navigation, because a second subject tree under the same list read as a
duplicate. App language is separate from the subject's BM/DLP medium.

The shell's visual reference is the Learn Harness sidebar: flat `#141414` surfaces, hairline
dividers, mono small-caps labels and a single raised row for the selection. The palette lives in
`src/app/renderer/ui/palette.ts` (mirrored by the `:root` custom properties in `styles.css`); the
default is greyscale, and the `Neutral`/`Sage`/`Clay` presets keep the geometry and change the hue.

Providers and models have no hardcoded defaults. Main discovers OpenAI-compatible models via `/models` (15 s timeout, no redirects); manual IDs can be configured without discovery. Treat missing metadata as unknown and do not log raw provider bodies. Provider summaries expose `hasKey`, not stored secrets. A blank update (`apiKey: null`) keeps the existing key. Electron's async `safeStorage` is used; Linux `basic_text` is flagged as weak. Model and thinking settings are separate; runtime routing uses the **subject override → global assignment → unassigned** rule. **Use global** clears the override. For Vision, warn if discovery reports no image input; unknown capability is allowed. **Three roles only** (`vision`, `grader`, `formatter`): the `checker` role and the dual-model cross-checking architecture were removed at spec v4.18 (owner decision [`decisions.md`](handoff/decisions.md) §32), and a stale `checker` entry in an older `settings.json` or subject file is dropped on load rather than reported. See spec §20 for current routing and thinking details.

Schemas are Markdown with YAML frontmatter and a prose body. User files under `userData/schemas/` take precedence over bundled `resources/schemas/`. Phase 1 merely listed names; Phase 3 parses the analysis fields and matches heading patterns line by line, without hardcoded sections. Schema errors block Analyze, not local CRUD. For the implemented subset and re-tagging, see [contract §15](phase3-contract.md#15-markdown-prompts-and-schemas); for the future full rubric format, see [spec §16](../master-spec.md#16-grading-schemas--fully-modular).

### Schema files: read, edit, save

The Settings → Schemas tab is a file list, not a form. It lists every `*.md` directly inside the
two schema directories (never a subdirectory, never a non-`.md` file) and shows, per row, the file
name, the `display_name` from its frontmatter, and whether it is **bundled** or **yours**. `Show
text` / `Hide text` expands an inline editor over the raw file. It is the Learn Harness
prompt-segment pattern: one editor open at a time, `Save` enabled only when the draft differs from
the copy on disk, a quiet inline confirmation next to the action, no file paths in the status.

- `schema:list` returns `SchemaRef[]` (**read from disk, not from the bootstrap snapshot**, so a save
  shows up immediately). `schema:read` returns the file's exact text. `schema:write` creates or
  replaces. `schema:delete` removes.
- **Bundled files are never written.** Saving a bundled schema writes your copy to
  `userData/schemas/<stem>.md`, which then shadows the bundled file of the same stem; the row
  flips to *yours* and `Delete` becomes available, which returns the bundled file.
- An id is a file stem, validated against `^[a-z0-9][a-z0-9._-]*$i` on read, write and delete, so a
  request can never walk out of the schema directory. Files are capped at 512 KiB.
- Writes use a temporary file and rename. Main loads the active schema at analysis admission
  (Start/Continue/Retry). Reads of committed pages and units re-tag from stored headings against
  the current valid schema, without rewriting evidence or calling Vision. If loading fails,
  existing evidence remains readable with its stored tags.

The five bundled schemas (`spm-science`, `spm-sejarah`, `stpm-science`, `a-level-science`,
`generic-keyword`) are written to be read and edited by a person: an English title, the frontmatter,
then prose that explains the fields, how heading matching works, what is parked, and what the file
deliberately does not decide.

**Two states in the header.** *Active* keys are read by the parser today — `schema_id`,
`display_name`, `sections[].id`, `sections[].heading_pattern`, optional `sections[].length_limit` and `language` (medium mappings, thresholds, literal exemptions). Invalid policy or YAML blocks editor Save before replacing a good copy. *Parked* keys are the grading rules
the spec puts in this file (per-section `matching`,
`matching_policy`, `diagram_policy`, `judge`, `regions`, `levels`, `mediums`) written with a `#` in
front: authored, carried by nothing, applied by nothing, uncommented in the commit that adds its
reader. They are never deleted, and no UI may claim a parked rule is in force.

`generic-keyword` declares `sections: []` on purpose: with no headings, every page is tagged
`unspecified` — the honest tag, not a failure.

## Voice answers (4b main-process boundary)

- Voice invocations require the app's trusted top-level frame and a live session. Capture and draft IDs are tied to that frame and the current non-stale question/run. Both continuation fragments use the same answer address. Preload exposes named invokes and transcript/state listeners; there is no mic capture UI or media permission in 4b.
- [Deepgram streaming](../src/app/main/voice/deepgram-stream.ts) uses pinned Electron's native WebSocket, the fixed TLS listen endpoint, and header authentication. Main accepts mono linear16 PCM at 16 kHz (~100 ms nominal; 32 KiB absolute per-chunk ceiling and one second of queued audio), caps the hold at 120 seconds, and bounds connect and final drain at 10 and 3 seconds. A clean CloseStream drain with final evidence is required; interim words are never promoted. Node's built-in Undici diagnostic events supply the missing handshake status and a scoped socket shutdown fallback; no request headers or provider bodies are read by that tap.
- [AnswerService](../src/app/main/voice/answer-service.ts) stores answers in session-scoped Durable Documents in the existing SQLite file. Send commits the original transcript and spoken evidence, optional normalized wording, and exact edited wording together. A submission receipt and expected revision make resends safe. Audio and unsent text never go to disk. Schema and medium changes invalidate an old review but do not invalidate previously saved wording. Numeric hints only use explicit schema word limits; count Unicode word-like segments independent of UI locale.
- Normalize is a separate, optional Durable Formatter Task. Its checkpoint holds identity only; it resolves the configured role and reads fresh Markdown instructions (user copy shadows bundled). Scheduler admission is refused while Vision needs Continue. Reopening in the foreground reports and clears stale operation markers without starting any task; background status reads leave markers alone. A stale Formatter checkpoint cannot call a provider even if later scheduled.
- Close, Switch and Delete share the departure barrier: invalidate capture, close its WebSocket, abort and drain the Formatter and wait for admitted writes, then close SQLite and drain the log. Delete cannot unlink until the barrier succeeds. Existing PDF.js reader teardown is unchanged. Renderer exit and app quit use the same main-process barrier.

## PDF viewer

Main streams `question://id-<subjectId>/<sessionId>?slot=question|scheme` with HTTP Range. The renderer supplies no file path, and whole PDFs do not cross IPC. The viewer uses PDF.js core (`pdfjs-dist@6.5.438`) and a local worker, cMaps, standard fonts and WASM. The question viewer mounts when the paper is open; the scheme viewer mounts lazily, has its own worker and canvases, and scrolls independently. Its width is persisted. Switching or closing a session tears down each document, loading task, render jobs, observers and canvases. Errors use safe logs and toasts.

[`pdf-viewer-config.ts`](../src/app/renderer/pdf-viewer-config.ts) is the source for tunables, including a 700 px prefetch margin, 180 px release hysteresis, eight live canvases, 32 million aggregate canvas pixels, two concurrent renders and 75–200% zoom. A page is **released** only after it leaves prefetch plus hysteresis, not when it exits the viewport. The page stack fills and centers within its pane. Zoom snaps the page and overlay geometry together at the current reading position; bounded, already-painted canvases scale immediately and are replaced when sharper renders finish. Viewer margin is a separate preference (0–300 px, default 48 px). See the [viewer baseline](foundation-validation.md#pdf-viewer-regression-baseline) for measurements and open limitations.
