# Phase 6 — Review marks on the question paper

**Closed and owner-approved (2026-12-03). Gate 6a, Gate 6b and the appearance extension complete; all recorded offline checks PASS.** Phase 5 is closed. Scope: [master spec §17](../master-spec.md#17-post-grading-ui). Review reads saved results; it never starts grading or calls a provider. The marking-scheme viewer stays unchanged.

## 6a — Show marks on the paper

Reuse the existing question boxes and Phase 5 grades. For each current, committed result, show a score and a text label alongside the colour: **green — full marks**, **yellow — partial marks**, **red — zero**. If a subpart spans pages, every fragment shows the same result and opens the same answer.

- Missing, failed or outdated grades stay neutral, never red. An unsent draft leaves the saved answer’s mark visible. Only a successful **Send** of the revision changes which grade is current.
- If the printed maximum is unknown, show the marks awarded without a denominator. A positive score stays neutral because full and partial cannot be distinguished.

**Planned files** (paths relative to `src/app/renderer/`): `ui/App.tsx` passes the existing session grading state to the question viewer; `pdf/overlay-evidence.ts` joins the current row to all fragments of its unit; `ui/PdfViewer.tsx` passes the result to `pdf/controller.ts`, which renders the score and accessible label. `ui/pdf-viewer.css` supplies colours without hiding focus, selection or drift warnings; `i18n.ts` supplies EN/MS labels. No main-process runtime changes.

**Why old marks stay hidden after reopen.** `src/app/main/voice/answer-service.ts` commits the revised `AnswerDoc.current` with an incremented `revision` in the session’s `analysis-v5.sqlite`. `src/app/main/grading/grade-task.ts` reads that saved answer, recomputes the grading-input digest and looks up `GradeDoc` by `[runId, unitId, answerRevision, gradingInputDigest]`. This same lookup runs on reopen. A revision-1 grade remains stored as evidence but cannot match revision 2, even if the student later sends the old wording again. No deletion, new SQLite column or local “hide” flag is needed. On Send acknowledgement, `ui/AnswerPanel.tsx` already refreshes grading state; clear the previous display while reading the new row. Typing or normalizing a draft does not advance the saved revision.

**6a offline tests:** Extend `src/app/renderer/pdf/overlay.test.ts` with full, partial, zero, unknown maximum (positive and zero), failed, absent and outdated rows. Assert both the displayed score and EN/MS status, not just colour. Two fragments on different pages must gain and lose the same mark together. Extend `src/app/main/grading/grading.test.ts` with a real SQLite close/reopen after a revised Send: the revised unit is ungraded, another unit keeps its grade, and reading either makes zero model calls.

## 6b — Explain the mark

Clicking a graded box, or activating it with the keyboard, opens the existing Answer Panel. Keep the editor unchanged. Its grading feedback shows only:

- **Score** — for example, `2/3`.
- **Keywords hit / missed** — the scheme’s exact expected terms, grouped by result.
- **Model answer** — the scheme’s answer wording when identifiable; otherwise, “No model answer provided.” Do not display scoring rules as a substitute.

**Planned files** (relative to `src/app/renderer/`): `ui/AnswerPanel.tsx` renders the details from its existing selected unit, saved answer and current grade row; `i18n.ts` supplies EN/MS headings, hit/miss labels and fallback text. Reuse the existing question-box Enter/Space and click actions. No main-process runtime changes.

**6b offline tests:** Add `src/app/renderer/ui/grade-review.test.tsx` for the detail component: render it in EN and MS; assert the score, hit/miss groups and model answer (or unavailable message). Verify the feedback omits confidence, section policy and a copy of the submitted answer even when those values are present. A draft must not hide the saved mark; a mismatched revision must not show old details. In `src/app/renderer/pdf/overlay.test.ts`, exercise the box activation handler: Enter and Space each select the same unit once as a click; an unrelated key does not select it. The built-app check below also tests actual focus and keyboard events.

## Where the screen gets its data

Reuse the existing channels in `src/shared/ipc.ts` and `src/app/preload/index.ts`; neither file needs changes. Review reads data only and never invokes `grading:start` or `grading:retry`.

| Read | Saved fields used |
|---|---|
| `grading:state` → `GradingState.rows[]` (handler: `src/app/main/ipc-handlers.ts`) | Use only a current `GradeRow` with `state === "committed"` and a non-null `grade`. Score = `grade.finalMarks` / `grade.schemeMaxMarks` (omit denominator if null). `grade.criteria[].keywords[].expected` is the scheme term; `span` is a saved answer match, or null for a miss. Phase 5 still stores policy and confidence; neither is shown in this feedback. |
| `answer:get` (handler: `src/app/main/voice/voice-ipc.ts`) | Phase 4’s `answer.finalText` is the submitted wording; match `answer.revision` to `GradeRow.revision` before showing its explanation. `answer:send` remains the explicit save action, not part of review. |
| `analysis:units` (handler: `src/app/main/analysis/analysis-ipc.ts`) | Phase 3’s `GradableUnit.runId`, `unitId` and `fragments[].{pageKey,box}` identify every box. `criteria[].text` contains extracted scheme wording; `scoringRule` and `selectionInstruction` preserve choice context. **There is no saved verbatim model-answer field or reliable flag identifying a complete printed answer.** Do not label unverified criterion text as a model answer; use the unavailable message when the source does not establish one. If guaranteed full-answer capture is required, settle that source before approving 6b; do not silently change Phase 3 or call a model. |

## Verify offline

Alongside the unit/component tests, extend the existing `scripts/phase5-offline.mjs` built-Electron fixture; keep its Phase 5 assertions. For 6a, inspect both pages of a graded subpart, type a draft, then Send and reopen: the mark stays while typing, disappears on save and does not return on reopen. For 6b, in both English and Malay, focus a box and activate it with Enter or Space (exercise both keys); verify it opens the same unit and saved explanation as a click. No review action should increase the fixture’s model-call count.

After each gate, run the built-app check, `npm test`, `npm run typecheck` and `npm run build`. Report results and stop for owner review.

## 6a gate report — offline PASS; awaiting owner review

- Every question fragment reads the same saved grade for its unit. The badge includes the score and localized status in both visible text and the button’s accessible name. Missing, failed and outdated grades have no badge; a positive score without a maximum has a neutral badge, while zero is explicitly labelled zero. Selection, keyboard focus and drift warnings remain separate from the mark.
- The overlay reads the existing session grading snapshot, not the composer. Draft edits and Normalize do not advance the saved revision. The existing Send acknowledgement refreshes that snapshot. No main-process runtime, preload, IPC, dependency or scheme-viewer changes.
- `npm test`: **510/510 PASS** (46 files), including the EN/MS fragment matrix and a real SQLite revised Send, close and reopen. The revised unit returned revision 2, ungraded; the sibling retained its exact grade. That test seeded saved grades and made **zero model calls**.
- `npm run typecheck` and `npm run build`: **PASS**. `node scripts/phase5-offline.mjs`: **24/24 PASS** on isolated Linux Electron. Both pages showed the same mark while typing; Send cleared both, and reopening retained the revised answer and sibling mark. Exactly seven loopback Grader requests from the Phase 5 scenarios; **zero additional requests** for 6a and no live API calls. The disposable profile was removed.
- Limits: the built draft exercise used typing, not a Formatter call; unknown maxima and zero scores were checked in renderer tests. No Windows/macOS or screen-reader run. **6b has not started.**


## 6a approval and 6b authorization (2026-12-03)

The owner approved Gate 6a and authorized renderer-only Gate 6b. Keep the editor and existing grade controls, match the saved revision, display only score, keyword hit/miss groups and a verified model answer or localized unavailable message. No live calls or later-phase work.


## 6b gate report — offline PASS; awaiting owner review (2026-12-03)

- The existing Answer Panel renders only score, exact expected terms grouped by saved hit/miss evidence, and localized model-answer feedback for a committed row matching the saved revision. Null maxima omit the denominator. Confidence, section policy, answer spans and duplicate submitted text are excluded from the feedback. The existing saved answer and editor are unchanged.
- Model-answer provenance remains unavailable: the current GradableUnit and stored Grade contracts identify neither a complete verbatim scheme model answer nor a reliable flag for one. All current records use the localized unavailable message. No heuristic, scoring-rule substitution or new provider call is introduced.
- Click, Enter and Space share the existing overlay unit selection path. The review component receives only the saved grade row and revision; unsent edits leave it visible, while a revised Send and reopen hide old feedback. No main runtime, preload, IPC or dependency changes.
- `npm test`: **517/517 PASS** (47 files), including six new grade-review rendering tests and the overlay activation regression. Focused tests **15/15 PASS**. Vitest now discovers TSX tests and uses automatic JSX; the initial focused run exposed a test transform mismatch, corrected before the passing rerun. `npm run typecheck` and `npm run build`: **PASS**.
- Built Electron acceptance: `node scripts/phase5-offline.mjs`: **30/30 PASS** on isolated Linux Xephyr/Metacity, with a loopback-only network namespace and no external routes. All 24 previous assertions passed. Native Enter and Space each selected the same graded unit and exact saved feedback as click in EN and MS. A second 30/30 run additionally asserted the exact localized hit/miss headings. An unsent draft preserved feedback; revised Send and reopening removed stale feedback. Seven expected loopback Grader calls across the existing Phase 5 scenarios, **zero additional calls** from review, no other provider routes, fixture mismatches or renderer exceptions. Temporary profile and Chromium temp root removed.
- Limits: no verified model-answer source, no live API calls, no cross-platform or screen-reader test. Gate 6a approval is recorded above. Gate 6b is ready for owner review; Phase 6 remains open until approval.


## Owner-requested Phase 6 appearance extension (2026-12-03)

Before final approval, add device-local Settings → Appearance controls for independent border and fill colors and opacities, for full/partial/zero/unknown-maximum/ungraded question boxes. Include EN/MS labels, editable hex values, color pickers, previews and reset controls. Preserve existing grading/selection semantics; do not regrade, change IPC or add dependencies. Verify persistence, reset and actual computed overlay styles in the built app with no extra calls.

### Appearance extension gate report — offline PASS (2026-12-03)

- Settings → Appearance now includes five independent question-box styles: full, partial, zero, unknown maximum and ungraded. Each has a color picker, editable hex value and independent 0–100% border/fill opacity, preview and individual reset; global reset restores defaults. EN/MS labels. Preferences use validated renderer-local storage, independent of theme presets. Score badges retain their text and use opaque fill plus contrast-selected text; selection/focus and drift warnings stay distinct. The ungraded selection now uses the same dashed treatment as graded boxes to avoid overriding the configured colors.
- No main-process runtime, IPC, preload, provider, dependency, grade or answer changes in this extension. No external calls or later phase work.
- `npm test -- --reporter=dot`: **521/521 PASS** (48 files); four additional tests cover default/corrupt/partial preferences, safe hex validation and opacity bounds, round-trip isolation and badge contrast. `npm run typecheck`, `npm run build` and `git diff --check`: **PASS**.
- Built Electron `node scripts/phase5-offline.mjs`: **36/36 PASS**, including the prior 30 checks. Verified default colors, actual independent full/partial border/fill RGBA values, unchanged badge labels/selection, persistence after graceful Electron restart, per-state reset, global reset and no additional calls. The five sets of controls/storage were checked; zero-mark computed style was checked in preview. Linux Xephyr/Metacity, loopback-only namespace, empty external route table; seven expected loopback Grader requests across the existing Phase 5 scenarios, zero extra calls or live API calls, no other routes/errors, disposable profile and Chromium temp root removed.
- Limits: the built fixture contains no committed zero-mark or unknown-maximum grade, so actual-page color changes were exercised for full and partial grades; the zero preview and all five stored preferences were checked. No Windows/macOS, screen-reader or subjective visual-quality claim. All Phase 6 changes remain uncommitted pending owner approval; the model-answer provenance limitation from 6b remains.


## Phase 6 closeout — owner-approved (2026-12-03)

- The owner directed Phase 6 closure and commit, approving Gate 6b and the requested appearance extension. Gate 6a approval was already recorded. Implementation, regression tests and built acceptance script committed at `926fdc6`.
- Accepted final recorded offline evidence: **521/521 tests (48 files), 36/36 built Electron acceptance assertions, typecheck and build PASS**, zero additional model calls and zero live calls. These are the previously measured Phase 6 results, not a fresh closeout run. The historical gate reports remain unchanged; their temporary profiles were removed.
- Retained limits: no verified verbatim model-answer source; the localized unavailable message remains; no real-paper live grading verification, Windows/macOS or screen-reader verification. Actual-page palette acceptance covered full and partial grades; zero was checked in preview and all five preferences were checked for persistence.
- The separate question-numbering changes are outside this Phase 6 closeout and remain uncommitted. Phase 7 planning is next; no Phase 7 implementation or live provider calls are authorized by this approval.

## Owner-requested session UI follow-up (2026-12-04)

Master spec v5.28 records a renderer-only refinement after Phase 6 closure, before Phase 7. The question pane now has a compact floating composer with collapsed saved wording, click-to-start/stop microphone, preserved keyboard hold-to-talk and icon-only Normalize/Send. Its height does not shrink the PDF viewport; bottom scroll clearance tracks the island's size. Analysis and Grading are separate sidebar tabs (Grading defaults after completed analysis); the agent log remains above both. The selected graded fragment's top-left score button opens the saved review in a viewport-bounded popup. Escape, outside pointer, selection changes, invalidated grades and geometry redraw/eviction close it. No grading logic, IPC, schema, or model routing changes.

Offline evidence: **525/525 tests (48 files), typecheck and build PASS; built Electron smoke 67/67 PASS; grading/review acceptance 38/38 PASS**. Both built runs used isolated nested displays and loopback-only networking. Smoke exercised trusted mic toggle start/stop, Escape, editable transcript, track release, keyboard holds and teardown; grading acceptance exercised both tabs, localized score details and disclosure dismissal, preserved revision safeguards and existing grading/appearance checks with seven expected fixture requests and zero additional calls. No live API calls, no hardware microphone, Windows/macOS or screen-reader validation. The existing model-answer provenance limitation remains. Changes await owner review; Phase 7 not started.

### Follow-up refinements — composer and seamless shell (2026-12-04)

Master spec v5.29–5.30 records the owner-requested single-row composer, question-specific placeholder, plus disclosure for dictation and Normalize, persistent recording stop, and selected-question top-right saved-answer disclosure. The sidebar now owns the temporary brand and top-left collapse toggle, with Settings at its foot; the collapsed toggle remains at the upper left. The main window controls remain in a compact borderless drag strip. The title, sidebar and Settings dividers are removed.

Final offline verification: **525/525 automated tests (48 files), typecheck and production build PASS; Electron smoke 71/71 PASS; grading acceptance 40/40 PASS**. Shell checks cover pointer collapse/reopen, branding and Settings placement, divider removal and drag opt-outs. Composer checks cover single-row geometry, saved-answer revision isolation, dictation and shortcuts. The saved-answer test helper was adjusted to reopen the disclosure when a committed revision replaces its anchor; assertions still require exact committed text. Grading used seven expected loopback fixture calls and no extra calls. No live APIs, hardware microphone, Windows/macOS or screen-reader verification. UI work remains uncommitted for owner review; Phase 7 has not started.

### Sidebar and subject settings refinement — v5.31

Owner restores the sidebar vertical divider only, moves its toggle immediately outside the right edge, and requests smooth collapse/expand. A 220 ms grid-width transition preserves the main column, respects reduced motion and makes hidden controls inert. Subject settings are now hidden by default behind a gear on the right of the subject header; the existing sidebar gear and schema-error action reveal them. New session, New subject and Delete subject remain in place.

Verification: **525/525 automated tests, typecheck, production build and Electron smoke 73/73 PASS**. Smoke covers intermediate sidebar width, collapsed inert state, pointer reopen, divider placement, subject settings disclosure and schema/medium saving. No live API calls; latest grading-specific acceptance remains the previous 40/40 run. Changes remain uncommitted for owner review.

### UI follow-up commit (2026-12-04)

The owner requested committing the reviewed UI changes. Implementation and regression scripts are committed at `9950eb9`. The recorded verification and limitations above remain applicable. Phase 7 is still pending.
