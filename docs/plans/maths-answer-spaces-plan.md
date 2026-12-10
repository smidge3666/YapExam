# Mathematics Papers & Detached Answer Spaces — Implementation Plan

**Status:** Implemented on `feat/maths-answer-spaces` (2026-12-10). Automated offline acceptance passed; authentic paired-paper and native manual acceptance remain outstanding. Keep this plan until those checks are complete.

References: [BUG-detached-answer-spaces.md](../known-issues/BUG-detached-answer-spaces.md), [analysis.md](../analysis.md), [grading.md](../grading.md), [architecture.md](../architecture.md), [product.md](../product.md).

---

## 1. Goal & Locked Decisions

Make YapExam work cleanly for **SPM Mathematics, SPM Additional Mathematics, and any universal mathematics paper** across all three real-world layouts:

1. **Inline per-subpart answer spaces** (e.g. `(a)` + lines, `(b)` + lines) — keep separate units (unchanged).
2. **Detached / shared answer spaces** (e.g. `(a)`, `(b)`, `(c)` or `(i)`, `(ii)`, `(iii)` printed tightly together, followed by one shared `Jawapan / Answer:` region on the same page, next page, or spanning multiple pages) — group those subparts into **one gradable unit** linked to that shared `answer_space` so the student writes `(a)`, `(b)` / `(i)`, `(ii)`, `(iii)` naturally in one flow and gets Error Carried Forward (ECF) grading.
3. **No printed answer spaces at all** (e.g. SPM Add Maths Paper 2, STPM, A-Level compact question sheets) — keep independently assessed subparts **separate** units, answered via a per-unit **side-by-side Answer Sheet** in Draw Mode.

### Locked Owner Decisions
- **No-answer-space papers:** Keep independently assessed subparts **separate** (`(a)`, `(b)`, `(c)` each get their own Answer Sheet).
- **Tick-only schemes on merged multi-part units:** When a grouped unit's question fragments establish an unambiguous required sum (e.g. `(a) [2 marks]` + `(b) [3 marks]` = `5`) and the scheme only prints point ticks (`K1`, `N1`, `M1`, `A1` → `unknown`, no contradiction), **admit the sum from the question** (consistent with single-part `printed_total` behavior).
- **Full approved scope:** Include the side-by-side Answer Sheet, vertical ink-trimming in `exportInk`, toolbar jump buttons (`Answer space · N` / `Question · M`), manual question repair `answer_space` support, and bundled Mathematics schemas.
- **Universal architecture:** Keep all exam-specific conventions (SPM `K`/`N`/`P` vs `M`/`A`/`B`, ECF wording, etc.) inside schema Markdown in `resources/schemas/`, never hardcoded in TypeScript.

---

## 2. How Answer-Space Detection Works (and Honest Limits)

Stage 2 cannot invent geometry; **Stage 1 (Vision)** observes boxes and **Stage 2 (Paper Structure)** links them across pages:

1. **Stage 1 — Physical observation:** Vision emits `kind: "answer_space"` with its exact `[x, y, w, h]` rectangle whenever a page contains a labelled writing area (`Jawapan / Answer:`, `Ruang Jawapan`), ruled/dotted lines, a framed answer box, a graph grid, or a deliberate open writing area beneath a question or beside `"For Examiner's Use"`.
2. **Stage 2 — Whole-paper linking:** Seeing pages `1..N` in physical order with quantized `[x, y, w, h]` boxes and page states, Stage 2 links one or more `answer_space` fragments (same page, next page, or multi-page) to a unit using:
   - **Uninterrupted physical sequence** (all `answer_space` regions after Question 5 and before Question 6 with no new question label or unknown gap in between), or
   - **Explicit printed reference/label** (e.g. `"Answer for Question 5"` / `"Jawapan untuk Soalan 5"` or a labelled graph grid).

### Known Limits (Fail-Safe Behavior)
- **Pixel-pure white pages (`local_blank`):** Pages with literally zero non-white pixels bypass Vision and produce no fragments. Real SPM answer pages almost always contain headers, page numbers, lines, or `"For Examiner's Use"`, so they reach Vision.
- **Unlabeled generic answer pages at the end of a PDF** (e.g. appended `Buku Jawapan` sheets with no question numbers): Stage 2 disposes them as `non_task` (`rough_work`) rather than guessing ownership.
- **Failed or unselected page in a gap:** Stage 2 and Stage 3 never bridge an unknown gap to attach a detached answer space.
- **Fallback for all edge cases:** Both the **side-by-side Answer Sheet** and **Manual Question Repair** (`answer_space` selection) guarantee the user is never blocked even if Vision misses an unlined space or the PDF has no answer boxes.

---

## 3. Detailed Implementation Plan

### Step 1 — Stage 1 & Stage 2 Prompts (`vision.md`, `paper-structure.md`)
**Files:**
- [vision.md](../../resources/agents/vision.md)
- [paper-structure.md](../../resources/agents/paper-structure.md)

**Changes:**
1. **`vision.md` (v4 section):**
   - Clarify that a detached or shared writing region (e.g., a large `Jawapan / Answer:` area below multiple subparts, on a following page, a graph grid, or an open writing area beside `"For Examiner's Use"`) must be emitted as its **own** `kind: "answer_space"` fragment rather than absorbed into the last subpart's prompt box or discarded as page furniture.
2. **`paper-structure.md`:**
   - Add disposition variant `{ id: Alias; kind: "answer_space"; unit: Key }` (question slot only).
   - Update unit granularity policy:
     - Split independently assessed subparts when each has its own distinct answer space **or** when the paper has no printed answer spaces at all (separate answer-booklet layout).
     - Group subparts into **one gradable unit** when they share a single undivided detached `answer_space` (same page, next page, or consecutive answer pages), attaching those `answer_space` fragments to that unit.
     - Dispose generic unlabeled back-of-paper answer pages as `non_task` (`rough_work`), and never attach across a `failed`/`unselected` page gap.
   - Update allocation note: `required_sum` may cite unambiguous question-side subpart badges when scheme marks either corroborate the sum or are tick-only without contradicting it.

---

### Step 2 — Stage 3 Types, Validation, Assembly & Projection
**Files:**
- [paper-structure-types.ts](../../src/app/main/analysis/paper-structure-types.ts)
- [paper-structure-validation.ts](../../src/app/main/analysis/paper-structure-validation.ts)
- [paper-structure-assembler.ts](../../src/app/main/analysis/paper-structure-assembler.ts)
- [structure-projection.ts](../../src/app/main/analysis/structure-projection.ts)
- [gradable-unit.ts](../../src/shared/gradable-unit.ts)

**Changes:**
1. **`Disposition` & `GradableUnit`:**
   - Add `| { id: Alias; kind: "answer_space"; unit: StructureKey }` to `Disposition`.
   - Add optional `answerSpaces?: { pageKey: string; pageNumber?: number; partIndex?: number; box: Box; fragmentId?: string }[]` to `GradableUnit`.
2. **Validation (`paper-structure-validation.ts`):**
   - Parse and validate `kind: "answer_space"` (`slot === "question"` only; valid unit key; connected in the dependency graph for quarantine; checked for non-overlapping ownership across distinct units in `directByPage`; included in `unknownGap` coverage checks).
   - Keep `answer_space` out of `directQ` so blank/header answer spaces do not affect `questionText`, `laneProof`, or canonical unit anchors.
   - **Fix `laneProof` & `required_sum`:**
     - On the `scheme` lane, allow summing distinct, non-overlapping, labeled fragments carrying clean `local` or `total` mark badges (still rejecting `ambiguous`, `ticks`, or `alternative` cues).
     - Admit `required_sum` when:
       - Both lanes corroborate the exact same amount (`supported(qp) && supported(sp)` — whether either or both are `total` or `sum`), **or**
       - Question establishes an unambiguous required sum (`qp.kind === "sum" && supported(qp)`) and the scheme is tick-only (`sp.kind === "unknown"`, no conflict/contradiction).
3. **Assembly (`paper-structure-assembler.ts`):**
   - Collect `answer_space` fragments into each unit's `answerSpaces` in physical order.
   - Keep `unit.fragments` (prompt tasks + clickable bilingual aliases) and `unit.questionText` clean (no `"Jawapan / Answer:"` noise).
   - Include `answerSpaces` in `sourceToUnit` for reverse lookup, and OR `requiresVisualGrading` from any `answer_space` that explicitly flags visual evidence (e.g. printed graph axes or table to complete).
4. **Projection (`structure-projection.ts`):**
   - Verify `unit.answerSpaces` against immutable v4 page observations in `checkSource` alongside `fragments` and `stimulusSources`.
   - Keep `anchors(u)` derived from canonical task `fragments` so attaching/fixing an answer space preserves unit identity.
   - Project manual `answerSpaceRegions` from `ManualQuestion` onto `unit.answerSpaces`.

---

### Step 3 — Grading & Practice Integration
**Files:**
- [grade-task.ts](../../src/app/main/grading/grade-task.ts)
- [grader.ts](../../src/app/main/grading/grader.ts)
- [grader.md](../../resources/agents/grader.md)
- [practice-capture.ts](../../src/app/main/analysis/practice-capture.ts)

**Changes:**
1. **Clean crops (`grade-task.ts`):**
   - `structuredQuestionLinks` continues cropping `unit.fragments`, `unit.stimulusSources`, and `unit.figureSources` — blank `answerSpaces` are **not** sent as clean question crops (avoiding wasted slots).
   - If an `answer_space` has `requiresVisualGrading: true` (e.g. a printed graph grid or completion table), include its crop only when needed (or when the answer is text-only rather than a composited handwriting PNG that already contains that background).
   - Bind `unit.answerSpaces` metadata into `sourceDigest` when visual evidence depends on it.
2. **Image cap (`grader.ts`):**
   - Raise `C.maxImages` from `8` to `16` (retaining existing per-image and total payload caps) so multi-part grouped questions do not fail with `E.GRADE_IMAGE`.
3. **Grader prompt (`grader.md`):**
   - Add concise guidance for multi-part units answered in one shared space or Answer Sheet: match student-written subpart labels (`(a)`, `(b)`, `(i)`, `(ii)`, etc.) to the corresponding rubric subparts, apply printed follow-through / ECF rules, and identify each subpart clearly in item IDs and reasons.
4. **Practice snapshots (`practice-capture.ts`):**
   - Keep blank `answerSpaces` excluded from captured question card images so Practice previews remain focused on the question prompt and stimulus.

---

### Step 4 — Overlay, Toolbar Jumps, Side-by-Side Answer Sheet & Ink Trimming
**Files:**
- [overlay-evidence.ts](../../src/app/renderer/pdf/overlay-evidence.ts)
- [controller.ts](../../src/app/renderer/pdf/controller.ts)
- [pdf-viewer.css](../../src/app/renderer/ui/pdf-viewer.css)
- [paper-handwriting.ts](../../src/app/renderer/ui/paper-handwriting.ts)
- [handwriting.ts](../../src/app/renderer/ui/handwriting.ts)
- [QuestionPaper.tsx](../../src/app/renderer/ui/QuestionPaper.tsx)
- [PdfViewer.tsx](../../src/app/renderer/ui/PdfViewer.tsx)

**Changes:**
1. **Answer-space overlays (`overlay-evidence.ts`, `controller.ts`, `pdf-viewer.css`):**
   - Emit `unit.answerSpaces` (and `unit.manualQuestion?.answerSpaceRegions`) in `boxesByPage` as clickable, drawable boxes for `unit.unitId`, tagged `isAnswerSpace: true` so CSS renders a clean subtle answer-region border without duplicating the full question header/badge chrome.
   - `admitsInk` / `admitsStoredInk` admit strokes on `answerSpaces` automatically via `box.unitId === unitId`.
2. **Toolbar jump buttons (`QuestionPaper.tsx`):**
   - Following the existing `Stimulus · N` and `Figure · N` button pattern, render **`Answer space · N`** buttons when the selected unit has detached `answerSpaces` on other page(s), plus **`Question · M`** when jumping back to the prompt page(s).
3. **Side-by-side per-unit Answer Sheet (`QuestionPaper.tsx`, `handwriting.ts`, new `AnswerSheet.tsx`):**
   - Extend `activePanel` in `QuestionPaper.tsx` (or add a toggleable pane sharing the existing resizable right-hand panel slot) with **`Answer sheet`** (`"sheet"`), showing a clean white/lightly-ruled drawing surface for the currently selected unit.
   - Wire strokes directly into the existing `HandwritingController` using a virtual fragment (`pageNumber: 0`, `sourceId: "answer-sheet"`, `box: [0, 0, 1, 1]`, logical page dimensions e.g. `1200 × 1600`, optionally expandable with a simple "+ Page" if needed).
   - Reuses all existing pen preferences, pressure sensitivity, eraser, undo/clear, keyboard shortcuts, replacement warnings, and `handwriting:save` IPC — zero backend/storage changes.
   - Update `exportInk` (`handwriting.ts`) to render virtual Answer Sheet fragments on a clean white (or faintly ruled) canvas without calling the PDF rasterizer, appended in order after any on-PDF strokes for that unit.
4. **Vertical ink-trimming (`handwriting.ts`):**
   - In `exportInk`, for `answer_space` and Answer Sheet fragments, crop unused trailing vertical whitespace below the lowest stroke (preserving a generous margin, e.g., ~8% of box height or ≥ 48 px, and keeping the top printed header/lines down to the last stroke) before stacking into the 2048 px PNG so small math symbols (`x²`, `dy/dx`, fractions) stay legible across multi-page working.

---

### Step 5 — Manual Question Repair: Optional Answer Space Selection
**Files:**
- [analysis.ts](../../src/shared/analysis.ts)
- [manual-question.ts](../../src/app/main/analysis/manual-question.ts)
- [session-analysis.ts](../../src/app/main/analysis/session-analysis.ts)
- [question-repair.tsx](../../src/app/renderer/ui/question-repair.tsx)

**Changes:**
1. Add optional `answerSpaceRegions?: SchemeRegion[]` to `ManualQuestion` and `QuestionRepairApply` / preview payloads.
2. In `question-repair.tsx`, add an optional **"Select answer space"** (`mode: "answer_space"`) band alongside existing `"question"` and `"stimulus"` selection modes (same cross-page drag selector).
3. Validate `answerSpaceRegions` in `manual-question.ts` (valid page numbers, bounds, no overlap with another unit's regions) — no Vision image upload needed for blank answer spaces during `questionRepair:read`.
4. Include `answerSpaceRegions` in `sameQuestionScope` and project them onto `unit.answerSpaces` in `structure-projection.ts`.

---

### Step 6 — Bundled Mathematics Schemas
**Files:**
- `resources/schemas/spm-maths-en.md`
- `resources/schemas/spm-maths-ms.md`
- (and optionally `resources/schemas/generic-maths-en.md`)

**Changes:**
- Set `visionGrading: true` in YAML frontmatter so mathematical notation, graphs, diagrams, and geometric constructions always route via Vision.
- Document mathematics marking conventions in Markdown prose (never in TypeScript):
  - Method / accuracy / independent mark codes (`K`, `N`, `P` in SPM; `M`, `A`, `B` universally).
  - Error Carried Forward (ECF) / follow-through rules across subparts in a shared answer space.
  - Equivalent algebraic, fractional, surd, and decimal forms; tolerance/rounding instructions; graph/sketch criteria.
  - Matching student-labeled subparts `(a)`, `(b)`, `(i)`, `(ii)` inside a single answer area.

---

## 4. Verification Plan

### Automated Offline Checks
Run in `/home/psyop/Projects/yapexam`:
```bash
npm test && npm run typecheck && npm run build
```

New focused offline tests to add:
1. **`paper-structure-validation.test.ts`:**
   - Valid `answer_space` disposition on question slot; rejected on scheme slot; overlap across two units quarantined; unknown gap between task and `answer_space` blocked.
   - Multi-part `required_sum`: `(a)[2] + (b)[3] = 5` admitted with matching local scheme badges (no `"Total"` keyword); admitted with tick-only scheme (`K1`/`N1` → `unknown`); rejected on contradiction (`5` vs `6`) or alternative cues.
2. **`paper-structure-assembler.test.ts` & `structure-projection.test.ts`:**
   - `answerSpaces` projected cleanly without polluting `questionText` or task `anchors`; manual `answerSpaceRegions` overlaid and verified on read.
3. **`grade-task` / `grader` tests:**
   - Blank `answerSpaces` excluded from clean question crops; `maxImages` allows up to 16 images; visual `answerSpaces` (e.g. graph grid) preserve visual routing.
4. **`overlay.test.ts` & `handwriting.test.ts`:**
   - `answerSpaces` admit ink for their owning unit; virtual Answer Sheet strokes export cleanly without a PDF rasterizer; vertical trimming preserves margin and all ink strokes within `2048 px` / `4 MiB`.
5. **`manual-repair-v4.test.ts`:**
   - Adding/fixing a question with optional `answerSpaceRegions` validates bounds, rejects overlaps, and projects drawable regions.
6. **`schema-files.test.ts` / `schema-service.test.ts`:**
   - Bundled Maths schemas parse cleanly with valid frontmatter (`language`, `visionGrading: true`).

### Manual Acceptance Checks
1. **Detached shared answer space:** Analyze an SPM Maths / Add Maths paper where `(a)` and `(b)` share a next-page `Jawapan / Answer:` box → verify one unit is created, `Answer space · N` jumps to it, writing `(a)` and `(b)` directly on that page saves and grades cleanly with itemized marks.
2. **No-answer-space paper:** Open a compact paper (e.g. SPM Add Maths Paper 2) → verify `(a)`, `(b)`, `(c)` stay separate units → open the side-by-side **Answer sheet**, write while reading the question on the left, and confirm Save & Grade work identically to on-PDF ink.
3. **Practice snapshot integrity:** Bookmark a detached-space unit to Practice and verify the blank answer page is not baked into the Practice question card.
4. **Manual repair fallback:** Use Fix question to attach a detached answer space on a subsequent page and confirm it becomes immediately drawable for that unit.

### Post-Implementation Docs Cleanup
Once implemented and verified on a feature branch (per `AGENTS.md`), fold behavioral changes into [analysis.md](../analysis.md), [grading.md](../grading.md), [product.md](../product.md), and [known-issues.md](../known-issues.md) (closing [BUG-detached-answer-spaces.md](../known-issues/BUG-detached-answer-spaces.md)), then remove this plan file.
