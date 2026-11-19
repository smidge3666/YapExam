# Handoff — owner decisions (Phase 3)

**Status:** recorded decisions binding on Phase 3 implementation. Written after the
Gate 1 closure probe and the context-gathering subagent round. Nothing here is
implemented yet unless a section says so. Where a decision amends the spec,
`master-spec.md` is the authority and must be updated before the code that relies
on it is written (rule 19).

**Spec version at time of writing:** v4.4 (dirty → committed with this handoff).
**Gate 1:** passed (see §0). **Gate 2:** not started.

---

## 0. Gate 1 outcome (context for the decisions below)

Final closure probe, `asai/gpt-6.1-sol` at preset `high`, prompt
`tmp/probe/final-vision.md`, real pages from `paper-pdfs/`:

| Check | Result |
|---|---|
| Scheme-body bold anchors | Biologi 2/2, scanned Sejarah 3/3, both resolutions, 0 invented |
| Typed marks | criterion / maximum / selection_instruction separated; Biologi maxima 2/2/1 (not 4/4/2); Sejarah 1(a) selection + `[2 markah]` maximum; 1(b) 15 criteria with **null** maximum (not invented) |
| J/K geometry | `2(a)` box ends above the repeated `J :`/`K :` response labels; diagram labels stay inside; no `geometryConflicts` |
| Parent grouping | no standalone roman/F-H-P/furniture blocks |
| Stitch check (throwaway) | `1(c)(i)` + `1(c)(ii)` → one parent, observed total 2; idempotent, order-independent, continuation-flag independent |
| Native structure | 71/71 items once, 0 unknown/duplicate/omitted |
| **1024 null values** | **did not reproduce** with the current typed prompt: 2 and 1 populated |

**Correction to an earlier report in this session:** the claim that
`final-bioq-diagram-lo-02-retry1` was "aborted" was wrong. It completed
(51.556 s) and returned `value: null`. The failure was reproduced twice at 1024
against an earlier prompt revision, not a stale-contract artefact. It resolved
only when re-run against the current typed prompt (§1 measurement table below).

Residual risk carried into Gate 2, not blocking: no sampled scheme page contains
genuine **body** underlines, so `<u>` recall in scheme bodies is **unmeasured**
(not zero, not proven). Decorative cover/header underlines are out of scope by
owner decision (v4.3).

### Re-run measurements (seconds per page, same page, pages 3 of Biologi K2)

Physical page index 2 (printed page 3). Same prompt, same model/effort, one call each.

| Long edge | Pixel size | Seconds | In / out tokens | Marks returned |
|---|---:|---:|---:|---|
| 1024 | 681 × 1024 | **36.608** | 6898 / 1305 | 1(b)=2, 1(c)=1 ✔ |
| 1600 | 1064 × 1600 | **34.051** | 8094 / 1235 | 1(b)=2, 1(c)=1 ✔ |
| 2048 | 1362 × 2048 | **41.938** | 9356 / 1566 | 1(b)=2, 1(c)=1 ✔ |

An early 2048 call was rendered from physical page 3 by mistake and is **not**
part of this table; it was deleted rather than reinterpreted. No endpoint cost was
reported on any call (`totalFromProvider: false`), so none is quoted.

---

## 1. Output shape: one shared normalisation for both paths

**Decision.** The PDF-native path and the vision path both produce the **same**
`PageAnalysis` shape. The native path does **not** have to emit
`parentNumber` / `subpart` / `sectionTag` / `stimulusRefs` / continuation flags
itself: it emits ID-only structure, and a **single shared host step** normalises
both producers into the common shape.

**Consequences.**
- One normaliser module, used by both paths; not two parallel converters.
- Native input remains `{bodyItemIds, markItemIds, totalItemIds, sectionItemIds,
  unassignedItemIds}` (proven: 71/71, 0 duplicates).
- Normalisation is deterministic and idempotent, so it can be re-run on committed
  page data without re-calling a model.
- The previously proven Python normaliser (`tmp/probe/final-audit.py`) is a
  throwaway reference only; the product version is TypeScript in main.

---

## 2. Heading matching: line-wise, either line may match

**Decision.** `heading_pattern` accepts `string | string[]`. Matching is
**line-wise** against the raw heading text: a multi-line heading such as
`"Bahagian A\nSection A"` is split into lines, and **any single line** may match
any pattern. Case-insensitive; extra whitespace tolerated and collapsed.

**Consequences.**
- A schema with `heading_pattern: "Bahagian A"` matches `"Bahagian A\nSection A"`.
- A list (`["Bahagian A", "Section A"]`) is also accepted; both forms behave
  identically for single-line papers, which is the backward-compatible case.
- A **test for bilingual headings is required** (two-line heading, one-line
  pattern; two-line heading, list pattern; non-matching line).
- Zero hardcoded section names: `Bahagian` appears only in schema files and tests
  as test data, never in interpreter logic (rule 3/4).
- Papers with no heading still tag `unspecified`.

---

## 3. Null mark values: page error, never a guess

**Decision.** A mark observation whose printed `label` exists but whose `value`
cannot be parsed is a **page error**.
- Retry up to the configured cap.
- If retries are exhausted, the page **settles visibly as failed**.
- A guessed value is **never** committed.
- Failed pages can be **re-run on their own**, without re-paying for committed pages.

**Consequences.** Analysis can legitimately finish as `complete-with-failures`
rather than `complete`; the explorer icon and session screen must show that state
honestly. This drives the analysis status model in Gate 2 (§8).

---

## 4. Rasterisation: renderer, separate instance, one page at a time

**Decision.** Page images for analysis are produced **in the renderer**, using a
**separate** PDF.js instance. It must **never** use the visible viewer's canvases.
**One page at a time.** Memory must be measured.

**Consequences and open details for Gate 2.**
- The visible viewer keeps its own document, worker and canvases (Phase 2 rule:
  two viewers stay independent; this is effectively a third, analysis-only
  instance).
- Page bitmap → main travels as a bounded transfer; size cap and resolution live
  in the config module.
- Memory measurement is a Gate 2 deliverable with numbers, reported like the
  Phase 2 memory results (measurements, no invented target).
- `@napi-rs/canvas@1.1.1` exists as an optional transitive dependency of
  `pdfjs-dist`, but this decision deliberately does **not** rely on a main-process
  native rasteriser.

---

## 5. `agent-log.jsonl` stays in Phase 3

**Decision.** `agent-log.jsonl` is Phase 3 scope (rule 13). The logger comment that
assigns it to Phase 5 is **wrong and must be fixed** in this phase.

**Consequences.** Per-session log sink, appended for every Task transition, redacted
at write time, surviving crash. Panel UI remains out of scope.

---

## 6. Rename analysis fields rather than weaken redaction

**Decision.** The redaction rule stays exactly as it is. Analysis payload field
names that would collide with `SECRET_KEYS` are **renamed**.

**Consequences.** `key` is in `SECRET_KEYS`; computed property keys are not
redacted, so values still survive, but a field literally named `key` is a trap.
Use unambiguous names (`boxId`, `unitId`, `sectionId`, `observationId`,
`figureId`). No new exceptions added to the redaction list.

---

## 7. Build `roleOverrides` as documented

**Decision.** Implement the per-subject override exactly as
`docs/model-providers.md` already describes: `subject.roleOverrides[role]` if set,
else the global assignment; **"Use global (default)" clears the override** and
never copies the value.

**Consequences.** The field is currently documented but absent from every type and
store — the code is behind the doc. Add it to `SubjectSettings`, normalise it
defensively like `customModels`, and resolve in main at task-invocation time. No
default model.

---

## 8. Spec findings to record now, build nothing on (rule 19)

Both are recorded in `master-spec.md` §4A as of this handoff.

### 8.1 The "Judge API" exists, named `classify()`

Verified directly in `@earendil-works/pi-ai@1.5.2` `dist/types.d.ts`:
`ClassifierScoreQuestion` / `ClassifierChoiceQuestion` / `ClassifierBoolQuestion`,
`ClassifierChoiceAnswer { probabilities, confidence }`,
`ClassifierBoolAnswer { probability }`,
`ClassifierContext { state, images?, questions }`, `ClassifierResult { answers, usage?, stopReason }`.

§4A.3 said no "Judge, JudgmentRequest, **or equivalent**" exists. The first two
clauses hold; **"or equivalent" is false**. Phase 5 must be replanned around
`classify()` (or an explicitly pinned alternative). **Nothing is built on it in
Phase 3.**

### 8.2 `pi-listen` exists

`npm view pi-listen` → version `1.0.3`, published 2026-03-12, maintainer `engaze`,
repo `github.com/codexstar69/pi-listen`, described as "Voice input, first-run
onboarding, and side-channel BTW conversations for Pi". Published once in 2026-03;
not present in this repo's dependency tree. Its **export surface, licensing and
API stability are unverified** — Gate 7 must check exports before anyone builds on
it. **Nothing is built on it in Phase 3.**

---

## 9. What this handoff does *not* decide

- Rasterisation resolution, concurrency, timeout, retry cap, backoff, image size
  cap, low-confidence threshold — all live in the ONE config module (Gate 2), each
  justified.
- Analysis status state machine details and staleness detection (Gate 2), beyond
  the "failed pages are visible and re-runnable" requirement above.
- Whether a session's Harness opens on selection or on first analysis (Gate 2).
- Cost estimation: only when the endpoint reports pricing; never invented. All
  Gate 1 calls reported no cost.

## 10. Known hazards carried into Gate 2

1. `Harness.open` must be closed before `rm -rf` of a session/subject (same EBUSY
   class as Phase 2 PDF handles); today deletion is a bare recursive remove.
2. No double-open guard exists for a session's storage; one is required (§4A.7).
3. `logger.ts` redaction includes the generic `key` — see §6.
4. `resources/schemas/*.md` are all 0 bytes and `resources/agents/` does not exist;
   both must be authored before the parser and prompt loader have inputs.
5. The native path is proven only through a throwaway Python normaliser (§1).
6. `<u>` recall in scheme bodies is unmeasured (§0).
