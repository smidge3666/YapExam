# Gate 1 closure probe — NO-GO, with measured partial passes

This follows owner option 2 and v4.3 acceptance criteria. Cover/header underlines
and distant marks labels are **not** blockers in this report. Gate 2 has not
started. No Harness, application feature, dependency or CSP changes.

## Method

Owner's current global vision assignment was verified before calls:
`asai/gpt-6.1-sol`, preset high. No subject override was present in the inspected
local subjects. Pinned pi-ai 1.5.2 custom-provider path, host-held credentials,
streaming, 16,000 output-token cap, zero client retries, 180-second timeout.
Payload summaries confirm `reasoning_effort: high`. Temporary reasoning-capability
hypothesis and upstream effort-budget caveats from the previous report still
apply; saved provider configuration was not changed.

Revised prompt: `docs/phase3-closure-prompt.md` (probe only, not installed as an
application role). It explicitly requests body transcript, literal figure
placeholders, no furniture blocks, parent grouping, option-2 geometry and honest
geometry-conflict reporting. No exam section names are encoded in that prompt.
Question continuation calls additionally received manually verified prior-page
parent/section context. These are contextual probes, not a built cross-page
stitching/recovery system.

Images are real supplied PDF pages, rendered with developer-only `pdftoppm` at
1024/1600 long edge. Physical page indices are used below. Digital structure is a
separate text-only call using native PDF.js items; no OCR image supplied to it.

## All calls (no retries or discarded results)

| Physical PDF page | Long edge | Seconds | Reported input / output tokens | Returned parent units |
|---|---:|---:|---:|---|
| Biologi question p1, section heading | 1600 | 30.031 | 7670 / 828 | 1(a) |
| Same | 1024 | 30.138 | 6474 / 856 | 1(a) |
| Biologi question p2, diagram + roman (i) | 1600 | 36.900 | 7707 / 1159 | 1(b), 1(c) |
| Same | 1024 | 49.553 | 6511 / 1410 | 1(b), 1(c) |
| Biologi scheme p2 | 1600 | 57.096 | 7550 / 1945 | 1(a), 1(b), 1(c) |
| Same | 1024 | 67.671 | 6398 / 2125 | 1(a), 1(b), 1(c) |
| Real scanned Sejarah scheme p2 | 1600 | 57.635 | 7550 / 2447 | 1(a), 1(b) |
| Same | 1024 | 85.059 | 6398 / 3227 | 1(a), 1(b) |
| Biologi question p3, continuation + new question | 1600 | 68.008 | 7728 / 1713 | 1(c), 2(a) |
| Biologi scheme p2 native item associations | no image | 12.356 | 7625 / 340 | 1(a), 1(b), 1(c) |

10/10 calls returned nonempty JSON at HTTP 200. This is not a reliability
certification. No endpoint costs reported. Zero normalized model-cost slots are
unknown pricing, **not free usage**. Dollar/page and dollar/40-page projections
unavailable. Nine image calls average 53.566 seconds/page; naive multiplication
for 40 scanned pages is **35.71 minutes sequentially**, excluding scheme pages,
extraction, retries and durable commits. Native structure call is separately
measured at 12.356 seconds; its item extraction was reused from prior diagnostics,
so do not label this a complete end-to-end digital-page latency.

## Passes under the revised criteria

### Scheme-body bold anchors

Same manually audited scopes as earlier reports, excluding furniture/column labels.

| Path | Exact real bold spans retained | Invented bold / underline spans in audited body scope |
|---|---:|---:|
| Biologi scheme vision 1024 | 2/2 (`dua`, `two`) | 0 / 0 |
| Biologi scheme vision 1600 | 2/2 | 0 / 0 |
| Scanned Sejarah scheme vision 1024 | 3/3 | 0 / 0 |
| Scanned Sejarah scheme vision 1600 | 3/3 | 0 / 0 |
| Native Biologi reconstruction | 2/2 | 0 / 0 |

The Sejarah audited spans are the question (a) instruction sentence, question (b)
instruction sentence and `Hukum Kanun Melaka` heading under (b). Other structural
bold labels were returned but are not exhaustively audited. No real underlined
body anchors occur in these samples; body-underline recall remains unmeasured,
not 100%. Cover underlines are intentionally not scored.

### Grouping, heading and figure checks

- All nine image outputs contain only parent answer units in `blocks`: **zero
  standalone roman/F/H/P/furniture blocks**. Count/IDs match the inspected page
  fragments in the call table. Roman labels remain within their parent's text.
- Question p1 preserves the two actual heading lines `Bahagian A` and `Section A`
  at both resolutions, returned as one newline-separated bilingual heading.
  This is not a single schema-pattern match to `Bahagian A`; a later generic
  interpreter must support heading-line/alias association without losing raw text.
  Do not hardcode the bilingual text or imply the schema parser is built.
- Question p2 gives `1(c)` for roman (i); p3 gives `1(c)` for continuation (ii),
  using manually supplied preceding-page context. Question p3 then starts `2(a)`.
- Question marks are 2 for p1 1(a), 2/1 for p2 1(b)/1(c), and 1/2 for p3
  1(c)/2(a). Each bilingual label pair is counted once. These are fragment
  observations, not an independently validated full-paper mark total.
- Both question p2 resolutions include a literal figure placeholder in full
  transcript and grouped `1(c)` text. Both p1 resolutions and continuation p3
  likewise have literal placeholders. Separate figure-array entries are present.
- Grouped p2 `1(c)` box includes its complete plant, caption, introduction and
  roman (i) text. `1(b)` box does not expand to its distant marks or answer lines.
  This is **4/4 parent fragments** across the two p2 resolutions with usable
  option-2 grouping on visual inspection, not a paper-wide geometry pass.

### Native scheme structure check

Model only supplied item IDs. Developer host reconstructed body strings, `<b>`
markers and scale-1 PDF-point boxes from the original native data, not model prose.

- **71/71 nonempty native items accounted for once** across body, mark, total,
  heading and unused/furniture categories.
- Unknown IDs: **0**; duplicate IDs: **0**; omitted IDs: **0**.
- Units: `1(a)`, `1(b)`, `1(c)`; native section text `BAHAGIAN A`.
- Criterion mark cells: 1+1, 1+1, 1; separately associated total cells: 2, 2, 1.
  Row totals are not added to their component marks. Roman (i) stays in 1(c).
- Body transcript/boxes reconstruct from native items with exact original strings;
  bold terms retain native markers. Native item positioning and structure
  association passed on this one page. Generic underline/complex-layout extraction
  and a common validated app output contract are **not** proven by this check.

## Remaining failures — gate does not pass

### 1. Scanned-scheme marks are ambiguous/double-countable

The image-path prompt/output shape leaves `markAllocations` untyped. It does not
distinguish a criterion cell from a total. Both Biologi image outputs contain:

- 1(a): observations 1, 1 and total 2 → naive sum **4 instead of 2**.
- 1(b): observations 1, 1 and total 2 → naive sum **4 instead of 2**.
- 1(c): observation 1 and total 1 → naive sum **2 instead of 1**.

Scanned Sejarah 1(a) similarly contains 1, 1 and [2 markah]; 1(b) contains many
criterion marks without an on-page total. A host cannot take the maximum or sum
these blindly; alternative criteria and cross-page caps make that guess unsafe.
No wrong sums were committed—the probe has no Harness—but the output is not safe
to build on. The native association result already keeps these roles separate.
The image path needs explicit criterion-vs-total provenance/roles, nullable
unknown totals and validation of both, producing the same shared shape.

### 2. Geometry is not fully resolved by excluding distant marks

On p3, `2(a)` groups the introduction, diagram, question and answer-entry labels
`J :` and `K :`. A single rectangle around both entry labels crosses the dotted
writing line after J. The model **reports this conflict explicitly** instead of
hiding it. It is a failed geometric output, not a successful box with a warning.
Question p1 also boxes across blank response-label rectangles X/Y in the diagram;
these are not ordinary ruled writing lines, but entry-area classification needs
to be explicit rather than silently ignored.

The useful distinction to test next is: keep printed entry labels in transcript,
but exclude labels that solely introduce response lines from question geometry.
That is a proposed clarification of option 2, **not yet approved or tested**.
If such labels must be inside the box, single-rectangle/no-answer-line geometry
is still impossible on this layout; disjoint regions or clipping would need a
new owner decision. Do not revert to including distant marks.

### 3. Continuation flags disagree across resolutions

Question p2 1(c) has `continuesToNextPage: true` at 1600 and false at 1024, even
though p3 visibly has roman (ii) for that unit. Model flags cannot be authoritative
for stitching. They must be treated as uncertain observations and reconciled with
following-page identifiers. That reconciliation is not built or checkpointed in
Gate 1; no recovery claims are made.

### Other limitations

Question p2 bold instruction words are not marked in the 1600 output but are in
1024. Scheme-body anchors—the accepted grading requirement—pass, but general
question typography is not certified. Full paper content, unknown headings,
shared stimuli across several alphabetic units, actual body underlines, scanned
scheme multi-page totals and deterministic stitching still need later evidence.
These samples are neither the whole Phase 3 measurement gate nor approval to skip it.

## Routing recommendation from evidence (not shipped config)

- Route per page, not filename/document. Nontrivial native text/font/position
  coverage → native transcript + ID-only structure model; preserve native data.
- Zero/thin text or scan/watermark-only → image transcription with the configured
  vision model. Tiny watermark text must not count as usable digital coverage.
- Prefer **1600 long-edge as a candidate**, not because this sample proves higher
  accuracy universally: 1024/1600 both preserved audited scheme anchors, and
  continuation flags differed. Final threshold/resolution requires Gate 2 bounded
  transport/render measurement. No native rendering dependency added here.
- Never treat empty or geometrically conflicting output as completed success;
  never infer an absent question/total. Revised marks semantics are needed before
  finalizing a common contract.

## Local attachments (gitignored)

- Raw streams, full content, pi-ai results, metrics and payload summaries:
  `tmp/probe/raw/closure-*`.
- Revised vision prompt: `tmp/probe/closure-vision.md` (also archived under docs).
- Contextual prompt variants: `tmp/probe/closure-question-context.md`,
  `tmp/probe/closure-continuation.md` (contain manually verified context).
- Digital prompt plus native items: `tmp/probe/closure-digital.md`;
  `tmp/probe/native-items.json`.
- Native reconstructed result/audit:
  `tmp/probe/raw/closure-native-reconstructed.json`.
- **10 annotated PNGs**: `tmp/probe/annotated/closure-*.png` (9 image results,
  1 native reconstruction). Red blocks, blue figures, green section headings.
- All-call summary: `tmp/probe/closure-metrics.json`.

No real PDFs/images/raw responses committed or written to app logs. Raw SSE
contains private reasoning; it is retained locally, not pasted into this report.
Prompt archived under docs contains no paper-specific text or keys.

## Validation and decision

`npm test`: PASS, **30/30**; `npm run typecheck`: PASS; `npm run build`: PASS.
No app changes; smoke/Phase 2 leak suites not rerun. `git diff --check` checked
before commit. Gate result **NO-GO**, not a Phase 3 implementation failure.

Next choices: approve excluding answer-entry labels from box geometry (keeping
transcript), and run one focused revision with typed mark observations; or change
the region contract if all labels must be enclosed. No extra model search is
recommended from these results. Stop before Gate 2; do not turn partial passes
into an overall GO.
