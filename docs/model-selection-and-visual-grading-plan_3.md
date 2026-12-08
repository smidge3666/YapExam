# Model selection and visual grading — proposal

**Status:** Draft for owner review. Planning only; no implementation, live calls, or changes to the active v3 contract are authorized by this document.

## 1. Design principle

Keep it simple. The purpose of these refactors is to remove complexity, not replace it with new abstractions. Retain the v3 verbatim Markdown scheme, existing model roles, PDF viewer, question boxes, and grading validator. Prefer a small extension to an existing path over a second pipeline, special subject engine, or configurable rule language. Only introduce persistent fields that have a concrete use.

## 2. One model or multiple models

Settings → Models shows one shared model picker by default, with the three existing individual role selectors underneath an expandable **Individual models** section. Keep the section collapsed by default. No One model / Multiple models toggle or mode state (persisted or ephemeral); the expand/collapse control is ordinary presentation state.

```text
Model            [ Choose model…              ▾ ]
                 Applies to all three roles

▸ Individual models

  (when expanded)
  Vision         [ Choose model…              ▾ ]
  Grading        [ Choose model…              ▾ ]
  Formatting     [ Choose model…              ▾ ]
```

Explicitly selecting an image-capable model in the shared picker assigns its reference to all three existing roles together. This is just a bulk assignment action on the existing routing table, not one agent doing everything: Vision, Grading and Formatting retain their own prompts, calls and role-specific behavior. Editing an individual selector changes only that role. The shared picker displays the common assignment when all three match, `Mixed assignments` when they differ or are partially assigned, and `Choose model…` when none is assigned. Opening or expanding the UI never writes assignments. No separate mode, shared-model field, or new resolver.

Preserve valid thinking settings and existing subject overrides, and make effective overrides visible so a global shared selection is not misrepresented as applying everywhere. Reuse existing capability and provider validation for each role; validate all three assignments before applying the shared selection. No automatic provider selection or paid fallback.

One model is convenient; multiple models remain useful for API cost optimization. Do not claim either is cheaper without measuring the actual workload.

## 3. Schema-controlled visual grading

Keep the schema as Markdown with one optional deterministic frontmatter setting (proposed name):

```markdown
---
language: en
visionGrading: true
---

## Question layout

For calculation questions, include the available blank working space
in the question box, even if there are no printed answer lines.
Stop before the next question, unrelated content, or the page footer.
```

- Omitted or false: automatic visual routing by question.
- True: always use visual grading for this schema, including typed answers; supply question and scheme source images. Intended for Mathematics and Additional Mathematics, but available for any subject.

Expose this as one **Force vision grading** checkbox in the existing schema editor. The current parser accepts only `language`; add this one optional boolean, reject invalid values, and preserve older schemas as automatic. Pin the policy in the existing schema snapshot/digest so changes cannot silently alter an in-progress run. No subject-name heuristics, additional schema sections enforced by code, or separate mathematics schema engine.

## 4. Analysis and source images

Vision still returns verbatim Markdown, unit IDs, marks and existing question boxes. Add the same single boolean, `requiresVisualGrading`, to question and scheme fragments, plus a normalized `box` on scheme fragments. Vision sets the flag when the source fragment requires visual evidence for reliable grading (for example, a diagram, graph, layout-dependent marking rule or notation that is not faithfully represented by text). The scheme's existing v3 Markdown remains mandatory. A scheme crop must enclose the applicable printed marking instructions, alternatives and marks, not only the final answer.

The host combines the flags of the matched question, relevant shared stimulus and active scheme fragments with OR. If any flag is true, use visual grading and send both question and scheme source crops alongside Markdown; do not maintain separate per-source routing flags. A forced-vision schema or submitted handwriting also selects this same visual route. This intentionally trades potentially more image tokens per visual grade for simpler logic and complete evidence. Require an explicit boolean in new Vision outputs and reanalysis for old records without it. The app is unreleased, so old local records may also be deleted. No unknown state, legacy inference heuristics, or migration layer. Reuse the existing figure links, question fragments, shared stimulus references and ordered page provenance. Retain ordered scheme rectangles for each matched unit; current scheme fragments track page and part but not crop coordinates. An uncertain or missing required crop is a review condition, not permission to guess. No extra model call just to classify a question.

The host crops the original PDF locally at suitable resolution, using existing PDF render/crop utilities. Do not ask the model to generate an image. Render normal, un-inverted source colors and preserve existing size limits; never silently omit an attachment. Use only the relevant question, shared context and scheme regions in physical order.

## 5. Manual marking scheme selection

Reuse the existing marking-scheme selection UI, continuous multi-page selection, preview, Apply, Cancel and Restore. Currently the correction stores regions and reviewed Markdown, not the selected PNG bytes.

Use the same source representation for automatic and manual scheme crops: ordered normalized page rectangles bound to the source PDF identity. On Apply, persist the selected rectangles alongside the reviewed Markdown and marks, bound to the same correction revision. Render crops from the original PDF on demand at Grade time; reuse existing render/crop utilities. Do not persist manual PNGs separately or build a second document store. Only freeze/persist source image bytes when snapshotting an independent Practice card. Transient images for the existing Read/preview are not saved scheme assets. Save corrections only on Apply; Cancel leaves the old correction alone, Restore restores automatic text and crop references. A manual correction takes precedence over the automatic scheme crop. Do not mix corrected text with an obsolete automatic image.

The existing manual Read returns the same `requiresVisualGrading` boolean for the selected scheme evidence. Apply saves it with the correction; Restore returns to the automatic scheme flags. Combine the active scheme flag with the question flags as in Section 4; no additional classification call or separate image-routing setting.

In the Grader prompt, instruct the model at Grade time to return `needs_review` if the supplied scheme image and manually edited Markdown materially contradict one another. Do not introduce a separate contradiction verifier or extra model call on Apply. Keep the existing local validation of the edited text, identity and marks. This comparison applies when both sources are supplied to the visual grader; text-only grading remains text-only.

Keep the current Read/preview/Apply workflow initially: the source selection can be supplied directly to the visual grader, but skipping transcription entirely would break the current v3 completeness and mark admission contract. Do not add a separate screenshot-only scheme editor. Whether a future image-only repair is worthwhile is outside this proposal.

## 6. One grading pipeline, two input routes

At Grade, resolve the current schema, question, answer and marking scheme as today. Then choose the evidence and model:

| Situation | Evidence | Model role |
|---|---|---|
| Automatic, text sufficient | Question + scheme Markdown, typed/voice answer | Grading |
| Automatic, `requiresVisualGrading` true on any matched fragment | Same Markdown + both question and scheme source crops (including linked visual context) | Vision |
| Handwritten answer | Composited PDF + ink answer image(s), Markdown, and separate clean question and scheme source crops | Vision |
| Force vision grading | Question + scheme Markdown and both clean source crops; answer text or composited PDF + ink image(s) | Vision |

Use the explicitly configured Vision role for visual grading and the Grading role for text, whether their selected models are the same or different. This is an explicit routing rule, not an automatic switch to another provider on failure. Use the **Grader prompt and same result contract** on both routes, never the extraction prompt for grading. Use one grading request in the normal case. All visual grading sends both source crops; do not choose attachments separately.

For new handwritten answers, the submitted composited PDF + ink PNG is the sole answer representation. Replace the current ink-only export and recognition-to-text workflow with direct image submission. Reuse the existing bounded PNG export, revision checks and replacement confirmation. Grade saves the image and grades it directly; Save without grading saves the image without an AI call. Remove the handwriting OCR call, transcription preview/correction UI and optional parallel transcription for new handwritten answers. Review shows the saved image; rewriting or replacing the answer creates a new revision under the existing rules. Retain the image for regrading; don't discard the user's work until its revision is safely committed. Existing typed/voice answers, voice transcription and question/marking-scheme Markdown remain unchanged.

At export, render the underlying original PDF crop for each admitted question or linked shared stimulus box that actually contains strokes for the submitted unit. Composite only that unit's ink over the corresponding clean PDF pixels using the existing normalized page coordinates and clipping. Keep the full ink-bearing boxes, including any writing near their edges or bottom; retain printed diagrams, axes, checkbox outlines and other context. Do not export ink on a blank background, other units' strokes, UI overlays, or unrelated empty boxes. Use normal un-inverted PDF colors. Combine the crops in physical page/reading order using the existing bounded PNG export path; preserve all relevant content and keep within existing image limits. If required context cannot be rendered or the export is invalid, retain the draft and fail closed instead of silently dropping evidence.

Keep the composited answer image distinct from the clean, unmarked question source crop (with trailing blank working-space margins trimmed as in Section 7) and the active scheme crop. Send these as clearly identified answer, question/context and scheme evidence alongside the existing Markdown in the single Grade request. The clean source crops must never contain student ink. Do not persist duplicate source crops in paper sessions or add an OCR/verification call.

Audit all downstream answer-revision consumers, including empty-answer validation, saved-answer state, Practice card previews, exports and regrading. A revision with valid submitted ink and no transcribed text is an answered visual revision, not a blank answer. Display or export its image as appropriate; never manufacture placeholder answer text to pass a text-only check. Truly empty answers and invalid or missing ink evidence remain ungradable.

Reuse the existing review, total/child maximum, dependency, identity, stale revision, and completeness checks. Admit an image answer only with valid, revision-bound image evidence; do not weaken the checks or make missing schemes gradable. Validate image capability before dispatch. Missing, unreadable, contradictory or oversize evidence produces review, not a fabricated mark. V1 routes visual source evidence using upfront binary classification and the schema switch, with handwriting always taking the visual route. If classification misses necessary visual context, use the existing review outcome; no new retry UI, automatic redispatch, or visual escalation protocol. Revisit a retry flow only if Step 4 testing shows frequent classification misses.

Saved Practice cards must keep both source images and the visual-grading policy with the existing independent snapshot if visual grading is required; use existing asset storage and duplicate/lifecycle behavior. If a card supports handwritten answers, retain both source crops at snapshot time even when its initial classification is text-only, so later visual grading does not depend on the original session. Reanalysis, source deletion or manual repair must not silently alter an already saved card. Bind grade evidence to the exact current answer, scheme revision and source images so a changed crop cannot reuse a stale grade.

## 7. Drawing space

Change the question-box rule in the main Vision prompt to permit schema-specific layout guidance: use the existing tight prompt box by default, but include clearly assigned writing space (ruled or unruled) when the schema requests it. This resolves the current instruction to exclude large writing-line blocks where practical.

For a calculation question that owns the remaining page, extend its box to the end of the usable writing area, not the physical footer. Where another question follows, stop before that question. Do not claim a shared stem, neighboring task or page furniture. Preserve non-overlap, existing normalized box validation and multi-page fragment identity. For unclear ownership, keep a conservative box and request review rather than allocate the entire page. Do not manufacture continuation fragments from blank pages.

**Linked stimulus drawing and isolation.** Keep confirmed question boxes and existing shared stimulus boxes separate and non-overlapping. Reuse existing stimulus links, overlay geometry and ink admission/clipping in `paper-handwriting.ts`; do not introduce a box type, new stimulus-detection prompt rules, separate handwriting rectangles or a new drawing engine. The active unit may draw within its own confirmed question fragments and existing linked shared stimulus boxes only, including linked boxes on another page. Key draft ink and submitted evidence to the answering unit and its revision, not the shared stimulus ID alone. Switching from `1(b)` to `1(c)` must hide `1(b)`'s annotations on the shared diagram and restore only `1(c)`'s own draft, if any. Returning to `1(b)` restores its own draft. Erase, undo, clear, export and save are scoped to the active unit; no shared or cross-unit ink mutations. Preserve the existing revision-scoped replacement confirmation for a saved answer.

**Stimulus appearance.** Render existing shared stimulus overlays with a fixed neutral dashed border. They must remain visually distinct from actual question boxes and must not inherit any answered, selected, correct, incorrect or other grading/status color. Reuse the existing overlay style path; no new status category or styling preference.

**Global Draw mode.** Move the toggle from the per-question answer/chat bar to a persistent **Draw mode** button in the top-right of the PDF viewer toolbar. Keep it enabled when changing selected questions within the open paper. In Draw mode, starting a pen stroke inside any confirmed question box automatically selects its unit, updates the `Writing for: …` indicator, and begins the stroke immediately (no separate click to select first); retain the existing saved-answer replacement warning where applicable, before admitting ink. Keep previously selected units' unsaved drafts intact. A stroke beginning inside a shared stimulus box is the exception: never auto-select or switch units from a stimulus. Admit ink to the currently selected unit only if that unit has an existing link to the stimulus; otherwise do nothing. No active unit also means no stimulus ink. Outside admitted boxes, preserve existing non-drawing interactions and clipping; a stroke cannot cross into another unit's box. Keep touch/wheel behavior and existing shortcuts unchanged.

**Clean crop versus full answer.** Keep the expanded question box and full ink-bearing region unchanged, including work near the bottom of the writable region. For the clean PDF question source crop used by the grader, trim trailing blank working-space margins locally before resizing to existing image limits. Preserve all printed prompts, marks, diagrams, axes and relevant context; if the blank margin cannot be identified reliably, retain the source rather than cut content. This is a crop-time operation, not another stored rectangle or Vision call. Do not apply this trimming to the composited PDF + ink answer export in Section 6. Trimming the clean source prevents unused tall writing areas from causing unnecessary downscaling of small exponents, fractions and signs. Test that zoom, scrolling and question switches still work.

## 8. Implementation order (after approval)

1. Update the master specification and version first; preserve concurrent work. Add the shared model picker above the collapsed individual selectors using the current routing table; test bulk and individual assignment, mixed display, and existing overrides. No model-mode toggle/state.
2. Add the optional schema switch, one `requiresVisualGrading` boolean on each source fragment, scheme crop rectangles, and the working-space prompt clarification. Test OR across matched fragments, manual repair, source matching, continued fragments and non-overlapping drawable regions. Require reanalysis for records missing classification.
3. Extend existing crop handling with one rectangle-based scheme source representation, on-demand rendering and clean question margin trimming. Move Draw mode to the top-right PDF toolbar; implement immediate question auto-select/inking, linked-stimulus non-switching and per-unit revision-isolated drafts, and neutral dashed stimulus overlays using existing boxes and links. Replace handwriting recognition/transcription and ink-only export with direct composited PDF + ink PNG persistence and grading, limited to ink-bearing admitted boxes. Enable the visual branch of the current grader with separate clean question/scheme crops, the composited answer and its contradiction-review instruction in one Grade request. Audit all downstream answer-revision consumers for image answers (including empty-answer validation, Practice previews and exports); verify Practice snapshots and grade revision behavior. No new grading engine, stimulus box type/detection prompt or visual-retry UI.
4. Validate offline with the existing tests, typecheck, build and relevant desktop acceptance scripts. Only after separate authorization, compare representative text, maths and diagram questions on the same answers and schemes: accuracy, visual classification misses, review/retry rate, latency, input/output cost and cost per valid grade. Revisit a visual-retry flow only if these tests show frequent misses; it is not a v1 requirement. No live calls during implementation or a promise of savings before measurement.

## 9. Acceptance and review decisions

- The shared picker is visible by default above the collapsed individual selectors; selecting a model assigns it to all three independent roles. Editing one role changes only that assignment and updates the common/mixed display. Expanding or closing settings never changes saved models; no existing provider credentials or choices are lost.
- Classification uses one boolean per source fragment; missing classification requires reanalysis. If any applicable fragment requires vision, the schema forces vision, or the answer is handwriting, both source crops are supplied. A text-only grade avoids images. Missed visual context uses the existing review outcome without a new retry flow.
- Manual scheme correction keeps the selected rectangles, PDF identity and reviewed Markdown together across restart; Cancel/Restore and multi-page corrections stay correct. Automatic and manual crops render on demand; independent Practice snapshots retain source bytes. A material contradiction in supplied text/image evidence is handled by the Grader's review response, not an Apply-time check.
- A handwritten equation, graph, annotated diagram or ticked printed checkbox is saved, previewed, exported and graded only from the submitted composited PDF + ink answer image. The export contains the original printed context and only the submitted unit's strokes in its ink-bearing question/linked stimulus boxes; unrelated empty boxes, other units' ink and UI overlays are absent. Verify multi-fragment crops, full working-space ink and normal PDF colors, including in inverted display mode. One Grade request supplies the composited answer and separate clean question/scheme crops with Markdown. There is no OCR call, transcription review or optional text copy. Save without grading makes no AI call. Stale, missing or invalid evidence fails closed; truly empty answers remain ungradable. Existing v3 mark and scope validation is unchanged.
- Calculation boxes include assigned blank working space without overlapping other tasks or shared stimuli. Shared stimulus overlays remain fixed neutral and dashed regardless of question selection, answered state or grade; no new box types or stimulus-detection rules. Drawing is admitted only inside a unit's own confirmed boxes or its linked shared stimuli.
- The top-right PDF toolbar Draw mode stays enabled across question changes. A stroke on another question auto-selects it, updates `Writing for: …` and starts immediately, subject to the existing saved-answer replacement confirmation. Unsaved drafts survive switching. Drawing on a shared stimulus never switches questions; it affects only the currently selected linked unit, and does nothing for an unlinked or absent selection.
- Verify shared-stimulus isolation for `1(b)` and `1(c)`: switching hides the other unit's annotations, switching back restores its draft, and erase/undo/clear/save/export do not mutate or include another unit's ink. Verify clipping, zoom and scrolling, including continuation pages.
- Clean PDF question crops trim trailing blank space without losing printed content or reducing the student's drawable area or full composited answer image. Clean question and scheme evidence remains unmarked and separate from the answer.
- Keep these proposed decisions open for owner review: exact schema checkbox/field name and answer/Practice image retention limits using existing asset policies. Visual-retry UX is deferred pending Step 4 evidence. Do not implement unrelated improvements or introduce a generalized routing framework.

Current-code basis: `src/shared/types.ts` (role overrides), `src/app/renderer/ui/App.tsx` (model selection), `src/app/main/analysis/schema-parser.ts` (language-only frontmatter), `resources/agents/vision.md` (question boxes and v3 scheme envelope), `src/shared/analysis.ts` (scheme regions and fragments), `src/app/main/analysis/manual-scheme.ts` (manual corrections), `src/app/main/grading/grader.ts` (shared grade contract and diagram inputs), `src/app/renderer/ui/paper-handwriting.ts` and `AnswerPanel.tsx` (drawing and recognition), and `src/app/main/analysis/practice-capture.ts` (source crops).
