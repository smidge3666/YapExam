# YapExam live testing bug log

Owner-reported issues collected during live testing. New reports are open until investigated and verified fixed.

## BUG-001 — Model picker selects on mouse release after opening

- Reported: 2026-12-04
- Category: UI/UX / input handling
- Status: Implemented (offline checks; owner live review pending)
- Area: Model selection dropdown
- Steps: Press and hold the mouse button on the model picker, move over a model, then release.
- Actual: The opening press and subsequent release act as one selection gesture. Releasing over a model selects it, so the user cannot freely release the mouse without committing that choice.
- Expected: Opening the picker and selecting a model should be two separate clicks. The opening click should finish without selecting an option; a subsequent deliberate click should select a model. The user should be able to dismiss the picker without changing the selection.
- Fix: Replace native model selects with a click-open picker and a separate option click. Real press-drag-release and deliberate selection were exercised in the built application.

## BUG-002 — Remove SPM-specific welcome subtext

- Reported: 2026-12-05
- Category: UI/UX / copy
- Status: Implemented (offline checks; owner live review pending)
- Area: Home / welcome screen
- [x] Remove the subtext “Practice SPM Paper 2 out loud. Pick a subject on the left.” YapExam should not present itself as SPM-only.
- [x] Keep Recent Sessions, Subjects and the rest of the home page unchanged.

## BUG-003 — Consolidate provider settings and simplify adding providers

- Reported: 2026-12-05
- Category: UI/UX / settings layout
- Status: Implemented (offline checks; owner live review pending)
- Area: Settings → Providers
- [x] Replace the `+` button's current add flow with a dropdown offering ChatGPT (subscription sign-in) and Custom Provider (API configuration).
- [x] Open Custom Provider in a separate modal/pop-up window instead of the persistent side-by-side Edit Provider panel. Include the provider name, existing configuration fields and Save; show saved providers in the provider selection list on subsequent visits.
- [x] Make editing an existing custom provider available through the same pop-up; remove the persistent Edit Provider panel.
- [x] Integrate ChatGPT Plan into the main Providers interface instead of a standalone panel. Remove Manage Usage and simplify the enable/disable UI to an on/off control; retain necessary sign-in, connection status and disconnect behavior.
- [x] Move Deepgram Speech-to-Text to the right of the main Providers panel, in the space vacated by Edit Provider, so voice configuration is clearly separate from language-model providers.
- Implementation guard: UI simplification must preserve secure credential handling and the existing provider capability, role assignment and connection safeguards. No live calls are implied by this request.

## BUG-004 — Simplify schema sections and explain settings terminology

- Reported: 2026-12-05
- Category: UI/UX / schema configuration
- Status: Implemented (offline checks; owner live review pending)
- Area: Settings → Schemas
- [x] Start new schemas with zero explicitly configured sections by default; allow a paper to work without explicit sections.
- [x] Provide controls for adding and removing sections directly in the settings UI.
- [x] Use one Section ID field as the heading identifier/pattern; remove the separate Section Heading Pattern control. A section exists to apply different rules to a part of a paper, not to duplicate identifiers.
- [x] Give each added section its own settings, including word-limit policy.
- [x] Review all schema-settings labels and technical terms; provide plain-language explanations of what they mean, what they change and when to use them (inline help, tooltips or concise examples as appropriate).
- [x] Update the schema documentation and relevant extraction/interpretation contracts when implementing the change.
- Implementation note: the current master spec §16 retains separate section IDs and whole-line heading patterns. Resolve the new matching semantics and compatibility with existing bundled/user schemas before implementation; do not silently discard existing section rules. The requested zero-section default is for new schemas, not deletion of configured sections.

## BUG-005 — Simplify appearance preview, presets and opacity controls

- Reported: 2026-12-05
- Category: UI/UX / appearance settings
- Status: Implemented (offline checks; owner live review pending)
- Area: Settings → Appearance
- [x] Replace the separate example question boxes for every mark/grade state with a single interactive preview and buttons to switch the displayed state.
- [x] Replace the individual preset buttons with a compact, scrollable preset selector.
- [x] Allow users to create and save their own presets and select them again later.
- [x] Retain per-state question-box colors where necessary, but consolidate repeated opacity controls into one shared opacity setting and repeated fill-opacity controls into one shared fill-opacity setting across all states.
- Implementation note: the current spec describes independent per-state opacity. Update the spec and resolve how existing preferences map to shared settings before changing behavior.

### Scope notes — 2026-12-05

- Settings → Agents: owner is satisfied with the current interface; keep the existing Markdown agent files and make no changes for this request.
- BUG-002–005 were originally owner-requested improvements rather than independently reproduced defects; implementation details and acceptance results are recorded below.

## BUG-006 — Simplify empty Subjects screen

- Reported: 2026-12-05 (continued live testing)
- Category: UI/UX / copy and decoration
- Status: Implemented (offline checks; owner live review pending)
- Area: Subjects, before any subject exists
- [x] Remove the hero subtext “Create your first subject to start grouping papers.”
- [x] Remove the decorative diamond/block symbol above the “No subjects” empty state (`▰`); retain the Create subject button and clear empty-state heading.
- Copy clarification: the owner also described the empty-state subtext as useful while discussing removal. Preserve the separate useful sentence “Each subject holds its own sessions, papers and schemes.” unless the owner confirms it should also go; the hero sentence is explicitly unwanted.

## BUG-007 — Generalize subject medium and save settings automatically

- Reported: 2026-12-05
- Category: UI/UX / subject settings
- Status: Implemented (offline checks; owner live review pending)
- Area: Subject → Subject settings
- [x] Remove SPM/DLP-specific wording, particularly the answer medium label “DLP (English)”. Use exam-agnostic language (e.g. English); do not remove English as a supported answer language.
- [x] Remove the “Save subject settings” button. Persist a changed answer medium or active schema immediately on selection without an additional save click.
- [x] Preserve other subject settings and show actual persistence errors; verify settings survive reopening and that rapid changes cannot save stale values.
- Implementation note: the current `DLP` identifier is used by existing schemas and stored settings. A display-label change is distinct from changing that identifier; resolve compatibility before any internal migration. Also review the SPM-specific subject-name placeholder (e.g. Biology (SPM)) as part of the exam-agnostic copy cleanup.

## BUG-008 — Prefill new session name from question paper filename

- Reported: 2026-12-05
- Category: UI/UX / session creation
- Status: Implemented (offline checks; owner live review pending)
- Area: Subjects → New session / Import paper pair
- [x] When a question paper PDF is selected, populate the actual editable Session name input with the question paper's filename (not merely a placeholder). The student should be able to choose the pair and immediately create a session without typing a name.
- [x] Allow the student to edit the proposed name before creation; support changing the session name later as requested.
- [x] Do not overwrite a deliberate custom name when selecting an answer scheme or changing the question PDF; refresh an untouched automatic name if the question PDF changes.
- Implementation detail to settle: whether to strip the `.pdf` extension from the suggested name (recommended for readability). The owner requested the filename as the default, not a derived exam-specific title.

## BUG-009 — Very slow / initially white question PDF in Negeri Sembilan Biology

- Reported: 2026-12-05
- Category: PDF viewer / performance
- Priority: High — owner requests this be fixed before further subject testing.
- Status: Fixed in v5.59; reproduced and verified offline on the actual N9 pair; owner hardware retest pending.
- Area: Session → Analysis, question paper viewer
- Reproduction candidate: import `paper-pdfs/SOALAN TRIAL BIOLOGI K2 N9 2026 ES.pdf` (approximately 16.2 MB) with its corresponding N9 answer scheme and open Analysis.
- Actual: the question PDF initially appeared entirely white; the owner subsequently believed it was loading extremely slowly. Time to first visible page was not measured.
- Expected: promptly display the PDF, with clear loading feedback rather than an unexplained white surface; all valid pages remain accessible.
- [x] Reproduced offline with the named PDF. All 28 pages contain 2649×3749 (~9.93 MP) scans. PDF.js `maxImageSize: 5_000_000` silently removed these images; the blank page-1 canvas completed in ~1.02 s. This was not an analysis bitmap stall.
- Fix: disable the source-image rejection threshold, retain the worker resizing threshold and existing viewer canvas limits, prioritize unpainted visible pages over offscreen prefetch, and expose localized opening/loading states. No provider or analysis changes.

## BUG-010 — Only one answer-scheme page visible for Negeri Sembilan Biology

- Reported: 2026-12-05
- Category: PDF viewer / missing pages
- Priority: High — owner requests this be fixed alongside BUG-009 before further subject testing.
- Status: Fixed in v5.59; reproduced and verified offline on the actual N9 pair; owner hardware retest pending.
- Area: Session → Analysis, answer-scheme viewer
- Reproduction candidate: `paper-pdfs/SKEMA TRIAL BIOLOGI K1&K2 N9 2026 ES.pdf` (approximately 13.5 MB), paired with the N9 Biology question PDF.
- Actual: only one answer-scheme page was visible during testing. It is not yet known whether this was transient loading, a layout/scroll issue, or an actual missing-page/rendering failure.
- Expected: the complete imported scheme is accessible, with correct page count and all pages renderable/scrollable.
- [x] The source and viewer both reported 20 pages. Page 1 is a 1239×1754 scan (~2.17 MP), whereas pages 2–20 are 2647×3749 (~9.92 MP); the same source-image rejection limit removed the scans on the other 19 pages. Corrected by the BUG-009 viewer fix, not by changing the analysis page range or scheme layout.

### BUG-009/010 offline verification (v5.59, 2026-12-05)

- Built Electron, isolated Xephyr/Metacity display, disposable profile and deny-network wrapper: `node scripts/pdf-viewer-offline.mjs --baseline` reproduced blank question pages 1/2/28 and blank scheme pages 2/20, with the scheme cover and 40-page digital control displaying content.
- Fixed build `node scripts/pdf-viewer-offline.mjs --all`: all 28 question and 20 scheme page canvases were visited and had nonwhite sampled pixels. Question layout 934 ms, first content 1,880 ms; subsequent sequential page visits 517–887 ms. Scheme layout 419 ms, first content 630 ms; subsequent sequential page visits 542–834 ms. Zoom to 200% replaced the last scheme page bitmap with a larger nonblank bitmap. 40-page digital control opened and rendered; separate Phase 2 regression gave first-page paint 366 ms and 18/18 checks passed (including worker, Range transport, teardown, missing/corrupt PDF logging).
- Loading feedback observed and cleared, no page errors or stale paints; sampled per-viewer maximum seven canvases and 3,079,980 live backing pixels. No external network attempts. Existing PDF.js resizer remains a resizing threshold, not a bound on transient decode allocations. Timings include UI/session opening and vary with caching, viewport, hardware and concurrent work; no speedup ratio against a falsely blank baseline, no broad cross-platform or peak decoder-RSS claim.

## BUG-011 — Declutter Analysis sidebar and fix text overflow

- Reported: 2026-12-05
- Category: UI/UX / analysis layout
- Status: Implemented (offline checks; owner live review pending)
- Area: Session → Analysis sidebar
- [x] Remove the currently displayed “Question paper pages” page-range controls from the primary analysis sidebar; review the equivalent scheme control as part of the simplification.
- [x] Remove the redundant page-selection instructional text; it currently extends outside the sidebar. Ensure remaining content fits narrow sidebars without horizontal overflow.
- [x] Remove the “What this will do” estimate/explanation panel from the analysis page.
- Implementation guard: explicit page selection is part of the existing analysis contract and controls paid-call scope; determine how it remains accessible (or obtain approval for changing that contract) before removing functionality. Do not silently widen a saved selection or remove essential confirmation/cost warnings merely to declutter the main panel.

## BUG-012 — Remove redundant explanatory subtext across Settings and welcome screen

- Reported: 2026-12-05
- Category: UI/UX / copy
- Status: Implemented (offline checks; owner live review pending)
- Area: All Settings tabs and Home / welcome screen
- [x] Remove the redundant Schemas empty-selection instruction “Choose a schema from the list.” and intro “Select a schema to edit its settings and marking instructions…” where the interface is self-explanatory.
- [x] Audit all Settings tabs (Appearance, Providers, Models, Schemas, Agents) for redundant instructional/descriptive subtext and remove it. Keep obvious headings and control labels instead of repeating them in paragraphs.
- [x] Extend BUG-002's welcome-screen cleanup to all similarly redundant welcome subtext.
- [x] Keep meaningful field-level help for unfamiliar schema terms (BUG-004), actual error messages, warnings, required state/validation feedback and essential accessibility labels. Move essential but non-obvious help into concise contextual affordances rather than blanket instructional paragraphs.
- Scope note: this supersedes the earlier Agents no-change note only for redundant display copy; do not change agent Markdown files or functionality.

## Implementation and offline verification — 2026-12-05 (spec v5.58)

- Scope: BUG-001–008 and BUG-011–012 only. BUG-009/010 remain open and were not investigated or modified; the N9 Biology PDF pair was not used for these checks.
- Compatibility: section IDs match whole headings when an explicit pattern is omitted; existing patterns (including aliases) retain their meaning. New schemas start with zero sections. Subject medium labels change, but existing BM/DLP identifiers remain. Session names default to the question filename without the extension; explicit names are retained and renames preserve session identity. Existing per-state opacities remain until a shared control is changed. The useful empty-subject explanation is retained.
- Analysis scope is moved to a separate saved-range dialog, not deleted; required run confirmation still includes counts, model, estimates and cost warnings. No live analysis starts on navigation or estimation.
- Verification: 790/790 automated tests across 61 files; TypeScript checks and production build passed. Built offline checks passed: UI bugs 21/21, ChatGPT plan/provider layout 19/19, schema editor 26/26, rebrand/custom-preset persistence 26/26, Analysis Gate 4 46/46. Gate 4 initially failed one outdated historical `measured` estimate assertion; updated the test to assert the already-existing `pages_only` contract and exact selected-page counts; no estimate runtime change. A UI smoke assertion initially observed the persisted role before the renderer refreshed; corrected the test to wait for both, and reran successfully.
- No live AI calls or real ChatGPT sign-in. Owner visual/live review is pending. Agent Markdown files and paper PDFs are unchanged.
- Phase 5 desktop regression: all six appearance checks passed, including shared opacity on actual rendered boxes, restart persistence and resets. The broader script passed 16 assertions before timing out in a later grading-recovery scenario (B second dispatch, line 626). The full Phase 5 suite is therefore not green; the cause of that later timeout is unverified.

## BUG-013 — Silent analysis interruption and delayed navigation

- Reported: 2026-12-05. Implemented in spec v5.60; owner retest pending.
- Cause: the shell awaits `analysis:closeHarness`, which latches Stop and waits for both analysis lanes, outstanding calls, durable persistence and reader release before navigation. A live model request has a 60-second per-call deadline; the renderer also drains outstanding raster work. This is intentional teardown, not necessarily a crash.
- Decision: retain safe stop-on-departure rather than background analysis. A read-only active-analysis check (including pending Start/Retry) presents Stay here or Stop and leave before the departure latch. Cancellation leaves the run untouched; confirmed departure shows closing feedback until acknowledgement. Active-session deletion has separate destructive wording. No change to model cancellation, timeouts or automatic resumption; navigation can still wait for outstanding work.
- Verification: 791/791 automated tests, typecheck and production build passed. Built offline `rasterizer-offline.mjs --close-only` passed initial, blank-proof, fallback, mixed-lane departure and independent-next-session checks. Mixed-lane check exercises Stay here and confirmed Settings navigation with a held synthetic provider reply. No live model calls.

## BUG-014 — Expose answer composer actions directly

- Reported: 2026-12-05. Implemented in spec v5.60; owner retest pending.
- Remove plus disclosure; directly expose microphone, Normalize and Send, preserving Close and keyboard/recording/discard safeguards. Normalize is hidden for empty or whitespace-only drafts and during recording, and retains its existing eligibility checks.
- Built offline `smoke.mjs --composer-only`: 4/4 checks passed for empty, whitespace, nonempty and erased drafts. Existing voice smoke selectors updated; full voice desktop suite was not rerun in this change.
