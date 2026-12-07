# Handwritten answers for YapExam

**Status:** Approved UX: write directly on the paper and press Grade. At the owner's request, Milestone 1 runtime changes (both the composer prototype and the partial on-paper refactor) were reverted. On 2026-12-07 the owner authorized implementation of all three milestones; implementation and validation are tracked below. As in [LearnHarness Drawing Pad](https://github.com/amosblomqvist/learnharness/tree/58553c6a980ac0f396524c7ae462cf497d0dbd29/plugins/drawing-pad), capture learner ink, not the interface.

## 1. User Flow & Scope

1. Select a question and toggle **Write Mode** using a dedicated button beside the existing answer composer (chat box), not the sidebar or global toolbar. Write directly on the printed answer lines **inside that selected question’s existing highlighted box**. The floating toolbar shows **Pen · Eraser · Undo · Clear · Writing for: 2(b)**. The selected box is the only writable region; other questions, margins, shared stimulus and the rest of the page are not writable. Select another question using its ordinary selection controls to change the writing target without leaving Write Mode. The toggle remains available beside the composer when ink exists or the mode is off; preserve existing typed and voice drafts.
2. Press **Grade** for the selected question, whether Write Mode is on or off. That one tap reads the unit’s ink, saves the transcription and grades it. If a saved answer exists, warn before the first attempted pen stroke in the selected question box. Cancel blocks the stroke and retains the answer, grade and any ink; Continue drawing permits the next stroke. Grade proceeds without a duplicate warning for that answer revision. If an answer changed since consent, confirm the new revision before saving existing ink. Show **Reading handwriting…** then **Grading…**. No separate Read button, compulsory preview or scan on pen lift.
3. Show **What we read** beside the mark: the exact text used for that grade. If a minus sign or word was misread, **Correct & regrade** opens that text for editing; submitting the correction grades the new wording without another scan. If Vision reports uncertainty before grading, pause instead: show the ink, editable reading and reason, and let the student correct or confirm before continuing.

V1 covers text-representable answers in paper sessions: prose, lists, Roman labels, math notation and units in BM or English. Roman parts stay in their existing answer unit. No PDF file modification, grading of student drawings, or changes to Practice. Typing and voice continue to work as before.

## 2. Simplified Architecture & Boundaries

**Capture — selected question box only.** `QuestionPaper` owns the mode and ink state; expose the toggle beside `AnswerPanel` via renderer-local props/callbacks. Mount a transparent ink canvas over each rendered **question** PDF page, with pointer input enabled only over confirmed page-local boxes of the selected gradable unit (reuse the existing question overlay geometry, not inferred answer-line bounds). Keep strokes in renderer memory for the current paper/run, independent of page mounts. At pointer-down inside an eligible box, bind the stroke to the selected `unitId`, `pageIndex` and box fragment; store points as `(x, y)` in `0..1` relative to that page’s content rectangle. For a question spanning several pages or fragments, permit writing in each of its confirmed boxes separately, never in gaps between them. Redraw against the current page size after zoom, resize or remount. Never draw into the PDF bitmap.

- **Off:** keep ink visible with `pointer-events: none` on the ink layer. PDF clicks, selection and scrolling work as before. Turning Write Mode off does not clear ink.
- **On:** capture pen and mouse strokes only when pointer-down is inside the selected question’s confirmed box; support the stylus eraser. Outside that box, including other question boxes, leave native click/selection and scrolling available. End a stroke when it leaves its original box, even with pointer capture; re-entry requires a fresh pointer-down. Clip the nib and stroke rendering to the originating box. Do not capture or erase anything if no eligible box is selected. Finish on pointer-up, cancel or lost capture. Leave touch panning and wheel scrolling native: no touch capture, `touch-action: none` or wheel interception. Eraser, Undo and Clear affect only the active unit. Switching units preserves the others’ ink. General settings allow rebinding Pen (P) and Eraser (E); Ctrl+Z undoes the active unit’s ink in Write Mode, not text edits or modal actions.
- **Export:** filter strokes by active `unitId` *before* measuring bounds. For each inked page, replay surviving strokes in stroke order at the page’s aspect ratio, clipping each to its original question box. Crop to ink bounds with nib padding, then stack the crops in page order on one opaque white canvas, longest edge ≤2,048 px. This keeps separate pages from overlapping and includes off-screen writing. Render dark ink only; never sample PDF pixels, display filters or scheme content.

**Recognize — one cancellable call.** `recognize(address, requestId, pngBytes)` is stateless between calls. Main checks the trusted sender and current question address, rejects buffers over 4 MiB or without the PNG signature, and forwards the bytes without decoding or re-encoding. Use the existing Vision assignment; if it is missing or not known to accept images, show the reason and keep the ink. No fallback model.

- Main cancels with an `AbortController`. Cancel recognition on ink edit, unit change or close. Disable repeated Grade taps while the action is pending. The renderer ignores replies unless request ID, unit address and ink revision still match. No scan receipts, SQLite writes or automatic retries.
- Send only the PNG and the editable prompt `resources/agents/handwriting.md`. Ask for literal transcription: preserve errors, line order, labels, signs and units; do not translate, solve or supply missing words. Send no question, marking scheme, solution or answer key.
- Request `{ text: string, unreadableReason?: string, isVisualOnly?: boolean }`. Nonblank text with no reason or visual-only flag goes straight to save. A reason or empty text pauses the flow **before commit**: allow a nonblank correction, explicit confirmation of a nonblank reading, or a rewrite. Visual-only work cannot be graded as text. A failed scan keeps the ink and makes no grader call. Never log pixels or wording.

**Save / Grade — one button, sequential operations.** Commit the clear transcription or the student’s confirmed/corrected text through the existing `AnswerDoc` transaction with `inputBasis: 'handwriting'`. Reuse its expected-revision check and submission receipt; do not create a handwriting draft or review token in Main. Save no image, strokes, pre-edit transcription or speech evidence. After save succeeds, clear only the submitted unit’s matching ink revision; never clear newer strokes or another unit’s answer. Confirm before discarding unsaved work on paper departure.

After a successful commit, **Grade** calls the existing Grader for `(unitId, expectedAnswerRevision)` using the returned revision in the same session/run. **Save without grading** is an optional alternative: same reading and save rules, no grader call. **Correct & regrade** starts from the displayed grade’s answer revision, saves the edit as a new revision and grades only that revision. Never grade on a failed save, start a batch or implicitly retry. If grading fails after commit, show **Answer saved; not graded** and the reason.

## 3. Touchpoints in Existing Codebase

| Where | Change |
|---|---|
| [QuestionPaper.tsx](../src/app/renderer/ui/QuestionPaper.tsx), [PdfViewer.tsx](../src/app/renderer/ui/PdfViewer.tsx) | Own Write Mode state, show the toolbar when on, attach ink canvases through the question viewer’s page lifecycle, and constrain input and rendering to the selected unit’s existing question boxes. Leave the scheme viewer alone. |
| [AnswerPanel.tsx](../src/app/renderer/ui/AnswerPanel.tsx), [i18n.ts](../src/app/renderer/i18n.ts) | Put the Write Mode toggle beside the existing chat box; expose pressed state and keep it reachable when handwriting is ready. Show Grade for the selected unit’s ink, Cancel during recognition, and an editor only for uncertainty or requested corrections. Show the committed wording with its matching grade. Localize labels; leave typing and voice drafts alone. |
| [Shared IPC](../src/shared/ipc.ts), [preload](../src/app/preload/index.ts), [main handlers](../src/app/main/ipc-handlers.ts) | Expose narrow recognize/cancel calls. Reuse the [Vision transport](../src/app/main/analysis/page-model-caller.ts), not the PDF page-analysis task or its parser. |
| [Answer types](../src/shared/voice.ts), [answer service](../src/app/main/voice/answer-service.ts) | Factor out the local commit used by Send so handwriting can share the write without entering the speech/typed draft flow. Make the source tag optional for old records; no migration. |
| [Grading task](../src/app/main/grading/grade-task.ts) | Add a single-unit start that checks the expected revision before dispatch and at commit. Reuse the existing grade result and retry behavior. |

## 4. 3-Milestone Implementation Plan & Essential Tests

| Milestone | Implement and verify |
|---|---|
| **1. On-paper Write Mode + PNG** | Verify the toggle beside the composer; ink stays visible when off, off passes PDF clicks/selection through, on permits finger/wheel scrolling. Reject starts in margins, other boxes, shared stimulus or without a selection; crossing a box edge ends the stroke and clips the nib, even during pointer capture. Verify other boxes remain selectable. Place a dot on a printed line; zoom, resize, scroll away and remount: it stays on the line. Draw for two units on one page and continue one only inside its confirmed fragment on another page. Verify export includes only that unit’s surviving clipped strokes, in page order, black on white at ≤2,048 px even with PDF inversion on. No provider. |
| **2. Stateless recognition** | With a fake Vision endpoint, Grade sends one unit’s ink once; pen lifts send nothing. Unclear or blank text pauses without saving or grading. Editing ink, switching units or cancelling before the reply prevents a late commit. |
| **3. Commit + targeted grade** | One tap with clear ink: one scan, one commit, one grade for that revision. Reopen and compare “What we read” to the grader input. Correct & regrade: one new revision and grade, zero scans. Test stale revisions, save-only, commit failure (no grade), and grade failure (answer still saved). |

Run `npm test`, `npm run typecheck` and `npm run build` for the implementation. **Manual stylus smoke:** rest a palm on the screen, write `10⁻¹ mol` on a printed line, erase and rewrite the exponent, attempt a stroke outside the selected box and one crossing its border, scroll with a finger, toggle Write Mode off beside the composer, then press Grade and compare “What we read” with the exponent. Check for stray marks outside the box, clipped symbols inside it and the grade on the correct question.

### Historical Milestone 1 review — 2026-12-07 (composer prototype only)

The following results describe the superseded surface, not acceptance of on-paper Draw Mode.

- Renderer-only Write mode in the selected question composer; fixed 720 × 1440 logical sheet, pen/mouse input, hardware eraser, touch ignored as ink, pointer capture, undoable erasing and Clear. Scroll with wheel or scrollbar. Existing typed/voice drafts stay in memory when entering and leaving Write.
- Export PNG is an explicit local download for this milestone, disabled on a blank sheet. Replay all strokes onto a fresh opaque white canvas; longest edge capped at 2,048 px and encoded bytes at 4 MiB. No automatic export, provider request, persistence to the answer store, or grading. Normal unit/session departure and app chrome Close ask before discarding unsaved ink; forced OS/process termination is not a durable draft mechanism.
- Seven focused tests exercise pointer admission, logical coordinates, capped dimensions, decoded PNG dot and off-screen line, erased/undone/cleared ink, theme-independent white background, and byte cap rejection. Native PNG pixel tests use the existing PDF.js optional canvas dependency in the installed lockfile (no new runtime dependency).
- Validation: `npm run typecheck` passed; `npm test` passed (993 passed, 1 skipped; 82 files passed, 1 skipped); `npm run build` passed. Physical stylus/palm, actual Electron download and interactive mode/departure smoke remain unverified; no paid calls. Stop here for owner review.
- Milestone 2 guardrails: bundle `resources/agents/handwriting.md`, reuse Vision without a new routed model role, and expose a clear Cancel action for pending Read.
- Milestone 3 guardrails: audit all `inputBasis` / `AnswerDoc` consumers, preserve old sessions, respect existing grader-busy lock, and report “Answer saved; not graded” if single-unit grading cannot start or complete.

## 5. Open Owner Decisions

None blocking the revised plan. Image retention, student diagram grading and Practice support are out of scope, not prerequisites.

## 6. Implementation and verification — 2026-12-07

All three milestones are implemented in the working tree, under master-spec v5.93. The paper session owns the shared renderer-local ink controller and passes it to the question viewer and composer. The eraser removes touched strokes as a whole (undoable). Ink display canvases are allocated lazily for inked pages and do not modify the underlying PDF. Recognition reuses the configured Vision route, with Handwriting as a separately editable prompt rather than a new model role. The save and targeted grading operations use existing durable answer and grade records.

- `npm test`: 999 passed, 1 skipped (83 test files passed, 1 skipped).
- `npm run typecheck` and `npm run build`: passed.
- `node scripts/handwriting-offline.mjs`: 8/8 checks passed against built Electron, a temporary fixture/profile and loopback-only fake models on a nested display in an isolated network namespace. Verified no request on pen lift, preservation across toggle/selection, exactly one scan and grade for the saved revision, no grade for the other unit, correction without rescanning, cancelled response without commit, uncertainty preview before commit, and explicit confirmation.
- Focused unit tests cover selected-box clipping, fragment and unit isolation, ink-revision protection, opaque bounded multi-page PNG export, recognition cancellation, trusted sender checks, and revision-targeted grading.
- Remaining manual acceptance: physical stylus/palm and touch hardware, interactive zoom/resize on real papers, and live handwriting recognition accuracy. No paid provider calls; no claims about real model accuracy. No commit made; unrelated working-tree changes preserved.

### Replacement warning (v5.94)

A saved answer triggers an inline notice and a confirmation dialog before either handwritten submission path. Confirmation binds the current ink and answer revisions; cancellation performs no recognition or commit. Offline Electron acceptance now passes 11/11 checks, including cancelled replacement preserving the grade and ink, and confirmed save-only replacement of typed text. Typecheck, build and full unit suite passed; no live provider calls.

### First-stroke warning and drawing shortcuts (v5.95)

The v5.94 warning is superseded: the first attempted pen stroke inside the selected answered box opens the replacement dialog before adding ink. Continue drawing permits a fresh gesture; Cancel adds no ink. Consent follows the unit and saved answer revision across mode and selection changes; if the saved revision changes with pending ink, the existing save path confirms that new revision. No extra submit step or batch-grading change. General settings persist distinct letter/digit Pen and Eraser keys (default P/E). Ctrl+Z is fixed for selected-unit drawing undo in Write Mode; editable fields and modal dialogs retain their normal key behavior. Drawing bindings cannot conflict with hold-to-talk; Ctrl-only voice activation is suppressed in Write Mode to permit Ctrl+Z.

Validation: full unit suite 1,004 passed, 1 skipped; native offline Electron handwriting acceptance 20/20, including default and rebound shortcuts, local persistence, Ctrl+Z, first-stroke cancellation, revision-scoped consent and single-unit save/grade. No live provider calls or physical stylus test.

### Pen appearance and pressure sensitivity (v5.96)

The writing toolbar has a 1–12 pt size slider (default 3 pt, 0.5 pt steps) and custom hex color picker. Settings → General → Drawing shortcuts includes the pressure sensitivity toggle, enabled by default. All three preferences persist locally. A stroke snapshots its color and base size at admission; supported pen samples vary width from 0.3× to 1.7×, with 0.5 pressure equal to the selected width. Mouse and disabled pressure produce uniform strokes. Pen-up does not introduce a false zero-pressure taper. Stroke rendering, clipping, erasing, undo and recognition crop include the actual nib width. Default black ink becomes light on inverted paper; chosen colors otherwise remain as selected. Recognition still exports dark ink on white, with variable widths retained and no color/PDF pixels sent.

Validation: 1,008 unit tests passed, 1 skipped; typecheck, production build and diff check passed. Offline Electron acceptance 25/25, including controls, persisted pressure toggle, chosen color and variable-width canvas pixels from Chromium pen events. No physical stylus or paid model calls tested.
