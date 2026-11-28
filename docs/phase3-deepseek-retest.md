# Gate 1 — configured DeepSeek re-test: still NO-GO

The owner changed the global vision assignment to
`asai/deepseek-v4.1-flash-1017` (same saved provider; discovery reports text/image).
This is a re-test within Gate 1, not approval to start Gate 2. No application
code, dependencies or prompt changes were made.

## Controlled comparison and limits

Same editable prompt (`tmp/probe/vision-prompt.txt`), same real-page PNGs,
1024/1600-pixel long edges, same streaming request, temperature 0, 16,000-token
cap. One attempt per page/resolution; six total. No alternative model selected.

The role stores `high` thinking, but these requests did **not** explicitly send
reasoning effort. This matches the previous controlled probe, not the complete
saved role policy. All six responses report zero reasoning tokens. Consequently
these results are **not an evaluation of DeepSeek at configured high thinking**.
The provider-level thinking map is empty and no matching saved model-specific
configuration was found; an actual request mapping still needs verification.

The earlier PDF-native extraction is unchanged: these image tests do not replace
or remeasure that path. Native underline/structure validation remains outstanding.

## All six calls

Physical PDF page indices, not printed page numbers. Tags start with `deepseek-`.

| Page | Long edge | Seconds | Input / output tokens | Body blocks | Audited exact bold anchors |
|---|---:|---:|---:|---:|---|
| Biologi question p2 | 1024 | 2.716 | 2798 / 282 | 3 | no bold markers returned |
| Biologi question p2 | 1600 | 3.109 | 3336 / 338 | 3 | `dua`, `two` marked bold |
| Biologi scheme p2 | 1024 | 2.295 | 2773 / 472 | 3 | 0/2 (`dua`, `two`) |
| Biologi scheme p2 | 1600 | 4.890 | 3323 / 475 | 3 | 0/2 (`dua`, `two`) |
| Scanned Sejarah scheme p2 | 1024 | 6.223 | 2773 / 1441 | 21 | 0/3 |
| Scanned Sejarah scheme p2 | 1600 | 5.608 | 3323 / 1288 | 17 | 0/3 |

All six HTTP 200; all six nonempty JSON. No invented bold or underline tags in
these audited scheme bodies, but **every audited real scheme bold anchor was
lost at both resolutions**. Ground truth and scope are the same as the original
report: 2 Biologi body terms, 3 Sejarah body spans, no underlined body anchors.
No general image-delivery reliability claim follows from six calls.

Latency range 2.295–6.223 s, mean 4.140 s. Straight multiplication for 40 image
pages at that mean is about **166 seconds (2.76 minutes)**, excluding retries,
scheme pages, extraction and commits. It is sample arithmetic, not an SLA.
No response reported a cost; **cost/page and 40-page dollar cost unavailable**.
Kimi costs must not be reused for this model.

## Content and box inspection

- Both Biologi scheme responses retain `BAHAGIAN A`, `SOALAN 1` and aggregate
  mark numerals 2/2/1. Low resolution changes header `T5` to `TS`; high resolution
  preserves it. Neither retains the two bold anchors. Scheme marks remain plain
  numerals as printed, not bracketed question labels.
- Both question responses retain marks `[2 markah] / [2 marks]` and
  `[1 markah] / [1 mark]`. At 1600 `(c)(i)` appears as its own block rather than
  a grouped (c) unit. Parent question 1 is not reconstructed from prior context.
- Both Sejarah responses retain the section and K2 headings. They split rubric
  F/H rows into separate blocks; low resolution additionally splits roman answers.
  These are not the intended grouped answer-unit output.
- Neither question response includes literal `<figure>` placeholders in text;
  a separate figures-array entry is not sufficient.
- `deepseek-bioq-diagram-hi-02.png`: red boxes enclose printed answer lines,
  clip marks at the right edge, and the (b) rectangle excludes the lower English
  marks label. The blue figure rectangle cuts off the left/right plant parts and
  excludes the caption. Thus **0/2 question boxes fully contain both language
  marks labels**, and the figure is incomplete. “Dramatically better” was an
  initial visual overstatement, corrected before this report.
- The single-rectangle/include-marks/exclude-lines conflict remains unresolved.
  No disjoint-region contract has been adopted without owner approval.

## Evidence (local, gitignored)

- Raw streams/content/metrics: `tmp/probe/raw/deepseek-*`
- Six annotated PNGs: `tmp/probe/annotated/deepseek-*.png`
- Aggregate metrics: `tmp/probe/metrics.json`
- Original gate report and native limitations: `docs/phase3-probe-report.md`

Raw outputs are preserved without selecting only successful-looking fragments.
No real papers, raw model output or keys are committed or written to app logs.

## Decision and next options

**Still NO-GO.** DeepSeek improved observed availability and latency on this small
sample, not anchor or box correctness. Gate 2 remains untouched.

A useful next probe would first verify how this endpoint accepts the saved high
thinking policy, then test a revised Markdown prompt/output contract that makes
formatting retention, literal placeholders and grouped roman sub-parts explicit.
Keep the comparison controlled and score the same ground truth. A prompt change
or reasoning setting is not presumed to solve the problem. Alternatively the
owner can select a document-specialist vision model and repeat the probe.

The owner still needs to choose multiple disjoint regions per fragment versus
excluding distant marks labels from the rectangle. Either change must be recorded
in the spec before building.

## Role intelligence recommendation

> **Annotated 2026-11-23 (docs/doc-map.md §2).** The ranking below and the "Checker" bullet are
> the recommendation as of this commit. The checker role was **removed** at spec **v4.18** (owner
> decision [`handoff/decisions.md`](handoff/decisions.md) §32), with the reasons for rejecting
> dual-provider checking recorded there. Read the bullet as a record of what was considered, not
> as current routing; the Vision and Grader bullets still describe the live two-role model choice.


For this application's current design: **Checker → Vision → Grader → Formatter**
(spec §20), but they need different capabilities:

- Checker: strongest reasoning/audit discipline; independent model family from
  grader where feasible. It should check evidence, not just agree with a grade.
- Vision: strongest measured document/OCR/layout fidelity, particularly bold and
  underline retention. It can be the most important quality bottleneck without
  being the most powerful general reasoning model. These probes demonstrate why
  model reputation or a reasoning label is not enough.
- Grader: strong rubric adherence, exact evidence and alternatives; no invented
  criteria. Reliability matters more than expansive reasoning.
- Formatter: least reasoning needed, but strict content preservation; do not let
  a cheaper model add or delete substantive answer content.

That is a capability recommendation, not a default routing change. No future-role
features were implemented or invoked.

## Validation

Documentation and gitignored probe-only changes; app code unchanged. Validation
results are recorded in `docs/phase3-progress.md` before the gate report.
