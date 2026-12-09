# Round 8 — full live v3 validation preflight

**NO-GO — live campaign not started.** Owner authorization for a fresh campaign is recorded in the initiating request. No external model dispatch occurred. This is a preflight/blocker report, not a live accuracy report. All Round 3–7 evidence and the historical stop latch were left untouched. No application source, validator or prompt was edited. No provider profile was opened or copied.

## Build and inventory

- Git HEAD: `8d373bab7e62a1fec74e6925354b86fbe0ff347b` (dirty working tree, therefore HEAD alone is not a build identity).
- Current main fingerprint: `d8246679dbf5d1337be1fd9604cfb4e10293ba4e7212c1f237a20f9dd7e0520f`. Both entry and dynamic chunk hashed; guard and count-only mode detected in the chunk. Distinct from Round 7 corrected fingerprint `20e5a6d19da0d406b70b98c958783df88408ac9923a2c3d8036de63712e9f757`.
- Vision prompt SHA-256: `786043c9e8f2e7a61f25580885084f65b45990877eb5598432d172db2ac26043`.
- Grader prompt SHA-256: `4ae2daa19c5bfb9fe43929846a062697f6be43916d47228bd8bf05af958be9d6`.
- No source/resource file has an mtime newer than the current main entry (19:52 local); no rebuild performed. Timestamp check does not establish reproducible source-to-build equivalence.
- Offline plan wrapper exit 0: 140 question pages, 97 scheme pages, 237 total, five pairs and 468 independent reference cases (75/145/49/46/153). See `source-plan.json`, `preflight.json`, `checkpoint.json`.
- Initial shell lacked Node on PATH (exit 127); invoking the installed Node executable and the actual wrapper recovered the preflight. The direct module invocation exported functions but produced no plan.

## Attempt 3 comparison

Historical figures use the cumulative Attempt 2 + 3 extraction accounting and Attempt 3 grading reconciliation (§14.5–14.7 of `e2e-schema-validation-report.md`).

| Metric | Historical baseline | Round 8 |
|---|---:|---:|
| Planned pages | 237 | 237 |
| Committed pages | 229 | Not measured |
| Failed pages | 8 | Not measured |
| Local blank | 1 | Not measured |
| Unwanted Paper 1 roots | 120 | Not measured |
| Reference cases | 468 | 468 |
| Eligible | 20 | Not established |
| Live grades attempted | 13 | 0 |
| Exact award and maximum | 12/12 scored | N/A |
| Uncertain | 1 | N/A |
| Transport reservations | 267 (254 Vision, 13 Grader) | 0 |
| Retained extraction input/output tokens | 1,143,305 / 111,295 | N/A |
| Grading usage and billed totals | Unknown | No dispatch |

| Paper | Baseline committed/total | Baseline failed | Baseline final-response p50/p95 (s) | Baseline input/output tokens | Round 8 |
|---|---:|---:|---:|---:|---|
| Putrajaya | 45/47 | 2 | 11.161 / 15.847 | 229,921 / 20,255 | Not run |
| Mrsm | 68/70 | 2 | 10.291 / 15.175 | 341,564 / 25,175 | Not run |
| Pahang | 35/39 | 4 | 13.420 / 20.947 | 182,633 / 20,524 | Not run |
| Selangor | 41/41 | 0 | 13.192 / 20.908 | 197,100 / 21,805 | Not run |
| Johor | 40/40 | 0 | 15.849 / 20.434 | 192,087 / 23,536 | Not run |

Baseline token and latency records cover 236 final attempts; 18 earlier attempts and all 13 grade usage records are absent. No pooled percentile is inferred from per-paper percentiles.

Historical failures: Putrajaya s:06 and s:17 (malformed_output), s:13 locally blank; MRSM s:18–19 (malformed_output); Pahang q:08–11 (three malformed_output, one empty_model_result). All remain untested in Round 8. Baseline Putrajaya and Pahang 9(b) disconnected chains were incomplete with maximum conflict. No new figure-coordinate, stimulus, section, mark dependency, alternative, reject or equivalent-expression outcome. MRSM 11(c):137 historical receipt E_GRADE_RESPONSE, no award/max and exact validationCheck not retained. No replay and no new diagnosis. No new grading mismatches can be classified.

## Preflight blockers

- `scripts/paper-corpus-round3.mjs:12,519,529,534` binds the current live runner and its config/budget to the old Round 3 evidence root. It cannot use the requested Round 8 directory unchanged.
- `scripts/paper-corpus-round3.mjs:538–541` and `src/app/main/qa-budget.ts:39–42` require a finite approved dispatch cap and deadline for the instrumented receipt gate. No cap/deadline was silently invented, and the receipt gate was not disabled.
- `scripts/paper-corpus-round3.mjs:966–967` immediately stops on a blocked/uncertain dispatch and enforces the three-review limit. The required continue-without-replay and five consecutive transport/auth failure policy is not established in the existing runner. Do not reuse the stopped historical receipt ledger.
- Fresh extraction would require a fresh isolated provider-backed workspace and new run/evidence-bound independent source review and safe grade admission before grading. Historical exact-digest safety decisions cannot automatically authorize a new extraction; previously excluded cases stay excluded unless safely reviewed. No profile/credential read or copy was attempted, and provider access, quota, authentication and fresh import were not verified.

The live benchmark cannot be claimed complete with these incompatible runner controls. A separate, tested campaign harness with durable receipts, safe case admission, and compatible stopping policy is required before dispatch; the existing app and historical evidence remain unchanged. No claim of provider failure or quota exhaustion.

## Release verdict

**NO-GO (validation incomplete).** Live extraction/grade accuracy, figure linkage and geometry, uncertain-response diagnostics and rubric edge cases remain unverified on the new build. Native GPU viewer timing/compositor tests and authentic paired Mathematics/Biology/rotated page datasets remain separate outstanding acceptance gaps. The previous offline passes and corrected projections are historical evidence, not fresh live validation.


## Round 8 continuation — offline policy implementation and exact transport blocker

**NO-GO — 0 live dispatches.** The owner's follow-up authorizes campaign-local harness development and live execution within safe reviewed scope. The local policy component is implemented; it has no network adapter and is not a complete live harness. The exact production entry/chunk and prompt hashes above were reverified after implementation. No app code, prompt, validator, build, historical campaign file, or active profile was modified. The fresh provider-backed profile has not been created because the live transport admission is blocked before profile use.

| Offline behavior | Result |
|---|---|
| Durable admission before adapter invocation, create-only ordered events, fsync checkpoints | PASS |
| Eight uncertain grade outcomes followed by successful outcomes; same receipt identity never replayed | PASS |
| External quota, billing, cap or rate limit; preserve outcome and stop immediately | PASS |
| Five consecutive auth/transport failures across papers; confirmed response resets streak | PASS |
| Local blank does not create a transport receipt or reset failure streak | PASS |
| Unknown send result and crash after admission fail closed; no replay | PASS |
| Checkpoint recovery and plan binding; refuse changed plan or unreviewed grades | PASS |
| Allowlisted grade validationCheck only; unknown diagnostic recorded null | PASS |
| Projection over 1,001 synthetic uncertain sends with no count ceiling | PASS |

`campaign-policy.mjs` and `campaign-policy.test.mjs`: 9/9 tests passed (`policy-tests.log`). These are synthetic transport observations, not actual application/provider dispatches. The module requires a trusted adapter that reports one actual ordered transport send/outcome per operation; an application-level page or grading IPC result alone is insufficient to satisfy that contract. It has not been connected to actual app IPC. Test `src/app/main/qa-budget.test.ts` focused on the sticky provider/transport stop: 1 passed, 13 intentionally unselected (`production-guard-test.log`).

### Exact incompatibility in the unchanged production transport

`src/app/main/qa-budget.ts:39–42` requires a finite dispatch cap and deadline. `qaBudgetFetch` at lines 159–184 is the actual send hook: the configured guard reserves the request and immediately creates a sticky stop on a transport exception, 401, 402, 403, 404, 429, 5xx or redirect. This is below the runner and cannot be replaced merely by changing its outer policy. The focused existing test verifies sticky stop after a transport failure or rate limit. Omitting the opt-in guard selects ordinary application dispatch but loses the at-send ledger and hard-stop behavior; extraction can retry internally (`page-task.ts:355–357,418`) and the grader caller can collapse transport failures into a response fault (`formatter-caller.ts:191–194`). A settled row cannot reliably establish five consecutive actual sends or a first hard provider limit. The campaign did not disable or bypass that guard, intercept provider credentials, or alter production behavior. An app-supported transport observation/admission seam compatible with the new policy is required to proceed with exact semantics, or the requirements would need to allow a different benchmark transport. No actual provider cap, authentication problem or quota exhaustion was observed.

### Remaining coverage (explicit inventory)

`remaining-coverage.json` is a metadata-only inventory of all 237 page keys and all 468 normalized reference case identities. It binds baseline page status/producer and safe error codes, and preserves the source reference status without including reference answer text. Reference classification: 443 potential exact candidates pending fresh source/run/evidence-bound admission, 8 source-blocked, 7 non-executable references, 10 reference review required. These are original reference statuses, not fresh live eligibility; no historical safety decision is silently promoted to a fresh admission. No whole-paper or grading case is claimed newly reviewed or eligible.

| Paper | Reference cases | Baseline eligible | Baseline attempted | Baseline exact | Baseline uncertain | Round 8 pages still unprocessed | Round 8 cases still unassessed |
|---|---:|---:|---:|---:|---:|---:|---:|
| Putrajaya | 75 | 0 | 0 | 0 | 0 | 47 | 75 |
| MRSM | 145 | 15 | 13 | 12 | 1 | 70 | 145 |
| Pahang | 49 | 5 | 0 | 0 | 0 | 39 | 49 |
| Selangor | 46 | 0 | 0 | 0 | 0 | 41 | 46 |
| Johor | 153 | 0 | 0 | 0 | 0 | 40 | 153 |
| **Total** | **468** | **20** | **13** | **12** | **1** | **237** | **468** |

Actual pooled baseline final-response latency newly computed from all 236 retained Vision page latencies using nearest rank: p50 12.014s, p95 19.984s. These reproduce the per-paper latency values above; retry and grader latencies/usage not available in this calculation. Baseline 12/12 committed numeric scores matched award/max (12/13 attempted, 92.31% if uncertain included in attempted denominator, 12/468 corpus coverage). Round 8 accuracy/latency/token usage are N/A. The eight previously failed pages, local blank, 120 objective roots, two disconnected scheme chains, figure linkage, and all rubric-pattern checks remain unmeasured on this build. Historical MRSM 11(c):137 remains uncertain with no retained validationCheck; no retry or replay occurred. No new extraction, pairing, grading or validator mismatches observed because no live operation ran.

The current release verdict remains **NO-GO**. The policy tests do not close the app transport blocker, fresh source/figure fidelity, safe eligibility and actual live semantic grading, native GPU viewer measurements, or authentic Mathematics/Biology/rotated-page dataset gaps. The current round has zero external usage, and historical artifacts remain intact. `offline-policy-results.json` records hashes, and the top-level checkpoint records the blocked status.


## Final post-retry admitted-scope result

See `docs/round8-live-validation.md` for the additive final report. All 237 pages committed; MRSM retry 3 extra Vision requests, 68 original committed page records unchanged. All 49 admitted cases attempted: 48 exact numeric grades, 1 uncertain (Johor 11(c):138; total_award); no replay, subsequent five cases attempted. 419 reference cases not admitted. Total 292 reservations (243 Vision, 49 Grader); no sticky stop. Final case matrix and aggregate metadata: `final-case-matrix.json`, `final-results.json`. NO-GO for release pending semantic coverage and remaining defects.
