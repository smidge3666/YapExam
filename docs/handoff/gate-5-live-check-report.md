# Gate 5: four-page medium live check

**Collection passed; independent source audit BLOCK-FULL. Do not start the 94-page run.** The provider account holder launched the preflight-bound check on product candidate `4e0fda2` (execution tip `b1f79f7`). It used **4/12** check attempts, **4/294** in the initial §43 campaign, separate from the immutable **10** in the earlier medium/high pilot. No repeat check, full run, or Steps 6–7 in this checkpoint.

## Transport and completion

All four physical page-2 inputs committed on their first inference attempt. The journal has four attempt records and four HTTP 200 header records, with no retry, abort or transport error. Header timing is not completion timing; the completion column is from the committed page evidence.

| Input | Route | Image bytes at 1600 px | HTTP headers | Page latency | Input / output tokens |
| --- | --- | ---: | ---: | ---: | ---: |
| Biologi question | Vision | 535,488 | 5.671 s | 23.861 s | 8,076 / 953 |
| Biologi scheme | Native text structure | — | 5.254 s | 10.583 s | 4,916 / 412 |
| Sejarah question | Vision | 204,356 | 5.265 s | 20.207 s | 7,956 / 837 |
| Sejarah scheme | Vision | 415,917 | 5.431 s | 36.577 s | 5,524 / 1,630 |

Total reported **26,472 input / 3,832 output / 0 reasoning tokens**; no price reported. **0/4** hit the 40 s warning threshold or 60 s cutoff. This is not the full **36-page** Sejarah timeout-rate measurement. No image fallback was needed on the three vision inputs; the native input had no raster request. Main-only credential resolution worked in this collected sample, and the disposable check profile had no staged `keys` directory after the app exited.

## Source comparison

I compared the normalized page evidence and stored `QuestionUnit.fragments[].box` rectangles against the frozen page-2 source renders. I used locally derived diagnostic overlays on copies, not hand-drawn substitute predictions. The frozen truth and committed evidence were not edited. Images and private outputs remain out of Git.

| Input | Correct in the checked source dimensions | Remaining distinction |
| --- | --- | --- |
| Biologi question (printed 3) | The two visible allocations are 2 and 1, page-local tag is `unspecified`, and no Arabic parent was invented. The roman child is retained and the `(b)` accepted box covers its text, not answer lines. | **Material:** `(c)` and its own diagram were emitted as a supposedly shared stimulus. The accepted `(c)(i)` rectangle encloses only the Roman line; it omits the parent introduction, its diagram/caption and the preamble immediately above the Roman line. This is an incomplete accepted overlay, not a missing image during transport. |
| Biologi scheme (printed 1) | `1(a)`, `1(b)`, `1(c)` with `(i)` retained as a child; All **3/3** printed maximum values and **5/5** criterion values read; tag `A`. The two listed body-bold anchors are present. | **Material:** the printed maximum `1` belongs to `(c)(i)` but the export assigns it to parent `1(c)`. Its Roman label is present, but the stored mark implies the wrong scope. Printed-parent identity improved; maximum scope did not pass. No body underline exercised. |
| Sejarah question (printed 2) | Two correct numbered units and allocations, `A`, no invented Roman children or standalone answerable parent, genuinely shared stem linked outside two accepted question boxes. | The printed 40 is a section total, not a comparable total for these selected sub-parts. |
| Sejarah scheme (printed 1) | `1(a)` and `1(b)`, `A`, **17/17** criteria, explicit 2 maximum and selection count for `1(a)`, and no invented maximum for truncated `1(b)`. The three listed body-bold anchors are present. | The checked pair contains genuine `1(a)` and `1(b)` stem disagreements. Both texts were retained; the `paired` manifest state from the ID/mark check does not certify semantic agreement. No body underline exercised. |

The [independent source audit](audit-gate-5-live-check.md) verified **3/4 accepted question rectangles**, agreed on the Biologi own-figure miss, and confirmed the separate maximum-scope error against the frozen scheme continuation. It also confirmed all **5/5** listed scheme body-bold anchors and noted a minor spelling regularisation in the Sejarah scheme transcript. These are four selected pages and listed anchor checks, not exhaustive formatting recall or whole-paper source correctness.

## Retained evidence and gate

Private evidence is under `tmp/gate-5/source-corrections/campaign/check/`. The check's immutable receipt binds:

| Artifact | SHA-256 |
| --- | --- |
| `approval.json` | `5b8c71f62b4a3fdda13dfabaac5c9d3b54cb1d1174f7857e3358ec6e433e4051` |
| `live/attempts.jsonl` | `cb8969873f0e79b9ef66ba3967bdf130a8d589db3ed01490cae5f91a8d3a50ed` |
| `live/committed-pages.private.json` | `ea8ce628edd39bb06bcaafb3e3a8df11a1846d4b611eeb89f9bd89be89582944` |

The parent recomputed the three digests, matched all four reservations to the anchored witness and approval, and verified the 219 build/tool/resource files, four originals and 97 frozen source-reference files against the approval. The independent auditor matched the retained receipts but did not independently rehash bytes; the two checks are distinct. No new app/provider execution was performed for this documentation checkpoint.

The independent disposition is **BLOCK-FULL** and no acceptance receipt exists. Do not fabricate one, reuse the stage's remaining eight attempts, or erase the journal to rerun. The next offline work is to preserve the local parent’s own introduction and diagram in its accepted overlay and keep separately printed Roman-child maxima scoped to the child, while retaining the grouping and safe exclusions. Any new validation campaign must have its own declared approval/evidence/cap, retain aggregate accounting, and independently pass before full progression. Heap acceptance remains open as measured in the [offline readiness report](gate-5-offline-readiness-report.md).
