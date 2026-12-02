# Handoff — owner decisions (Phase 3)

**Status:** every owner decision made in chat, consolidated. Nothing here is
implemented unless a section says so. Where a decision amends the spec,
`master-spec.md` is the authority and must be updated before the code that relies
on it is written (rule 19).

**Spec version at time of writing:** **v4.7** (Gate 2 approval + vision-first
Step 3b split + guardrails).
**Gate 0:** complete. **Gate 1:** passed (`fea79a5`, hash follow-up `6788499`).
**Gate 2 (step 2):** **APPROVED by owner** (2026-11-19, §18) with three caveats.
Contract [`../phase3-contract.md`](../phase3-contract.md), report
[`gate-2-report.md`](gate-2-report.md), audits [`audit-gate-2.md`](audit-gate-2.md)
and [`audit-gate-2-round2.md`](audit-gate-2-round2.md).
The contract gate produced documentation only; no `src/` change, no dependency.
**Step 3 (Build):** not started. Split into 3b-vision then 3b-native (§19.1).

**Commit hashes of record:** Gate 0 `d59e624` · Gate 1 report `fea79a5` ·
progress-hash follow-up `6788499` · Gate 2 contract `fdac9b1` (+ `3990f03`,
`0f22823`, `8a7dda7` hash bookkeeping) · Gate 2 fix `c035058` · **Gate 2 approval
and decisions §18–§19 `f76f15b`**.

---

## Version history — why the spec is now v4.7

Read this before the decisions; it explains what changed and when.

| Version | Commit | Change |
|---|---|---|
| v3.9 | `a0fd94e` | Phase 2 close-out (pre-Phase 3 state) |
| **v4.0** | `d59e624` | Gate 0 pre-flight: §4A.10–4A.13 added (definition of "released", Phase 2 memory/frame-time as measurements only, app-language contract, `pdftotext` as a developer instrument) |
| **v4.1** | `34bd9d4` | Owner clarification: sections are paper-specific, never universal; Sejarah K2 is A/B only; the Muar question + PG-labelled K1/K2 scheme are the intended pair, and K1 multiple-choice answers must not enter K2 totals |
| **v4.2** | `e0d2fc2` | Owner: both PDFs initialise at session creation (supersedes "analysis is NEVER automatic" for initial creation); LearnHarness recorded as an approved reference with AGPLv3 obligations |
| **v4.3** | `3d32470` | Owner: option-2 boxes (no distant marks label inside the box); answer-scheme **bold** is the primary anchor and cover/header underlines are not a gate blocker; source-sharing intent |
| **v4.4** | *(never committed under that number)* | Owner: exclude duplicated `J :`/`K :` response labels from geometry while keeping the diagram's own labels — see the correction below |
| **v4.5** | `fea79a5` | Gate 1 pass; §4A.17 (output contract, line-wise headings, rasterisation ownership), §4A.18 (Gate 1 result), §4A.3 corrected to `classify()`, §4A.3b (`pi-listen`) |
| **v4.6** | `97f953f` | Gate 2 fix 2: one staleness definition, `imageBytesCap` 3 000 000 B, 14 channels, §4A.19 contract amendments |
| **v4.7** | `f76f15b` | Gate 2 approved (caveats §18); vision-first Step 3b split and two guardrails (§19); §4A.19 extended |

**The v4.4 gap is real and is disclosed, not tidied away.** During the J/K work I
edited the version string to `4.4` in the working tree, then in the same session
bumped it straight to `4.5` when writing the Gate 1 changelog. `grep` over every
commit confirms **no committed state ever carried `**Version:** 4.4`**. The J/K
decision itself was written into the spec body and its changelog under v4.2/v4.3
wording, so the **content is committed**; only the version *label* skipped a
number. The lesson is in §13.

**What "§4 backdated" meant — and why I am not using that phrase any more.** In my
Gate 1 summary I wrote "§4 backdated". That was imprecise and is retracted. What I
actually did was update **three places in the same commit**: the §4 Tech Stack
table row for the grading primitive, the §14 "Judge API" warning, and rule 18 in
§22. None of them was backdated in the sense of falsifying history. The reason
they all had to change is the `classify()` finding (§11): §4A.3 had asserted that
no *equivalent* to the Judge API existed, and that assertion was false, so every
sentence that repeated it became wrong at once. The correct description is
"**corrected a spec claim in the same commit as the evidence, across §4/§14/§22**",
which is exactly what rule 19 asks for. Current wording in the spec says
"Corrected 2026-11 (Phase 3 handoff, rule 18)" and does not claim retroactive
history.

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
against an earlier prompt revision. It resolved only when re-run against the
current typed prompt (§0 table below).

Residual risk carried forward, not blocking: no sampled scheme page contains
genuine **body** underlines, so `<u>` recall in scheme bodies is **unmeasured**
(not zero, not proven). Decorative cover/header underlines are out of scope by
owner decision (v4.3).

### Re-run measurements (seconds per page, physical page index 2 = printed page 3)

Same prompt, same model/effort, one call each.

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

**Decision (owner).** The PDF-native path and the vision path both produce the
**same** `PageAnalysis` shape. The native path does **not** have to emit
`parentNumber` / `subpart` / `sectionTag` / `stimulusRefs` / continuation flags
itself: it emits ID-only structure, and a **single shared host step** normalises
both producers into the common shape.

**Consequences.**
- One normaliser module used by both paths; not two parallel converters.
- Native input remains `{bodyItemIds, markItemIds, totalItemIds, sectionItemIds,
  unassignedItemIds}` (proven: 71/71, 0 duplicates).
- Normalisation is deterministic and idempotent, so it can be re-run on committed
  page data without re-calling a model.
- The proven Python normaliser (`tmp/probe/final-audit.py`) is a throwaway
  reference only; the product version is TypeScript in main.

---

## 2. Heading matching: line-wise, either line may match

**Decision (owner).** `heading_pattern` accepts `string | string[]`. Matching is
**line-wise** against the raw heading text: a multi-line heading such as
`"Bahagian A\nSection A"` is split into lines, and **any single line** may match
any pattern. Case-insensitive; extra whitespace tolerated and collapsed.

**Consequences.**
- `heading_pattern: "Bahagian A"` matches `"Bahagian A\nSection A"`.
- A list (`["Bahagian A", "Section A"]`) also works; both forms behave identically
  on single-line papers, which is the backward-compatible case.
- A **bilingual-heading test is mandatory** (two-line heading × one-line pattern;
  two-line heading × list; non-matching line).
- Zero hardcoded section names: `Bahagian` appears only in schemas and test data,
  never in interpreter logic (rules 3/4).
- Papers with no heading still tag `unspecified`.

---

## 3. Null mark values: page error, never a guess

**Decision (owner).** A mark observation whose printed `label` exists but whose
`value` cannot be parsed is a **page error**:
- Retry up to the configured cap.
- If retries are exhausted, the page **settles visibly as failed**.
- A guessed value is **never** committed.
- Failed pages can be **re-run on their own**, without re-paying for committed pages.

**Scope (owner, explicit).** This rule applies to marks read from the **question
paper AND the marking scheme**. Neither source may commit a guessed number; a
null in either settles as a page error after the retry cap.

**Consequences.** Analysis may legitimately finish as complete-with-failures rather
than complete; the explorer icon and session screen must show that honestly. This
drives the analysis status model in Gate 2 (§9).

---

## 4. Rasterisation: renderer, separate instance, one page at a time

**Decision (owner).** Page images for analysis are produced **in the renderer**,
using a **separate** PDF.js instance. It must **never** use the visible viewer's
canvases. **One page at a time.** Memory must be **measured**.

**Consequences and open details for Gate 2.**
- The visible viewer keeps its own document, worker and canvases (Phase 2 rule:
  the two viewers stay independent; this is effectively a third, analysis-only
  instance).
- Page bitmap → main travels as a bounded transfer; size cap and resolution live in
  the config module.
- Memory measurement is a Gate 2 deliverable with numbers, reported like the
  Phase 2 memory results (measurements; no invented target).
- `@napi-rs/canvas@1.1.1` exists only as an optional transitive dependency of
  `pdfjs-dist`; this decision does **not** adopt a main-process native rasteriser.

---

## 5. `agent-log.jsonl` stays in Phase 3

**Decision (owner).** `agent-log.jsonl` is Phase 3 scope (rule 13). The logger
comment assigning it to Phase 5 was **wrong and has been fixed** in this phase.

**Consequences.** Per-session log sink, appended for every Task transition, redacted
at write time, surviving crash. The log *panel* remains out of scope.

---

## 6. Rename analysis fields rather than weaken redaction

**Decision (owner).** The redaction rule stays exactly as it is. Analysis payload
field names that would collide with `SECRET_KEYS` are **renamed**.

**Consequences.** `key` is in `SECRET_KEYS`. Computed property keys are not
redacted, so values survive — but a field literally named `key` is a trap because
its *value* is replaced with `[REDACTED]`. Use unambiguous names: `boxId`,
`unitId`, `sectionId`, `observationId`, `figureId`. No exceptions added to the
redaction list; `logger.ts` now documents this at the list itself.

---

## 7. Build `roleOverrides` as documented

**Decision (owner).** Implement the per-subject override as described in the
[provider guide](../architecture.md#providers-schemas-and-shell): use
`subject.roleOverrides[role]` if set, else the global assignment.
**"Use global (default)" clears the override** and never copies the value.

**Consequences.** The field is documented but absent from every type and store —
the code is behind the doc. Add it to `SubjectSettings`, normalise it defensively
like `customModels`, and resolve in main at task-invocation time. No default model.

---

## 8. Optional provider blocking, and local CRUD staying writable

**Decision (owner).** A missing provider, a missing vision model, a missing PDF or
an invalid schema **does not block** creating, importing, renaming, editing or
deleting subjects and sessions. It blocks only model-backed work: **Analyze is
disabled with the reason shown**, while import and remove still work.

**Consequences.**
- Session creation still succeeds with no provider; the session is saved locally
  (see §10 on initialisation) and shows a blocked/pending reason.
- This matches rule 21 and §20's "no provider required to create or edit".
- No silent model selection and no default model may be introduced to "unblock" it.

---

## 9. Marks: the scheme already prints maximum marks

**Decision / clarification (owner asked; answered in design, adopted).** The scheme
usually prints the maximum itself (Biologi's `Jumlah`/`Total` column), so a maximum
must be **extracted and classified**, never invented.

**Consequences.**
- Separate **question allocation** (question paper) from **scheme maximum**
  (scheme's explicit total cell) from **criterion marks** (individual points) from
  **selection instructions** ("any two").
- The question paper's marks may be passed as **read-only context** to scheme
  analysis to help association, but must **never overwrite** a conflicting printed
  scheme maximum.
- Criterion values and their total are never summed together. Sejarah 1(b) prints 15
  criteria and no cap, so its maximum is `null` — correct behaviour, not a failure.
- Where the two sources disagree, preserve both and flag the mismatch.

See also `docs/pdf-initialization.md`.

---

## 10. Session-create initialisation

**Decision (owner, v4.2).** Both PDFs are read/initialised **when a new session is
created**, not only on a separate initial Analyze click. This supersedes the
original Phase 3 prompt's "analysis is NEVER automatic" **for the initial
creation step only**.

**Consequences.**
- Order: copy both PDFs → write the manifest → initialise (question, then scheme).
- Still **not** automatic on every open: opening a session must not silently pay to
  re-analyse everything. Explicit re-run creates a new analysis.
- No provider at creation time → the session is still created and shows a blocked
  reason (§8).
- Progress, Stop/resume, committed pages and explicit re-run all remain.
- Replacement of PDFs and handling of pre-existing uninitialised sessions are Gate 2
  lifecycle details.

---

## 11. Question boxes: option 2, and the J/K exclusion

**Decision (owner, v4.3 → J/K follow-up).**
- **Option 2:** one rectangle per question fragment encloses the question text and
  its **own** diagrams; a **distant marks label may stay outside** the box and is
  kept as mark metadata. This supersedes the original brief's "box includes its
  `[marks]` label".
- **J/K exclusion:** where diagram labels are repeated as response-only labels
  beside answer-writing lines (`J :`, `K :`), the **repeated copies are excluded**
  from the box geometry, because the labels are already present inside the diagram.
  The diagram itself, **including its own labels, stays inside the box**.
  Transcript text may retain the response labels as source text.

**Consequences.**
- Answer-writing lines are never inside a box.
- Shared stimuli across different alphabetic units stay outside individual boxes and
  are linked by stimulus id.
- This is a safe rule generally: exclude labels whose only function is to introduce
  a response line when the same label already appears in the enclosed diagram.

---

## 12. Formatting anchors: bold first

**Decision (owner, v4.3).**
- **Bold in answer-scheme content is the priority** for grading anchors.
- Missing underlines on covers/headers are **not** a grading-anchor failure and do
  **not** block acceptance.
- Genuine underlined spans in the **answer-scheme body** remain in scope; the owner
  did not remove that requirement. It is simply unmeasured so far (§0).
- Underline detection on the native/digital path is still unbuilt.

---

## 13. Variable or absent sections; the Sejarah pair

**Decision (owner, v4.1).**
- Section **names and counts are paper-specific**. Never assume A/B/C, never require
  headings to exist, never hardcode heading text in application code.
- Papers with no headings are tagged `unspecified`.
- The supplied Sejarah K2 has **Bahagian A/B only** (no C). Biologi's A/B/C is not a
  universal contract.
- The supplied **Muar K2 question PDF + PG-labelled combined K1/K2 scheme are the
  intended pair**. K1 multiple-choice answers must be **excluded** from K2 alignment
  and mark totals, even where question numbers overlap. This does not add Paper 1
  support.

---

## 14. Spec findings recorded now, built later (rule 19)

### 14.1 The "Judge API" exists, named `classify()`

Verified directly in `@earendil-works/pi-ai@1.5.2` `dist/types.d.ts`:
`ClassifierScoreQuestion` / `ClassifierChoiceQuestion` / `ClassifierBoolQuestion`;
`ClassifierChoiceAnswer { probabilities, confidence }`;
`ClassifierBoolAnswer { probability }`;
`ClassifierContext { state, images?, questions }`;
`ClassifierResult { answers, usage?, stopReason }`.

§4A.3 had said no "Judge, JudgmentRequest, **or equivalent**" exists. The first two
clauses hold; **"or equivalent" was false**. Consequences: (a) the primitive Phase 5
needs does ship in a pinned dependency; (b) `classify()` is a **separate classifier
model surface**, not the chat models role routing selects, so Phase 5 must decide
how to bind a classifier-capable model; (c) **nothing is built on it in Phase 3**.

### 14.2 `pi-listen` exists

`npm view pi-listen` → `1.0.3`, published 2026-03-12, maintainer `engaze`, repo
`github.com/codexstar69/pi-listen`, described as "Voice input, first-run onboarding,
and side-channel BTW conversations for Pi". Published once in 2026-03; absent from
this repo's dependency tree.

**Unverified:** exported API surface, whether it wraps Deepgram, license, and
whether it belongs in main or the renderer. Phase 4 must read its real exports and
pin the exact version before building. **Nothing is built on it in Phase 3.**

### 14.3 LearnHarness is an approved reference

`~/Projects/Learn` is an owner-approved source reference for agent setup
(`docs/learnharness-reference.md`). It is **AGPLv3**; the owner intends to share
SPM's source and accepts the copyleft direction. No substantive Learn source has
been copied. Any future reuse must preserve provenance, notices and the applicable
source/license obligations. Learn's PDF reader produces a teaching brief, not an
exact scheme transcript, so it is not a drop-in for this phase.

---

## 15. Process lessons (not decisions, but binding on how work is reported)

1. **Version strings must be committed in step with changelog entries.** v4.4 existed
   only in an uncommitted working tree; that is why the version sequence has a gap
   (§0). Commit a version bump in the same commit as the change it describes.
2. **Do not describe an edit as "backdated"** unless history was actually rewritten.
   Say which sections changed and why.
3. **Report retries and failures with their real outcome.** The `-retry1` call was
   misreported as aborted; the correction is recorded in §0.
4. **Check which physical page a sample came from** before quoting it. One XL sample
   was the wrong page and was deleted rather than reinterpreted.

---

## 15b. Gate 2 owner decisions (fix round after the audit)

These five are **owner decisions**, made in the Gate 2 fix message. They supersede
the corresponding assumptions in [`../phase3-contract.md`](../phase3-contract.md)
§18. Recorded here before the contract is amended, per rule 19.

### 15b.1 Model-call timeout: hard limit 60 s, warning at 40 s

**Decision (owner).** A model call has a **hard 60 s limit** and a **slow-endpoint
warning at 40 s**. These numbers are fixed; they are not to be re-derived.

**Measured consequence, stated in the contract as required.** Of the 31 measured
Gate 1 image calls for `asai/gpt-6.1-sol`:

| Threshold | Calls exceeding it | Of which at `high` thinking |
|---|---:|---|
| **> 40 s** | **18 of 31** (58%) | 18 of 18 |
| **> 60 s** | **9 of 31** (29%) | 9 of 9 |

Every call above 40 s in that 31-call set was a `high`-thinking call. The slowest
**sub-40 s** call inside that same set is **36.974 s**.

**The premise is only partly evidenced, and must not be overstated.** The
`medium`/`low` evidence is **three calls**, not a distribution:

| Call | Level | Seconds | Over the 40 s warning? |
|---|---|---:|---|
| `time-med-p3` | medium | 22.062 | no |
| `time-low-p3` | low | 25.903 | no |
| **`time-med-bios-p2`** | **medium** | **40.943** | **YES** |

So a `medium` call **did** exceed the 40 s warning (40.943 s). The 60 s cap therefore
**presumes** medium-or-lower and is **not proven safe at medium**: at `high`, 9 of 31
calls would be killed and re-paid; at medium, one of the three measured calls tripped
the warning and none reached 60 s, but n=3 cannot establish a rate. **The 60 s limit
is to be validated at Gate 5**, not asserted here.

**Gate 5 must measure** (added to the Gate 5 plan):
1. the **share of pages that time out** at the default thinking level, on a real
   30+ page scanned paper;
2. **marks and bold recall at medium vs high**, page by page, on the real papers;
3. **analysis and the open viewer running together in one renderer** (memory and
   timeout interaction), since both previously measured in isolation only.

This supersedes the 600 s value in contract §6. The earlier justification (6.8× the
observed 88.771 s maximum) is retained as the reason the old number existed, not as
a live setting.

### 15b.2 Time estimate: p50-p95 before start, live pace after first pages

**Decision (owner).** Before starting, the Analyze screen shows a **p50-p95 range**.
After the first pages complete, that range is **replaced by an estimate derived from
the observed live pace** of the current run. Cost stays `null` unless the endpoint
reports pricing. This supersedes contract §11's static range only.

### 15b.3 K1 unsupported; per-slot page ranges; stale on change

**Decision (owner).**
- **K1 (Paper 1, multiple choice) is unsupported and skipped.** No K1 detection and
  no hardcoded K1 labels in code — this is a *scope* statement, not a new feature.
  The earlier §13 rule that PG-labelled K1 answers must be excluded from K2 totals
  still stands, implemented by the owner's page selection, not by label guessing.
- **Per-slot "pages to analyse" setting** on the session screen, one for the question
  slot and one for the scheme slot. **Default: all pages.** Accepts ranges (`5-12`)
  and lists (`5-12, 14`).
- Stored in the **session manifest**, not in renderer state.
- Pages **outside the selection are never rasterised and never sent to a model** —
  the saving is real, not cosmetic.
- **Changing the selection makes the analysis stale** (§9 staleness), because the
  committed page set no longer matches the requested one.
- **Pairing verification and mark totals use only the selected pages.**
- Validation: every index must be **inside the page count**, and an **empty
  selection is rejected**. No silent clamping.

### 15b.4 One confirm dialog before the first analysis

**Decision (owner).** Session creation shows **one** confirm dialog before the first
analysis, containing:

| Field | Content |
|---|---|
| Page counts | pages **selected** per slot (after 15b.3), not total pages |
| Estimated time | the **p50-p95 range** (15b.2) |
| Model | the effective vision model's display name |
| Cost | a cost line, showing **"cost unknown"** when the provider reports none |
| Actions | **[Start analysis]** and **[Not now]** |

[Not now] keeps the session, leaves the **red** icon, and leaves **Analyze**
available. All dialog text goes through the shared language module
(`src/app/renderer/i18n.ts`) in **English and Bahasa Melayu**. Draft wording:
"Analyse this paper now? … may cost money."

This **amends v4.2 / §10's "both PDFs initialise at session creation"**:
initialisation now begins only after [Start analysis]. [Not now] is a first-class
outcome, not an error.

### 15b.5 YAML library: `yaml@2.8.1`, exact-pinned

**Decision (owner), conditional on the registry check.** `yaml@2.8.1`, exact-pinned.
Registry confirmed before adoption:

| Check | Result |
|---|---|
| `npm view yaml@2.8.1 version` | **2.8.1** — exists |
| `npm view yaml@2.8.1 license` | **ISC** |
| Dependencies | **none** (`deps: none`) |
| Unpacked size | 683.0 kB |
| Licence compatibility with AGPLv3 distribution | **Compatible.** ISC is permissive and one-way compatible with the GPL family: it imposes no copyleft, adds no obligation to the AGPLv3 work, and its notice may be preserved alongside AGPLv3. No conflict with the owner's source-sharing intent (§14.3). |

`yaml` is **not installed yet**; it is added in Step 3, exact-pinned, when the
parser is written. `js-yaml@4` was the alternative and is no longer needed.

### 15b.6 `imageBytesCap` = 3 000 000 B, with one re-render, then a visible error

**Decision (owner).** The per-page image cap is **3 000 000 B, fixed**.

| Situation | Behaviour |
|---|---|
| Render ≤ 3 000 000 B | send as-is |
| Render > 3 000 000 B | **re-render once** at a lower long edge (the lower value lives in the config module and is justified there) |
| Still > 3 000 000 B after that one re-render | the page settles as a **visible error `image_too_large`** — no third attempt, no silent skip |

**Why 3 000 000 and not 1 500 000.** The measured real-page maximum is **875 208 B**
(Biologi question paper at 1600 px long edge), so 3 000 000 is **3.43×** the largest
real render — real headroom, not a squeeze. The previous 1 500 000 cap would have
rejected pages of a heavily scanned paper, which render up to **1 742 334 B** in the
`40-scan` fixture; 3 000 000 clears that by **1.72×**.

**Provider per-image limit: checked, and none is reported.** The configured provider
(`serveras.click/v1`, id `786b1d2b…`) exposes `GET /models`, and the discovered model
records for `asai/gpt-6.1-sol` carry `contextLength: 1050000`, `inputModalities:
["text","image","file"]` and **no per-image byte limit field**. `DiscoveredModel` in
`src/shared/types.ts` has no field for one either. So the app cannot discover a
provider cap and must not invent one: the local 3 000 000 B cap is the only enforced
limit, and if a provider later rejects an image the taxonomy code is
`server_error`/`bad_response`, not a guessed size.

### 15b.7 Staleness has exactly ONE definition

**Decision (owner).** There is one rule, stated once:

```
stale  ⟺  a PDF was replaced or removed
        ∨  the per-slot page range changed
```

Nothing else makes an analysis stale.

| Change | Stale? | What happens instead |
|---|---|---|
| **PDF replaced or removed** | **Yes** | icon red, overlay hidden, old data kept until a new analysis commits |
| **Per-slot page range changed** | **Yes** | same |
| **Schema edited** | **No** | re-run the **host normaliser locally on committed pages** — deterministic, idempotent, **no model call**, no re-payment. Section tags are re-derived from the new schema and the committed page text. |
| **Role prompt edited** | **No** | each committed page already records its own `promptHash` and `promptSource`, so the difference between pages is visible; a **banner** offers a re-run. The app never re-runs by itself. |

This supersedes the earlier wording in contract §10.1 that listed "schema/role change"
as a staleness trigger, which contradicted §10.2, and the earlier "schema edit is
flagged at grading time" note, which was vaguer than the owner's decision.

---

## 16. What this handoff does *not* decide

Items this section used to list as undecided have since been decided in §15b; they
are removed here rather than left contradicting it.

**Now decided, see §15b:** timeout and slow warning (§15b.1) · estimate display
(§15b.2) · page selection and K1 scope (§15b.3) · confirm dialog (§15b.4) · **YAML
dependency — decided: `yaml@2.8.1`, exact-pinned** (§15b.5) · **image size cap —
decided: 3 000 000 B with one re-render then `image_too_large`** (§15b.6) ·
**staleness — one definition** (§15b.7) · whether a session's Harness opens on
selection (decided: on session selection, closed before delete — contract §16b).

**Still not decided here (they are mine to justify in the config module, not owner
choices):** rasterisation resolution, concurrency, retry cap, backoff base/cap,
low-confidence threshold, `digitalTextRunMin`, restart cap. Each carries a measured
justification in contract §6.

**Still genuinely open:**

- **Cost estimation** beyond "only when the endpoint reports pricing, never
  invented". All Gate 1 calls reported no cost, so the UI shows "cost unknown".
- **The real analysis timeout rate.** The 60 s limit is to be validated at Gate 5;
  the medium/low evidence is three calls (§15b.1).
- **Whether `yaml` is installed.** Decided and registry-verified, installed in Step 3.

## 17. Known hazards carried into Gate 2

1. `Harness.open` must be closed before `rm -rf` of a session/subject (same EBUSY
   class as Phase 2 PDF handles); today deletion is a bare recursive remove.
2. No double-open guard exists for a session's storage; one is required (§4A.7).
3. `logger.ts` redaction includes the generic `key` — see §6.
4. `resources/schemas/*.md` are all 0 bytes and `resources/agents/` does not exist;
   both must be authored before the parser and prompt loader have inputs.
5. The native path is proven only through a throwaway Python normaliser (§1).
6. `<u>` recall in scheme bodies is unmeasured (§0).
7. No progress-streaming IPC exists; `notify:push` is the only main→renderer push.
8. **The overlay must be a sibling of `canvasHost`, never a child.** The host exists
   in the DOM as `div.pdf-page-inner` inside `div.pdf-page`, and
   `src/app/renderer/pdf/controller.ts` calls `record.canvasHost.replaceChildren()`
   in **two** places: `#render` (line 395, every paint) and `#release` (line 508,
   every scroll release). `#release` additionally zeroes `canvas.width/height` and
   removes the element. Anything appended *inside* `canvasHost` is therefore
   destroyed on every page release and every re-render — the overlay would vanish
   exactly when the user scrolls back to a page, and any leaked box nodes would be
   unreachable rather than collected. The overlay layer must be a child of
   `div.pdf-page` alongside `div.pdf-page-inner`, owned by the controller instance
   that created it, and removed with the page wrapper. Confirmed by reading the
   installed renderer, not inferred. Recorded in
   [`docs/phase3-contract.md`](../phase3-contract.md) §12.

---

## 18. Gate 2 contract approved (owner decision, 2026-11-19)

**Decision (owner).** The Gate 2 contract is **approved** with the following caveats:

| Caveat | Status |
|---|---|
| Fix 2 was not independently audited | Acknowledged; the contract records the audit rounds and their corrections. |
| 60 s timeout is unvalidated until Gate 5 | The timeout is **assumed**, not demonstrated at medium thinking; Gate 5 must measure the timeout share and marks/bold recall at medium vs high (contract §7.1, item 1). |
| Image cap (3 000 000 B) is unverified against the provider | No per-image byte limit is discoverable via `/models`; if a provider later rejects an image, the taxonomy code is `server_error`/`bad_response`, not a guessed size (decisions.md §15b.6). |

The contract remains at `docs/phase3-contract.md` with the two additional guardrails
(§19) incorporated into §5 and §16. The spec is bumped to v4.7 in the same commit
(rule 19).

---

## 19. Step 3b vision-first split and guardrails (owner decisions, 2026-11-19)

### 19.1 Step 3b split: vision path first, native path second

**Decision (owner).** Step 3 (Build) is split into two ordered sub-steps:

1. **3b-vision** — implement the vision analysis path end-to-end (rasterisation in renderer, page Task, model call via pi-ai, structured-output validation, PageAnalysis commit, RunState counters, stop/resume, kill test). The native/digital path is **not** built in this sub-step.
2. **3b-native** — implement the digital path (PDF-native text/font/position extraction, the shared host normaliser that both paths feed into, the typed mark/section/figure normalisation, and the cross-page stitching).

**Consequences.**
- The shared host normaliser (§1) is still built once and used by both paths, but the native path does not need to work for the vision-first deliverable to be testable.
- Gate 5 measurement (the Phase 3 acceptance gate) runs against the vision-first build on real scanned papers (Biologi question 29 pages + Sejarah question 12 pages + Sejarah scheme 25 pages). The native path is measured separately on the Biologi scheme (29 digital pages).
- The Step 3 checklist in `phase3-progress.md` is updated to reflect this split.

### 19.2 Guardrail A: zero-anchor scheme page → visible non-blocking flag

**Decision (owner).** A marking-scheme page that contains mark observations (i.e., the model found `[2 markah]`, `[1 markah]`, etc.) but **zero bold/underline anchors** in the transcript receives a **visible non-blocking flag** (`zero_anchor_scheme`), not a page error. The page commits with its marks and section tags; the UI shows a warning icon/tooltip on that page; the log records `analysis.page.zero_anchor`. The flag is cleared on re-run if anchors appear.

**Rationale.** A scheme page with marks but no bold/underline usually indicates a prompt/rasterisation problem, not a fundamentally broken page. Failing the page would force a re-payment for marks that were correctly extracted. The flag makes the problem visible without blocking the run.

### 19.3 Guardrail B: empty/null HTTP-200 → page failure

**Decision (owner).** Any model call that returns HTTP 200 with an **empty body**, a literal **`null`** JSON root, or a vacuous JSON object (e.g. `{}`) is classified as a **page failure**, never a success. The page settles as `status: "failed"` with error code `empty_model_result` (new taxonomy code), is re-runnable on its own, and is **never** committed as a page.

**Rationale.** An empty or null response from a model is a delivery failure, not a page without content. It must not be confused with `malformed_output` (which covers invalid JSON). The fix is to re-run the page, not to accept it.

Both guardrails are normative and are reflected in:
- Contract §5 (structured-output validation): empty/null check added to the validation table.
- Contract §16 (error taxonomy): `zero_anchor_scheme` and `empty_model_result` codes added.
- Spec §4A.19 (new) and changelog v4.7.

---

## 20. Gate 3a log design approved (owner decision, 2026-11-21)

**Decision (owner).** The pre-code agent-log design for Gate 3a is **APPROVED as
proposed**, and the clean-tree exception for the reviewer-only files is
**CONFIRMED**. This is the approval the gate-3a prompt requires before any code or
install; nothing in Gate 3a was written before it.

### 20.1 Log path (verified against the real store, not assumed)

```
<userData>/subjects/<subjectId>/sessions/<sessionId>/agent-log.jsonl
```

`src/app/main/paths.ts` is the only module permitted to join `userData` paths and
already derives exactly that session directory; `subjectId` and `sessionId` pass
`assertId()` (32 lowercase hex) before the join, so the log path inherits the
existing traversal guard. No new path helper is added outside `paths.ts`.

### 20.2 Record shape

One JSON object per line, one line per transition, using the existing
`logger.ts` record envelope (`ts`, `level`, `scope`, `message`, `context`,
optional `detail`). Permitted context fields are **identity, timings, sizes, counts,
model id, thinking level, prompt hash/source, token usage and `cost` (null unless
the endpoint reports pricing)**.

**Forbidden in the file, absolutely:** the prompt text, the page image or its bytes,
the model's raw response, any reasoning/thinking text, and credentials.

### 20.3 Event list (10 events, as approved)

| # | Scope | Key fields |
|---|---|---|
| 1 | `analysis.task.admit` | sessionId, runId, pageKey, attempt, taskId |
| 2 | `analysis.task.start` | model, thinking, imageCount, imageBytes |
| 3 | `analysis.task.checkpoint` | pageKey, checkpoint, deltasSinceBase |
| 4 | `analysis.task.commit` | ms, usage, promptHash, promptSource, status |
| 5 | `analysis.task.retry` | pageKey, attempt, code, backoffMs |
| 6 | `analysis.page.zero_anchor` | pageKey, markCount, anchorCount |
| 7 | `analysis.run.stop` / `analysis.run.resume` | runId, pagesDone, pagesTotal |
| 8 | `analysis.harness.fault` | kind, redacted error name+message |
| 9 | `analysis.harness.already_open` / `analysis.harness.close_failed` | sessionId, operation |
| 10 | every contract §16 taxonomy code | code + structured context |

### 20.4 Redaction

The **existing** `redact()` / `redactString()` in `src/app/main/logger.ts` is used
unchanged. **No key is added to or removed from `SECRET_KEYS`.** `key` stays in the
deny-list; colliding payload fields are renamed (`boxId`, `unitId`, `sectionId`,
`observationId`) per §6 rather than the redactor being weakened.

### 20.5 Notifications and restart survival

Toasts use the existing single main→renderer push `notify:push`
(`src/app/main/ipc-handlers.ts:42`, `PUSH_CHANNELS` in `src/shared/ipc.ts`). **No new
IPC channel is added in Gate 3a**, so the contract's 13 invoke + 1 push count is
unchanged.

The log is append-only and is **not** written into a Task checkpoint (contract §7).
Each line is an async `appendFile`, so lines already handed to the file survive a
process kill; nothing beyond that is claimed.

**Corrected 2026-11-21 (round 2 review).** An earlier version of this section said
"so a SIGKILL loses at most the in-flight log line." That was **not demonstrated** and
contradicted §20.7. `appendFile` is not fsync'd, so buffered writes can be lost on a
power failure or hard host reset beyond the last successful flush. The demonstrated
properties are exactly two:

1. `flush()` resolves only once queued writes have been handed to the file, so a
   caller that awaits it sees an ordered, complete file **for that moment**; and
2. `SessionLog.close()` drains the queue before resolving, so a delete that waits
   for it cannot race a pending append.

**No bound on data loss at SIGKILL is claimed.** The only kill-durability claim in
Phase 3 remains the Phase 1 result for *committed Durable documents* (a different
mechanism: SQLite WAL), which is what the kill tests actually exercised.

### 20.6 Clean-tree exception (confirmed)

The four reviewer-only items may remain uncommitted and **must not be staged or
committed** by the implementor:

1. `docs/handoff/reviewer-brief.md` (modified — its §14 INTERCOM PROTOCOL block)
2. `docs/handoff/prompts/` (untracked)
3. `docs/handoff/review-intercom-log.md` (untracked)
4. `docs/handoff/review-phase3-plan.md` (untracked)

Anything else unexpected in the tree is a stop condition.

### 20.7 Log privacy boundary — refined after independent review (2026-11-21)

**Not a new owner decision.** This implements the privacy boundary the owner already
approved in §20.2/§20.4; the independent review found the first implementation did
not enforce it.

**Defect found.** The first `session-log.ts` attached an unfiltered global sink.
`logger.ts` broadcasts every record to every attached sink, so two open sessions
would each have recorded the other's events and unrelated app events. It also relied
on the credential redactor to remove prompt/image/raw-output fields, which the
redactor does not do — it removes secrets, not prompts. Its "forbidden field" test
never passed those fields, so it asserted nothing.

**Refinement (normative).**

1. **Session scoping.** A session log writes **only** records whose
   `context.sessionId` equals that session. A record with no `sessionId` is an
   app-level event and is written nowhere.
2. **Approved-field projection.** Records are projected onto an explicit allowlist
   before writing (`APPROVED_LOG_FIELDS`: identity, timings, sizes, counts, model id,
   thinking, prompt hash/source, token usage, cost). Unknown fields are **dropped**.
   `FORBIDDEN_LOG_FIELDS` names the dangerous cases explicitly
   (`promptText`, `imageBase64`, `rawResponse`, `reasoningText`, credentials) so the
   intent is reviewable and testable.
3. **The existing redactor is unchanged.** No key is added to or removed from
   `SECRET_KEYS`. Redaction still runs on the projected record, so a secret reaching
   an approved field is still scrubbed. Two barriers, not one.
4. **Crash claims stay bounded to what is tested.** `flush()` guarantees ordering and
   that queued writes are handed to the file. `appendFile` is not fsync'd, so **no
   one-line-loss bound on SIGKILL is claimed**. The only kill-related durability claim
   in Phase 3 remains the Phase 1 result for committed Durable documents.

Additions to either list require an owner decision, because the allowlist is the
log's privacy boundary.

### 20.8 Round 2 refinements (2026-11-21)

**Not new owner decisions.** Both implement the boundary already approved in §20.2,
found defective by the round-2 review.

1. **One shared shutdown operation.** The first correction left a gap: a caller
   arriving *after* `harness.close()` started awaited the **open** promise (already
   resolved) instead of the pending close, so it returned immediately while the
   handle was still closing. `close()` now publishes a single shutdown promise on
   the entry **before** awaiting it, so every caller — before or after the close
   starts — joins the same operation and observes the same success or failure, and
   `harness.close()` is invoked exactly once. A failed close keeps the entry in
   state `failed` so repeated delete checks keep refusing.
2. **Routing and value validation for the log.** Sessions are keyed by
   `(subjectId, sessionId)` on disk and in the Harness, so the sink now requires
   **both** to match; matching `sessionId` alone let two subjects sharing a session
   id cross-record. Approved keys are also validated **by shape**: string fields are
   trimmed, length-capped and control-character-free; number fields must be finite;
   `thinking` accepts only the two documented shapes; `usage` is rebuilt from
   approved numeric leaves. A value that fails validation is dropped, never coerced,
   so a nested marker under an approved key cannot reach disk. `message` and `detail`
   are reduced to bounded safe summaries for the same reason.
3. **Drain on close.** `SessionLog.close()` now drains queued writes before
   resolving, and the Harness manager awaits that drain before reporting a close or
   permitting a delete.

---

## 21. Gate 3b-i owner decisions (2026-11-21)

Taken in the owner's Gate 3b-i start message and confirmed directly with the
implementor before dependent code. `master-spec.md` v4.9 and
`docs/phase3-contract.md` are amended in the same commit (rule 19).

### 21.1 The paid Sejarah diagnostic is deferred; this gate spends nothing

**Decision (owner).** The three-call medium/low diagnostic on the Sejarah scheme is
**deferred** and is **not a prerequisite** for Gate 3b-i.

**Consequences.**
- Gate 3b-i has a **maximum of 0 paid model calls**. Every call in this gate goes to a
  **local fake OpenAI-compatible endpoint** on `127.0.0.1`, or is a local synthetic
  Task. No provider credential is used and no request leaves the host.
- The 60 s limit, the provider's per-image behaviour and real-paper accuracy remain
  **unvalidated**. Nothing in this gate may be reported as validating them.
- The diagnostic is recorded as **deferred / not run** in the gate report; offering it
  again is a separate owner decision with its own go.

### 21.2 Scheme marks are extracted independently of the question paper

**Decision (owner).** Scheme analysis receives **no question-paper marks, maximums or
mark-derived context as input**. The scheme's own printed evidence is extracted on its
own terms.

**This supersedes the earlier permission in §9**, which allowed the question paper's
marks to be passed as read-only context to scheme analysis, and it supersedes the
"question-first index as context" recommendation in
[`../pdf-initialization.md`](../pdf-initialization.md) for **Phase 3**.

**Consequences.**
- The scheme page's model call payload contains the page image, the vision prompt, and
  the scheme's own page position. It does **not** contain question numbers, question
  allocations, maximums or another slot's extracted marks.
- **Both sources are preserved separately** with their provenance (`slot`,
  `pageKey`, `observationId`, `role`, `label`, `value`) so Gate 3c/3c can compare them.
  Nothing is merged, overwritten or reconciled at extraction time.
- Question-paper marks remain `question_allocation`; scheme marks remain `criterion` /
  `maximum` / `selection_instruction`. The comparison is a later, separate, local step
  (contract §16c/§16d, Gate 3c) — it never feeds back into extraction.
- A disagreement between the two sources is therefore **measurable**, not hidden by
  having one source inform the other.

### 21.3 The public schema parser returns the contract §15 result shape

**Decision (owner).** The **public** parser boundary returns
`SchemaParseResult` (`{ ok: true, schema }` | `{ ok: false, code, message }`). A typed
throw may remain **internal** to the module.

**Consequences.**
- `parseSchema(text)` returns the contract §15 union; it never throws for bad YAML.
- `SchemaParseError` stays as the internal mechanism (and is still thrown by the
  low-level helpers), so a programmer error is not silently turned into a result.
- Callers that must block analysis check `ok === false` and surface a toast **and** a
  log line without disturbing local CRUD or session state (§8).
- This resolves the Gate 3a review's open item: the §15 shape wins at the public
  boundary, the throw stays internal.

### 21.4 Scope confirmation for this gate

Recorded because the reviewer must be able to check it mechanically:

- **In:** scanned-page path end to end — renderer rasteriser (separate instance, one
  page at a time, 1600 px, one 1024 px fallback), bounded transfer, one Durable Task
  per page, main-only pi-ai call, structured-output validation, retries, immutable
  page commit with provenance, run counters, Stop/Resume, single-page retry, page
  ranges, staleness, the two guardrails, shared page-shape seam.
- **Out:** digital/native producer, cross-page stitching, pairing/drift computation,
  `analysis:progress` push, and all user-facing UI (Gate 3b-ii / 3c / 4).

---

## 22. Gate 3b-i correction round (2026-11-21)

**Not new owner decisions.** These implement rules the owner already approved; the review
([`review-gate-3b-i.md`](review-gate-3b-i.md)) found the first build did not enforce them.
Recorded here because two of them changed documented wire behaviour.

### 22.1 The bundled prompt is the wire contract, and the validator follows it

The prompt documented `blocks[].marks.observations`; the validator read
`blocks[].observations` and treated absence as "no marks", so a printed mark could be
dropped **without an error**. The prompt also named a role (`selection`) that is not a stored
role, and it did not say how a blank page differs from a delivery failure.

Fixed by making the **prompt the contract**: it now documents the four stored roles, the
required and optional fields, `value: null` for an unreadable printed mark, and an explicit
blank-page object. The validator accepts that shape (and the older bare form), and a
round-trip test reads the JSON example **out of the prompt file** so a future edit that
changes the shape fails the suite. See `prompt-validator-contract.test.ts`.

### 22.2 A blank page is a page; a delivery failure is not

Owner §19.3 says an empty body, `null` or `{}` is a **failure**. The prompt's blank-page
object (empty transcript, empty blocks, low confidence) is the opposite: a real page with no
content, which commits. The two are now distinct in code and in the prompt, and both are
tested.

### 22.3 Every page is stored at a run-scoped address

`PageAnalysisDoc` is keyed `<runId>/<pageKey>`, not `pageKey`. A later run therefore cannot
erase an earlier run's page, which "preserve both sources" requires. Readers resolve the
current run first, then older runs. A single-page retry reuses the current run and does
**not** rewrite the paper's totals.

### 22.4 A renderer failure is reported, not swallowed

The renderer bridge previously returned early when a request arrived while another was
rendering, and swallowed render errors. Both are now fixed: requests are **queued**, and a
render failure is reported to main through the existing `renderer:log` channel, which settles
that page as an immediate typed failure instead of waiting out the broker's timer.

---

## 23. Gate 3b-i round 2 (2026-11-21) — integration corrections

**Not new owner decisions.** These enforce rules the owner already approved; the round-2
review ([`review-gate-3b-i.md`](review-gate-3b-i.md)) found the checks were on helpers rather
than on the real wiring. 0 paid calls; the Sejarah diagnostic stays deferred.

### 23.1 Run counters are derived, never incremented

A 3-page run with 1 failure, then a successful repair, returned **4 done / 1 total** instead of
3 / 3. Three causes: the finaliser overwrote `pagesTotal` with the current selection, settlement
incremented `pagesDone` again, and the repair overwrote the failed record.

`RunStateDoc` now records the run's own `pageKeys` once at start, and counters are **computed**
from the committed pages of that set. One page contributes one `pagesDone` regardless of
attempts; `pagesFailed` counts pages whose current record failed.

### 23.2 Every attempt is immutable evidence

`PageAttemptDoc` is a family keyed `<runId>/<pageKey>#<attempt>`, written for each failed
attempt *and* for the final outcome. A repair replaces the current page but never erases the
history of how it got there. `PageTaskInput.priorAttempts` continues the sequence, so a repair
cannot collide with attempt 1.

### 23.3 Page counts are verified against the file

The renderer's page count was validated only for being a plausible number, then used to validate
the range — a tautology. `pdf-page-count.ts` reads the PDF's page tree in main and the range is
checked against that. A claim that disagrees with the file is refused; an uncountable file is
refused rather than trusted.

### 23.4 The bitmap is accepted by the broker, not the IPC handler

The handler returned `too_large` itself, so the broker never saw an oversized page and never
settled it: the page died on the request timer, and the broker's own tests exercised a path the
product skipped. Acceptance now goes through the broker in one place, which is what makes the
single 1024 px fallback and the terminal second refusal real. The reply is bound to the asking
renderer, for both a bitmap and a failure report.

### 23.5 Subject routing and staleness are bound to the subject

`analysis-ipc.ts` passed the **unbound** model resolver on open, discarding the subject, and the
availability check resolved without overrides. Both now use the subject. Staleness compares the
manifest's recorded ranges against the user's **current** selection, which is persisted
separately (`selectedRanges`) so a restart does not lose it — comparing the manifest to itself
was a tautology.

### 23.6 Resume waits for its host; faults reach the user

The host is registered **before** `resume()`, so a resumed page cannot start without its
dependencies. A harness fault now carries `subjectId`/`sessionId` and is paired with a toast
through one notifier, instead of a log line that claimed a toast nobody sent. `stop()` is
honoured even when it arrives before the run's first await.

---

## 24. Gate 3b-i round 3 (2026-11-21) — wiring corrections

**Not new owner decisions.** These connect and correct machinery the owner already approved.
0 paid model calls; the deferred diagnostic stays deferred.

### 24.1 One outstanding bitmap request survives one fallback

Round 3's decisive finding: the broker rejected **and removed** the pending request on the first
over-cap submission, so the renderer's single permitted 1024 px re-render had nothing to land on.
The fallback could never succeed in the product; earlier tests passed because they manually opened
a second request the shipped path never creates.

The request now stays outstanding and names the size main expects next (`retryLongEdgePx`). A
submission at any other size is refused, so the one fallback cannot become a third render. Only a
second over-cap render settles the page as `image_too_large`. Run, page, sender and render phase
are all checked **before** the payload is judged.

### 24.2 Recovered work stays paused until its host and selection exist

`resume()` previously ran inside the lifecycle guard, before the analysis service could register
its page-task host, and a read-only open also resumed. The guard now opens **paused** unless the
caller says otherwise; the service resumes only in `start()`/`retryPage()`, after the host and the
run's selection are installed. A read never settles or sends recovered work.

### 24.3 A failed join is a visible failure, not a finished page

`waitForTask` errors were swallowed and the run counted the page as processed. A join that does
not settle — or settles without recording a page — now writes the same truthful, retryable failure
record the task itself would, so the page can be retried and the run cannot claim work it did not do.

### 24.4 Retry is confined to the current run and the current files

`retryPage` accepted pages from historical runs and never rechecked the PDFs. It now reads only the
current run's page and refuses when the files no longer match the run's fingerprint, rather than
mixing two documents inside one run's evidence.

### 24.5 The page count comes from a parser, not a byte scan

Scanning for `/Count` or `/Type /Page` does not establish the page tree: a document whose root says
`/Count 99` but holds 7 pages was reported as 99. Main now parses with PDF.js — already a production
dependency — and a document it cannot parse is refused rather than trusted. Measured: the byte scan
answered 99 where the parser answers 7.

---

## 25. Gate 3b-i round 4 (2026-11-21) — boundary corrections

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 25.1 A cancelled retry must not mutate live state

`retryPage` set `session.selected` to the single page and only then let `runner.start` throw
"already in progress", so a REFUSED retry had already replaced the running run's selection. The
busy check now precedes every mutation.

### 25.2 A retry after a read-only reopen can actually run

`analysis:retryPage` called the service without opening it for work, so a session opened for
reading kept dependencies that deliberately throw for prompt/model resolution: every repair
failed `missing_role_prompt` with zero model calls. Retry now opens for work through the **same**
helper start uses. Two further defects surfaced while proving it:

- Upgrading a read-only session replaced `service.deps` but not the **registered page-task host**,
  which is what a running page actually reads. The host is now re-registered.
- The upgrade path always built the pi-ai caller, discarding a caller supplied by the host
  (the test seam). It now honours it, matching a fresh open.

Retry is also refused when the run's **recorded selection** differs from the current one, not
only when the file hashes differ. A selection that was never recorded is not a change.

### 25.3 Closing is published before it waits

`close`/`closeForDeletion` awaited runner idle before anything marked the session closing, and
`open`/`#requireOpen` kept accepting callers throughout. A flag set **synchronously** now refuses
new WORK (start, retry, range change, bitmap) for the whole shutdown, while READS stay available
so the overlay can still show committed pages. Both paths publish one shared `shutdown` promise
that late callers join, so a second caller cannot start a competing teardown.

### 25.4 A failure report is bound to its request, not just its page

Sender + page did not identify a request: a late render failure could settle a NEWER request for
the same page (a retry, or the fallback render). The report now carries the run and render phase,
and an unknown mismatch is ignored rather than settled.

### 25.5 A faulted page is a visible failure

`recordPageFailure` demanded a full `PageTaskDeps`, so the runner cast a partial object into it;
`settleFailure` then called the missing `logEvent`, threw, and the error was swallowed. The
function now names the two facilities it actually uses, so the runner passes a real log sink and
a fault is recorded instead of lost.

**Not changed, deliberately:** `pagesDone` still counts pages that reached a terminal state,
including failures (owner §23.1). A round-4 test initially pushed toward counting commits only;
that would silently redefine an approved counter, and the success count is `pagesDone -
pagesFailed`. The round-2 assertions were restored unchanged.

---

## 26. Gate 3b-i round 5 (2026-11-21) — identity and serialization

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 26.1 "All" is a selection; "never saved" is a flag

`selectedRanges` was `{null, null}` both for an explicit "All" selection and for "the user has
never saved one", so a change from a narrow range to All was invisible. `analysis:state` still
reported `stale` (it compared the saved object) but retry's own rule treated the value as
unrecorded and ran the stale page. The manifest now carries `selectedRangesSaved`, and exactly
ONE comparison (`#staleVerdict`) serves both `analysis:state` and retry, so they cannot disagree.

### 26.2 Admission and teardown share one boundary

A retry checked `closing`/`isRunning`, then awaited snapshots and PDF hashes, and only afterwards
mutated the selection and started — a shutdown beginning inside that window found nothing to
refuse. Admission now RESERVES synchronously (`admissions`), re-checks after every await, and
releases in `finally`; closing sets its flag synchronously and waits for outstanding admissions,
bounded, before draining. Admission covers the PREFLIGHT only: the run itself is the work
`runner.stop()` exists to drain, and holding a reservation for its whole duration deadlocked a
close against the run it was trying to stop (observed while implementing this).

The synchronous part of `start` is now separate so no await sits between the closing check and
the mutation.

### 26.3 A render failure names the render it belongs to

Identity is REQUIRED, not optional: a report without a run and phase is refused. The phase
compared is the one main is CURRENTLY waiting for, so after an over-cap refusal the outstanding
render is `fallback_after_cap` and a fallback failure settles it. The bridge also renders the
fallback inside its own error handler and reports it as that render's failure, instead of letting
a throw escape the queue with the page still outstanding.

### 26.4 Evidence classes

A test that exercises the HANDLED `missing_role_prompt` outcome is not evidence about a Durable
task fault or a failed join. Round 4 conflated them; the join path now has its own tests, and the
report distinguishes verified outcomes from code inspection and from the polled between-pages
boundary.

---

## 27. Gate 3b-i round 6 (2026-11-21) — atomic admission

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 27.1 The run slot is claimed synchronously

The reviewer reproduced selection corruption with a **controlled pause**, not a timing guess: two
retries both passed the `isRunning` check, the loser was refused only by `runner.start` — after it
had replaced `session.selected` — and the winner's valid bitmap was then rejected as
`page_out_of_range`.

`AnalysisRunner.claim(runId)` now checks and claims in **one synchronous operation**, returning a
`RunClaim`. A contender either owns the slot or throws having changed nothing. `session.selected`
is mutated only after the claim succeeds, and everything from that point to `claim.begin` is
synchronous so no new await can reopen the window. A preflight that fails after claiming calls
`abandon()`, so a failed retry cannot wedge the session.

`start()` uses the same path, so Start-versus-retry is equally protected.

### 27.2 The reservation ends at admission, not at the end of the run

Round 5's report claimed preflight-only, but `return await this.#retryReserved(...)` held the
admission until the whole run settled, so a close polled a reservation that would not clear until
the run it was trying to stop had finished. The preflight now returns the run's promise, the
reservation is released, and only then is the run awaited.

### 27.3 Closing cancels the pending bitmap before draining

`close`/`closeForDeletion` waited for runner idle **before** `broker.abortAll`, so a page blocked
on its image held the close for up to `bitmapRequestTimeoutMs` (120 s). The order is now: stop the
run, abort the outstanding bitmap, then drain.

Verified by a test that **times out at 30 s under the old order** and completes in ~100 ms under
the new one. That test also exposed a fixture defect worth recording: it originally observed a
**separate** `AnalysisRunner` the test constructed over the same Harness, whose `isRunning` is
always false, so the concurrency assertion was meaningless. It now reads the service's own runner
through `runnerForTest`.

---

## 28. Gate 3b-i round 7 (2026-11-21) — shutdown latches the broker

**Not new owner decisions.** 0 paid calls; the deferred diagnostic stays deferred.

### 28.1 Cancelling pending work is not the same as preventing late registration

The reviewer reproduced this with a controlled pause over real storage: holding the broker's
first committed-page snapshot, then closing, showed `abortAll()` running with **0 pending**; on
release, the request registered anyway and the close kept waiting. `request()` awaits
`isCommitted`/`isSelected` **before** adding its pending entry, so clearing the map could never
be sufficient — the abort had already happened by the time the entry existed.

Shutdown is now a **state**, not a moment: `abortAll()` latches `#aborted`, and `request()`
checks it before the awaits, after each await, and once more synchronously at registration. A
request held in validation therefore cannot slip past a shutdown that ran while it was checking.

`reset()` clears the latch at a deliberate boundary. The latch is scoped to **teardown**: an
ordinary Stop calls `runner.stop()` and never aborts the broker, so a stopped run can resume on
the same broker, and a later run is not permanently blocked.

### 28.2 Evidence

A barrier holds the first `isCommitted` call, so the abort always lands at that exact point and
the test does not depend on machine speed. Without the latch the test **fails after 5 004 ms** —
the request timer itself, which is precisely the symptom the reviewer described. Two further
tests pin that a request started after shutdown is refused immediately, and that no bitmap can
be accepted afterwards (so no model call can follow).

---

## 29. Gate 3c owner decisions (2026-11-22) — pairing precedence and partial coverage

**Owner decisions of record**, given directly in answer to the Gate 3c truth table before any
dependent code was written (rule 19). These resolve a real contradiction in contract §16c, which
defined:

```
paired     ⟺ qNumbers == sNumbers
suspicious ⟺ symmetric difference non-empty, OR a shared question's marks disagree
unknown    ⟺ either slot has zero committed pages
```

Equal ID sets with one unequal mark satisfied **`paired` and `suspicious` at the same time**, and
`unknown` was defined only for a *zero-page* slot, so a **partial run had no defined outcome**.
The gate prompt requires stopping when "both paired and suspicious can be true under unresolved
wording", which was exactly the case. The owner's answers below are the resolution.

### 29.1 A proven comparable disagreement beats equal ID sets

**Decision.** With both slots fully covered, equal ID sets and at least one **comparable**
per-question mark disagreement, the status is **`suspicious`, never `paired`**.

**Consequences.**
- The ID match is still **preserved and reported** — "same question numbers, disagreeing marks" is
  a more useful finding than "IDs differ", and discarding it would hide that the pair is the right
  paper with a mark extraction problem.
- Per-question mismatch evidence is preserved for each disagreeing question: both values, both
  provenances, the question id. Nothing is averaged, reconciled or overwritten (decisions §9).
- `paired` therefore means: equal ID sets **and** no comparable disagreement.

### 29.2 Incomplete coverage is `unknown`, never an inference

**Decision.** If a selected page failed or never committed and no mismatch has been
**independently proven**, the status is **`unknown`**.

**Consequences.**
- A missing question is never inferred from a failed page. Absence of evidence is not evidence
  of absence.
- An absent mark is never treated as **zero**. A question whose scheme page failed has an
  *unknown* maximum, not a maximum of 0.
- This is the contract's `unknown` extended from "zero committed pages" to "the selected evidence
  is incomplete". The extension is deliberate and is why §29.3 exists.

### 29.3 A proven mismatch may surface on a partial run — with an explicit coverage flag

**Decision.** Partial coverage **plus** a mismatch proven on the fully covered questions reports
**`suspicious` together with an explicit partial/incomplete-coverage flag and a warning**.

**Consequences.**
- The proven disagreement is not withheld until the whole selection completes; a user should not
  have to wait for unrelated pages to see a real problem.
- The flag is **not** optional and not cosmetic: the status alone would overstate the evidence, so
  the pair carries both "a disagreement was proven" and "not all selected pages were covered".
- This is the only case where a partial run reports anything other than `unknown`. A partial run
  with no proven disagreement stays `unknown` (§29.2).

### 29.4 Totals are compared only like-for-like; `maximum: null` is absence

**Decision.** Printed totals are compared **only** when the covered scope and the choice rules
match (same questions counted, same "answer one of two" rules in force). Otherwise the result is
**not comparable** — never a mismatch, never "verified".

**Consequences.**
- A narrowed page range or optional questions make a total comparison **not comparable**.
- Totals are **never inferred**: not from criterion sums, not from a printed grand total, not by
  scaling. (Decisions §9 already forbids deriving a missing maximum from criterion sums; this
  extends the same rule to the comparison stage.)
- `maximum: null` is **absence of a printed maximum**, not a disagreement. Sejarah 1(b) prints 15
  criteria and no cap, so its maximum is `null` and that is correct behaviour — pairing does not
  become `suspicious` because of it, and no `mark_mismatch` drift is raised.

### 29.5 Out-of-range pages are excluded entirely

**Decision.** A page outside the owner's selected range never enters any comparison.

**Consequences.** It cannot create an ID difference, a mark mismatch, a coverage gap, or a total
difference. Owner-selected excerpts are a valid scope (§15b.3) but are **not** proof about the
whole paper, which is why §29.4 requires like-for-like before a total comparison.

### 29.6 Section-tag disagreement is per-unit drift, not pairing

**Decision.** A section-tag disagreement flags the **affected unit** as drift (§16d
`section_mismatch`) and does **not** change the overall pairing status by itself.

**Consequences.** Pairing asks "is this the right pair of documents?"; a section tag asks "did the
two extractions label this one question the same way?". Reporting the second as the first would
mark a correctly paired paper as suspicious for a local tagging difference.

### 29.7 Status vocabulary, restated so it cannot be read two ways

| Overall status | Conditions (all required) |
|---|---|
| `paired` | equal ID sets; no comparable per-question mark disagreement; selection fully covered; no unexplained one-sided IDs |
| `suspicious` | **either** a comparable per-question mark disagreement **or** unexplained one-sided IDs after coverage **or** §29.3's partial-with-proof case — always with per-question evidence |
| `unknown` | either slot has no committed pages, **or** the selected evidence is incomplete with no proven disagreement |

The status is a **derived** value: recomputed from committed pages, never incremented, so
replaying or reordering the same input cannot change it.

## 30. Gate 3c Round 2 owner decisions (2026-11-22) — ambiguous identity and totals

### 30.1 Ambiguous printed question identity

**Decision.** Preserve the verbatim printed identifier and its page/observation provenance. If the
parent cannot be established — for example `1(i)` could be an alphabetic sub-part or a Roman child,
or a bare `(a)` has no numeric parent — mark the identity as **unresolved**. Do not silently merge it
with another unit, and do not use that unresolved identity to certify pairing. A unit may still be
shown to the user and may still carry its printed mark; the uncertainty is attached to the unit and
pairing remains unverified until resolved.

### 30.2 Printed totals when choice scope is unknown

**Decision.** Preserve every printed total with its source provenance. Compare it only when the
covered question scope and choice rules are known and like-for-like. If choice rules are unknown,
return `not_comparable` with an explicit `choice_rules_unknown` reason. Gate 3c does not infer or
detect choice rules; the total must never be called verified or mismatch merely because a caller
passed `false` for an unknown condition.

## 31. Shell restyle, sidebar model and schema-file editing (owner, 2026-11-23)

### 31.1 The Learn Harness sidebar is the visual reference

**Decision.** Match the Learn Harness desktop sidebar and panel geometry — surfaces, type ramp,
dividers, control shapes, sampling the reference images pixel by pixel — and copy its palette. No
accent hue ships by default; the reference is greyscale. The palette lives in one module
(`src/app/renderer/ui/palette.ts`) with `styles.css` mirroring the same hex values; the old purple
theme survives only as the `Neutral` preset, and `Sage`/`Clay` change hue without changing geometry.

### 31.2 `Practice` is reserved, and the session-kind filter is gone

**Decision.** The Practice menu row keeps its place in the sidebar but is inert — there is no
practice feature to open, and inventing one would be scaffolding a later phase. The three-way
`TEACHING / PRACTICE / ALL` filter is **removed**: it existed only to separate two kinds of session
when only one kind exists, so the "All" segment and the slider were noise. Sessions are listed
directly under `SESSIONS` with the search field, because one navigation surface is clearer than a
session list plus a duplicate subject tree.

**Correction to an earlier instruction.** The owner first asked for the menu button to read
`TEACHING`; on seeing it, asked for `SESSIONS` instead. `SESSIONS` is the label shipped.

### 31.3 Schema files are read and edited as files, not configured through a form

**Decision.** Settings → Schemas is a **list of the `.md` files on disk**, each expandable into a
raw text editor, following the Learn Harness prompt-segment editor (`agent-section.tsx`,
`segmentRow`): one editor open at a time, `Save` only when the draft differs from disk, a quiet
inline confirmation, `Delete` only where a file can be deleted.

**Rejected.** A per-subject dropdown of schema names. It hid the files, forced a subject row even
when no subject was relevant, and could not express "edit this file".

**Consequences.** `schema:read`, `schema:write`, `schema:delete` join `schema:list` (main-owned,
validated ids, atomic writes, 512 KiB cap). Bundled files are never written — saving writes the
user's copy under `userData/schemas/`, which shadows the bundled file of the same stem, and
`Delete` returns the bundled one. The list is re-read from disk after every write rather than
taken from the bootstrap snapshot.

### 31.4 Schema files are human-readable English

**Decision.** The bundled schemas must read like the Learn Harness prompt fragments: an English
title, the frontmatter, then prose explaining what each field means, how heading matching works,
and what the file deliberately does not decide. They are edited by hand; a machine-only block with
explanatory keys that nothing reads is a trap.

**Position on the grading rules (owner, chosen after this round's first attempt was rejected).**
The schema file **is** the grading-rule file — spec §§1, 2, 16, 18, 19, 22 (rule 11) and 24 (rule 3)
say so and that stands. Phase 3 implements only the section mapping, so the remaining rules are
**authored in the same header, commented out** (option 1): kept in the file the spec puts them in,
inert because nothing reads them, and uncommented one at a time in the commit that adds its reader.

*Rejected:* deleting the unread keys (this round's first attempt) — it lost the authored policy and
made the files claim the schema is only a heading table. *Rejected:* leaving them live but inert —
that reads to a person editing the file as a rule the app applies.

**Consequences.** Active keys: `schema_id`, `display_name`, `sections[].id`,
`sections[].heading_pattern`. Parked with `#`: per-section `length_limit`/`matching`, `language`,
`matching_policy`, `diagram_policy`, `judge`, `regions`, `levels`, `mediums`. No UI may present a
parked rule as applied. `a-level-science`, `stpm-science` and `generic-keyword` were empty files and
now carry a usable starting schema (`generic-keyword` declares `sections: []` on purpose). A test
holds the shipped files to this contract (`src/app/main/schema-files.test.ts`): the whole vocabulary
is parked in every file, and no parked key may appear uncommented. Recorded in
`docs/phase3-contract.md` §15 and spec §16 "One position on the schema format".

---

## 32. Dual-model grading removed; the grader role stands alone (owner decision, v4.18)

**Status:** decided by the owner **before** any code existed for the checker. Nothing was built
for it in Phase 3, so this is a **specification and vocabulary change**, not a removal of shipped
behaviour. Spec bumped **v4.17 → v4.18** in the same change (rule 19).

### 32.1 The decision

Grading relies on the **grader role alone**. There is no checker role, no second-model audit pass,
no `CHECK` task phase, no `REOPEN_GRADE` loop, and no mandatory different-provider-family rule.

**Amended in the same change:**

| Document | Change |
|---|---|
| `master-spec.md` §15 | Retired to a stub (section numbers were *not* renumbered, because 45+ existing references cite `§15`–`§24` by number). |
| `master-spec.md` §22.15 | Was "Checker is a different provider family from grader by default." Replaced with "one grader, no cross-check" plus the controls that replace it. |
| `master-spec.md` §20 | Per-role routing is three roles; the default routing table lost its Checker row and the remaining ranks were renumbered 1–3. |
| `master-spec.md` §23 (Phase 5) | "Grading Task + Checker Task + agent log" → "Grading Task + agent log". The Phase 6 phase never mentioned the checker; nothing to change there. |
| `master-spec.md` §13, §6, §9, §17, §18, §19, §24 | The `CHECK`/`REOPEN_GRADE` phases, the `checker.md` worker, the fifth architecture box, the checker-flags line in the post-grading panel, the "Worker name" list, the "checker flagged a grading error" notification trigger, the two checker recovery rows, and the acceptance criterion are all removed. |
| `docs/phase3-contract.md` §15 | The parked-vocabulary notes no longer name a checker reader. |
| `resources/schemas/*.md` | The parked-key preamble no longer says "grader and checker roles" — only the grader reads them. |
| `src/shared/types.ts` | `ROLES` is `["vision", "grader", "formatter"]`. |

**Not changed, deliberately:** `docs/phase3-gpt-high-retest.md` and `docs/phase3-deepseek-retest.md`
are **frozen evidence** under `docs/doc-map.md` §2 — they record which model was tried for the
checker role at a past commit. Rewriting them would falsify a measurement. They are annotated
instead, pointing at this decision.

### 32.2 Why dual-provider checking was rejected

The architecture (§15 as it stood, §20's Checker row, rule 15) had a frontier reasoning model on a
**different provider family from the grader**, auditing every grade and able to send a sub-part
back for a new Grading Task. It was rejected on four grounds, in the order they weighed:

1. **It cannot be specified without inventing grading rules.** The checker's own section said
   "do not re-grade", but its six checks ("semantic-only match where near-exact was required",
   "length penalty on an unlimited section", "explicit alternative ignored") are **rubric
   judgements**. A second model performing them re-decides the grade under a different prompt,
   which is re-grading by another name. Making it *correct* means encoding the criteria twice —
   and §22 rule 3 forbids grading rules in code, while §16 gives them exactly one home, the schema
   file. A second, differently-worded consumer of the same rules is a second place for them to
   disagree.
2. **Cross-provider disagreement has no resolver.** When two models from different families
   disagree, neither is privileged by construction. The spec's answer was escalation
   (`REOPEN_GRADE` → a new Grader Task), which is a **loop with no documented termination**: the
   grader can re-emit, the checker can re-flag, and nothing in the spec bounded the rounds. A
   "high-confidence flag reopens the grader" rule that never says what happens on the second
   disagreement is not a control, it is a coin flip with extra model calls.
3. **It doubles cost and latency per sub-part for an unmeasured benefit.** Every graded sub-part
   would pay two model calls on a *budget laptop* (§3) with a 60 s per-call cap (§15b.1) that is
   itself unvalidated. The checker was specified to use the **smartest** model in the pipeline —
   the most expensive call in the system, spent on auditing rather than on the student's answer.
   No measurement existed, or was planned before Phase 5, showing how many real grades the checker
   would change.
4. **The wrong failure mode for a practice tool.** For a student practising past papers, the cost
   of a slightly generous keyword match is small and visible; the cost of a second model
   silently flipping a defensible grade — with no human in the loop and no appeal path in v1 — is
   worse, and it is *the* failure the two-model design produces most often.

*Rejected alternative — keep the checker but make it advisory only* (flags recorded, never
reopening the grader): still doubles spend, still stores a second model's opinion on a grade next
to the grade, and in the agent-log panel it would read to a student as a second verdict. If a
student-visible "second opinion" is ever wanted, it belongs in a later phase as an explicit
user-initiated action, not as an always-on tax.

*Rejected alternative — keep the role in `ROLES` but unbuilt*: the Phase 1 routing table would keep
offering a Checker row that no code path resolves, which is a promise the app cannot keep. That is
the same trap §16 names for parked schema keys, applied to a role.

### 32.3 What replaces the checker's safety function

Not "nothing". The checklist the checker was supposed to run is now carried by three deterministic
mechanisms, each cheaper and each already the design in the spec:

1. **The grader's own structured output** (§14) — per sub-part: marks awarded/total, keyword hits,
   keyword misses, evidence spans, confidence and **which section policy was applied**. The
   evidence is committed next to the score, so a generous match is inspectable rather than
   invisible.
2. **Schema-driven rules with one home** (§16, §22 rule 3) — the near-exact matching requirement,
   the alternative-answer list and the length policy are authored in the schema file and read by
   the grader. One reader, one rule file: there is no second consumer to disagree with.
3. **Host validation before commit or display** — the same discipline Phase 3 applies to a page
   reply (§4A.25, §16j/§16l): a value that the file assigns must be readable or it fails visibly;
   a reply that contradicts its own source is refused, not repaired. A grade that claims a penalty
   on a section whose schema policy states no limit is a validation failure, not a matter of
   opinion.
4. **The existing visible channels** — `agent-log.jsonl` (§18) keeps every grader call's input
   summary, output and token counts; notifications (§19) still raise API/STT/task errors.

**What is genuinely lost, stated plainly:** an independent second model catching a grader's
systematic blind spot. There is no substitute for that, and this decision accepts the loss. The
compensation is that grading corrections stay **human**: the student sees marks, evidence and the
applied policy, and a wrong grade is a visible, inspectable, re-runnable grader call rather than a
silent second-model override. If Phase 5's measurements ever show systematic grader error that a
deterministic check cannot catch, this decision is the one to reopen — with numbers.

### 32.4 Consequences for existing on-disk data

A settings file (`<userData>/settings.json`) or subject file written before v4.18 may contain a
`roleRouting.checker` / `roleOverrides.checker` entry. It is **read and ignored gracefully**: never
a validation error, never a load failure, never surfaced as an unassigned role to fix. It is also
**not deleted on read** — the app does not rewrite a file to drop a key it happens to dislike. The
next save from Settings → Models writes the routing table without the stale key, because the
renderer only ever sends the roles in `ROLES`.

### 32.5 Where this is recorded

`master-spec.md` v4.18 (changelog + §13, §15, §17, §18, §19, §20, §22.15, §23, §24),
`docs/phase3-contract.md` §15, `docs/phase3-progress.md` (current state), `docs/architecture.md`
(if it names a worker), and the bundled schema preambles.

---

## 33. Gate 4 — the box frame, the estimate payload and the overlay's evidence rule (2026-11-23)

Recorded **before** the dependent code, as rule 19 requires. Three items had to be settled
before the session screen, the explorer status and the question overlay could be wired. Two are
**reconciliations of documents that contradict each other**, not new product decisions; one is a
gap the spec left open that Gate 4 could not implement without choosing.

### 33.1 Stored boxes are **not** all points — the contract's §12 claim is retracted

**What was wrong.** Contract §12 ("Overlay: sibling of `canvasHost`") said:

> Model boxes arrive normalised 0–1 and are converted **once**, in the shared host normaliser,
> before storage — the stored value is already points.

That sentence is **false**, and it contradicted three other places that are correct:

| Document | What it says | Status |
|---|---|---|
| `master-spec.md` §4A.21 (`PageAnalysis.blocks[].box`) | Stored boxes are PDF points **for the digital producer**; **vision (0–1) boxes stay in the 0–1 space they were reported in** until the overlay converts them against the page size it rendered | **Correct** |
| `docs/phase3-contract.md` §3.3 | `boxFrame` is `"normalised"` **or** `"pdf-points"`; vision keeps the 0–1 space untouched, digital boxes are already points | **Correct** |
| `src/shared/analysis.ts` (`Box.unit`) | `BoxUnit = "normalised" \| "pdf-points"`, "the unit is part of the type because a mix-up here is invisible until a box is drawn in the wrong place" | **Correct, and enforced by the type** |
| `docs/phase3-contract.md` §12 | "the stored value is already points" | **RETRACTED** |

The code agrees with the three correct documents: `page-normaliser.ts` sets `unit: "normalised"`
on a vision page and `unit: "pdf-points"` on a digital page, and `native-page.ts` stores points
produced through `toViewerBox`. There is no conversion into points anywhere on the vision path,
and adding one there would be a **new measurement** (it needs a page size the vision path never
reads), not a correction of a typo.

**The decision.** The stored box's own `unit` names its frame, and **a reader converts, never the
producer**. Concretely:

1. `pdf-points` is already in the viewer's page frame: PDF points at scale 1, top-left origin,
   page-relative, **displayed** (rotation applied), which is exactly what
   `PdfViewerController`'s `PageGeometry.width/height` are (`getViewport({ scale: 1 })`, rotation
   applied). The overlay multiplies by the controller's current `scale` and nothing else.
2. `normalised` is 0–1 of the page's **displayed** width/height. The overlay multiplies by the
   page's own displayed point size (which the viewer already has per page) and then by `scale`.
3. No producer gains a conversion and no stored document is rewritten. A reader that does not
   know the page size **must refuse to draw** rather than assume one; the overlay therefore
   requires a page geometry for the page it draws on and draws nothing when it has none.

**Rejected.** (a) Converting vision boxes to points at commit time: it needs a page measurement
the vision path does not make, so it would be a new I/O dependency on the commit path for a
conversion the reader can do exactly; it would also rewrite the meaning of already-committed
evidence. (b) Treating every stored box as points and scaling blind: that is the failure this
entry exists to prevent — a vision box multiplied by 595 pt is off the page, and the plot would
still look plausible at the wrong zoom.

**Consequence for the "one normaliser" claim.** §3.3's "one normaliser" was always about *one
`PageAnalysis` shape*, not one coordinate space. It stays one normaliser with two named frames.

### 33.2 `analysis:estimate` is a **read**, computed in main, and it starts nothing

**The gap.** Contract §11 requires a pre-Start estimate (selected counts per slot, digital vs
scanned split, model calls, tokens, p50–p95), and the handoff records that `analysis:estimate`
was **never shipped** at Gate 3c. Gate 4 cannot show an estimate it cannot obtain, and the
handoff forbids putting the routing criterion or the measured distributions in the renderer.

**The decision.** One new invokable channel, `analysis:estimate`, whose request is
`{ subjectId, sessionId, questionPageRange, schemePageRange }` and whose response is a **pure
projection of committed knowledge**:

| Field | Source | Why it may not be computed in the renderer |
|---|---|---|
| `pages` per slot (total + selected) | the PDF's real page count, read in main | the renderer's count is a claim; Gate 3b-i round 2 already refused to trust it |
| `digital` / `scanned` per slot | `decideApproach` over the measured `textRuns` of each selected page, using `ANALYSIS_CONFIG.digitalTextRunMin` | the threshold and its justification are config, and duplicating the comparison in the renderer would let the two disagree |
| `modelCalls` | selected scanned pages **+** selected digital pages (a digital page still makes one structure call, contract §11) | it is the routing rule's consequence, not arithmetic the UI should own |
| `tokens` (low/high) | `modelCalls × {6898 in, 1410 out}` from the n=31 distribution | measured constants live in main |
| `timeMs` p50/p95 | `modelCalls × {43.754 s, 83.630 s}` | same |
| `cost` | `null` — no Gate 1 call reported pricing | spec §15b.4: "cost unknown", never invented |

**It performs no model call and no render**, and it does not open a Harness for work: routing
evidence is measured through the **already-shipped** inspection path
(`analysis:requestInspection` → `analysis:submitInspection`), or read from pages already
committed by a current run. Measuring is not analysing; nothing is sent anywhere.

**Rejected.** (a) A renderer-side estimate: it would need the threshold, the distributions and a
page-size read in the sandbox — three copies of main's rules. (b) Reusing `analysis:start` with a
"dry run" flag: a channel named *start* that sometimes starts nothing is a trap, and a bug in it
spends money. (c) Estimating from total page count instead of the selection: contract §11 says the
estimate is from the **selected** pages, and the selection is the thing the user is deciding about.

### 33.3 `analysis:rerun` is not added; "Analyze again" is `analysis:start` with a new run

**The gap.** Contract §10.1's table gives `complete` the action "Analyze again (new run,
re-confirms)" and contract §9's table lists `analysis:rerun`, but **no such channel was shipped**
and none is needed. `analysis:start` already decides run identity: it reuses the manifest's run
only when the file hashes and the page selection match **and** the stored status is `stopped` or
`running`; every other case mints a new `runId` and keeps the old one in `previous`.

**The decision.** No `analysis:rerun` channel. "Analyze again" invokes `analysis:start`.

| Current status | What `analysis:start` does | Is that the required semantics? |
|---|---|---|
| `stopped` (same files, same selection) | resumes the same run, skipping committed pages | **Yes** — this is what "Continue analysis" means |
| `complete` / `complete_with_failures` | new run id; old pages stay at their run-scoped addresses | **Yes** — "a new run; old evidence retained" |
| `stale` (PDF replaced or range changed) | new run id, because the hashes or ranges no longer match | **Yes** |
| `running` / `stopping` | refused by the runner ("a run is already in progress") | **Yes** — the button is disabled in that state anyway |

The one thing this must **not** do is route "Analyze again" through Resume by accident. Because
run identity is decided in main from hashes plus selection and **not** from which button was
pressed, a `complete` run cannot be resumed: the only statuses that resume are the two that were
interrupted. The UI adds no parameter that could force either behaviour, so the button pair is
described by state and the state is the single source of truth.

**Rejected.** (a) A separate `analysis:rerun` that forces a fresh run id: it duplicates the
identity rule in a second place, and the two would eventually disagree about a `stopped` run
(where "again" and "continue" are the same operation). (b) A renderer-supplied `forceNewRun`
boolean: the renderer would then decide run identity, which contract §2.3 puts in main because it
is derived from the manifest.

### 33.4 Repeated confirmation: one dialog per session-screen interaction, never per click

**The ambiguity the handoff names.** Owner §15b.4 requires "**one** dialog, before the first
analysis of a session", and the handoff asks what happens after **[Not now]** and on
**Analyze again**.

**The proposed flow, adopted.** The dialog is shown by the session screen, not by the app:

1. A session with `not_started` status and no recorded analysis shows **Analyze** / no dialog.
   Pressing **Analyze** opens the dialog (§16g) with the current selection, model, time and cost.
2. **[Not now]** closes the dialog, changes nothing, emits no error and no toast, and leaves the
   session and the **red** explorer mark. **Analyze stays available.** The dialog does not
   reappear until the user presses Analyze again — it is never re-raised by a re-render, a status
   read, a session reopen or a selection change.
3. **[Start analysis]** starts the run. Leads to `running`, dialog never shown again for that
   interaction.
4. **Analyze again** (from `complete`, `complete_with_failures` or `stale`) opens the **same
   dialog again with the same content**. Re-confirmation is required because the user is about to
   spend money a second time; the counts may also have changed.
5. Leaving the session screen unmounts the dialog. Re-entering shows no dialog until Analyze is
   pressed. `[Not now]` is therefore **not** remembered as a suppression flag — remembering it
   would make the next press of Analyze silently spend money.

**Nothing calls a model before an explicit Start.** The dialog's own estimate is a read
(§33.2); **Resume** and **Retry** are explicit repair actions that re-use an existing run's
committed evidence; neither is ever entered automatically, on mount, or from a status poll.

**Rejected.** (a) "Don't ask me again for this session": it converts a spend guard into a hidden
preference and would make the second start silent. (b) Not re-confirming on Analyze again: it is
the one path that is unambiguously a new spend.

### 33.5 Where this is recorded

`master-spec.md` v4.19 (changelog + §4A.28), `docs/phase3-contract.md` §12 (the retracted
sentence replaced by the reader-converts rule), §9.6 (`analysis:estimate`), §10.1's Analyze-again
row reconciled with §33.3, and `docs/phase3-progress.md`.

## 34. Gate 5 measurement scope — planning round 1

The owner answered **yes to all** five Gate 5 planning questions. This settles the
scope below, not permission to begin execution or send provider requests.

| Decision | Alternative rejected and why |
|---|---|
| Use the **36-page real scanned Sejarah K2 pair** for the former single 30+ page timeout and end-to-end requirements. Select all 12 question pages and physical scheme pages 2–25; exclude the K1 grid on page 1. Report per PDF and as a pair. | No supplied file qualifies as a single 30+ page scan. Combining counts is useful for whole-run evidence but cannot certify single-document stress; leave that unverified. |
| Kill the built app **mid-request and between pages** against a local counting endpoint. No committed page may resend; only the interrupted page may be retried because of a crash. | A live-provider crash would add spend without improving proof of what the app resends. The local test does not measure provider billing. |
| Missing/invented sub-parts or wrong/missing printed marks, tags or boxes prevent an unqualified pass. Separately report genuinely differing source evidence; flagging it correctly is not an extraction failure. | Neither a terminal `complete` state nor different wording between the two PDFs establishes correctness or failure on its own. Compare against the sources. |
| Prove the **60 s deadline** locally; measure live suitability separately. Set the acceptable timeout rate **before the full run**; the four-page pilot cannot estimate it. | Do not change the deadline now, infer suitability from the timer test or pick the acceptable rate after seeing the results. The numeric criterion is still open. |
| Require a fresh independent evidence audit, with **no new paid requests**, before the owner verdict. | The implementor's self-review alone does not provide independent verification of the source tables, request ledger and recovery evidence. |

Recorded in master spec v4.20 §23 and contract §7.1. No code, paid scope, test result or
permission to proceed to another gate is implied.

## 35. Gate 5 — slot-removal correction only

The owner authorized fixing the viewer/document release ordering for PDF slot Remove, then
continuing Gate 5 offline. The correction is specified in master spec v4.21 §4A.29. This is
not approval for live requests, a separate product fix, or work on Steps 6–7.

## 36. Fix known blockers before Gate 5 measurement

The owner asked to fix the blockers before moving straight into Gate 5. This covers the
retained SQLite handles on leaving an analysed session, the clean-build PDF assets gap, and
flaky smoke-profile teardown. The separate estimate drain is addressed as a lifecycle issue:
keeping one walk per abandoned screen can delay verification even though each worker is bounded.
Do not accept partial test exits as clean passes or use another prepared-only build as proof.
Validate the fixes against the built app offline. Gate 5 measurement, live requests and Steps
6–7 stay paused. See master spec v4.22 §4A.30.

## 37. Center the PDF viewer and snap zoom presets

The owner requested that the paper fill and center in the available viewer pane, and that a
zoom preset apply immediately rather than resize in steps. Keep the current page position and
scale any already-painted canvas until the new render is ready; do not blank the page or wait
for each sharper raster to change its size. The owner requested no test runs for this change.
Gate 5 remains paused. See master spec v4.23 §8.

## 38. Gate 5 interview round 1 — candidate and measurement criteria

The owner answered **yes to all** four questions, then requested continuation and completion
of Gate 5. This authorizes offline execution; it does not supply the still-missing live
provider/model/destination, thinking settings or paid-attempt budget.

| Decision | Alternative rejected and why |
|---|---|
| Freeze and validate the v4.23 candidate, including viewer centering and zoom, in a disposable checkout; preserve the pre-existing lockfile diff and working tree. | Reusing earlier pass counts would certify a different build: viewer polish was explicitly not tested. |
| At most **1/36 selected Sejarah K2 pages** may hit a 60 s cutoff on any attempt, including a later-successful retry. All 36 must finish successfully; report Biologi and attempt-level rates separately. | Counting only exhausted retries hides the operational timeout burden; an incomplete run or the four-page pilot cannot establish the rate. The 40 s warning and 60 s deadline do not change. |
| Accept a matched same-payload/same-timing loopback control, same renderer, viewer idle versus scrolling, with no extra deadline aborts in the scrolling arm. Report live combined-workload measurements separately; causal real-provider timeout attribution remains unverified. | A single combined live run has no counterfactual. A matched live comparison would need separate authorization and spend. |
| After a bounded drain, Harness/SQLite/worker/viewer/box counts return to baseline. Assess the full 20-cycle heap series against a matched idle control, reporting normal-use and forced-GC observations separately. Unexplained persistent growth leaves the criterion open. | Byte-for-byte heap equality confuses runtime noise/caches with leaks; a single before/after sample proves neither. No memory ceiling is reinstated. |

Record agreed decisions before implementation. Freeze source ground truth before scoring,
keep offline/live authorization separate, obtain the independent audit, and stop for the
owner verdict. Steps 6–7 remain outside this request.

## 39. Explicit Gate 5 pilot authorization

The owner answered **yes, you have my explicit permission; continue Gate 5** to the
named pilot request. This supersedes the previous missing-pilot-authorization status,
not the safety prerequisites or the separate full-run approval.

- Destination **`https://serveras.click/v1`**, provider **asai**, model **`asai/gpt-6.1-sol`**.
- Physical page **2** of each of the four planned files/slots: Biologi question and
  scheme; Sejarah question and K2 scheme. Originals remain unchanged.
- One invocation per input at each of **medium** and **high**, with distinct mappings
  verified locally before live execution. **8 initial requests; at most 24 upstream
  inference attempts total**, including every automatic retry, timeout and HTTP error.
- No temperature/output-token override. Shipped 1600 px raster, native scheme route,
  40 s warning, 60 s cutoff and two-retry cap are unchanged.
- Remaining offline safeguards, source-ledger freeze and enforceable send-boundary
  cap/destination/settings binding are prerequisites, not optional follow-up work.
- Use the normal app-main credential mechanism in a disposable profile. Never show,
  log, put in source/config manifests or send an API key to the renderer. Do not alter
  the owner's profile or export plaintext credentials.
- Review pilot evidence before authorizing the 94-page full run. No full run, manual
  Retry/Analyze again, new dataset or live-provider crash replay is authorized.

Rejected: interpreting authorization as unlimited spend or full Gate 5 acceptance.
The pilot is diagnostic and cannot establish the 36-page timeout rate or whole-paper
accuracy. The final audit and owner verdict, and no Steps 6–7 work, still apply.

## 40. Authorize the narrow recovered-run correction

The owner answered **yes you may, continue Gate 5** to the proposed correction: expose
Continue for recovered idle work, retain the same run and saved pages, and never start
it automatically. Revalidate all three real-PDF crash cases through UI without the
previous diagnostic `analysis:start` bypass before proceeding under §39's pilot approval.

Main owns the activity decision. On `analysis:state`, durable `running`/`stopping` with
neither a runner claim nor a work admission is presented as `stopped`; staleness still
wins. This read projection does not rewrite the raw manifest or page documents, reset
counters, change file/range fingerprints or create a new run. The existing Continue
control and normal preflight resume the original run explicitly. Live/admitted work
remains in progress. No new status/channel, model default or configuration policy.

Rejected: automatic resume on open (spends without a gesture), keeping an inert Stop
button (the measured failure), or minting a new analysis (loses replay protection).
The separate premature-Start defect is not included in this narrow permission. Heap
acceptance remains open. Pilot permission/cap are unchanged; no full run or Steps 6–7.

## 41. Permit isolated credential bootstrap correction and one pilot restart

The owner answered **“yes you may.”** to correcting only the disposable-profile credential
setup through normal app-main storage, then restarting the **unsent** pilot under the same
24-attempt ceiling. The first one-shot collection failed all eight tasks before fetch;
its audited ledger records **zero upstream attempts**, not eight consumed requests.

- One corrected bootstrap/restart is authorized for the original §39 eight-input matrix,
  endpoint, model, medium/high efforts and unchanged production settings. This is a narrow
  exception to the no-manual-rerun restriction, not unrestricted Retry/Analyze again.
- Prove the revised bootstrap offline with a synthetic credential before staging the real
  encrypted credential. If additional opaque safeStorage profile context is necessary,
  copy only the required context into the disposable profile before startup; normal product
  main remains the only place that resolves plaintext credentials. Never inspect/export a
  plaintext key or put it in renderer, scripts, manifests, logs or chat. No owner-profile writes
  or security-backend downgrade is permitted.
- Preserve the failed run and sentinel. Bind the old zero-send receipt and original source/
  effort matrix to fresh offline preflight and enforce **24 total upstream attempts across
  the original execution plus this restart**, including all retries, timeouts and errors.
  No additional restart is authorized if this one fails.
- No fix to the misleading credential message, premature Start, heap finding or other product
  issue is included. Full run, new files/models/settings and Steps 6–7 remain unapproved.

Rejected: treating unused budget as automatic restart permission, bypassing safeStorage,
copying/exporting plaintext credentials, resetting paid-attempt accounting, or expanding the
pilot. Actual credential usability and real-provider quality remain unverified until measured.

## 42. Offline source-quality corrections; medium for subsequent Gate 5 analysis

The owner approved a **no-paid-request correction pass** for printed parent numbering,
Roman grouping/accepted boxes and shared-stimulus linkage, with offline validation. After
asking which model the trials used, the owner said **“only use medium from now on, continue
and you have my permission.”**

- Continue only those source-quality corrections in Phase 3 Gate 5. Retain printed parent
  evidence from the same page/slot; never invent a missing Arabic parent or borrow it from
  another PDF. Keep Roman fragments/marks together without dropping provenance, excluding
  unrelated/shared material from accepted boxes. Represent shared text as linked stimulus,
  not an extra answerable question identity.
- Future Gate 5 page-analysis calls, **if separately authorized**, use **medium** through the
  existing model/role configuration. Do not hardcode a product model/effort default, change
  other roles or overwrite the owner's profile. Medium completion is not source acceptance.
- This permission supplies **no new paid request**, full run, manual retry/restart or use of
  the remaining14 attempts. Current paid accounting stays **10/24**. The 60 s deadline and
  other production request settings do not change.
- No separate premature-Start, credential-message, heap or confusable-glyph correction is
  included; do not silently widen the pass. Steps 6–7 and Gate 5 acceptance remain pending.

Implementation constraints are recorded before code in spec v4.28/§4A.33 and the contract:
source-referenced native composite identifiers, page-scoped unresolved Roman families and
explicit shared-text blocks. These implement the existing source/grouping/linkage requirements,
not permission for fresh model evidence. Rejected: selecting high again for further Gate 5
experiments, copying numbers across slots, relaxing rejected-box safety, or declaring offline
replay to be new real-provider accuracy evidence.

## 43. Continue through Gate 5, including bounded paid validation

The owner then explicitly authorized **“anything, either using paid calls, modifying files,
docs etcetera, only stop until gate 5 is finished.”** This supersedes §42's no-new-paid-work
restriction and the earlier pending full-run authorization, **only within Gate 5**.

- Complete the Gate5 corrections, necessary offline validation, bounded medium-only real-paper
  validation and the planned **94-page** Biologi/Sejarah run; investigate/fix other measured
  blockers needed for Gate5. Do not pause merely for another intermediate Gate5 approval.
- Keep the selected provider/model/destination and original PDFs; preserve frozen failures,
  source truth and request accounting. Use medium via configuration, never a shipped default.
  The 40s/60s/two-retry policy and source/heap acceptance criteria are not waived or weakened.
- The original pilot closes at **10 actual upstream attempts**. Keep it immutable, not reset.
  Declare and enforce each new run's page/payload allowlist and attempt ceiling before sending;
  charge every HTTP attempt/timeout/retry. No open-ended retry loop. An initial conservative
  campaign is a four-input medium check (up to12 attempts) plus the planned94-page run
  (up to282 attempts), **294 new attempts maximum for that campaign**, separate from prior10.
  This arithmetic is an implementation limit, not a price quoted or numeric budget selected
  by the owner; the endpoint has not supplied pricing. Any later necessary campaign must have
  its own documented finite scope/ceiling and retain aggregate accounting.
- Credentials remain normal app-main only, in disposable profiles; no plaintext export,
  renderer/key/log exposure, owner-profile damage, security-default downgrade or dependency
  added solely for a later phase. Keep the owner's existing dirty tree and lockfile intact.
- Independent source/evidence review is still required, with no additional app/provider
  requests by auditors. Record failed checks honestly. Do not manufacture a pass by changing
  expected truth or treating complete as correct. If acceptance cannot be established, report
  the precise blocker instead of declaring Gate5 finished.
- Stop at Gate5's evidence/acceptance report. This does not authorize Steps6–7, later product
  phases or silently supplying the final human-owner verdict.

Rejected: retaining the previous no-paid-work veto after this explicit permission, treating
permission as an unlimited unmetered loop, rerunning already committed pages without cause,
using high again, expanding the dataset/provider, or lowering criteria to force completion.

## 44. Gate 5 review artifacts, not a reviewer session

The owner clarified that there was never a separate reviewer session. Gate 5's independent
technical reviews arrived as managed artifacts, not through a live `review` peer. Use the
same artifact-based process for the outstanding independent source and evidence reviews;
link the published reports on disk and report directly to the owner. No Intercom handoff,
retry, or reviewer-session setup is required. Earlier Intercom attempts remain historical
records of attempted delivery, not evidence of a reviewer session or a gate blocker.

This is a reporting correction only. It does not waive independent review, change the
managed-artifact requirement in spec §4A.34, change the request limits, or replace the owner's
final verdict. Rejected: treating a managed review artifact as a live session, or dropping
independent review just because there is no live session.

## 45. Unified Vision clarifications (spec v5.1)

The owner approved three clarifications before implementation. Incomplete coverage always means unknown, never an early suspicious verdict. With complete coverage any drift matters, including section-only drift. Continue restores only the immediately adjacent, committed same-slot predecessor, not the most recent page across a gap. Keep a whole-family printed total in parent metadata, not as a child cap or a fabricated gradable unit; an explicit unit-specific total can supply that unit’s cap.

## 46. Gate 5 owner sign-off (spec v5.4)

The owner approved Gate 5 on the v5.3 verification record at `210a5dc` and requested a
committed checkpoint before moving to Phase 4. See the [sign-off](gate-5-v5-report.md#owner-sign-off).
The reviewed live slices did not demonstrate positive scheme-body `<b>`/`<u>` recall. Record
that limitation as measured; do not treat approval as a positive anchor result or rewrite the
prior blocked records. This checkpoint starts neither Phase 3 Steps 6–7 nor Phase 4.

## 47. Phase 4 plan approval — 4a only

Use a write-only password input cleared immediately on Save, not a native clipboard flow. Allow basic_text with the existing weak-storage warning rather than blocking Linux users. Test saved credentials only by explicit action in main. Select the multilingual STT profile explicitly. Seed mixed_above 0.05, wrong_at_or_above 0.80, min_tagged_fraction 0.8 in each shipped policy; reject 0/1 thresholds that overreact to isolated tags. Prefer ~100 ms frames in 4b to reduce IPC chatter. Preserve spoken provenance, unassessed missing evidence, A-Level medium mapping and commit-only Send. Fix rule 6 in 4b, not 4a. No further gate or paid call authorized.

## 48. Use the simplified plan for the remaining Phase 4 gates

The owner selected the [simplified plan](../phase4-plan.md). Assess the recording, not every edit; derive answered state from the saved record; extend the existing pop-ups instead of adding a second system or separate inspection screen. Aim for six new working files plus two or three tests for 4b–4d. Preserve the 4a decisions, close/recovery safeguards and prior gate boundaries. This is a documentation decision, not authorization to implement 4b or spend.

## 49. 4a sign-off and offline 4b authorization

The owner approved 4a (`5429d7e`) and authorized only the main-process 4b implementation: streaming, one SQLite answer store, Formatter, Rule 6 cleanup, and session teardown. Verify against local loopback or test doubles only. Do not add dependencies or change package files. Live Deepgram/LLM, renderer capture and all 4c work remain out of scope; stop after 4b for review.

## 50. Correct the two 4b preflight findings, then build 4c offline

The owner approved cancellable pending starts and resolving an interim with a covering empty final, with regression tests and the three standard checks before starting 4c. Then implement the active Stage 4c plan with mocked mic and provider boundaries: no live Deepgram/LLM, no real mic, no package changes, and no 4d work. Stop after the 4c report for review. Preserve the trusted-frame boundary and existing SQLite answer semantics.

## 51. Add a bounded offline 4c.5 UX gate before 4d

The owner confirmed 4c passed offline and requested typed Send (and optional Normalize), a local hold-to-talk binding, and an opt-in view of existing marking-scheme criteria. Reject a voice-only composer, a shortcut that steals normal text entry, and a rubric view on by default or using raw HTML. Keep existing SQLite receipts, spoken evidence, discard guard, and trusted mic boundary. No live service, hardware, or dependency changes; 4d and its acceptance artifacts remain unauthorized.

## 52. Approve 4c / 4c.5 and run only the offline 4d gate

The owner approved the existing mic-optional UX and authorized the built-app offline regression, four SIGKILL boundaries, local fault injection, privacy canary scan, viewer teardown and verification handoff. Reject treating simulated recognition or Linux file deletion as evidence for real speech or another OS. Use isolated profiles, fake input and loopback services only; do not change the package files. Stop for review before any live mic, Deepgram or LLM check.
