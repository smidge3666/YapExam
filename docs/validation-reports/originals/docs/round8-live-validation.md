# Round 8 live validation — 2026-12-08

**Extraction phase complete.** All 237 physical pages were settled; 235 committed, including one local blank, and two failed. The fresh guard recorded 240 Vision reservations and did not trip its stop latch. This is the pre-retry extraction snapshot; grading is not yet validated.

## Page settlement

| Paper | Attempt 3 committed/failed | Round 8 committed/failed | Local blank | Model calls |
|---|---:|---:|---:|---:|
| Putrajaya | 45/2 | 47/0 | 1 | 46 |
| Mrsm | 68/2 | 68/2 | 0 | 74 |
| Pahang | 35/4 | 39/0 | 0 | 39 |
| Selangor | 41/0 | 41/0 | 0 | 41 |
| Johor | 40/0 | 40/0 | 0 | 40 |
| **Total** | **229/8** | **235/2** | **1** | **240** |

Named historical pages:

- Putrajaya s:06 and s:17: committed; s:13: local blank.
- MRSM s:18 and s:19: failed with `empty_model_result`; all other MRSM pages committed.
- Pahang q:08–q:11: all committed.
- Selangor and Johor: all pages committed.

## Latency and token usage

| Paper | Attempt 3 p50/p95 (s) | Round 8 p50/p95 (s) | Attempt 3 input/output tokens | Round 8 input/output tokens |
|---|---:|---:|---:|---:|
| Putrajaya | 11.161/15.847 | 11.506/16.494 | 229,921/20,255 | 238,486/20,424 |
| Mrsm | 10.291/15.175 | 9.230/14.533 | 341,564/25,175 | 342,896/22,943 |
| Pahang | 13.420/20.947 | 13.627/18.169 | 182,633/20,524 | 196,108/19,992 |
| Selangor | 13.192/20.908 | 12.820/19.039 | 197,100/21,805 | 205,651/21,159 |
| Johor | 15.849/20.434 | 15.041/19.885 | 192,087/23,536 | 196,500/24,264 |
| **Overall** | **12.014/19.984** | **11.845/18.265** | **1,143,305/111,295** | **1,179,641/108,782** |

Round 8 Vision usage totals 1,179,641 input and 108,782 output tokens. Latency uses observed response `ms` from `analysis.task.commit` logs. The 240 reservations include retry attempts; the 236 response-latency samples exclude the local blank and any non-response reservation. The Attempt 3 baseline recorded 254 model calls.

## Assembly, marks and objective exclusion

- Unrelated Paper 1 objective roots: **0** identified, down from the Attempt 3 baseline of 120. The two unmatched extras are Selangor 6(b) (question fragment) and Johor 7(d) (scheme-only fragment), neither classified as a Paper 1 objective root.
- Across the five papers, 179 assembled units (not all gradable) were assembled. 165 have resolved maximum marks; 14 have a maximum conflict; 5 have incomplete rubrics; 1 remain open.
- 207 question fragments and 199 scheme fragments link only to committed pages; 0 uncommitted fragment links were found.
- Parent/child totals: 51 numeric parent totals checked; 51 match their child sums; 12 have no numeric parent maximum and remain unresolved. No numeric parent/child sum mismatch was found.
- Stimulus links: 159 references; none point to an uncommitted page.

## Figure metadata

- 78 figure records across 74 pages.
- Normalized boxes outside page bounds: 0; unresolved page-local figure references: 0.
- Four `sharedAcrossUnits` declarations have fewer local unit references than the flag implies: [('pahang', 'q:04', 'fig_1'), ('johor', 'q:08', 'fig_1'), ('johor', 'q:08', 'fig_2'), ('johor', 'q:10', 'fig_1')].
- The page records preserve figure IDs, normalized boxes and unit links. Actual crop-byte fidelity at the grader boundary has not been tested.

## Named multi-page scheme chains

- **Putrajaya 9(b):** scheme pages [11, 12] are committed; rubric fragments ['s:11', 's:12']; completeness `complete`; maximum status `conflict`; flags `mark_mismatch`.
  - Both scheme pages are represented in the assembled rubric, but the parent maximum is unresolved: question child marks sum to 15 while the scheme maximum is 6. Visual comparison independently confirmed the source total of 15; the extracted scheme maximum remains 6. This is a parent-maximum aggregation failure, not proof of a grading error. Exclude it until corrected.
- **Pahang 9(b):** scheme pages [9, 10] are committed; rubric fragments ['s:09']; completeness `incomplete`; maximum status `conflict`; flags `scheme_incomplete,mark_mismatch`.
  - The extracted rubric contains only s:09 although the source scheme continues on s:10. The independent page audit confirms s:10 carries the continuation; current extraction therefore remains incomplete and the 10-mark question conflicts with the extracted 4-mark scheme. Exclude from grading.

## Current limitations

- Fresh evidence-bound source review is in progress. Previous Round 7 review digests did not match this build and were not reused.
- MRSM 11(c):137 remains excluded by the corrected safety disposition; no live grade was sent for it.
- The two MRSM failed scheme pages limit any case whose rubric depends on them.
- Native GPU viewer behavior and actual grader image-crop byte fidelity remain untested.

## Evidence, grading and retry policy

- Pre-retry scope: 468 independent reference expectations, 87 structural candidate units, 151 candidate cases before fidelity/safety admission. At the 21:45 checkpoint, 25/87 units had exact source reviews: 0 Putrajaya, 9 MRSM, 11 Pahang, 1 Selangor and 4 Johor. 49 cases had matching exact unit review and answer safety flags, pending final admission; no grade calls had yet occurred. These are not a grading accuracy claim. Unreviewed cases must not be counted as passed or intrinsically unsafe.
- Original Attempt 3: 13 grade calls, 12 numeric scores matched expected award and maximum, 1 uncertain (MRSM 11(c):137); validation check not retained. 12/12 scored and 12/13 attempted are different denominators. The current named case is excluded; no replay. Do not infer other grading errors from extraction failures or unadmitted cases.
- Existing production guard remains enabled and unchanged: fresh 3,000-reservation nominal ceiling, 24-hour deadline, immediate sticky stop on network/auth/billing/rate-limit/server/other guard-defined failures. No proxy, stop reset or credential logging. Continue after definite HTTP-200 `E_GRADE_RESPONSE`, preserving allowlisted diagnostic and terminal receipt; never replay uncertain or in-flight work. Offline runner policy 4/4 and guard 14/14 passed. Actual live behavior must be reported separately.
- Retry only MRSM s:18–s:19 via the existing failed-page batch IPC, same run, retaining pre-retry raw page records, immutable prior ledger, and fresh per-paper checkpoint. Revalidate changed evidence before any grading; do not promote prior source/safety reviews across changed digests. A successful parser settlement alone does not prove semantic fidelity.
- Build pin: `d8246679dbf5d1337be1fd9604cfb4e10293ba4e7212c1f237a20f9dd7e0520f`. The current compiled main still matches, but the production Vision and Grader resources changed in commit `c50bd7f` after extraction. Their exact historical bytes are retained in `65bf609` and verified against the original prompt hashes. A campaign-local runtime copy uses these historical bundled resources and byte-identical compiled output; no production resource or source is reverted. The existing installed dependencies are reused and were not historically hash-pinned. This is validation of the Round 8 build, not the later adaptive-visual-grading implementation.

## Prioritized defects and follow-up gates

| Priority | Finding | Next validation |
|---|---|---|
| P0 | MRSM scheme pages s:18–s:19 repeatedly rejected | Retry only failed pages; inspect settlement and validation code; independently compare source fidelity. |
| P0 | Putrajaya 9(b) source total 15 vs extracted scheme maximum 6 | Preserve all connected subpart fragments; distinguish subtotal from parent total; keep conflicted grading fail-closed. |
| P0 | Pahang 9(b) incomplete rubric despite committed continuation s:10 | Fix continuation/label anomaly handling and reconcile true 10-mark maximum; test with the source-derived structural regression. |
| P0 | Grader validation uncertainties and incomplete safe source-review coverage | Report actual eligible, attempted, exact, wrong, uncertain, and unadmitted counts by rubric pattern and prerequisite marks; retain allowlisted diagnostics. Do not weaken host validators. |
| P1 | Four shared-figure flags disagree with local reference count | Distinguish inherited/shared stimulus from true metadata error; verify actual rendered attachments and page linkage. |
| P1 | Two unmatched units, fourteen maximum conflicts, five incomplete rubrics, one open unit | Independently classify and repair only source-backed failures. Categories overlap. |
| P1 | Native GPU, actual image-byte fidelity and authentic math/biology/rotated datasets not fully verified | Separate native acceptance and authentic paired-paper coverage from headless campaign results. |

**Release verdict at this snapshot: NO-GO.** The 99.16% page commitment rate is not a semantic extraction or grading accuracy rate.

Evidence directory: `tmp/schema-qa/v3-campaign/round8-full-live/`. See `preflight.json`, `pinned-runtime-manifest.json`, `extraction-results.md`, `baseline-comparison.json`, `live/round8-full-live-20261208/extraction-audit.json`, the two named chain audits, review packets/sidecars, and the durable campaign checkpoint/guard receipts. The evidence may be local and is not a promise that all tmp files are tracked in Git. No raw exam or answer content is reproduced in this report.

## Post-retry live grading results

**Completed admitted scope; release remains NO-GO.** MRSM retry and grading both exited successfully. The new results supersede the pre-retry status only, not the original extraction receipts or historical Attempt 3 evidence.

### Failed-page retry

The real `analysis:retryFailed` path retried only MRSM s:18 and s:19 in the same analysis run. Both committed. All 68 previously committed MRSM raw page records remained byte-identical. Original extraction records, checkpoint and review sidecars were retained before retry. The same guard recorded three additional Vision reservations (two for s:18, one for s:19). All 237 physical pages are now committed, including the one local blank; no provider stop was triggered. The two new structural candidates and seven new candidate cases were not promoted without fresh source and safety review.

The retry used the historical bundled resources from `65bf609` in a campaign-local copy of the unchanged compiled Round 8 runtime. The current production resources and source were not reverted. Runtime files and effective bundled Vision/Grader prompt hashes were verified before both phases. The runner also checks the admitted answer digest and explicit answer-safety review at dispatch. Two reused review workers supplied the additional admission/source audit; Selangor source verification did not advance.

### Live grading accuracy and coverage

| Paper | Reference cases | Candidate units | Exact reviewed units | Attempted | Exact | Uncertain |
|---|---:|---:|---:|---:|---:|---:|
| Putrajaya | 75 | 29 | 0 | 0 | 0 | 0 |
| MRSM | 145 | 17 | 9 | 25 | 25 | 0 |
| Pahang | 49 | 16 | 11 | 13 | 13 | 0 |
| Selangor | 46 | 22 | 1 | 0 | 0 | 0 |
| Johor | 153 | 5 | 4 | 11 | 10 | 1 |
| **Total** | **468** | **89** | **25** | **49** | **48** | **1** |

- Exact numeric scores: 48/48 committed (100%). All attempted cases including uncertainty: 48/49 (97.96%). No committed score differed from the reference award or maximum. This is not accuracy across the complete corpus: attempted coverage is 49/468 (10.47%).
- Answer variants: correct-answer fixtures 18 exact out of 19 (one uncertain); partial-answer fixtures 12/12; wrong/incorrect-answer fixtures 18/18. No admitted fixture exercised explicit parent child-award expectations. Prerequisite/dependent-mark semantics, complete essay and alternative-pattern coverage cannot be declared passed.
- The 419 unadmitted cases are individually accounted for: 404 require review, 7 non-executable, 8 blocked. The review reasons are 227 leaf-only/parent-scope cases, 109 source-fidelity checks, 3 unproven parent-scope cases and 65 other reference/structural review cases. These are admission dispositions, not observed grade failures. Safety exclusions and unverified context remain tracked separately in the source-review audit.
- Putrajaya and Selangor have no admitted live grading cases; MRSM 11(c):137 remains excluded. Do not infer full-paper grading accuracy from the admitted subset.

### Confirmed grader uncertainty

Johor `11(c):138` was the sole uncertain result. The receipt is terminal `E_GRADE_RESPONSE`, allowlisted `validationCheck=total_award`, guard ordinal 287. The validator checks numeric total award and agreement between item awards and that total. The observed diagnostic alone does not distinguish invalid total format from item-sum disagreement. No raw response or answer is reproduced here. Subsequent distinct cases at ordinals 288–292 settled; the uncertain receipt was not replayed. Preserve strict validation and investigate the response/aggregation contract with nonprocedural synthetic regressions rather than weakening the validator.

### Grader latency and retained usage

| Paper | Samples | p50 / p95 (seconds) | Input tokens | Output tokens | Reasoning tokens |
|---|---:|---:|---:|---:|---:|
| MRSM | 25 | 2.984 / 5.441 | 103,739 | 5,657 | 1,825 |
| Pahang | 13 | 4.346 / 7.294 | 49,972 | 2,276 | 674 |
| Johor | 11 | 4.344 / 12.561 | 67,300 | 3,082 | 0 |
| **Total** | **49** | **3.575 / 6.800** | **221,011** | **11,015** | **2,499** |

All 49 grading response samples retained latency and usage, including the uncertain response. Cost was unavailable. The original Vision audit retained 236 final-response samples; the two newly committed retry page records retain another 18,611 input and 971 output tokens with final-response latency 13.445s and 12.246s. One intermediate retry response is not separately accounted for in these final-page usage values. Do not treat these as a complete billed-token ledger.

The guard has 292 contiguous reservations: 243 Vision, 49 Grader, 0 Formatter. Nominal ceiling 3,000; no sticky stop. No further request is needed for the completed admitted scope.

### Remaining release blockers

- The final assembly contains 179 units: 165 resolved maxima, 14 conflicting maxima, four incomplete rubrics (one fewer than before retry), one open unit; two unmatched extras remain. The named Putrajaya and Pahang 9(b) defects remain unresolved. Page settlement at 100% is not semantic extraction accuracy.
- Only 25/89 structural candidate units have exact reviewed source fidelity. The 419 unadmitted references still require source/reference/scope reconciliation or explicit exclusion; unsafe/uncertain material remains excluded.
- The one actual uncertain grade needs a bounded synthetic regression and investigation of the total-award contract. No grading prompt, schema or validator changes were made in Round 8.
- Explicit parent/child awards and prerequisite marks, actual attachment fidelity, target native GPU behavior, and authentic paired Mathematics/Biology/rotated datasets remain unverified or incomplete.
- This validates the pinned Round 8 build only; the subsequently committed adaptive visual grading changes are outside this evidence.

### Final evidence index

All 468 reference case IDs, expected marks/maxima, dispositions and actual receipt outcomes (without raw answers) are recorded in `final-case-matrix.json` within the Round 8 campaign directory. `final-results.json` records aggregate and per-paper results, request ordinals, retry page evidence hashes and the uncertainty diagnostic. The original extraction audit, pre-retry review snapshot, `mrsm-retry-outcome.json`, `checkpoint-before-mrsm-retry.json`, final inner checkpoint, phase logs and receipt files remain retained.
