# Phase 3 — Gate 1 probe: NO-GO

Gate 2 has not started. No Harness, application features or dependencies were added.
Owner clarifications are recorded in master-spec.md v4.1. Real papers, images,
raw responses and throwaway scripts remain gitignored under `tmp/probe/`.

## Decision

**NO-GO with the currently configured vision endpoint/model and tested prompt.**
Neither schema interpretation nor a Durable Harness will fix missing images,
invented formatting or boxes that miss the marks. This probe is not an evaluation
of all vision models, nor proof that a different prompt cannot help. No alternative
model was silently selected.

## Method and provenance

Configured vision model: `asai/freemodel-5-kimi`. API keys decrypted through
Electron safeStorage and used only in the throwaway host process, never printed.
No app renderer or security policy changed. The probe did not change or explicitly
send the configured `high` thinking setting: requests used temperature 0 and a
16,000-token cap (8,000 for the earlier non-streaming script). Thus this tests the
configured model, **not full fidelity to the configured thinking policy**.

Vision input: real PDF pages rasterised by developer-only `pdftoppm`, at long-edge
1024 and 1600 pixels. No scan simulation was needed. This rasteriser is not a
shipped dependency or the chosen product rasterisation path. Digital extraction:
pinned PDF.js 6.5.438, native text items, font names, positions and drawing ops.

Page tags in local filenames are physical PDF page indices, not printed page
numbers. `bioq-diagram-*-02` is physical page 2, printed page 3 (root-function
question and Venus flytrap); `bioq-subparts-*-03` is physical page 3, printed page 4
(continuation (ii), then question 2 and plant diagram). An earlier script comment
incorrectly described these samples; the actual images and raw responses are kept.

The first rasterised Biologi scheme sample was physical page 1, **a cover**, not
an answer-table page. Those calls are retained in the table, but are not used as
keyword-anchor evidence. Physical scheme page 2 was subsequently tested at both
resolutions. Sejarah scheme physical page 2 is a genuine scanned K2 answer page.

## Availability failures, including HTTP-200 empty responses

Four earlier non-streaming image calls returned 502 at approximately 120 seconds
each. Streaming avoided that gateway failure in later calls, but did not make
image delivery reliable.

There were **18 streaming image calls**, including the prior 1024-pixel question
sample: **10/18 returned empty page data with confidence 0**, all at HTTP 200.
Reasoning traces explicitly say no image was supplied, sometimes describing an
“attached image omitted” text-only input. This is evidence from the response,
not a diagnosis of which gateway component dropped the image. Discovery's image
capability claim is insufficient to establish actual delivery. Raw calls show
different token-accounting shapes; cause unknown.

### All streaming image samples

Costs are shown only where actually returned. “—” is unavailable, never zero.
In/out are provider-reported prompt/completion tokens; some responses include
reasoning in completion tokens. The prior subparts-low call did not persist a
metrics file; its raw SSE and recorded timing remain available.

| Sample | Long edge | Attempt | Seconds | In / out tokens | USD reported | Result |
|---|---:|---|---:|---:|---:|---|
| Biologi question p3 | 1024 | prior | 59.405 | 964 / 5276 | .00301035 | 3 blocks, figure |
| Biologi question p3 | 1600 | initial | 4.185 | 4383 / 199 | — | empty |
| Biologi question p3 | 1600 | retry 1 | 8.496 | 4383 / 200 | — | empty |
| Biologi question p3 | 1600 | retry 2 | 2.527 | 489 / 338 | — | empty |
| Biologi question p2 | 1024 | initial | 39.694 | 5670 / 326 | — | 3 blocks, figure |
| Biologi question p2 | 1600 | initial | 2.967 | 4383 / 159 | — | empty |
| Biologi question p2 | 1600 | retry 1 | 58.934 | 1502 / 7204 | .00411379 | 3 blocks, figure |
| Biologi question p2 | 1600 | retry 2 | 2.634 | 489 / 338 | — | empty |
| Biologi scheme cover p1 | 1024 | initial | 16.402 | 5670 / 3863 | — | cover transcript |
| Biologi scheme cover p1 | 1600 | initial | 12.599 | 6259 / 2831 | — | cover transcript |
| Biologi scheme p2 | 1024 | initial | 19.682 | 5645 / 552 | — | 3 answer blocks |
| Biologi scheme p2 | 1600 | initial | 2.816 | 4383 / 174 | — | empty |
| Biologi scheme p2 | 1600 | retry 1 | 3.765 | 4383 / 210 | — | empty |
| Biologi scheme p2 | 1600 | retry 2 | 3.607 | 4383 / 152 | — | empty |
| Sejarah scheme p2 | 1024 | initial | 3.437 | 4383 / 172 | — | empty |
| Sejarah scheme p2 | 1600 | initial | 50.062 | 489 / 338 | — | empty |
| Sejarah scheme p2 | 1600 | retry 1 | 32.679 | 6195 / 1234 | — | 17 blocks |
| Sejarah scheme p2 | 1600 | retry 2 | 35.491 | 6195 / 1407 | — | 21 blocks |

Repeated attempts are listed rather than selecting the best response. No
statistical reliability or model-quality claims can be made from this small,
non-random sample.

## Formatting anchors: manual audit

Scope is explicit to avoid treating document furniture as grading keywords.
“Caught” means the exact real term has the correct marker. Invented spans are
separate counts, not deducted from recall. A nested span missing the correct
marker does not count as caught just because its words appear in the transcript.

### Digital scheme p2: answer-table body only

Ground truth from native font data and rendered page: **2 bold terms**, `dua`
and `two`, and **0 underlined spans** in the body. Header/table labels are
excluded from this anchor denominator.

| Path | Correct bold terms | Invented body bold spans | Invented underlines |
|---|---:|---:|---:|
| PDF-native extraction | 2/2 | 0 | 0 |
| Vision 1024 | 0/2 | 3 instruction sentences | 2 (`dua`, `two`) |
| Vision 1600, all 3 attempts | 0/2 each | 0 | 0 (empty outputs) |

In the 1024 output, `dua` occurs inside an incorrectly bolded whole sentence and
is also underlined; that is not preservation of its exact bold span. `two` is
underlined, not bold. Ordinary instruction sentences (a), (b), (c) are marked
bold. These errors would turn non-anchors into mandatory grading anchors.

A digital cover with real underlines was additionally inspected: text items do
not expose underline flags, while drawing ops include a horizontal stroke near
the heading. A complete, transform-aware underline detector was **not built or
validated**. Native underline recall is therefore **unmeasured**, not 100%.
Ruling/table strokes must not be classified as underlines blindly.

### Real scanned Sejarah scheme p2

Manual body-anchor scope: `Nyatakan dua undang-undang bertulis tersebut.`,
`Jelaskan perkara yang terkandung dalam 1 (a)`, and `Hukum Kanun Melaka` under
(b). **3 bold spans**, no underlined anchors in this body sample.

| Attempt | Bold caught | Invented bold/underline spans |
|---|---:|---:|
| 1024 initial | 0/3 | 0 (empty) |
| 1600 initial | 0/3 | 0 (empty) |
| 1600 retry 1 | 0/3 | 0 (plain text) |
| 1600 retry 2 | 3/3 | 0 in audited body scope |

The identical prompt/model/page produced both a complete loss of anchors and a
3/3 result. A high confidence value did not distinguish these outcomes.

### Scanned Biologi question p2

`dua` is visibly bold in the question body. At 1024 it was returned unmarked
(0/1); the one nonempty 1600 result retained it (1/1). No real underline ground
truth is available in these question-body samples.

## Verbatim text, numbering, marks, headings, figures

- Biologi scheme native text preserves `BAHAGIAN A`, `SOALAN 1`, `(a)`, `(b)`,
  `(c)`, `(i)`, `dua`, `two` and the individual mark-cell numerals. Those cells
  require structural association; they are not already bracketed question marks.
- Vision scheme 1024 preserves `BAHAGIAN A` and `SOALAN 1`, but changes header
  `T5` to `TS`, `nutrisi` to `nutriasi`, and corrupts an English answer phrase.
  Its aggregate marks 2/2/1 agree with this page's table rows; it invents bracket
  syntax around unbracketed cells. It is not a verbatim full-page transcript.
- Nonempty question p2 outputs preserve both numeric mark values (2 and 1), and
  both BM/English bracket labels, but give local `(b)`, `(c)`, `(i)` identifiers,
  not stable parent question IDs. They split roman (i) instead of grouping it
  under (c). Parent context requires cross-page processing; none was guessed.
- Question p3 1024 preserves `(ii)`, `2`, `(a)` and numeric marks 1 and 2; grouping
  and previous-question parent identity are not resolved. All high-res attempts
  for that page are empty.
- Neither tested question page has a section heading. A vision comparison of
  a **question page with a printed section heading remains unperformed**; no
  success is inferred from the scheme heading test.
- Nonempty Sejarah responses retain `BAHAGIAN A` and the K2 heading; retry 1
  omits `SOALAN 1` and its body markers. Responses create separate F/H rubric-row
  blocks and, in retry 2, separate roman-numbered answers. These are not valid
  parent-grouped question units for the intended output contract.
- Figure regions appear for the two nonempty question pages, but **literal
  `<figure>` placeholders do not appear in their transcript text**. An entry in
  a separate `figures` array is not the requested placeholder. Thus this
  requirement is unmet. The prompt asked for placeholders, but its example
  output shape did not define a full-page transcript field; revise that contract
  before drawing conclusions about model-only causation.

## Boxes and geometry: fail

Annotated originals: `tmp/probe/annotated/` (19 PNGs, including empty outputs).
Red = model block, blue = figure, green = heading. Native diagnostic text-item
boxes are not presented as completed question boxes.

Inspect `bioq-diagram-hi-02-r1.png`: neither mark label is in its corresponding
red box (**0/2 label coverage**), English text is cut, and the figure misses part
of the drawing. At 1024 the (b) rectangle crosses printed answer lines and still
misses its mark. Roman sub-parts are not grouped. These boxes fail the brief.

**Contract ambiguity requiring an owner decision:** in these papers, the marks
label is below the answer lines. One axis-aligned rectangle containing both the
question text and its distant mark label necessarily contains intervening answer
lines. One rectangle per page fragment cannot simultaneously satisfy both
“include the marks” and “exclude the answer lines” for this layout. Options:
multiple disjoint regions per fragment (text/diagram/mark), or exclude the distant
mark label from the box while retaining marks as question metadata. No geometry
change has been silently implemented.

Shared stimulus remains a reference outside individual boxes; sub-part-specific
figures belong to that sub-part. This assumption is unchanged, but not validated
as a complete output on this sample.

## Digital path: partial success, not a complete pipeline

PDF.js-native extraction on Biologi scheme p2: 756 text characters, 201 showText
ops, 5 font IDs. Default text styles report generic serif/sans-serif, not bold;
`fontExtraProperties: true` plus `getOperatorList()` exposes actual font names.
Embedded bold font names identify `dua`/`two`; the optional `bold` boolean is not
populated for all embedded fonts, so checking that boolean alone misses them.
Text-item positions and widths are available in PDF points (diagnostic PNG saved).
Do not infer underline from `getTextContent()` alone.

Native developer-script timings: digital p2 approximately 682 ms (initial run),
scanned question p2 516 ms and scanned Sejarah scheme p2 492 ms. These include
loading and operator extraction in Node, not renderer IPC or product benchmarks.
Both scanned samples have **0 text characters** and one paintImageXObject op.

The first script incorrectly called `PDFDocumentProxy.destroy()`; the installed
package does not expose it. Changed the throwaway script to retain the loading
task and call `PDFDocumentLoadingTask.destroy()`. No app API change was made.

Only a native item-level marked transcript and position diagnostics were built.
No claim of complete native scheme-row structure, underline detection or a shared
validated output shape. Candidate routing is per-page substantial text coverage
rather than any text at all (scans can contain tiny watermark text); the numeric
threshold is deliberately **not settled** by these few samples.

## Cost and 40-page projection

Only two useful question responses reported cost: USD .00301035 and .00411379.
A naive **40 scanned-page**, single-call/page extrapolation is **USD .120414–
.1645516**, with sequential times **39.60 and 39.29 minutes** respectively (the first
is 59.405 s/page, the second 58.934 s/page). These are sample arithmetic, not a
quoted price, stable endpoint rate, budget or reliable completion estimate.
They exclude empty attempts, 502s, retries, schemes, and digital structure calls.
Most responses omit price and use different usage accounting; a defensible
all-in cost projection is **unavailable**. No cost rate was invented.

Digital text/font extraction itself makes zero model calls. Structure-model calls
were not measured, so a digital-paper total cannot be quoted.

## Raw artefacts (local attachments)

- Prompt: `tmp/probe/vision-prompt.txt`
- Host scripts: `tmp/probe/run.mjs`, `getkey3.mjs`, `native.mjs`, `annotate.py`
- Every response: `tmp/probe/raw/*.sse.txt`, `*.content.txt`, `*.metrics.json`
- Earlier 502 bodies: `tmp/probe/raw/*.json` (named original image tags)
- Native data: `tmp/probe/raw/bios-p2.native.json`, `.native.txt`,
  `.native-marked.md`; cover and scanned-page native diagnostics also retained
- Aggregate metrics: `tmp/probe/metrics.json`
- Annotated PNGs: `tmp/probe/annotated/`; source rasterisations: `tmp/probe/out/`

Raw output is deliberately not pasted into agent-log.jsonl or committed. There
is no application logging pipeline in this probe. Local SSE contains returned
reasoning as well as output; keep it private along with the real papers.

## Options and next decision

1. Configure a reliably image-capable endpoint/model, then repeat Gate 1 using
   that assignment and its exact thinking policy. No agent-selected default.
2. Keep the current model and investigate provider image delivery first. A
   retry cap must not treat empty HTTP-200 results as success. Retry cannot cure
   invented anchors or guarantee a usable box.
3. Approve a disjoint-region box contract, and a revised editable prompt/output
   schema with explicit full transcript, figure placeholders and parent grouping;
   repeat the failing probes. Prompt improvements are not presumed to fix image
   loss. Native underline/structure validation is still required.

Gate 2 remains blocked until the owner chooses a direction. No application
features, YAML dependency, IPC contract, UI or Harness were scaffolded.

## Validation

- `npm test`: PASS, 30 tests / 3 files.
- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- `git diff --check`: PASS before report; rechecked before commit.
- Smoke/Phase 2 integration and leak suites not rerun (no application changes).
