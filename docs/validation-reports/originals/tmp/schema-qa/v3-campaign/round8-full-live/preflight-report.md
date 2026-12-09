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
