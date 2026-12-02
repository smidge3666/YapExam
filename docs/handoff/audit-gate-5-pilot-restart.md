# Gate 5 — independent source-first audit of the §41 pilot restart

## Review

**Disposition: the bounded pilot result is supported, but it is a partial measurement—not an unqualified source-quality pass or Gate 5 acceptance.** The inspected execution used **10/24 upstream attempts** and produced **seven committed page results plus one terminal timeout**.

The amended `docs/handoff/gate-5-pilot-restart-report.md` accurately distinguishes the material findings below. Publication of that explicitly incomplete result is supported. Further spending, another restart, product/prompt corrections, the full run and Steps 6–7 remain unauthorized.

### Review method

I read the frozen ledger and all four original source PNGs **before reading any parent draft report**. I then inspected:

- All eight page records and their stitched units.
- All seven original raw-block/figure annotations, subsequently preserved in `annotated-raw/`.
- All seven regenerated accepted-fragment annotations in `annotated/`, plus `missing-boxes.json`.
- Live accounting, trace, application log, summary and execution receipts.
- Relevant stitching, overlay, pairing, totals and usage-handling source.
- The parent draft after forming independent findings, followed by its amended text.

Below, **`P/`** means `tmp/gate-5/credential-restart/pilot/`; **`R`** means `P/live/committed-pages.private.json`.

## Correct — execution boundaries and accounting

`P/live/attempts.jsonl:1–24` contains:

- Eight distinct approved initial request fingerprints.
- Two additional reservations for the same Sejarah scheme/high fingerprint.
- **Ten HTTP 200 header events**.
- Three abort events for attempts **8–10**, at **59,912 / 59,937 / 59,896 ms** after fetch.

The application log corroborates **automatic** timeout retries with **2,000 ms** and **4,000 ms** backoffs, not manual retries (`P/live/main.private.log:107–117`). HTTP 200 headers do not establish a completed stream or successful extraction.

The original execution’s journal still contains only its approval row:

`tmp/gate-5/recovery-fix/pilot-preflight/live/attempts.jsonl:1`.

The inspected aggregate is therefore **0 + 10**, within the original 24 ceiling. Both the original-root `restart41-started` marker and the new `P/live-started` marker are present. The trace shows four intended session starts, all analysis/estimate requests confined to physical page 2.

`P/live/instrument.json:1` uses the reviewed destination/model, eight fingerprints, cap **24**, per-fingerprint cap **3**, and normal application name. It enables neither offline transport rewriting nor credential-probe substitution. `main-trace.jsonl:1` records `spm-harness` with an isolated profile.

`live.exit:1` records collection exit 0. That is a successful collection/accounting receipt, **not eight successful extractions**.

## Independent source scoring

The frozen ledger agrees with the four inspected source PNGs. In particular:

- The Biologi question page lacks the Arabic parent number and section heading.
- The Biologi scheme visibly supplies **SOALAN 1**.
- The Sejarah question’s `i)/ii)` are response-entry labels.
- The selected Sejarah scheme has **15 visible one-mark criteria but no printed maximum for 1(b)**.
- The Sejarah question and scheme genuinely ask different things. Faithfully preserving that disagreement is not an extraction error.

### Every selected mark-bearing group

“M/H” below means the observation holds separately for both effort levels.

| Source group | Observed output | Marks and source assessment |
|---|---|---|
| Biologi question `(b)`, M/H | Unresolved `(b)` | Correct allocation **2**. Both bilingual labels retained; one counted mark and one duplicate. Tag `unspecified` is correct. |
| Biologi question `(c)` with `(i)`, M/H | Separate unresolved `(c)` and `(c)(i)` units | Correct fragment allocation **1**, with bilingual duplicate retained. Roman parent grouping fails. This is not proof of a full `(c)` maximum. |
| Biologi scheme `1(a)`, M/H | Unresolved `(a)` | Maximum **2**, criteria **1 + 1** correct; available parent **1** lost. Tag A correct. |
| Biologi scheme `1(b)`, M/H | Unresolved `(b)` | Maximum **2**, criteria **1 + 1** correct; parent **1** lost. Tag A correct. |
| Biologi scheme `1(c)` with `(i)`, M/H | Unresolved `(c)`, child `(i)` | Fragment maximum **1** and criterion **1** correct; parent **1** lost. Tag A correct. |
| Sejarah question `1(a)`, M/H | Resolved `1(a)` | Allocation **2**, tag A correct. Medium’s raw response-label children do not survive as stitched Roman children. |
| Sejarah question `1(b)`, M/H | Resolved `1(b)` | Allocation **4**, tag A correct. |
| Sejarah scheme `1(a)`, medium | One stitched `1(a)` from parent and criterion-bearing child blocks | Maximum **2**, two criteria of **1**, selection count **2** preserved. Answer-list labels are represented as Roman children, but do not create additional final top-level units. |
| Sejarah scheme `1(b)`, medium | Resolved `1(b)` | All **15** one-mark criteria retained; maximum correctly absent. Neither **4** nor **15** is fabricated as its maximum. |
| Sejarah scheme `1(a)` and `1(b)`, high | Failed page after three timeouts | No usable transcript, groups, marks, figures or style evidence. **Unavailable**, not 0% transcription accuracy. |

Thus the successful native scheme outputs each retain **3/3 maxima and 5/5 criteria**; the successful Sejarah scheme retains **1/1 maximum and 17/17 criteria**. These counts do not establish correct identity, grouping or overlay coverage.

### Tags and printed totals

All seven committed page tags agree with the selected page-local evidence. The failed page’s `unspecified` value is a failure placeholder, not an extracted tag.

Both Sejarah question outputs correctly preserve **[40 markah]** in an unnumbered maximum block. This is the host’s supported printed-total representation: `pairing.ts:85–91` projects it into a section-tagged printed total, while `question-unit.ts:145–147` excludes the empty-number block from stitched question units.

It is **not** an invented 40-mark sub-part. Whole-section comparison remains **not comparable**: the selected allocations total 6, and the caller lacks established printed scope/choice rules (`session-analysis.ts:1840–1848`; `pairing.ts:425–439`).

## Findings — current output quality

These are observed shortcomings in the measured candidate. This audit does not attribute them to the credential-bootstrap correction or authorize fixes.

### P1 — Biologi native structure loses available parent identity

Both native outputs retain `BAHAGIAN A\nSOALAN 1` in their heading evidence, yet all three blocks and stitched units lack parent **1** (`R:178–284,853–959`; unresolved units at `:479–676,1158–1355`).

Unlike the question page’s genuinely missing context, this is a loss of context visibly present in the supplied scheme page. All **six** scheme-group instances remain unresolved.

**Smallest corrective direction, only after authorization:** retain the page’s printed parent when assigning native structural IDs, with offline regression coverage. Do not borrow parent identity from the other slot.

### P1 — Biologi Roman grouping fails; medium loses the accepted diagram/intro overlay

Both efforts leave `(c)` and `(c)(i)` as separate unresolved units.

More importantly, medium’s accepted `(c)` fragment has **`box: null`** (`R:376–420`). Its separate Roman fragment encloses only the final question text. Consequently, the accepted overlay has **no box enclosing the own diagram or `(c)` introduction**.

The raw red `(c)` rectangle and green figure metadata are not accepted overlay geometry. The renderer explicitly skips null fragments (`src/app/renderer/pdf/overlay-evidence.ts:70–76`). The regenerated `annotated/biologi-medium-q02.png` and `missing-boxes.json:2–6` correctly expose this omission.

High has an accepted parent box enclosing the introduction, diagram and Roman text, but also retains a separate Roman unit/box (`R:1051–1157`). Better enclosure does not resolve duplicate grouping.

**Smallest corrective direction, only after authorization:** establish local alphabetic/Roman grouping without inventing the absent Arabic parent, and reassess the accepted fragment through the existing safety checks. Do not repair this by drawing rejected source boxes in the renderer.

### P1 — Sejarah shared stimulus is not linked and generates misleading identity drift

Both question outputs represent the shared introductory paragraph as standalone unit **1**, with empty stimulus references, rather than linked shared material.

The sub-part boxes correctly exclude the paragraph. However, medium’s standalone unit produces `question_only` drift (`R:1740–1783`) and an `id_mismatch` pairing warning (`main.private.log:82`). That warning arises from the differing output structure—not detection of the genuine question/scheme stem disagreement.

**Smallest corrective direction, only after authorization:** classify/link the shared stimulus without promoting it into a separate answerable question identity, then cover the resulting pairing behavior offline.

### P1 — selected Sejarah scheme/high does not complete within the configured policy

The selected page fails after all three configured attempts (`R:2311–2364`). Seven other page trials commit, but the high scheme supplies no usable output.

This blocks an unqualified completion or source-quality pass for the pilot. It does not establish whether provider behavior, effort, streamed generation or another factor caused the failure.

**Current action:** retain the failure and stop. Neither a timeout increase nor another paid attempt is authorized here.

### P2 — minor verbatim-transcription discrepancy

The medium Sejarah scheme transcript contains a visually confusable Cyrillic **`М`** in `[Мana-mana 2 x 1]` (`R:1520`), while the structured observation uses Latin `[Mana-mana 2 x 1]` (`:1541,1952`).

Selection semantics and values are preserved, but exhaustive verbatim fidelity should not be claimed. Any correction to transcription behavior requires separate authorization.

## Correct — actual geometry, figures and styles

- Biologi `(b)` boxes enclose both question-text lines and exclude answer lines at both efforts.
- Sejarah `1(a)` and `1(b)` boxes enclose their stems and exclude response lines/entry labels at both efforts.
- Both Biologi question outputs contain **one figure, caption, placeholder and references**. Only high retains accepted parent geometry enclosing that own figure; metadata detection is not medium overlay coverage.
- No figures are expected or invented in the other successful pages.
- Native scheme diagnostic boxes cover the appropriate body groups, excluding unrelated rows and distant mark columns. Their lower edges are tight against some glyph descenders; I do not certify pixel-complete scheme enclosure. Scheme-viewer overlays are disabled by design.
- Accepted Sejarah scheme geometry has **two parent fragments**, not separate final top-level Roman boxes.

The frozen **scheme body-bold** anchors score:

| Output | Recovered |
|---|---:|
| Biologi medium | **2/2** |
| Biologi high | **2/2** |
| Sejarah medium | **3/3** |
| Sejarah high | Unavailable |

No additional non-anchor body bold was identified after the specified exclusions. This is not an exhaustive question-page formatting audit. Genuine body underlines are absent from these scheme sources: underline recall is **unexercised**, not 100%.

## Correct — latency and usage interpretation

The report’s seven successful caller latencies and token pairs match the committed records:

| Input | Medium latency / input–output tokens | High latency / input–output tokens |
|---|---|---|
| Biologi question | 21,559 ms / 7,760–849 | 24,842 ms / 7,760–1,007 |
| Biologi native scheme | 10,178 ms / 4,485–373 | 13,649 ms / 4,485–536 |
| Sejarah question | 19,524 ms / 5,208–748 | 28,636 ms / 5,208–1,187 |
| Sejarah scheme | 36,455 ms / 7,640–1,551 | Timeout ×3; usage unknown |

The seven committed exports total **42,546 input and 6,251 output tokens**, not total billable usage for all ten attempts.

The failed page’s **60,094 ms** describes its last call, not the three-call sequence plus backoff. Its zero usage fields are not proof of zero consumption. Absent reasoning usage defaults to zero in the caller (`page-model-caller.ts:279–287`), so exported zero is not proof of provider-reported zero reasoning. All costs remain **null**.

The sampled cutoff counts—**1/8 trials**, **3/10 attempts**—are not the 36-page acceptance test or a general timeout probability.

## Fixed — report interpretation, not product behavior

The parent amended the report during this review to:

- State medium’s accepted null box explicitly.
- Separate raw diagnostics from accepted-fragment annotations.
- Credit the valid section-total projection.
- Distinguish medium’s raw response-label children from the empty stitched Roman list.
- Explain the standalone-stimulus drift and the scheme’s single accepted `1(a)` unit.

I verified the amended text and regenerated accepted-fragment images. No reviewer edits, product fixes or additional requests were made.

## Limits and merge verdict

I performed **no tests, app launches, network/provider requests, profile/key reads, decryption or plaintext inspection**.

The stated execution commit is supported by retained receipts, not an independently inspected committed-range artifact. Hashes were compared as recorded receipts, not recomputed. Actual removal of every disposable profile, owner-file preservation and the historical absence of unrelated requests remain parent verification responsibilities.

### Merge verdict: OK with notes

**Accept publication of the amended, explicitly partial pilot report. Block an unqualified source-quality pass or Gate 5 acceptance.**

The remaining **14 attempts are not automatic spending permission**. No further restart/full run is authorized. Controlled heap growth **+44,280 B versus flat idle**, the separate premature-Start issue, whole-paper measurements and final owner acceptance remain outstanding.