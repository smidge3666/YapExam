# Round 9 v2 — current build preflight and release status

**NO-GO: live benchmark incomplete.** The previous missing diagnostic split is resolved. This run completed fresh offline verification and inventory checks, but did not execute live extraction, source review or grading. No production source, prompts, historical evidence or guard were modified. No active provider profile was accessed and no receipts were replayed.

## Build pin and offline verification

- HEAD: `c50bd7fdae4aa7dd673a9be851b0b315d86cc8bd`; dirty tree includes P0 fixes and question repair changes.
- Working tree fingerprint: `8a8656fccc4eb9fee187f34a1dc96b60ba8ae29aca7568d7a659c665043a4a2a`; identical before and after preflight. See [fingerprint](working-tree-fingerprint.txt).
- Build file manifest hash: `27f6b124d428a64b8596bfd4e8da2ee8ceca69baff0bd2c8d36609dad0a815fe`. Existing build dated 10:57 local; no source/resource newer than main entry at check time. Both `total_award_format` and `total_award_sum_mismatch` detected in compiled main chunk. Build was not rebuilt in this run; timestamps and presence of diagnostics are not a reproducible build proof.
- [Prompt and main hashes](prompt-and-main.sha256) record local bundled-default resources and main entry. Runtime overrides were not verified.
- Fresh focused offline tests: **77/77 passed** across marks and grading test files (Node 26.13.0). Covers split response validation, known child caps, adaptive visual and handwriting attachment checks, and continuation handling. See [test log](offline-contract-tests.log).
- [Fresh source inventory](preflight.json) verifies all ten PDF hashes, page counts and reference-file hashes against pinned inventory: 140 question pages, 97 scheme pages, 237 total and 468 reference cases. This is identity verification, not semantic source review.
- `qa-budget.ts` SHA-256 verified unchanged. [Guard plan](guard-plan.json) records nominal 3000 requests and +24h; **not activated**. Existing source retains sticky transport/status stops. No route binding, profile clone or actual reservation occurred.

## P0 repair evidence

Historical offline projection (read-only `../../round8-p0-offline/projection.json`) reassembled 179 Round 8 units and left 177 unchanged. Putrajaya 9(b) resolved from scheme maximum 6 to 15; Pahang 9(b) resolved from 4 to 10 and became complete. This is retained extraction evidence, not a fresh model extraction. Johor 11(c):138 has not been retried; neither new split code has been observed live for that case. Fresh synthetic tests verify the two codes are distinct.

## Campaign comparison

Historical counts from preceding Round 9 report and Round 8 baseline/final evidence. N/M = not measured. Zero in the final column means no work performed at that stage; it is not a pass.

| Metric | Attempt 3 | Round 8 | Round 9 v2 |
|---|---:|---:|---:|
| Planned physical pages | 237 | 237 | 237 verified inventory |
| Pages settled | 229 | 237 | 0 (not run) |
| Failed pages | 8 | 0 | N/M |
| Local blank pages | 1 | 1 | N/M |
| Unwanted Paper 1 roots | 120 | 0 | N/M |
| Assembled units | N/M | 179 | N/M |
| Maximum conflicts | N/M | 14 | N/M |
| Incomplete rubrics | N/M | 4 | N/M |
| Exact source-reviewed candidate units | N/M | 25/89 | 0 |
| Reference cases | 468 | 468 | 468 |
| Admitted cases | 20 | 49 | 0 |
| Attempted grades | 13 | 49 | 0 |
| Exact / attempted | 12/13 (92.31%) | 48/49 (97.96%) | N/M |
| Exact / scored | 12/12 | 48/48 | N/M |
| Uncertain receipts | 1 | 1 | 0 (not run) |
| Grade p50/p95 (ms) | N/M | 3575/6800 | N/M |
| Grade input/output/reasoning tokens | N/M | 221011/11015/2499 | N/M |
| Guard reservations | 267 | 292 | 0 |

Historical retained extraction input/output tokens: Attempt 3 1,143,305/111,295; Round 8 pre-retry 1,179,641/108,782. Initial extraction p50/p95: 12.014/19.984 seconds and 11.845/18.265 seconds respectively. No pooled post-retry latency inferred.

## Paper coverage

| Paper | Physical pages | Reference cases | Round 8 exact/attempted | Fresh reviewed | Fresh admitted/attempted |
|---|---:|---:|---:|---:|---:|
| Putrajaya | 47 | 75 | 0/0 | 0 | 0/0 |
| MRSM | 70 | 145 | 25/25 | 0 | 0/0 |
| Pahang | 39 | 49 | 13/13 | 0 | 0/0 |
| Selangor | 41 | 46 | 0/0 | 0 | 0/0 |
| Johor | 40 | 153 | 10/11 | 0 | 0/0 |

All 468 unique case IDs are accounted for in [final-case-matrix.json](final-case-matrix.json), pending fresh extraction, independent source and scope review. Historical admission dispositions are informational only. No historical digest has been promoted. No new semantic mismatch, grade uncertainty, or scope admission was observed. No live correct/partial/wrong, parent/child, prerequisite/dependent, rejection, mandatory wording, equivalent mathematics, multi-page alternative or visual accuracy statistics exist for this run. Prior Round 8 correct/partial/wrong outcomes were 18/19, 12/12, 18/18; explicit child awards had no live coverage.

## Remaining work and verdict

The existing Round 8 harness and profile preparation script bind to historical Round 8 paths, campaign identity and build pin. They cannot be launched unchanged for this new directory. A fresh isolated runtime, route-bound guard, and campaign harness were not established. The whole-paper corpus has previously unreviewed/excluded material; no fresh scope admission is available. No provider outage or exhausted quota is claimed. Live extraction, retry, independent source review, and live grading remain unperformed. No ongoing process is running.

**NO-GO** for claiming live readiness on this build. The offline evidence supports the P0 repair, but live extraction quality, maximum/rubric conflicts, response reliability and adaptive visual payload fidelity remain unmeasured. External gates remain native GPU viewer verification and authentic paired Mathematics, Biology and rotated exam datasets. No source changes were made during this run.
