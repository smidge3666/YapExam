# Paper analysis: physical fragments → whole-paper structure → verified units

**Status: Approved.** Owner-approved architecture and scope, 2026-12-09. Baseline: `3a3abd8`. Planning only; implementation awaits explicit owner go-ahead. Supersedes the previous cross-page repair proposal.

References: [reported Pahang bug](known-issues/BUG-cross-page-roman-subquestions.md), [analysis](analysis.md), [architecture](architecture.md), [product](product.md), [grading](grading.md), [testing](testing.md).

## 1. Goal and present architecture

YapExam is a universal exam harness. The question paper **and marking scheme** jointly determine what constitutes an answerable, independently gradable unit. Numbering is observed evidence, not application policy. Physical fragments are not necessarily questions, and a printed heading is not an internal database identity.

Inspection of the current implementation establishes:

- `resources/agents/vision.md` requires alphabetic-parent grading, Roman grouping and open/closed continuation hints; `page-model-caller.ts` forwards those hints. Both question and scheme lanes extract already interpreted units.
- `page-validation.ts` and `question-identity.ts` enforce numeric/letter/Roman identity, order and continuation rules; `mergeRomanFragments` unions rectangles. `pairing.ts:deriveAnalysis` then groups canonical IDs, stitches scopes/rubrics and resolves marks. A valid response can omit a visible fragment without detection.
- The existing `resources/agents/formatter.md`, `voice/formatter-task.ts` and `createFormatterCaller` clean student answers; they do **not** structure papers. However, `voice/formatter-caller.ts:createRoleChatCaller` already provides text-model routing, provider dispatch, prepared prompts, cancellation and provenance.
- `AnalysisRunner` runs two page lanes and awaits its `onSettled` hook before releasing its claim. `SessionAnalysisService.#derivePairingAfterRun` calls `deriveUnitsAndPairing`; quiet reads currently rederive locally from committed pages. `grade-task.ts` also calls `deriveAnalysis` directly. All consumers must use the same verified structure.
- `PageAnalysisDoc`, `PageAttemptDocFamily`, `AnalysisManifestDoc` and `GradableUnitDoc` already provide durable evidence/projection storage. `overlay-evidence.ts:boxesByPage` already renders each `GradableUnit.fragments` rectangle independently.

The Pahang 5(c) root cause remains unverified. Reproduce from original pages and existing offline records/fixtures before implementing; trace observation, validation, assembly and selection independently. Do not hardcode this paper.

**Target:** one pipeline, three responsibilities, no extra agent chain or success-page Vision retry loop.

```text
Question pages ─┐
                ├─ Vision → immutable page fragments ─┐
Scheme pages ───┘                                    │
                                                     ▼
                       Whole-paper text Formatter → structure proposal
                                                     │
                                                     ▼
                               deterministic validator / assembler
                                  → verified units + review regions
```

## 2. Stage 1 — Vision observes physical evidence

One target page per call, in both existing lanes. Transcribe the visible labels, paragraphs, tables, marks, figures, instructions, answer spaces and other relevant regions in physical reading order. Never infer the parent, an open/closed unit, a continuation ID, a numbering grammar, an answer unit or a shared maximum. Do not union disjoint regions. Use the same fragment shape for both slots and all observations, including unlabeled fragments.

Approved wire contract (new version; names may be refined in implementation but responsibilities may not):

```ts
type Box = [number, number, number, number]; // normalized x,y,w,h
type PhysicalKind = "text" | "table" | "figure" | "answer_space"
  | "heading" | "mark_badge" | "other";
type ObservedMarks = {
  text: string;                   // verbatim local mark text, including ticks/totals
  amounts: number[];              // explicitly printed readable mark amounts only
};
type Observation = {
  printedLabel: string | null;    // literal, case and punctuation preserved
  markdown: string;               // verbatim; empty for purely spatial regions
  box: Box;
  kind: PhysicalKind;             // visual form, NOT logical task role
  marks: ObservedMarks | null;    // null = no observed marks; unreadable text retained
  requiresVisualGrading: boolean;
  figureRefs: string[];           // page-local visible figure/stimulus references
};
type PageObservation = {
  version: 4;
  fragments: Observation[];      // physical reading order
  figures: { id: string; caption: string | null; box: Box }[];
};
```

Keep coarse fragment-level bounding boxes on **both lanes**. On question pages, keep contiguous question text, its immediately attached answer space and mark badge in one fragment. On scheme pages, keep a contiguous logical rubric block together; do not split each M1/A1/[1] tick or rubric line into its own box. Split only at distinct printed task labels, disjoint physical regions or distinct rubric entries. A detached mark-only region may be retained as its own fragment only when physically separate; do not duplicate its mark text in another fragment. Preserve printed mark text and visible totals without calculating allocations at this stage. Automatic scheme boxes remain essential for `stitchScheme` → `schemeRegions` → `#gradeBitmaps`, and manual scheme repair retains its separate user-selected regions. Preserve bilingual repetitions as distinct observations. Include headings, instructions and significant nonblank intervening pages even when no answer is apparent. Obvious page furniture may be excluded by an explicit prompt rule; do not mistake substantive content for furniture. Empty observations on nonblank pages are suspicious, not proof of a blank page. Only existing locally proven blank handling proves pixel blankness.

The host validates shape, bounded text/arrays, finite in-page positive fragment boxes, observed mark text/amounts, unique local figure references/placeholders and required visual flags. It adds immutable IDs: `fragmentId = pageRecordIdentity + ordinal`; namespace figures by page. There are no per-mark IDs or per-badge boxes. Page record identity binds run, slot, physical page, committed observation revision/digest. IDs are never model-generated labels. Preserve the original page and attempt provenance; no source text in routine diagnostic logs.

Remove predecessor metadata from new ordinary extraction. The existing page-level retry policy remains for genuinely failed reads (transport/invalid structure), target-only; no visual context needed to establish hierarchy. No retries of successful pages, no neighboring-image reconciliation, no whole-paper Vision pass. Explicit manual repair remains a separate existing user action. Conservation begins with committed observations; it cannot prove that Vision noticed everything on the image.

## 3. Stage 2 — Whole-paper text Formatter

After both selected page lanes settle, submit a compact text-only JSON input containing **both** ordered page lists, including exact labels, verbatim Markdown, quantized layout/box metadata, physical kinds, fragment-level mark observations, figure captions/references, page status and selected-range gaps. Images are not sent. Provide the pinned schema's exam conventions as reference data, not as instructions that override the new protocol. Preserve page order within each slot; do not infer adjacency from concatenation across gaps.

The existing answer formatter remains unchanged for normalization. Reuse its configured Formatter model/subject override and shared `createRoleChatCaller` transport, with a dedicated paper-structuring prompt (`resources/agents/paper-structure.md`) and analysis-owned durable finalization task. This is not another user-configurable model role or another transcription. Explicitly distinguish prepared prompt, structured output limits and analysis timeout from answer formatting's current 24,000-character output/128 KiB message limits and 60 s deadline. Preserve provider support restrictions, guard accounting, cancellation and routing; no implicit fallback provider. Resolve and pin the route and prompt at analysis start.

### Input and output contracts

Full immutable fragment IDs and exact floating-point rectangles stay in host storage. For Stage 2 only, use deterministic compact aliases (e.g., Q7.4 or S3.12 for the fourth question-page-7 fragment or twelfth scheme-page-3 fragment), mapped bijectively to the pinned snapshot's FragmentIds. Quantize all text-pass boxes to integers 0–1000; never use these approximations for rendering or cropping. Host checks aliases against that exact input digest and converts accepted references back to full IDs before persistence. No alias survives a different snapshot as authority.

```ts
type FragmentId = string; // immutable host identity
type Alias = string;      // compact wire reference, bijective to FragmentId
type Key = string;        // response-local unit/group key, not a persisted unitId
type QuantizedBox = [number, number, number, number]; // 0–1000
type StructureInput = {
  version: 4;
  inputDigest: string;
  schema: { id: string; digest: string; body: string } | null;
  pages: {
    slot: "question" | "scheme";
    pageNumber: number;
    state: "observed" | "proven_blank" | "failed" | "unselected";
    fragments: (Omit<Observation, "box"> & {
      id: Alias; box: QuantizedBox;
    })[];
    figures: { id: string; caption: string | null; box: QuantizedBox }[];
  }[]; // physical gaps explicit
};
type Disposition =
  | { id: Alias; kind: "task" | "rubric"; unit: Key }
  | { id: Alias; kind: "shared_rubric"; units: Key[] }
  | { id: Alias; kind: "shared_rubric"; group: Key }
  | { id: Alias; kind: "stimulus"; units: Key[] }
  | { id: Alias; kind: "duplicate"; of: Alias;
      reason: "bilingual_alias" | "redundant_copy" }
  | { id: Alias; kind: "non_task"; reason: "instruction" | "reference" | "rough_work" | "furniture" | "other" }
  | { id: Alias; kind: "unresolved"; candidates: Key[]; reason: string };
type Allocation = {
  maximum: number | null; // proposed, never an invented amount
  basis: "printed_total" | "required_sum" | "unknown";
  sources: Alias[];       // supporting fragments, converted to FragmentId[] in host
};
type StructureOutput = {
  version: 4;
  inputDigest: string;
  units: { key: Key; displayLabel: string; parent: Key | null;
    complete: boolean; uncertain: boolean; allocation: Allocation }[];
  groups: { key: Key; displayLabel: string; parent: Key | null;
    requirement: "all" | "choice" | "unknown";
    instructionRefs: Alias[]; allocation: Allocation }[];
  dispositions: Disposition[];
};
```

Units are proposed gradable leaves; groups are non-gradable structural/choice metadata in v1. Parent keys form a forest of arbitrary depth. No fixed label types or levels. Display labels may be composed from observed labels; preserve literal originals. Primary dispositions supply membership and alignment evidence; no redundant labelEvidence or general evidence arrays. Each allocation has only its supporting source references and a proposed maximum/derivation. Unknown amounts remain null. The Formatter does not return new transcription, rectangles, grades or persistent IDs.

Each fragment receives exactly one primary disposition, including scheme fragments. Task/rubric fragments align to one unit; a shared rubric note/header may instead reference multiple units or a group once. Group-wide notes resolve to the group's descendant units for rubric context; neither shared notes nor stimuli create additional ownership or credit. Duplicate links refer to canonical same-slot observations of the same content; distinct repeated tasks must not be collapsed merely because their labels match. A verified question-side bilingual_alias of a task is clickable and shares that unit's answer; a redundant_copy never becomes another clickable task. Scheme duplicates remain evidence only, not extra rubric text or marks. All duplicates retain original geometry in storage. Unit/group allocations may cite observed fragments, but repeated translations and question/scheme corroboration do not add marks.

### Structuring policy

Infer the numbering grammar and hierarchy from both papers, local layout, instructions, section boundaries, wording and mark distribution. Treat numbering and order as evidence, not rigid syntax. The scheme is strong evidence of independently assessable units, not permission to invent missing questions or rewrite the question's printed labels. Separate scheme point codes from actual independently assessed tasks.

- If the scheme independently assesses two children and question observations distinguish their answer areas, produce two units under an optional non-gradable parent. If one rubric jointly assesses several prompts, produce one multi-fragment unit with one rubric and one answer. Preserve observed group caps and choices as metadata and retain existing per-unit rubric dependencies; if allocation or alignment cannot be justified, flag review rather than split a shared score. Do not implement new choice-group scoring or selection enforcement in v1.
- Distinguish letter `(i)` in `(h),(i),(j)` from a Roman child using both papers and surrounding grammar. Do not implement either interpretation in TypeScript.
- Unlabeled paragraphs, table continuations and answer spaces can belong to an earlier unit when wording/layout and the scheme establish the link. Nonblank reference, rough-work, or stimulus pages need explicit dispositions; they are not treated as blank. A graph grid may be an answer area or stimulus. Cross such pages only with positive evidence; never bridge missing/failed/unselected evidence as if known.
- A missing scheme, incomplete selected coverage, contradictory rubric, unresolved label, or unclear bilingual relationship is explicit uncertainty. Preserve independently supported regions; no fabricated completion or grade readiness.

## 4. Stage 3 — Deterministic verification and assembly

Replace new-version `deriveAnalysis` identity inference with a pure validator and assembler consuming the exact observed snapshot and structure proposal. Do not implement another heuristic grammar resolver. On deterministic validation failure only, allow the single bounded Stage 2 text repair described below.

Enforce universal invariants before publishing:

1. **Conservation:** input digest/version and run match. Compare fragment ID multisets across both slots: every observed ID appears in exactly one disposition, no unknown IDs, duplicates or omissions. Check compact aliases against the host bijection; there is no per-badge conservation ledger. Shared references do not confer task ownership or additional score.
2. **Referential integrity:** unique keys, existing endpoints, no hierarchy/duplicate cycles, units are leaves, legal slot/role combinations, no dangling allocation or instruction references, duplicates point to canonical same-slot fragments, and shared context is explicit. Shared rubric notes must target existing units or a group, not both; bilingual_alias is clickable only when its canonical question fragment is a task. A gradable unit requires grounded task and rubric sources. An empty or uncertain grouping cannot grade. Conflicting physical evidence or incomplete coverage must not masquerade as verified completeness. Validate provided evidence relationships without interpreting a particular label grammar.
3. **Mark accounting:** verify each proposed maximum against its supporting immutable fragment mark text/amounts. A printed_total must match an explicit observed amount with compatible scope; a required_sum must be reproducible from distinct canonical, independently additive, unambiguous fragment allocations on one side of the paper with complete coverage. Do not sum every numeric mark tick in a rubric block. Compare question and scheme totals as corroboration, never add them; deduplicate bilingual copies, repeated totals and overlapping references, reject contradictory totals, and prohibit reusing the same additive source across separate independently scored units. A source may corroborate group metadata or shared notes without contributing additional credit. Alternatives, subtotals and group caps are not extra earned marks. If the printed scope/amount or derivation is ambiguous, unsupported or unreadable, leave the affected maximum unresolved/review; never divide a total or infer a missing value by subtraction. No global per-mark tracking. Preserve existing per-unit/child maximum checks and explicit manual maximum confirmation; group maxima are structural observations only, not enforced grading caps.
4. **Geometry and provenance:** build `GradableUnit.fragments` from every assigned question fragment (plus verified clickable bilingual_alias task regions, never redundant_copy) using the original page and exact box, stable fragment ID and source index. Never union boxes, infer rectangles or span unrelated regions. Keep shared stimulus and scheme source references distinct. Preserve exact coarse scheme boxes in `schemeRegions` for automatic/manual visual crops, including applicable shared rubric blocks (deduplicated per unit). Assemble verbatim text and rubric in physical order, canonical bilingual text once with original alternatives retained as evidence. OR explicit visual classifications across necessary question, rubric and stimulus sources; unknown classification blocks unsafe routing.
5. **Failure handling:** strict failure of malformed/foreign/stale proposals, invalid global graph or unverifiable partition prevents publication as verified. For a missing/double-assigned ID, quarantine that fragment and all affected units and retain it as unresolved; publish unrelated units only if their complete independent partition and references can be verified. If isolation cannot be proved, conservatively retain all observations as review-only. Do not silently pick the first assignment or drop the ID. Final published dispositions still conserve every input fragment ID; mark provenance and contradictions remain reviewable. Log bounded reason codes/counts. This verifies structure, not semantic truth or OCR completeness.

### One bounded text-only repair

Before committing a proposal, if Stage 3 reports deterministic validation errors (missing/duplicate IDs, unknown aliases, malformed references, invalid hierarchy, unsupported allocation), allow at most one additional Formatter call for the pinned input digest. Send the original compact input, the invalid proposal where parseable, and Stage 3's exact bounded error list (structured codes, field paths and affected aliases/keys; no raw source in logs). Request a complete corrected proposal, not an incremental patch. Verify it from scratch against the same immutable snapshot. Recheck context/output capacity, existing request/budget guards, durable dispatch accounting, cancellation and staleness before admission. No retry after a sticky transport stop or uncertain receipt; no semantic guess/retry for ordinary unresolved evidence, no third automatic call. If repair fails, is inadmissible or is cancelled, retain raw observations and apply conservative quarantine/review. Never call Vision to repair a successful page.

### Assembled output / identity

Retain the existing `GradableUnit` interface where possible: opaque host-owned `unitId`, separate `printedUnitId` display label, source fragments, question text, rubric, resolved marks, visual flags, drift/review state. Add stable `fragmentId` source references for question/rubric/stimulus and lightweight group/choice metadata. Preserve existing per-unit child caps where explicitly grounded; never parse a Roman suffix or turn structural group maxima/choices into new cross-unit grade constraints. The old `box` compatibility field may be the first region, not authoritative geometry. Return a separate lightweight review-region projection (`fragmentId, pageKey, box, reason, candidateUnitIds`) alongside units and pairing, with no answer address. Extend the existing IPC/read model, not a second analysis system.

Host derives stable run-local opaque IDs from verified question source anchors, not Formatter keys or display strings. Repeated labels in different sections are legal distinct occurrences. Persist the source-to-unit mapping. During failed-page retry, reuse IDs only for unambiguous same-unit associations; if a new proposal splits/merges or ambiguously changes an answered/repaired unit, retain the prior answer and correction and flag the conflict for review. Never silently move, split, merge or erase saved answers. Grading digests bind effective source evidence, structure revision and repair revision, so changed evidence invalidates stale grades. Historical answers and grades remain intact.

## 5. Integration, persistence and lifecycle

One durable structuring result per run/input digest, in the existing session Harness (one run-scoped document, no new database). Store input digest, version, accepted proposal or review projection, route/prompt provenance, usage, status and attempt identity; persist the one-repair admission/outcome so reopen/resume cannot reset it. Bind the digest to selected physical scope, committed page revisions/statuses, PDF hashes, schema snapshot and prompt contract. Persist verified projection and manifest status together; retain raw page/attempt evidence. No successful page replacements.

Use the runner's existing settled hook and claim: show **Extracting pages → Structuring paper → Ready / Needs review**. During extraction, raw regions may be previewed as non-gradable; no provisional answers based on unverified grouping. Do not mark final analysis ready until the structure result is committed. On stop/departure, cancel or prevent admission of the structuring task; keep observed pages. Resume explicitly from committed evidence, with no replay of uncertain provider dispatch. A structuring failure retains observations and existing manual repair access; an eligible explicit Retry structuring after an interrupted/failed attempt reuses observations without any Vision reread, does not replay uncertain dispatches or reset the one-validation-repair allowance for the same digest. After a failed validation repair, use quarantine/manual review rather than repeated automatic attempts. Existing failed-page retry re-extracts only failed targets; if evidence changes, one explicit run-scoped structure pass on the new digest is required. Same digest reopening/quiet reads never dispatch a model. Bind admissions, write checks, progress, grade/answer busy checks and shutdown to both stages.

Manual question/scheme repair stays authoritative as a separate overlay on verified automatic evidence. Keep removals as explicit user dispositions (not erasure of raw evidence). Preserve user fixes, current stable IDs and saved answers; apply existing correction/digest invalidation logic. Update printed-label validation for arbitrary bounded Unicode labels, and match repaired questions to explicit rubric references, not guessed root prefixes. If ambiguous, require existing repair/review flow. Use existing Select/Fix/Restore and scheme correction surfaces; allow a review region to open the existing selection flow. No new modal or general hierarchy editor.

## 6. Large papers and request budgets

Default: one whole-paper text call per settled snapshot, with both sides included, plus at most one validation-triggered text repair. This is much cheaper in image volume than whole-paper Vision, but adds text input, output and latency. Estimate the serialized UTF-8 payload and tokens using the routed model's known context limit (conservative estimate if no tokenizer), reserve output proportional to fragment/unit counts plus reasoning and safety headroom; use compact aliases, quantized geometry and minimal source arrays; respect configured max output, provider byte cap and analysis deadline. Unknown limits must not be treated as unlimited or assume the transport's fallback 128k is guaranteed. Preflight before dispatch; no silent truncation, omission, schema stripping or model change. Show a bounded size/route error and preserve reviewable source evidence if it will not fit. Count each structuring/repair call and usage separately from page calls, within existing transport guard. Preflight the repair payload including its exact error list and prior output as well; skip repair and quarantine if it cannot fit.

**No automatic chunking in the first implementation.** Only add it if measured papers cannot reasonably fit and owner approves. A future windowed design must partition both slots into evidence-supported section windows, carry the complete global ID inventory and boundary/reference metadata, explicitly reconcile cross-window/unaligned fragments and submit one globally conserved proposal to Stage 3. No isolated per-window guessing or dropping out-of-window text; ambiguous windows remain review-only. Until then the explicit choices are a suitable configured larger-context model or a smaller user-selected analysis scope (coverage reported as partial).

## 7. File-by-file impact (current tree)

Paths below are relative to `src/app/main/analysis/` unless qualified. Remove legacy logic from the **new path**; retain only what historical run compatibility needs.

| File / component | Change |
| --- | --- |
| `resources/agents/vision.md`, `analysis-prompt.ts`, `role-prompt.ts` | Version the physical-only prompt for both slots; preserve explicit manual modes with universal labels. Add one paper-structure prompt; bind prompt/schema provenance and validate user prompt overrides. Existing answer formatter prompt stays intact. |
| `page-model-caller.ts` | Remove previous-open/closed ID and inherited section context from new automatic page payload; remove new-path neighbor repair images. Keep transport, target-only retries and manual crops. |
| `page-validation.ts` | Add physical shape validator for both slots; no canonical ID grammar, parent or sequential-root checks. Retire `mergeRomanFragments`, identity repair and Roman-specific validation for new runs. |
| `question-identity.ts`, `section-context.ts`, `schema-context.ts` | Legacy only for fixed-label inference; remove new-path numeric roots, Roman sequence, inferred family/section counts. Preserve generic schema loading and explicit section instructions as evidence. Review bundled schema guidance (including SPM-specific documents) so it informs Stage 2, not Stage 1 grouping. |
| `page-task.ts`, `analysis-runner.ts`, `analysis-host.ts` | Persist raw observations; remove semantic predecessor dependency; keep two lanes, raster broker, retries, cancellation and durable admission. Add one finalization task using the existing settled boundary and claim, with at most one deterministic-validation text repair. |
| `../voice/formatter-caller.ts`, `../voice/formatter-task.ts`, `resources/agents/formatter.md` | Reuse shared role-chat transport with purpose-specific limits/prepared prompt; do not invoke answer-format task or change student normalization. Keep native/plan admission restrictions. |
| `analysis-ipc.ts`, `analysis-blocking.ts`, `estimate.ts`, `analysis-config.ts` | Resolve/pin both routes, preflight formatter capacity, count structuring and its bounded repair separately, expose status/retry via existing panel. No hidden extra requests. |
| `pairing.ts`, `marks.ts`, `figure-links.ts`, `scheme-rules.ts` | Replace canonical-ID grouping, `closedFragments`, `mergeQuestionScope`, `scopedSchemeTotal`, family/root matching and inferred stimulus logic on new runs with verified reference assembly. Reuse generic visual classification, rubric stitching, marks reconciliation and figure validation; retain existing per-unit alternatives/dependencies and repair precedence; groups/choices remain metadata-only. Remove grammar assumptions from any reused helper. |
| `analysis-docs.ts`, `run-manifest.ts`, `session-analysis.ts` | Version page/manifest evidence, add one run-scoped structure record. Replace read-time inference with pure projection of committed verified structure; quiet reads and repair derivations cannot call Formatter. Bind source revisions, status, active repair/removal overlays and stale-write checks. |
| `src/shared/analysis.ts`, `gradable-unit.ts`, `pairing.ts` (shared) | Introduce versioned contracts, opaque identity, source references, lightweight group/choice metadata and review projection. Keep old wire reader and downstream view model compatible. |
| `manual-question.ts`, `manual-scheme.ts`, `session-analysis.ts`, `../ipc-handlers.ts` | Replace fixed printed-ID regexes / root inheritance / label-collision assumptions with bounded opaque addresses, display labels, explicit source alignment and run membership validation. Retain corrections, consent and one-use previews. |
| `../grading/grade-task.ts`, `../grading/grader.ts`, `practice-capture.ts`, `../voice/answer-service.ts` | Grade from the same verified projection (grade-task currently rederives directly); replace numeric-family/open-hint and page.units identity checks in crop/source validation and Practice locator with explicit references. Review grading scopes and opaque child keys end to end; preserve adaptive visual grading with exact scheme-region crops, revision binding, answer and Practice independence; no new choice-group enforcement. Block pending/uncertain units in main, not just UI. |
| `src/app/renderer/pdf/overlay-evidence.ts`, `pdf/controller.ts`, `ui/PdfViewer.tsx`, `ui/use-session-analysis.ts`, `ui/SessionAnalysisPanel.tsx`, `ui/question-repair.tsx` (renderer) | Keep per-fragment overlay and shared selection state; use fragment IDs; show subdued review-only regions/status through existing UI. Ensure no ink/grade/Practice action on unresolved regions; preserve keyboard navigation, non-overlapping hit targets and existing repair selection. |
| Existing analysis/grading/Practice/overlay tests and subsystem docs | Add new-path contract/fixture tests; retain historical coverage. Update product/analysis/grading/testing docs after implementation, not now. |

## 8. Compatibility and phased delivery

New analysis runs use an explicit version-4 extraction/structure contract; historical manifests without it stay on the current version-3 interpretation. Existing persisted doc-family versions (page/unit/manifest currently 2) are storage versions, distinct from protocol versions. Add compatible tagged payloads or a verified storage migration using existing durable APIs; do not deserialize old units as raw fragments or fabricate pre-union boxes. Keep old prompts/validator/assembler reachable only as needed for historical reading and existing old-run behavior. Old answers, grades, repairs and Practice snapshots remain unchanged/readable; no implicit paid reanalysis on open. Offer explicit Analyze all again for new evidence. Do not transfer answers across new runs or granularity changes without a separate owner-approved mapping policy.

Implementation sequence (not authorized by this document):

1. Offline reproduce Pahang 5(c) and locate failure stage using existing records and synthetic minimal fixtures if necessary. Record any unavailable evidence. Audit all identifier/scope/source consumers before changes.
2. Add versioned uniform page observation contract, prompt, validator and persistence; exercise both slots with mocked replies. Keep legacy runs working.
3. Add the single text structuring task, compact wire aliases and geometry, bounded text repair and exact fragment-partition/mark-provenance verifier; pure assembler replaces new-path pairing inference. Test arbitrary hierarchy, scheme granularity and conservation before connecting grading.
4. Wire durable finalization, quiet reads, retry/status, repair precedence, opaque IDs, overlays, grading and Practice consumers. No extra provider call on UI read; no success-page Vision retry.
5. Run full offline gates and real-source Pahang review where records permit. Document actual counts, source fidelity and remaining issues. Live reanalysis requires separate approval.

## 9. Offline acceptance matrix

All cases use mocked/loopback responses and synthetic exam fragments unless an existing source-reviewed record is available. Test both contracts and end-to-end projections, including hostile/invalid model output.

| Case | Required result |
| --- | --- |
| 1. `1 → (i) → (a)`, `I → A → 1`, `1.1 / 1.2.1` | Infer arbitrary hierarchy from question + scheme; preserve case/labels, aligned units and opaque IDs; no grammar-specific code gate. |
| 2. `(h) → (i) → (j)` | Three letter siblings when evidence supports it; contrast genuine Roman sequence fixture. |
| 3. Unlabeled cross-page paragraph/table/answer lines | Attach only with positive evidence; all boxes select same unit. Ambiguous continuation remains review-only. |
| 4. Nonblank intervening graph grid, formula sheet, rough-work page, stimulus diagram | Explicit task/reference/stimulus/non-task disposition as appropriate; supported links across known interveners, no invented blankness. Unknown/failed gap cannot prove completion. |
| 5. Malay/English repeated labels and badges | Canonical task/rubric plus duplicate evidence; bilingual_alias task regions clickable, redundant_copy non-clickable; one score, no double marks. Distinct repeated labels remain distinct. |
| 6. Scheme assesses `(i)` and `(ii)` separately or combines `(a)` and `(b)` | Split or combine according to explicit assessment evidence; shared rubric notes attach to units/group without extra credit. Group caps/choices recorded as metadata; existing per-unit checks retained. No invented allocation; ambiguous source stays review. |
| 7. Disjoint same-page fragments separated by unrelated question | Exact individual rectangles, no bounding union; unrelated question independently clickable. |
| 8. Formatter omits ID, assigns twice, adds unknown ID | Exact error list, at most one text repair and full revalidation; on failure quarantine with complete fragment accounting and no affected grade. Also test double-counted/contradictory marks, alias bijection, duplicate cycles, wrong slot, invalid references and stale digest. |
| Coarse question/scheme extraction and crops | Attached answer space/badge and contiguous rubric block stay together; disjoint regions stay separate; no per-badge boxes/IDs. Quantized text-pass geometry never changes stored or visual/manual crop geometry. |
| Choice metadata | Answer 2 of 3 recorded as group instruction and observed cap, with no new cross-unit score/cap enforcement or Practice restriction. |
| Pahang 5(c), offline existing evidence | Every observed child accounted for; select each resolved region using actual scheme granularity; verify original geometry and mark coverage. If evidence unavailable, report pending rather than claim fixed. |
| Multi-region desktop / lifecycle | Click/type/select another region/reopen; same unit, answer, grade, bookmark and handwriting. Separate scheme-assessed units stay independent. |
| Failure / retry / capacity / cancellation | Oversize stops before initial/repair dispatch; formatter failure preserves observations; failed-page retry changes digest; repair allowance persists across resume; no third automatic text call, post-stop dispatch, stale commit or successful-page Vision retry. |
| Historical / manual correction / saved answer | Old run loads without dispatch; correction dominates new projection, unchanged identity retained; ambiguous split/merge preserves answers and blocks grading, effective changed evidence invalidates stale grades. |

Run `npm test`, `npm run typecheck`, `npm run build`, existing targeted desktop analysis/overlay, handwriting, manual repair, grading and Practice offline checks, plus a focused structuring smoke. Verify both provider routes with mocks, one structuring dispatch per normal settled input (maximum two including the bounded validation repair), zero model calls on reads, exact fragment conservation counters and mark-provenance checks, no paid calls, and guard/sticky-stop behavior intact. Preserve historical reports; record new evidence separately.

## 10. Owner-approved decisions

- **Granularity:** Approved — scheme-aligned independent assessment as the default, with review when the question and rubric cannot support a unique partition; no fixed alphabetic default.
- **Workflow:** Approved — delay answerable overlays until whole-paper structure is verified; reuse the configured Formatter model with a dedicated `paper-structure.md` prompt and dedicated limits/timeout.
- **Large papers:** Approved — no automatic chunking/windowing for v1; preflight capacity and report oversize as actionable review, not silent truncation. Any future chunking requires measurement and separate approval.
- **Uncertainty and migration:** Approved — conservative quarantine, explicit review on ambiguous answered-unit splits/merges, manual repair precedence, and versioned historical readers without automatic answer migration.

Approved refinements: coarse boxes on both lanes, fragment-level mark provenance (no badge ledger), compact Formatter aliases/quantized boxes, one bounded text validation repair, shared rubric dispositions and explicit duplicate semantics, metadata-only groups/choices. Implementation remains on hold pending owner go-ahead.

Deferred non-goals: choice-group grading/cap enforcement (including selecting N of M across units), automatic chunking, new model role/settings screen, new database or service, general hierarchy editor, speculative mark generation, automatic successful-page visual retries, guaranteed OCR recall. Deterministic conservation can prove only that the observations supplied by Vision were not lost or double-counted; existing manual repair remains the fallback for omissions and semantic mistakes.
