# Round 9 — current HEAD preflight and release gate

**NO-GO — live validation not completed.** This is a fresh preflight, not a live benchmark. HEAD `c50bd7fdae4aa7dd673a9be851b0b315d86cc8bd` contains adaptive visual grading but lacks the requested split receipt diagnostics. Build exit 0; four targeted offline test files, 104 tests passed. No production source or prompts changed; historical directories were read only. No credential output or provider requests. No active profile clone or live guard activation was performed.

## Build pin

- Node 26.13.0; fresh `npm run build` exit 0 (`build.log`).
- SHA-256 of sorted output-file hash manifest: `deda99afac175842b4b6dee69a2bacbb11b18f8be96964f98febce15288a1dd3` (`build-files.sha256`).
- Bundled default prompt resources and main entry SHA-256 (runtime profile overrides not verified):

```text
c595d00ad869527101965f34d4562246430410dea2a847c50cf9f22632e77ce8  resources/agents/vision.md
4fd441b82498d2e04b27f159c13947b6684086ebdde60cf7fbf7e45f0fcab8b3  resources/agents/grader.md
4bf55b8d41c34369587b22a400e41521d05011496948257003f112c214f31c0a  resources/agents/formatter.md
7b426d52b1e07b6369f861dda55ebbcc6d9c0bed86449a17a0b153df59cd9260  out/main/index.mjs
```

- `qa-budget-before.sha256` verified against unchanged guard. Source lines 176–185 retain sticky transport and specified HTTP status handling. `guard-plan.json` records nominal cap 3000 and +24h deadline only; it is deliberately NOT a runnable guard because active route binding was not validated. No receipts, no replay, no provider-cap test.
- Existing documentation changes were preserved; no tracked source/resource changes relative to HEAD.

## Blocking version discrepancy

`src/app/main/grading/grader.ts:20,117–118` allowlists and emits `total_award` for both total value format and item sum disagreement. Neither `total_award_format` nor `total_award_sum_mismatch` exists in the tracked source. The requested split cannot be tested on this pin. The two named scheme repairs are not verified on this build either. Do not infer their status from successful compilation. No silent source changes were made to force the expected result.

## Campaign comparison

Historical figures are from Round 8 `report.md`, `final-results.json`, and `docs/round8-live-validation.md`; Attempt 3 values reflect cumulative accounting. N/M = not measured on Round 9; zero means no work performed, not a pass. Extraction commitment and semantic fidelity are distinct.

| Metric | Attempt 3 | Round 8 final | Round 9 |
|---|---:|---:|---:|
| Planned physical pages | 237 | 237 | 237 |
| Pages committed | 229 | 237 | 0 (not run) |
| Failed pages | 8 | 0 | N/M |
| Locally blank pages | 1 | 1 | N/M |
| Unwanted Paper 1 roots | 120 | 0 | N/M |
| Assembled units | N/M | 179 | N/M |
| Maximum conflicts | N/M | 14 | N/M |
| Incomplete rubrics | N/M | 4 | N/M |
| Exact source-reviewed candidate units | N/M | 25/89 | 0 (not run) |
| Reference cases | 468 | 468 | 468 inventory only |
| Admitted cases | 20 | 49 | 0 |
| Attempted grades | 13 | 49 | 0 |
| Exact / attempted | 12/13 (92.31%) | 48/49 (97.96%) | N/M |
| Exact / scored | 12/12 | 48/48 | N/M |
| Uncertain receipts | 1 | 1 | 0 (not run) |
| Grade p50/p95 ms | N/M | 3575/6800 | N/M |
| Grade input/output/reasoning tokens | N/M | 221011/11015/2499 | N/M |
| Guard reservations | 267 | 292 | 0 |

Attempt 3 retained extraction input/output tokens 1,143,305/111,295. Round 8 pre-retry retained extraction tokens 1,179,641/108,782; retry excluded from that historical subtotal. Round 9 no usage incurred. Round 8 initial extraction p50/p95 11.845/18.265 seconds; Attempt 3 12.014/19.984 seconds. No pooled post-retry latency inferred.

## Paper accounting

| Paper | Pages planned | Round 8 exact / attempted | Round 9 source reviewed | Round 9 admitted / attempted | Round 9 reference inventory |
|---|---:|---:|---:|---:|---:|
| putrajaya | 47 | 0/0 | 0 | 0/0 | 75 |
| mrsm | 70 | 25/25 | 0 | 0/0 | 145 |
| pahang | 39 | 13/13 | 0 | 0/0 | 49 |
| selangor | 41 | 0/0 | 0 | 0/0 | 46 |
| johor | 40 | 10/11 | 0 | 0/0 | 153 |

Every reference ID is accounted for in [final-case-matrix.json](final-case-matrix.json). No Round 8 source digest, safety admission, or grade is promoted. All rows are pending fresh extraction and independent source/scope review. Historical disposition is informational only, not a present finding. No source-fidelity claims have been made. Unscreened procedural or ambiguous material is not admitted for live grading. No new mismatch or uncertainty was observed because no grading occurred.

## Named cases and rubric patterns

- Putrajaya 9(b), target 15 marks: unresolved in Round 8; Round 9 not tested.
- Pahang 9(b), target 10 marks: unresolved in Round 8; Round 9 not tested.
- Johor 11(c):138: historical uncertain `total_award`, not replayed. Current source lacks the requested split; no Round 9 result.
- Correct/partial/wrong, parent/child award, prerequisite/dependent marks, reject rules, mandatory wording, equivalent mathematics, multi-page alternatives, and figure-bearing visual payloads: no new live samples; accuracy and actual attachment fidelity N/M. Round 8 had 18/19 exact correct variants, 12/12 partial and 18/18 wrong variants; zero explicit child award cases.

## Release verdict

**NO-GO.** Internal gate: missing diagnostic split in the tested pin; unresolved or unverified scheme assembly and live semantic/visual grading coverage. Build and targeted offline tests passed but do not demonstrate live provider correctness. External acceptance gates: native GPU viewer verification and authentic paired Mathematics/Biology/rotated exam data remain unverified. All 468 reference cases are unadmitted for this run, not failed grades. No credentials were printed. No past campaign stop, ledger, report, or production file was edited by this work.
