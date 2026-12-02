# Gate 5 — actual §41 medium/high pilot

**Pilot collected; Gate 5 NOT accepted.** The one authorized restart used **10/24 upstream
attempts**: eight initial sends and two automatic retries. **7/8 page/effort trials committed**;
Sejarah scheme page 2/high exhausted three configured 60 s timeouts. No further request,
manual retry, restart or full-paper run was made or is authorized by the unused budget.

Execution checkpoint: **`6fc037c23d0cca0187ffe76edc21b29cae5b9a5b`**, tag
`gate5-restart-preflight`; shipped product source remains the validated c2b854a candidate.
Spec v4.27 / owner §§39–41 govern this collection. Main stays `83093b6` and the owner's
dirty tree/lockfile is preserved. This report supersedes no frozen earlier evidence.

## 1. Scope and send accounting

Destination `https://serveras.click/v1`, model `asai/gpt-6.1-sol`. Only physical page **2**
of the four originally named files, once at medium and high. No temperature/output-token
override; shipped 1600 px raster, native Biologi scheme route, warning/deadline/retry settings.
The exact eight canonical payload fingerprints equal the original frozen matrix.

| Physical page-2 input | Effort | Attempts | State | Caller latency, ms | Reported input / output tokens |
|---|---|---:|---|---:|---:|
| Biologi question | medium | 1 | committed | 21,559 | 7,760 / 849 |
| Biologi scheme, native | medium | 1 | committed | 10,178 | 4,485 / 373 |
| Biologi question | high | 1 | committed | 24,842 | 7,760 / 1,007 |
| Biologi scheme, native | high | 1 | committed | 13,649 | 4,485 / 536 |
| Sejarah question | medium | 1 | committed | 19,524 | 5,208 / 748 |
| Sejarah scheme | medium | 1 | committed | 36,455 | 7,640 / 1,551 |
| Sejarah question | high | 1 | committed | 28,636 | 5,208 / 1,187 |
| Sejarah scheme | high | **3** | failed: timeout | **60,094 last attempt**, not sum | **unknown**, failure placeholders are 0 |

All **10** sends received HTTP **200 headers**; that does not establish completed responses.
The high-scheme three streamed calls abort at **59,912 / 59,937 / 59,896 ms after fetch**.
The caller's 60 s timer starts before transport, so fetch-relative abort timing is slightly
shorter. The failed page's stored latency describes its last call, not three calls plus backoff.
No HTTP failure, destination redirect, unapproved fingerprint, manual retry or extra input
is recorded. Initial zero-send execution remains **0**; aggregate across it and this restart
is **0 + 10**, below the original 24 ceiling.

The pilot has **1/8 page/effort trials** hitting/exhausting a cutoff, **3/10 attempts** aborting.
Within Sejarah: **1/4 trials**, **3/6 attempts**. These are four distinct source inputs at two
efforts, not eight distinct physical pages, and **not** the 36-page acceptance-rate test.
No causal provider/viewer/effort attribution or general timeout probability follows.

Seven committed responses report **42,546 input + 6,251 output tokens**. Reasoning fields
are 0 in the client exports, but the caller defaults absent reasoning usage to 0; this does
not prove zero internal reasoning or that the provider honored a particular internal budget.
Actual medium/high wire values are verified. Cost is **null for every page**; timeouts may
have consumed unreported/billable work. No currency total or 40-page cost projection is known.

## 2. Source scoring — never equate commit with correctness

Truth is the four local visual page-2 ledgers/PNGs frozen before any live output and
independently compared during preflight. No source gold was changed after collection.
The tables below list **every selected mark-bearing group** and every accepted output for
it. Bilingual duplicate observations remain evidence but are deduplicated in stitched marks.
Whole-section totals are **not comparable** to this partial selection.

### Biologi question — medium and high

No Arabic parent question number or section heading is printed on this selected page.
Unresolved parent identity and tag **unspecified** are correct here; do not borrow them
from the scheme. Both efforts recover **2/2 selected allocations**, values **2 and 1**.

| Source group | Medium output | High output | Marks / tag | Source check |
|---|---|---|---|---|
| `(b)` | `(b)`, unresolved | same | allocation **2**, unspecified | Both text lines boxed; no answer lines |
| `(c)`, roman `(i)` | separate `(c)` + `(c)(i)` unresolved units | same split | **1** on `(c)(i)`; `(c)` has no mark, unspecified | Roman grouping is not a single parent unit |

Each output carries two bilingual observations per allocation; host keeps one counted mark
and the other in `duplicateMarks`, so values are not doubled. This fragment's 1 is not a
full `(c)` maximum. Both detect **1/1 own figure** with a caption/placeholder and figure refs.

Geometry distinguishes the efforts: medium's **raw** `(c)` block ends at normalized y
**0.637**, before the roman question text starting at **0.654**. More importantly, the
**accepted `(c)` unit has `fragments[0].box = null`**: the app's overlay skips it, so the
own diagram and `(c)` introduction are **not boxed at all**. Its separate accepted roman
box contains only the roman question text, not the diagram. Figure metadata/placeholder
presence is therefore not overlay coverage. High's accepted parent ends at **0.688**,
including that text and diagram, but still leaves a separate standalone roman unit/box.
Neither establishes correct full Roman parent grouping.

Seven private `annotated/` PNGs draw only **accepted non-null unit fragments**, the data
used by the overlay; seven `annotated-raw/` images retain raw-block/figure diagnostics.
The raw medium `(c)` rectangle is **not** an app-drawn box. Neither set is a live UI-
placement benchmark.

### Biologi scheme — native, medium and high

The selected page explicitly prints **SOALAN 1** and **BAHAGIAN A**. Both outputs retain
those heading lines and tag **A**, but omit the printed Arabic parent from every block ID.

| Source identity | Medium and high actual block | Explicit maximum | Criteria | Result |
|---|---|---:|---:|---|
| `1(a)` | `(a)`, unresolved | **2** | **1 + 1** | Marks present; printed parent1 missing |
| `1(b)` | `(b)`, unresolved | **2** | **1 + 1** | Marks present; printed parent1 missing |
| `1(c)`, child `(i)` | `(c)`, child `(i)`, unresolved | **1** on fragment | **1** | Marks/grouping present; printed parent1 missing |

Per effort: **3/3 explicit maxima**, **5/5 criterion observations** and **3/3 parent groups**
are present, but **0/3 IDs include the available printed parent1**. These are source-identity
failures, not permissible missing-context cases like the question page. The selected maxima
sum to 5 only as page-fragment observations; this is not a whole-question/section maximum.
No figures are expected/detected.

### Sejarah question — medium and high

Both recover **1(a)=2, 1(b)=4**, tag **A**, and preserve the page's question wording.
Both keep the shared introductory paragraph outside the sub-part boxes, but as a separate
block `1` with empty stimulus references rather than a linked shared stimulus.

| Source group | Medium output | High output | Marks / tag | Source check |
|---|---|---|---|---|
| `1(a)` | `1(a)`, children **i), ii)** | `1(a)`, no children | allocation **2**, A | Medium's raw child list mistakes response labels for children; high avoids this |
| `1(b)` | `1(b)`, no children | same | allocation **4**, A | Both boxes exclude answer lines |

Both also correctly preserve printed **[40 markah]** in an unnumbered `maximum` block:
`pairing.ts` projects this form into a section-tagged printed total. This is **not a defect**;
the frozen partial selection remains non-comparable with the whole-section 40 (selected
allocations are 6). Neither metadata/stimulus blocks nor response-entry labels are extra
mark-bearing sub-parts. The medium raw `children` error is not materialized as Roman children
in its stitched question unit, which has an empty Roman list; distinguish the wrong raw
suggestion from invented stitched children. No figure is expected/detected. Missing shared-
stimulus linkage remains a limitation. The medium standalone stimulus unit `1` produces
`question_only` drift because the covered scheme units lack `1`; that is not detection of
the genuine question/scheme stem disagreement.

### Sejarah scheme — medium only; high has no usable output

| Source group | Medium actual output | Maximum | Criteria | Result |
|---|---|---:|---:|---|
| `1(a)` | parent plus `1(a)(i)` / `1(a)(ii)` criterion-bearing child blocks | **2** | **2 × 1** | Printed values present; answer-list entries promoted to Roman children |
| `1(b)` | `1(b)` | **absent**, correctly not inferred | **15 × 1** | All visible criteria present; no fabricated maximum4 or15 |

The raw `1(a)(i)` / `1(a)(ii)` blocks stitch into **one** accepted `1(a)` unit with Roman
children and both criteria, not additional final top-level units. The answer-list labels
remain incorrectly promoted to question-child structure within that unit.
Medium retains **2/2 parent groups**, **1/1 explicit maximum**, **17/17 criteria** and the
printed `Mana-mana 2 × 1` selection instruction, with tag **A**. High's two groups/17 criteria
are **unavailable due to timeout**, not scored as 0% transcription accuracy. No figures are
expected or detected in medium.

The question asks about nation-state characteristics while the supplied scheme asks about
written laws. This is a **genuine frozen source disagreement**, faithfully preserved in the
available transcripts—not an extraction failure and not permission to repair one to match
the other. Criterion counts are not maximum marks. The independent audit also found a
minor verbatim discrepancy: the medium scheme transcript uses a confusable Cyrillic `М`
in `[Мana-mana 2 x 1]`, while its structured observation uses Latin `M`. Selection values
are preserved, but perfect verbatim fidelity is not claimed; no corrective code was applied.

### Audited styles

Only the scheme ledger's frozen body anchors are scored; running/table headings, numeric
marks and F/H row identifiers are excluded. This is not an exhaustive question-page style audit.

| Successful scheme output | Genuine bold anchors recovered |
|---|---:|
| Biologi medium, native | **2/2** (`dua`, `two`) |
| Biologi high, native | **2/2** |
| Sejarah medium, vision | **3/3** listed question-stem/concept anchors |
| Sejarah high, vision | unavailable: no committed transcript |

No added non-anchor body bold is identified in the inspected scheme outputs after exclusions;
independent source audit remains the check on this observation. All successful scheme outputs
contain zero body underline spans; the selected source has **zero body underline anchors**.
Underline recall is **unexercised**, not 100%. Headers/mark cells do not inflate body recall.

## 3. Disposition and boundaries

The credential bootstrap is working for this run. Medium completed **4/4** trials; high
completed **3/4**. High avoids the sampled Sejarah question's false **raw** child suggestion
and restores an accepted Biologi `(c)` parent box, but does not fix native missing-parent IDs or standalone Roman
unit duplication and does not complete the selected Sejarah scheme. This is not evidence that
one effort is globally better or that either meets all source-acceptance requirements.

**No unqualified pass:** source identity/grouping/box/stimulus issues plus the exhausted high
scheme remain. No product, prompt, schema or timeout fix was made after observing outputs;
new blocking fixes require owner approval. The separate premature-Start issue and controlled
heap growth **+44,280 B versus flat idle** remain outside this correction. Full 94-page run,
36-page cutoff acceptance, final Gate5 audit/verdict and Steps 6–7 remain outstanding.

## 4. Evidence, validation and owner inspection

Private evidence under `tmp/gate-5/credential-restart/`:

- `live.log`, `live.exit`, `pilot/live-result-summary.json`.
- `pilot/live/attempts.jsonl`: 10 pre-send durable reservations, 10 headers, 3 aborts.
- `pilot/live/{committed-pages.private.json,main-trace.jsonl,main.private.log,memory.jsonl}`.
- `pilot/gold/`: immutable ledger/four source renders; `pilot/annotated/`: seven accepted-
  fragment overlays; `pilot/annotated-raw/`: seven raw-block/figure diagnostics.
- Original `restart41-started` marker at the preserved old root and new `pilot/live-started`.

Only redacted metadata and private normalized page exports are retained, not raw wire
requests/responses or credentials. The disposable live process/profile, including staged
ciphertext, is removed. Original PDF/owner-lockfile hashes are checked at publication.
The [bootstrap report](gate-5-credential-restart-report.md) preserves final **696/696** unit,
typecheck/build, **12/12** component tests, smoke **22/22**, Phase2 **18/18**, Gate4 **40/40**,
UI recovery **3/3**, earlier failures/skips and independent preflight review/addendum. No product
source changed after that validation. The [independent source-first audit](audit-gate-5-pilot-restart.md)
supports publication of this partial result, **not source-quality/Gate5 acceptance**. It
confirms four P1 findings (native parent identity, Roman grouping/accepted null overlay,
shared-stimulus identity/drift, high-scheme noncompletion) and the P2 confusable glyph.
Report-only corrections during review distinguish raw from accepted geometry/children and
credit the correct printed-total projection; no product behavior or gold was changed.

Publication checkpoint is tag `gate5-pilot-collected`. Intercom report-pointer delivery was
attempted and retried; no connected interactive reviewer was available. Independent subagent
reports were received/read on disk; successful Intercom delivery is not claimed.

Owner checklist: inspect the seven annotated PNGs (especially Bio medium `(c)`), compare
native scheme IDs against printed SOALAN1, check Roman response-label promotion, and inspect
the high-scheme three abort records. Then decide whether to authorize narrow source-quality
corrections or another explicitly bounded experiment. Do not treat unused14 as a request to
spend them automatically. No further work on a new gate is started.
