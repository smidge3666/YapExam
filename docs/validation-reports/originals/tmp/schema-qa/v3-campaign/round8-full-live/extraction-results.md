# Round 8 live extraction results

**Extraction phase complete.** All 237 physical pages were settled; 235 committed, including one local blank, and two failed. The fresh guard recorded 240 Vision reservations and did not trip its stop latch. Live grading is still pending source review.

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
| Putrajaya | 11.161/15.847 | 11.506/16.494 | 229,921/20,255 | 238,486/20,424 |
| Mrsm | 10.291/15.175 | 9.230/14.533 | 341,564/25,175 | 342,896/22,943 |
| Pahang | 13.420/20.947 | 13.627/18.169 | 182,633/20,524 | 196,108/19,992 |
| Selangor | 13.192/20.908 | 12.820/19.039 | 197,100/21,805 | 205,651/21,159 |
| Johor | 15.849/20.434 | 15.041/19.885 | 192,087/23,536 | 196,500/24,264 |
| **Overall** | **12.014/19.984** | **11.845/18.265** | **1,143,305/111,295** | **1,179,641/108,782** |

Round 8 Vision usage totals 1,179,641 input and 108,782 output tokens. Latency uses observed response `ms` from `analysis.task.commit` logs. The 240 reservations include retry attempts; the 236 response-latency samples exclude the local blank and any non-response reservation. The Attempt 3 baseline recorded 254 model calls.

## Assembly, marks and objective exclusion

- Unrelated Paper 1 objective roots: **0** identified, down from the Attempt 3 baseline of 120. The two unmatched extras are Selangor 6(b) (question fragment) and Johor 7(d) (scheme-only fragment), neither classified as a Paper 1 objective root.
- Across the five papers, 179 gradable units were assembled. 165 have resolved maximum marks; 14 have a maximum conflict; 5 have incomplete rubrics; 1 remain open.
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
  - Both scheme pages are represented in the assembled rubric, but the parent maximum is unresolved: question child marks sum to 15 while the scheme maximum is 6. Independent source reconciliation remains necessary.
- **Pahang 9(b):** scheme pages [9, 10] are committed; rubric fragments ['s:09']; completeness `incomplete`; maximum status `conflict`; flags `scheme_incomplete,mark_mismatch`.
  - The extracted rubric contains only s:09 although the source scheme continues on s:10. The independent page audit confirms s:10 carries the continuation; current extraction therefore remains incomplete and the 10-mark question conflicts with the extracted 4-mark scheme. Exclude from grading.

## Current limitations

- Fresh evidence-bound source review is in progress. Previous Round 7 review digests did not match this build and were not reused.
- MRSM 11(c):137 remains excluded by the corrected safety disposition; no live grade was sent for it.
- The two MRSM failed scheme pages limit any case whose rubric depends on them.
- Native GPU viewer behavior and actual grader image-crop byte fidelity remain untested.
