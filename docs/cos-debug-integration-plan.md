# Settings → Debug consolidation

**Status:** Owner authorized implementation on 2026-12-07 (v5.87); verification results appended below. Original plan audited against the v5.86 working tree (v5.84+). This revision supersedes the original CoS integration proposal. The filename is retained for existing references.

## 1. Scope

One renderer-only implementation pass: one new UI file, `src/app/renderer/ui/DebugSettings.tsx`, plus targeted edits to existing renderer files and affected offline tests/scripts. Zero main, preload, shared IPC, provider, durable-store or dependency changes. No live calls. Do not begin runtime edits until the owner separately authorizes implementation.

CoS is excluded from YapExam. Its local MCP/Chrome bridge and localhost control-api operate browser chat sessions with workspace tool permissions, not an authorized inference-only API. Do not add a CoS panel, controller, adapter, connection, role routing or IPC; do not drive browser chats from the application. Keep fixture/validator experiments under `scripts/` (see [fixture seam](../scripts/cos-fixture-diagnostic.md)); real whole-paper testing stays in `scripts/paper-corpus-e2e.mjs` with the existing approved provider routes and separate live authorization. None of those workflows is part of this implementation.

## 2. UI and storage

`App.tsx` currently declares SettingsTab and a vertical navigation array ordered General, Appearance, Models, Providers, Agents, Schemas. Append Debug last; preserve existing initial-tab selection, guarded schema departure, focus restoration, animation and modal inertness. No explorer navigation item or master debug switch.

| Control (English copy) | Storage key | Default |
| --- | --- | --- |
| Show marking-scheme debug | `yapexam-debug-mode` (existing) | false |
| Animation speed | `yapexam-animation-speed` (existing) | 100 |
| Suppress toast notifications | `yapexam-suppress-notifications` (new) | false |
| Show PDF rendering metrics | `yapexam-pdf-metrics` (new) | false |

Use only these exact YapExam keys via the existing guarded storage helpers; no `spm.*` / `spm-*` reads, fallback, migration or writes. Boolean values use literal strings true/false (missing or invalid → false); speed uses the existing 10–100 options in 10-point steps and resolver (missing or invalid → 100). Keep existing saved debug and speed values without migration. Controls are independent, reactive across the mounted app, immediate and persistent. Blocked storage must not crash the app; in-memory changes still work.

BUG-012: one heading, the four short control labels, one button **Reset debug settings**. EN/MS for new labels and accessible names via `i18n.ts`; use existing panel/field styling. Only a short contextual hint where essential, e.g. “Hides pop-ups only” (toast-only warnings are also hidden), and normal speed option label. No introductory or explanatory paragraphs, status counters, debug master switch, or CoS copy in UI.

## 3. Exact implementation edits after implementation authorization

- `ui/App.tsx`: add Debug to type and nav and render DebugSettings. Own/subscribe to local preference state above Shell and the Settings modal so mute changes affect the existing notification hook without remounting the shell; share the metrics preference reactively with both mounted PDF viewers. Keep existing AnswerPreferences context for the marking debug flag and shortcut (one source of truth); no duplicate state.
- `ui/DebugSettings.tsx`: move marking toggle and existing speed select here; add mute/metrics toggles and reset. Stable selectors `data-testid="debug-marking-scheme"`, `animation-speed` (retain), `debug-suppress-notifications`, `debug-pdf-metrics`, `debug-reset`. Wire through existing state/setters and storage; use normal UI controls.
- `ui/GeneralSettings.tsx`: remove the entire Debug heading, animation control/help and unused animation/language imports/state; no empty subsection. Keep PDF cache/preload and page timeout.
- `ui/AnswerPreferences.tsx`: remove only the debug checkbox/help from Appearance's AnswerPreferenceControls; keep hold-to-talk and existing preference/context. Keep `AnswerPanel.tsx` and MarkingSchemeDebug semantics: only the existing selected paper-unit disclosure, never a model request.
- `storage.ts`, `i18n.ts`: add exactly the two keys and concise labels; share simple renderer preference state through existing modules rather than adding a second UI file or new infrastructure. Reuse `animation-speed.ts` unchanged if possible. No change to motion calculation, reduced motion, scheduler, speech or timeouts.
- `ui/hooks.ts`: suppress at the visual notification queue boundary, not IPC or main. When mute turns on, clear/dismiss pending visible entries; while muted discard incoming entries from presentation (do not queue them for later). Use current mute state at event admission and at rendering so neither a state-update race nor an old dedup entry can reappear; when unmuting begin with an empty presentation queue and allow genuinely new events with normal 5-second dedup/five-visible cap. Keep subscription, underlying fault state, safe logs, existing inline blockers, confirmations and normal actions unchanged. No muted status/count or history UI.
- `ui/PdfViewer.tsx`: gate only the `.pdf-debug-metrics` toolbar span for question and scheme. Preserve onMetrics callback, metrics state and controller CustomEvent emission; no change to rendering, cancellation, prefetch, sampling or canvas limits.
- Reset isolation: Debug reset sets only the four keys/values above, via their normal setters (immediate, persisted); no global clear, appearance reset, shortcut reset, theme/preset, overlay/page-map, margin/filter, preload/cache, timeout, language, subject, answer, or grade changes. Existing Appearance overlay/per-state, page-map and shortcut reset controls continue changing only their own preferences. No new global Appearance reset.

### Toast-only caveat (verified source audit)

`App.tsx` currently renders Toasts independently from departure/other modal dialogs; `hooks.ts` has a visible-entry queue with a fixed dedup window. Hiding the stack alone would replay old entries. The main notification/log pathway stays unchanged. Current warning paths that have no equivalent persistent inline warning include the background PDF cache save/restore warning (`ipc-handlers.ts` cache callback; original PDFs remain available) and ChatGPT disconnect's remote-revocation-unconfirmed warning (successful local disconnect; the Settings handler only renders an inline error for failed results). Muting intentionally hides those visual notices as well; underlying safe warning logs remain. Some existing voice toast actions are also hidden while muted. Do not add replacement UI or alter provider/voice behavior; normal inline errors, blocked states and confirmation dialogs must remain visible. This is a presentation exception to spec §§19/22, not permission to swallow errors.

### Practice isolation (verified source audit)

`Practice.tsx` owns independent `revealed` state (false initially, reset on selected card change). Only `revealed && <PracticeRubric ...>` renders the rubric, triggered by the explicit Reveal scheme control. It does not consume debugMode or MarkingSchemeDebug. Keep it that way; no runtime Practice edits expected. Do not expose rubric, criteria text or answer hints in card listings/DOM when marking debug is on. Existing explicit reveal/hide and card switching behavior stays intact.

## 4. Probe and test audit

| Existing file | Observed dependency / required edit |
| --- | --- |
| `scripts/measure-viewer.mjs` | Samples DOM canvases/pixels and consumes `pdf-viewer-metrics` events; does not read toolbar text. No selector change. Verify events and measurements with toolbar OFF. |
| `scripts/pdf-viewer-offline.mjs` | Samples canvas DOM and receives metrics events; no toolbar dependency. Update six-tab assertion to seven (line 164); add OFF/ON/OFF for both viewers and nonzero event sampling even when hidden. Keep canvas cap assertions (8/32M) and viewer lifecycle checks. |
| `scripts/smoke.mjs` | Lines 794–825 and 888–894 assume debug checkbox under `.answer-preferences` and implicitly open Appearance. Explicitly select Appearance for shortcut, Debug for new marking selector; close helper waits for Settings modal removal, not absence of Appearance content. Split default/persistence/reset assertions; keep current paper disclosure markup and voice checks. Add mute/reset coverage (below); restore defaults before existing toast-dependent checks. No toolbar metric dependency. |
| `scripts/paper-motion-offline.mjs` | Lines 104–123 wait for speed in General. Select Debug first; keep speed selector, 50%/10% duration, independent flag and exit-inertness assertions. |
| `scripts/phase4-voice-loop.mjs` | Lines 206–209 read debug checkbox from Appearance. Open Debug, assert OFF, switch to Appearance for binding; run via `phase4-offline.mjs`. |
| `scripts/yapexam-rebrand-offline.mjs` | Lines 145–186 assert obsolete five tabs, toggle debug in Appearance and check it after restart there. Update nav/debug selectors and use currently supported theme names (Sage/Reference are pre-existing stale expectations; make minimal fixture updates needed for test, no theme changes). Verify actual new preferences across relaunch and no old namespace keys; keep profile-isolation assertions. |
| `scripts/practice-offline.mjs` | Lines 133–138 currently prove no rubric before Reveal. Enable marking debug via UI before entering Practice, assert no rubric/answer-debug or unique fixture criterion text in card list/detail DOM; verify reveal/hide, then reselect or reopen and prove hidden again. Restore debug default. |

Also audit repository references for the old checkbox, old six/five-tab arrays and speed location before finishing. Fix affected test selectors rather than weaken existing assertions. Extend existing renderer preference/notification tests where practical; use existing scripts for UI checks, no additional UI source file. A test-only file is not a runtime feature; prefer existing suites.

## 5. Acceptance checklist (single pass)

1. Before editing runtime, amend master spec version and the pending references in §§11/19/20/22, architecture and doc map to the implemented contract; preserve historical changelog text. Review working-tree changes and avoid touching concurrent unrelated work.
2. Built Settings displays exactly General, Appearance, Models, Providers, Agents, Schemas, Debug in that order; Debug reachable from Home/session via normal gear; correct selected tab/panel, keyboard focus and close/departure guards; no duplicate controls in General/Appearance; unchanged shortcut and normal settings; EN/MS new labels concise.
3. Fresh isolated profile: debug=false, speed=100, mute=false, metrics=false. Existing profile with saved true/50 retains values when upgraded. Set true/10/true/true, switch tabs and reload/relaunch; all four persist and update current UI. Invalid/missing values default safely; blocked storage doesn't crash; no legacy namespace fallback or writes. Speed 50 and 10 produce 2x/10x durations, reduced-motion still wins; no effect on other toggles.
4. Mute test using existing offline safe fault fixture: with mute off a toast appears; mute clears it immediately; trigger another fault while muted, verify no toast or stale retry action, but existing safe log and applicable inline fault remain. Confirm a normal destructive/departure confirmation stays visible. Unmute: no prior toast replay even after dedup window; fresh same/different fault appears normally and duplicates still coalesce, dismiss works. Repeat via Debug Reset; no count/status added. No real credentials or live calls.
5. Metrics hidden by default in both panes; enable shows current live counts and disabling hides only toolbar. Capture a nonzero metrics event sample and rendered canvas in both states, exercise scroll/zoom/cancel and preserve canvas limits; no controller changes.
6. Reset isolation both directions: set nondefault debug values and nondefault appearance/shortcut values; use existing Appearance resets (overlay, page map, shortcut) and assert four debug values unchanged. Reapply nondefault appearance values; reset Debug and assert exact default debug values plus unchanged theme/presets, overlay/page-map, margin/filter, shortcut, language and general settings. Verify after reload; no storage.clear.
7. Paper marking debug off/on/off reveals only existing selected-unit disclosure, including empty/linked criteria and allowlisted markup; with it ON, Practice list and newly selected card hide criteria until explicit Reveal scheme, hide/reselect restores hidden state. No new model, provider or data mutations from debug settings.
8. Run `npm test`, `npm run typecheck`, `npm run build` then existing isolated offline `smoke.mjs`, `pdf-viewer-offline.mjs`, `measure-viewer.mjs`, `paper-motion-offline.mjs`, `phase4-offline.mjs`, `practice-offline.mjs`, `yapexam-rebrand-offline.mjs` using their documented profile/display requirements. Report actual results and pre-existing failures separately; no live whole-paper calls. Check git diff for zero main/preload/shared IPC changes introduced by this pass, one new runtime UI file and no unintended changes. If a probe cannot run, record why; do not claim pass.

**Approval boundary:** The original documentation-only approval is retained in commit b8450bb. The owner separately authorized implementation on 2026-12-07; the scope and offline-only constraints above remain in force.


## 6. Implementation and verification (2026-12-07, v5.87)

The authorized runtime pass is implemented. Debug is the seventh Settings tab, including while a paper is mounted (display-only departure exception). The four settings retain the two original keys and use exactly the two new renderer-local keys. Marking disclosure retains the existing AnswerPreferences context; animation retains the existing speed store. The two new boolean preferences are independently subscribed to by the visual consumers; the notification hook checks the current mute state at admission and rendering and invalidates its presentation queue by revision on either transition. Reset uses the four normal setters, including writing defaults when already selected. The PDF metrics condition changes only the toolbar span, not the viewer/controller event pipeline. No Practice runtime change, CoS panel, new dependency, main, preload, shared IPC or provider edits were introduced by this pass. The checkout was already dirty with unrelated changes; these were preserved. The single added runtime UI file is `src/app/renderer/ui/DebugSettings.tsx`.

Validation used Node 26.13.0, isolated disposable Electron profiles, a nested Xephyr/Metacity display and loopback-only Linux namespaces for desktop probes. No paid/provider inference or real microphone calls were made. Loopback services and fake devices were used where required.

| Check | Observed result |
| --- | --- |
| `npm test -- --maxWorkers=2` | PASS: 986 passed, 1 skipped; 81 files passed, 1 skipped. Includes focused independent boolean preference, default, synchronous revision and existing animation/dedup tests. |
| `npm run typecheck` | PASS. |
| `npm run build` | PASS. |
| `paper-motion-offline.mjs` | PASS: mounted session preserved, 50%/10% durations, reduced motion, modal inertness, independent marking flag, overlay geometry and no external network. |
| `practice-offline.mjs` | PASS 18/18: marking debug ON does not disclose criteria in list/detail; Reveal/Hide/reopen works; archived card and original isolation checks pass. |
| `yapexam-rebrand-offline.mjs` | PASS 35/35: seven tabs, default controls, reset isolation both directions, real relaunch persistence, language, independent profile and no legacy namespace writes. |
| `pdf-viewer-offline.mjs` | BLOCKED: original N9 question and scheme files are absent from the current checkout (ENOENT). No substitutions were made in default mode. |
| `pdf-viewer-offline.mjs --synthetic` | PASS: explicit generated 40-page scan + 40-page text fixture mode, original viewer assertions retained. Both toolbar spans OFF/ON/OFF with nonzero events and content in each phase, 8 live canvases / 8,071,917 peak pixels, zero stale paints, no network attempts. |
| `smoke.mjs` | Initial run 55/57: stale fixed 300px width assertion (current CSS 260px) and new DOM-object CDP poll; corrected test to compare restored original measured width and boolean polling. Rerun 81/82: new mute/admission/logging/dedup/no-replay/confirmation checks, defaults/persistence, linked/empty marking projection and F2 checks passed; stopped at Ctrl+Space recording while composer was focused, before remaining legacy and final smoke reset checks. Full Debug reset isolation independently passed in rebrand. No speech runtime edits made. |
| `phase4-offline.mjs` | 21/22; stopped before reaching the changed Settings steps at `assertFault`, expected E_ANSWER_SCHEMA, got undefined. Not a verified full pass; fault expectation is outside this renderer change and was not investigated further. |
| `measure-viewer.mjs` | Complete 40-page digital report with toolbar default OFF: first page 289 ms, p95 23.5 ms, 8 canvases, 2,590,918 pixels, 96 rendered pages, 2 total cancellations (0 jump/fling), zero stale paints or page errors. All 20 reopen/close cycles released viewers/pages/canvases; worker targets 1 → 0, RSS pass 1 247.1 MiB → pass 3 253.1 MiB. Process remained alive after report and disposable profile cleanup (existing harness timeout timers); terminated the scoped probe, exit 137. Not a clean process-exit pass. |

Remaining verification limits: real N9 regression awaits its local PDFs; legacy Ctrl+Space and Phase 4 schema-fault checks remain unresolved (not established as pre-existing by an independent baseline run); no claim of clean measurement process exit. Exact upgrade from a legacy saved true/50 profile and blocked browser storage were not exercised in desktop probes; retained keys/resolver and guarded writes were checked in source and focused tests. Synthetic viewer probe exercised scroll/zoom and nonzero event sampling; no deterministic separate positive cancellation assertion for each toolbar state. No live or external acceptance was authorized or performed.
