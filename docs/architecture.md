# Desktop architecture — completed base version

The base application provides a local Electron workspace, provider configuration, dual PDF viewers, Unified Vision analysis, answer capture and saved-answer grading. The owner declared the base complete on 2026-12-04; further changes are independently scoped. The [master spec](../master-spec.md) is authoritative. See the [Phase 3 contract](phase3.md#phase-3-runtime-contract) for interfaces and [Phase 1 recovery](phase1.md#pi-durable-recovery) and [Phase 2 viewer validation](phase2.md#pdf-viewer-regression-baseline) for reproduction and upgrade checks.

## Adaptive visual grading (spec 6.6)

The [visual grading plan v3](model-selection-and-visual-grading-plan_3.md) supersedes earlier descriptions of grading diagrams and handwriting recognition. All new analysis fragments explicitly classify visual evidence, and scheme fragments retain source rectangles. A schema can force the Vision role; otherwise the active fragment flags and image-answer type determine routing. Both routes use the same Grader prompt and v3 validator. Visual grading requires clean source crops from both PDFs, and handwriting saves the revision-bound composited PNG instead of a transcription. Practice snapshots preserve necessary source crops independently of their original session. Legacy records without explicit classification need reanalysis. The workspace version remains v3; no migration or provider fallback is introduced.

## Process boundary

- **Main** owns filesystem access, credentials, provider requests, SQLite, the PDF protocol and validated IPC handlers. The React **renderer** is sandboxed, context-isolated and has no Node or filesystem access. **Preload** exposes only the typed allowlist in [`src/shared/ipc.ts`](../src/shared/ipc.ts), not raw `ipcRenderer`. Failed operations return a structured result and surface a safe notification and log entry.
- Keep web security on; no Node integration, insecure content, arbitrary navigation or new windows. The production PDF.js allowances are local `question:` connections, `blob:` workers and `wasm-unsafe-eval` for WebAssembly, **not** general `unsafe-eval`. See spec §4A.9 for the exact boundary.
- Pi Durable loads through [`src/app/main/durable.ts`](../src/app/main/durable.ts), the sole lazy ESM runtime boundary for the Harness, SQLite, and typed document/task/registry helpers. Existing Vision kinds, addresses and phases are unchanged. ESM static imports worked in the spike, but CommonJS could not load the Chord `context` subpath. The SQLite adapter uses experimental `node:sqlite` (Node ≥ 22.19). The verified versions and recovery procedure are in [validation](phase1.md#pi-durable-recovery).

## Local storage and sessions

The Markdown marking-scheme redesign establishes a fresh versioned `yapexam-v3` profile under Electron's platform `appData` directory for both
`userData` and `sessionData`. Main selects the profile before the single-instance
lock and before ready; an explicit `--user-data-dir` takes precedence. The
former `spm-harness`, `yapexam` and `yapexam-v2` profiles are not migrated, read or removed.
Before setting either Electron path, main verifies a workspace-version marker
or creates one in an empty directory. An explicitly selected older or
unversioned nonempty profile is rejected without writing to it. Renderer preference
keys use the `yapexam-` prefix. Runtime data remains outside the source checkout.

```text
userData/
  providers.json                 provider metadata; no plaintext secrets
  settings.json                  global role routing
  deepgram-settings.json           explicitly selected STT profile only
  keys/deepgram-stt.bin           async safeStorage ciphertext; never returned
  keys/<providerId>.bin           safeStorage blobs
  schemas/*.md                    user schemas shadow bundled files by stem
  agents/{vision,grader,formatter}.md  optional user overrides of bundled role prompts
  logs/main.log                   redacted JSONL
  practice/practice.sqlite        independent saved cards, bounded PNG blobs and review receipts
  subjects/<subjectId>/
    subject.json                  schema, model selections and overrides
    sessions/<sessionId>/
      session.json                copied file metadata and pairing summary
      question.pdf
      scheme.pdf
      analysis-v5.sqlite          Unified Vision and committed answers, opened on demand
      session.sqlite              If present: historical hybrid evidence; never resumed by v5
      agent-log.jsonl             Phase 3 task lifecycle log
      session-log.jsonl           allowlisted voice/Formatter metadata only
```

One main process owns a `userData` directory. IDs are validated 32-character lowercase hex before path construction. JSON writes use a temporary file and rename. The OS picker keeps source paths in main and returns slot-bound selection tokens. On creation the store checks both explicit slots, extension, PDF signature, size (non-empty, at most 200 MiB) and that the selections are different files. It copies them to fixed names, then writes the session manifest with file sizes and SHA-256 hashes. Originals are never modified or removed. Session deletion is immediate, with the consequence shown before the click; tear down viewers and the open Harness before removing local copies. Subject deletion is immediate only if there are no saved practice cards. Otherwise the explicit Keep in Practice / Delete practice cards too / Cancel choice is checked against the current count; main journals the decision and reconciles it after interruption. Windows file locking is not yet verified.

Recovered idle work is presented as stopped/continuable without rewriting its durable running/stopping label. Main retries status reads if runner/admission revisions change, so a completed run cannot acquire a false Continue action from an older snapshot. Only explicit Continue schedules recovery of the same run.

The selected session releases its Harness and PDF readers on Close or switch before another session opens. Active analysis requires a stay/stop-and-leave confirmation before departure; closing feedback is displayed while the existing barriers settle. The explorer can read stored status without keeping an idle SQLite handle; estimates count selected pages locally and cancel when the screen closes. The build stages PDF.js cMaps, standard fonts and WASM before bundling, so the first clean build includes them.

## Independent Practice review (v5.79)

[PracticeStore](../src/app/main/practice-store.ts) owns a separate versioned SQLite database under `practice/`. A card retains its originating subject UUID and a nullable live subject link; the exact paper hash and committed printed occurrence identify the saved question, independent of the session or analysis run. Capture pins the foreground paper and its committed evidence through the store transaction, validates question and shared-stimulus chains, and uses the existing bitmap broker to copy bounded, original-theme visual regions. Canonical content and visual digests distinguish potentially material updates; only an explicit revision-checked update can replace an existing snapshot. Asset bytes, card metadata, and review updates are transactional. The source PDF is not needed for subsequent review.

Practice review has a separate address, draft, latest assessment, lifetime count and comparable best score. The local Known / Try again controls never call a provider. Explicit voice capture reuses the bounded Deepgram transport and microphone lease; formatting and grading use the existing configured roles with the saved policy digest and current subject routing. Grading is admitted via a bounded, persistent attempt receipt before dispatch; interrupted admissions are not replayed. The original exam answer and grade documents are never changed. Missing, ambiguous or manually unmapped evidence blocks AI grading. See the [Practice plan](practice-plan.md) for conservative capture boundaries and verification status.

Practice maximum-mark labels use one display-only resolver across cards and details. Explicit unknown or conflicted marks remain unknown; absent marks may fall back to consistent valid scheme or question maxima. Clearing a session grade never mutates an existing Practice snapshot.

## Unified Vision analysis

Spec v5.47 adds a local path for proven opaque-white initial full-page renders. The renderer scans all RGBA pixels before encoding; main commits a byte-free local blank, carries adjacent context and preserves attempt history. Only proven local blank chains are transparent to content adjacency; no model call, prompt hash or pace sample is created. The normal image path stays PNG; a main-only isolated WebP trial uses 1600 px at quality 0.90, with strict MIME/header/digest checks and one 1024 px fallback only for valid over-cap images. No lookahead; pre-scan calls remain upper bounds. See the [optimization plan](../rasterizer-upload-plan.md).

The v5.46 two-lane contract admits one unsettled page per slot under one run and one shared Harness/SQLite writer. A bridge-wide FIFO permits one analysis raster through submit acknowledgement, so the two Vision requests can overlap. Each lane awaits its own durable page before advancing. Progress read/persist/publish is serialized; final pairing follows both lanes. Ordinary Stop drains both lanes; confirmed departure cancels in-flight Vision requests, retry delays and bitmap waits before closing the Harness and PDF readers. Interrupted attempts retain their accounting separately, without turning a pending page into a terminal failure. Continue reserves recovered tasks before scheduling. A main-owned failed-page batch admits only current failed targets, preserves the run and prior successful page records, and can be interrupted with Stop or departure. Historical serial acceptance results remain historical.

Both slots use the same path. A separate renderer-side PDF.js reader rasterizes one selected page at a time; main loads the Vision prompt fresh, supplies ordinary sliding context from the immediately preceding committed page in the same slot and run, invokes the configured model, and validates and commits the result. Failed-page recovery additionally sends the selected physical neighbors as reference-only images (or proven blank labels); only the target result is validated and committed. For every question paper, main resolves standalone sibling labels against the current or adjacent family, and checks new numbers against the surrounding committed question pages. Gaps constrain ordering but never provide a missing parent. No native/digital extraction path. Main joins the selected committed evidence by `unitId` into flat `GradableUnit`s. The question pane draws one normalized click region per current-run fragment; selecting a region selects the unit, not a separate answer or mark allocation. Replacing/removing a PDF or changing the range makes the run stale and hides its overlay without deleting its evidence.

Pairing comes from committed evidence, never filenames. Incomplete coverage (including an empty slot) is `unknown`; complete coverage is `suspicious` if any unit drifts and otherwise `paired`. The analysis manifest is authoritative, and `session.json` carries a summary mirror. See contract §§3, 10, 12 and 16.

Spec v6.1 splits the Vision wire contracts: question extraction retains its existing identity, geometry, figures, instructions and allocations; scheme extraction returns only the minimal page envelope and verbatim Markdown fragments, with independent printed `parentTotals`. The host stitches positively connected fragments without crossing unknown gaps and records the source page and part index. Missing, oversized, open or unreadable evidence stays incomplete. The standalone resolver in [`marks.ts`](../src/app/main/analysis/marks.ts) reconciles explicit scheme and question maxima with complete required child sums. Disagreement is a local conflict, not a reason to reject the whole paper or silently select a cap. Whole-family footer observations remain aggregate metadata. A manually confirmed maximum can override a conflict without changing the original source pages. Retry failed pages and Continue retain the existing admission/closure rules; explicitly analyzing again starts a fresh run. See the [approved marking-scheme redesign](marking-scheme-redesign-plan.md).

Manual answer-scheme repair is opened from a question's actions menu. The scheme viewer keeps a continuous selection as normalized per-page rectangles; a separate PDF.js reader produces local previews of the selected pieces. Only explicit Read sends the ordered images in one Vision request, using the configured Vision role and its prompt. Main validates the foreground visit, run, source hashes, current unit, selected range and aggregate image budget. A reviewed, editable Markdown preview and nullable printed maximum are applied using a one-use token bound to the source and target evidence. A conflicting maximum requires explicit confirmation. The correction lives in a separate run/unit-scoped SQLite document, leaving the committed page evidence and pairing report intact. Both the unit reader and grader project this same active correction; a manual revision participates in grade identity. Restore removes the correction, and a previous grade can become current again only if its original grading inputs still match. Neither Apply nor Restore starts grading. See the [repair plan](manual-scheme-repair-plan.md).

The selected-question Clear grade action additionally records a durable clear generation for the run, unit and saved-answer revision. Earlier generations cannot become current again, even if an older scheme or grading input digest is restored. Clear is a guarded local mutation; it leaves the answer and ink untouched. Only an explicit subsequent grading action can grade the cleared answer again. The score disclosure is anchored by stable fragment and grade identities rather than transient DOM nodes; handwriting selection uses the same fragment identity.

## Providers, schemas and shell

Settings → Providers also exposes a dedicated write-only Deepgram input. Save clears it before IPC. Only explicit Test uses the fixed auth endpoint; opening the tab never makes a network request. Weak Linux basic_text storage is allowed with a warning; encryption unavailable is not a plaintext fallback. Phase 4b uses the selected profile and encrypted credential only in main. Bootstrap does not expose data or schema directory paths.

The explorer and PDF imports work with zero providers. The Settings gear opens a floating window with persistent vertical navigation in this order: General, Appearance, Models, Providers, Agents, Schemas, Debug. The [Debug consolidation](cos-debug-integration-plan.md) is entirely renderer-local. The sidebar has a distinct Home navigation row and searchable session tree. Its Subjects index (also reachable from Home) owns subject creation; deletion sits inside the subject settings disclosure.
Subject schema assignments persist on selection. The selected file's canonical answer language
is shown read-only and is the target for Normalize. The new-session name defaults to the
question filename without its extension and can be renamed without changing evidence identity.
App language is independent of answer language.

The main Providers list includes a click-open add menu for Providers or Custom Provider. The built-in picker uses plain provider names, availability and a search field, with one ChatGPT entry opening the existing account connection rather than the blocked separate Codex route. Custom endpoints expose only their own discovery and manually entered model IDs. The provider editors open in native modals; Deepgram is adjacent. ChatGPT Plan uses explicit sign-in, refresh, reconnect and disconnect actions, with concise data/allowance disclosure and no separate enable switch. Model assignment controls dispatch.
Model selection opens on a completed click and commits only on a separate activation. Required
connection and capability warnings remain visible. When no selectable model is available, Models explains the provider prerequisite and links directly to Providers; the subject Add model control is explicit. The Analysis sidebar keeps a compact optional
page-selection dialog and the verified estimate in the existing confirmation, not a permanent
scope/estimate panel; no automatic dispatch or widening of a saved selection.

The shell uses flat `#141414` surfaces, mono small-caps labels and a single raised row for the selection. The sidebar owns the temporary brand and Settings footer. Its vertical divider is retained; the stable collapse control sits just outside its right edge in the compact borderless draggable main header, moving left as the sidebar width animates. The entire navigation sidebar slides in on launch. The floating Settings dialog scales and slides in with a fading backdrop, reverses on approved close, and retains the modal barrier until its exit completes. Hidden sidebar controls are inert, and reduced motion disables the animations. Window actions remain on the right. The palette lives in
`src/app/renderer/ui/palette.ts` (mirrored by the `:root` custom properties in `styles.css`); the
default is greyscale, and the `Neutral`/`Sage`/`Clay` presets keep the geometry and change the hue.
The compact selector also supports named, locally saved custom theme presets.

Provider metadata distinguishes provider kinds (spec v5.57 §20). An absent kind in a version 1 profile reads as `api-compatible` without rewriting the file or keys on load. API saves write an explicit kind; the API store rejects non-API kinds rather than treating them as API endpoints. The separate main-owned `chatgpt-plan` service manages a single OAuth connection, encrypted credentials and an account-scoped model catalog, exposed through allowlisted summaries only. Formatter, Vision (including manual scheme repair) and Grader dispatch through the same fixed-origin Responses transport; existing API-compatible routes remain separate. The plan catalog does not document image capabilities; v5.83 admits diagram grading only for exact account-listed OpenAI Responses models with pinned Pi image metadata. Unknown and text-only models remain blocked. Plan credentials require protected OS storage, unlike legacy API credentials. See the [ChatGPT provider plan](chatgpt-plan-provider.md) for the contract and offline evidence; no real account or model entitlement is verified.

**Pi-native first slice (v5.67):** Main constructs the pinned factory inventory without resolving credentials or making requests. `pi-native-auth/` stores separate protected connection records, with stable IDs and atomic serialized mutation. All 43 factories remain in the audited backend inventory; the picker replaces the blocked Codex listing with the existing ChatGPT connection. Only an explicit OpenRouter API key is enabled for the native route, for text Formatter. Its account catalog is refreshed explicitly at a fixed HTTPS endpoint, admitted by exact intersection with pinned models, cached in memory for 15 minutes, and cleared on disconnect/restart. Native OAuth, other key/cloud modes and native Vision/repair/Grader fail closed. See the [provider auth implementation record](pi-provider-auth-plan.md#implementation-record--2026-12-06).

**Analysis admission:** A renewable Plan account can be connected even when its current access token is expired. Start, Continue and failed-page retry check the selected subject route and refuse a Plan token within its 60-second renewal window; checking does not call OAuth. Refresh models or reconnect in the normal app. For the bounded verification, [the offline preflight](../scripts/benchmark-plan-preflight.mjs) uses an isolated profile and network namespace, not a copied refresh flow.

**Benchmark evidence:** On a closed, single-run benchmark session use `node scripts/benchmark-metrics.mjs manifest.json` (sessionDir, runId, startedAt and finishedAt, including grading if applicable). The [extractor](../scripts/benchmark-metrics.mjs) replays active base/delta records in either SQLite address encoding without migrating the database. Page and attempt counts, the cursor-inclusive progress projection, logged retries, and independently witnessed HTTP calls are different measurements. An absent wire witness means unknown, never zero. Grading rows are per persisted input identity, not inferred from analysis pairing; diagnostics and grade summaries omit answer/scheme text. For the retained stopped SBP receipt use `--archive tmp/p0-p1-evidence`; that is log/guard/IPC evidence only.

Providers and models have no hardcoded defaults. Main discovers OpenAI-compatible models via `/models` (15 s timeout, no redirects); manual IDs can be configured without discovery. Treat missing metadata as unknown and do not log raw provider bodies. Provider summaries expose `hasKey`, not stored secrets. A blank update (`apiKey: null`) keeps the existing key. Electron's async `safeStorage` is used; Linux `basic_text` is flagged as weak. Model and thinking settings are separate; runtime routing uses the **subject override → global assignment → unassigned** rule. **Use global** clears the override. For Vision, warn if discovery reports no image input; unknown capability is allowed. **Three roles only** (`vision`, `grader`, `formatter`): the `checker` role and the dual-model cross-checking architecture were removed at spec v4.18 (owner decision [`phase3.md`](phase3.md#phase-3-owner-decisions) §32), and a stale `checker` entry in an older `settings.json` or subject file is dropped on load rather than reported. See spec §20 for current routing and thinking details.

Schemas are bounded Markdown files with a leading YAML block containing only one scalar
`language` tag, validated and canonicalized with Intl.Locale. The filename stem is the
identity; SHA-256 covers the exact source bytes. User files under `userData/schemas/` shadow
bundled files, even if invalid. The central loader rejects malformed or legacy headers;
missing/invalid selections block analysis or grading, while local dictation and saving work.

### Schema files: read, edit, save

Settings → Schemas lists files by filename. It offers one answer-language selector,
a Markdown notebook and a full-source editor for syntax repair or custom language tags.
The notebook uses CodeMirror 6 with inert source; no remote media or HTML rendering.
Language changes preserve the exact remaining bytes, including body, comments and delimiters.
One draft serves both modes; Cancel restores saved bytes and dirty navigation asks before
discarding. Save validates the whole file before atomically writing a user override.
Invalid files stay visible and repairable in source mode; deleting an override restores the
bundled file. Stems are validated and files are capped at 512 KiB.

The eight bundled guides are `spm-science-en`, `spm-science-ms`, `spm-sejarah`,
`stpm-science-en`, `stpm-science-ms`, `a-level-science`, `generic-keyword-en` and
`generic-keyword-ms`. STPM and A-Level guides are conservative starters, not corpus-verified.

A run pins the selected schema id, raw digest, language and exact Markdown body in its
manifest. Each Vision request uses that body as escaped, delimited reference data and
records the schema identity alongside role-prompt provenance. Continue, Retry, manual
scheme repair and new grading refuse changed schema context until explicit fresh analysis.
Previously committed pages and answers remain readable. Section keys are normalized
printed headings; observed continuation evidence is carried only within the existing
gap and extent safeguards. No schema-based retagging or automatic model calls.

Grader uses the same reference-data delimiter. It interprets the verbatim Markdown, question, saved answer and linked diagrams rather than compiled criteria, options or anchors. Contract 3 returns flat mark items with reasons, total and confidence, or `needs_review`. Host validation enforces shape, whole marks, exact arithmetic, child/unit caps, unique IDs and valid nullable scopes; an empty scope is invalid. Only a uniquely mapped literal `Mx = 0 if My = 0` dependency is checked independently. No exact-phrase/evidence-span checks, general rubric parser, separate deduction or rule arrays remain. Practice independently pins the schema and captures the same rubric and mark resolution; recapture is explicit and grading validates identities before dispatch and commit.

Settings → Agents reuses the schema notebook and full-source editor for the
three fixed role prompts, without schema controls or new-file creation.
`agent:list/read/write/restore` use the active prompt loader and fixed role IDs;
Save atomically writes a nonempty user copy (up to 512 KiB), and Restore default
removes it only after checking the bundled prompt. Cancel and navigation retain
the existing draft safeguards. Future tasks load the saved instructions through
the existing loader; editing never initiates model calls or changes committed
results.

## Answer loop (4b main boundary, 4c renderer, 4c.5 mic-optional UX)

- Voice invocations require the app's trusted top-level frame and a live session. Capture and draft IDs are tied to that frame and the current non-stale question/run. The renderer supplies a fresh capture ID before invoking Start, so it can cancel that exact attempt before socket ACK. Preload exposes the typed invokes and transcript/state listeners; it does not expose credentials or raw IPC.
- Electron's media permission check and request handlers both require the eligible lease owner, the focused app window, exact trusted top-level document, and audio only. Video, mixed media, subframes, other origins, and requests without an eligible capture are refused. No permission is persisted. The renderer opens the mic only after Start ACK and only if the hold is still active. A result that arrives after release is stopped before attaching an audio graph.
- [Renderer capture](../src/app/renderer/voice/capture.ts) stops tracks synchronously on release/cancel and drains a final worklet frame only for release. The bundled [AudioWorklet](../src/app/renderer/voice/pcm-worklet.ts) downmixes and resamples to 16 kHz mono signed little-endian PCM, in 100 ms frames plus any tail. A local silent output keeps the worklet scheduled; no microphone audio is played back.
- [Deepgram streaming](../src/app/main/voice/deepgram-stream.ts) uses pinned Electron's native WebSocket, the fixed TLS listen endpoint, and header authentication. Main accepts mono linear16 PCM at 16 kHz (~100 ms nominal; 32 KiB absolute per-chunk ceiling and one second of queued audio), caps the hold at 120 seconds, and bounds connect and final drain at 10 and 3 seconds. A clean CloseStream drain with final evidence is required. A covering empty final can clear a tentative hypothesis without dropping earlier finals; interim words are never promoted. Node's built-in Undici diagnostic events supply the missing handshake status and a scoped socket shutdown fallback; no request headers or provider bodies are read by that tap.
- [AnswerService](../src/app/main/voice/answer-service.ts) stores answers in session-scoped Durable Documents in the existing SQLite file. Explicit review with a null draft ID admits a typed-only draft without a capture or credential; main issues the draft ID and requires it for Normalize and Send. Typed-only records store empty transcript/segments and `unassessed` language with `typed_only` basis. Spoken drafts always use `spoken_final` evidence even after editing or Normalize. Both sources use the same atomic Send, submission receipt and expected revision. Audio and unsent text never go to disk. Schema identity or prose changes invalidate old review and format receipts but not saved wording. The single canonical target language drives tagged-word assessment (80% coverage, 5% mixing, 80% wrong language); no exemptions or numeric length hint. Recording, review and Send need no schema; absent or unavailable policy leaves language unassessed, while Normalize requires a valid target.
- Normalize is a separate, optional Durable Formatter Task. Its checkpoint holds identity only; it resolves the configured role and reads fresh Markdown instructions (user copy shadows bundled). Scheduler admission is refused while Vision needs Continue. Reopening in the foreground reports and clears stale operation markers without starting any task; background status reads leave markers alone. A stale Formatter checkpoint cannot call a provider even if later scheduled.
- The question overlay opens one [Answer Panel](../src/app/renderer/ui/AnswerPanel.tsx) per session/run/unit, not per fragment. The composer floats over the question viewer as a single rounded row with a question-specific placeholder, direct microphone and Normalize controls (Normalize only for a nonempty draft, outside recording), Send (also Ctrl/Cmd+Enter), and Close. The recording stop stays visible. Keyboard hold-to-talk still works. The live interim preview is separate from the editor and accompanied by a bounded rolling microphone-amplitude waveform derived from the existing PCM frames. The selected answered fragment has a top-right saved-answer disclosure populated only from the committed read or Send ACK; dropping an unsent draft on retake, unit change or panel close asks first. Main reuses the spoken assessment until the policy changes. The renderer does not re-review while typing and does not render a speech warning for typed-only wording. Spoken overrides do not survive edits, retakes or policy changes.
- The session sidebar keeps Analysis and Grading in separate tabs, defaults to Grading after completed analysis, and places the Agent log disclosure below both, collapsed by default. Recent activity, detailed inspection and export appear only when expanded; log reads pause while closed. Filter is also initially collapsed. Model-blocked analysis links to Settings → Models through the normal departure barrier; blocked grading links back to Analysis. PDF filenames wrap above their actions. Nonfatal analysis diagnostics and automatic log-read failures do not toast. Explicit grading controls read the existing session state; changing tabs makes no model call. The selected graded fragment exposes a separate top-left score button, which opens a bounded review pop-up using the current committed grade row. Review has no new IPC or provider calls; sending a revised answer invalidates the displayed grade and its details.
- Settings → Appearance exposes the hold shortcut; Settings → Debug owns the marking-scheme debug flag through the renderer [local preference store](../src/app/renderer/storage.ts), retaining `yapexam-debug-mode`. The [hold matcher](../src/app/renderer/voice/shortcut.ts) rejects reserved keys and guards printable typing in editable elements; releasing the primary key or a required modifier stops the take. Escape cancels, and there is no OS-global shortcut.
- With Debug mode enabled, the [marking-scheme disclosure](../src/app/renderer/ui/MarkingSchemeDebug.tsx) uses the selected `GradableUnit` already in the renderer. It requests no new analysis and does not affect grading. Criteria and metadata render as React text, with only balanced literal `<b>` and `<u>` spans promoted to formatting. The disclosure is absent by default.
- **4c.5 offline validation:** 468 tests across 42 files, typecheck and build passed; the built Electron smoke passed 58/58 with fake devices and loopback, including typed SQLite persistence, shortcut focus/reset, and debug OFF/ON. See [the gate report](phase4-progress.md#4c5-gate-report--offline-pass-awaiting-owner-review).
- Close, Switch and Delete stop local capture before the departure barrier. Main disables media eligibility, closes its WebSocket, aborts and drains the Formatter and waits for admitted writes, then closes SQLite and drains the log. Delete cannot unlink until that succeeds. Existing PDF.js reader teardown is unchanged. Renderer exit and app quit also use the main-process barrier.
- Existing top-right notifications group identical safe fault contexts in a fixed 5,000 ms window; each underlying voice fault still uses the safe logging path. EN/MS messages are keyed by stable code. Re-record only focuses the hold control; retry must match the active draft and request or submission; Settings actions navigate to Providers or Schemas and are disabled for stale contexts.
- Settings → Debug: renderer-local visual toast suppression and independent PDF toolbar metrics visibility, both default off. Suppressed toasts are discarded, not replayed; existing logs, inline faults, confirmation dialogs and PDF metrics events remain unchanged. No CoS integration, main/preload/IPC change or replacement notification UI.

### Phase 4d offline verification

The [offline runner](../scripts/phase4-offline.mjs) uses a disposable Electron entry, Chromium fake input, real SQLite and loopback-only speech/Formatter servers. A separate driver owns counters, signals and profile lifetime across SIGKILL. Commit and late-response probes exist only in scripts, not in the shipped IPC surface. Startup logs the app version, not the absolute profile path. On Linux Mint 22.3 x86_64 the gate passed four crash boundaries and three dual-viewer release cycles. The pinned WebSocket implementation can issue a second HTTP upgrade on a 401 during the *same* explicit start; that is not a background restart. No tests of live recognition, hardware microphones, Windows or macOS are implied.

## PDF viewer

Main streams `question://id-<subjectId>/<sessionId>?slot=question|scheme` with HTTP Range. The renderer supplies no file path, and whole PDFs do not cross IPC. The viewer uses PDF.js core (`pdfjs-dist@6.5.438`) and a local worker, cMaps, standard fonts and WASM. The question viewer mounts when the paper is open; the scheme viewer mounts lazily, has its own worker and canvases, and scrolls independently. Both right-side overlays share a persisted width; the active panel slides above the previous one and the paper stays full-width. The left navigation overlays the paper in session view. Default PDF zoom is 75%; reduced-motion preferences disable decorative transitions. Animation speed (Settings → Debug) independently persists a 10–100% visual playback speed under `yapexam-animation-speed`; slower scheme transitions retain the outgoing viewer until the animation finishes without changing removal/departure barriers. Switching or closing a session tears down each document, loading task, render jobs, observers and canvases. Errors use safe logs and toasts.

[`pdf-viewer-config.ts`](../src/app/renderer/pdf-viewer-config.ts) is the source for tunables, including a 700 px prefetch margin, 180 px release hysteresis, eight live canvases, 32 million aggregate canvas pixels, two concurrent renders and 75–200% zoom. A page is **released** only after it leaves prefetch plus hysteresis, not when it exits the viewport. The page stack fills and centers within its pane. Zoom snaps the page and overlay geometry together at the current reading position; bounded, already-painted canvases scale immediately and are replaced when sharper renders finish. Viewer margin is a separate preference (0–300 px, default 48 px). See the [viewer baseline](phase2.md#pdf-viewer-regression-baseline) for measurements and open limitations.

For BUG-009/010 (v5.59), PDF.js's source-image discard limit is disabled: a 321 dpi full-page scan exceeds the former 5 MP limit and would otherwise become a white canvas. The existing 32 MB worker image-resizing threshold, 8 MP per-canvas cap and 32 MP aggregate viewer canvas cap remain. The resizing threshold is not an absolute peak decoder-memory bound. Unpainted visible pages take priority over offscreen prefetch, with the same two-slot ceiling; the normal prefetch resumes after visible work settles. Opening and not-yet-rendered pages show localized loading feedback. This changes only the display viewer, not the analysis rasterizer.

The subject page shows sessions at full width by default. Its header gear reveals the schema assignment and read-only language; the sidebar subject gear and schema-error shortcut also reveal them. Collapsing the settings preserves unsaved edits on the same subject.


## Grading, review and troubleshooting

Grading is initiated explicitly against saved answer revisions. Main owns the
single structured grader call, validates the returned evidence against the
printed scheme and schema, and persists the result. Opening a session does
not dispatch grading. A clean stopped analysis can grade confirmed question/scheme evidence (or confirmed question plus reviewed scheme correction); unconfirmed questions and pending Vision work block dispatch. Continue skips committed grades, and an uncertain
dispatched attempt requires explicit Retry. See master spec §§13–14 and the
[grading evidence](phase5-plan.md).

The Grader applies semantic selection, caps, mandatory wording, alternatives and deductions before returning net awards. Main rejects an inconsistent or excessive total rather than clamping it. A missing/incomplete scheme or unresolved printed maximum blocks the affected unit before dispatch. A valid `needs_review` response commits no grade; its bounded reason is available in session review, never written to the agent log. A malformed or uncertain response is never automatically replayed. Grade rows save the effective denominator, source and per-item awarded marks with human-readable reasons. Manual repair retains original automatic pages and requires explicit regrading against the changed revision. The [redesign validation record](marking-scheme-redesign-validation.md) distinguishes offline evidence from live semantic accuracy.

The question overlay displays current saved marks and supports independent
border/fill colors with shared opacity controls and a single interactive preview.
Legacy divergent opacity values are preserved until the corresponding shared control is changed.
The selected question exposes separate grade
feedback and saved-answer disclosures; stale revisions do not present current
grades. The composer edits answers independently of review.

The Agent log uses a bounded, allowlisted main-process projection and a
session-scoped JSON export through a main-owned save dialog. The
[hardening evidence](phase8-plan.md) records witnessed process-crash recovery,
export/privacy checks and 40-page viewer teardown, with the actual measurement
limits. This is a record of tested behavior, not a new roadmap.
