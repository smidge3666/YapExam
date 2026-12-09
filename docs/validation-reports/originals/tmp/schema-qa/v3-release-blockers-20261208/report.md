# v3 targeted release blocker closure — 2026-12-08

**Offline assignment complete; release verdict NO-GO.** No external inference, credential/active-profile inspection, receipt replay, or stop reset. Tests used disposable profiles and a loopback-only network namespace. This is additive evidence; the previous report and campaign files were not modified.

## Extraction

Attempt 3 retained failures: MRSM s:18 continuation identity (object), s:19 null unit ID; Pahang q:08 boolean stimulusOnly rejection, q:09 empty reply, q:10–11 orphan sibling identities. Raw rejected model replies are absent. The prompt now makes canonical scheme identity, matching adjacent open continuation, unresolved whole-null replies, explicit-only stimulus roots, unresolved multi-page orphan handling and unrelated objective-key exclusion explicit. The only validator relaxation accepts a boolean false stimulus flag as absence; true remains restricted to an unmarked numbered root. No guessed family across multiple failed pages, no guessed continuation and no structural maximum/mark relaxation. Six new focused tests cover the six requested classes. Objective exclusion is prompt guidance plus a wire-contract test; real model adherence remains unverified. The empty q:09 reply remains a retryable model failure rather than invented content.

Existing raw page JSONs contain normalized figure box coordinates (80/80 valid across all five captured papers: Putrajaya 13, MRSM 19, Pahang 12, Selangor 16, Johor 20). See integrity.json for counts. This is coordinate presence/shape, not source pixel fidelity or actual historical transmitted bytes. No image storage change.

## Grader

MRSM 11(c):137 is the immutable uncertain E_GRADE_RESPONSE at ordinal 217. The receipt and evidence digests match baseline-grade-reconciled.json. No recoverable raw response or validation reason in historical logs. No evidence supports altering the parser. Current grader emits allowlisted structural validationCheck diagnostics without raw response, including JSON syntax and shape; the existing grading test checks safe logged shape failure and absence of rejected private content. Existing dependency, cap, scope and uncertainty/no-replay tests passed. Historical failure reason remains unconfirmed; no grader runtime change.

## Readiness and disclosure

The existing score re-anchor and passive answer-read separation were preserved. The strict restoration regression failed on the retained baseline: after identical restoration, both first reads returned stale while analysis was complete. The instrumented isolated reproduction shows all PDF/range comparisons true, no PDF mutation, departure, opening or closing, ready voice, but admissions=1. Selecting a restored question triggers passive practice:lookup; withPracticeLocator took an exclusive work admission even though the lifecycle queue already serializes source mutations. That reservation caused the voice admission guard and grading availability guard to reject concurrent passive reads. Removed only that reservation; retained lifecycle serialization, existing visit/run/hash checks and mutation guards. No persisted stale flag needs clearing; identical source identity was already restored correctly. Temporary diagnostic instrumentation was removed before final tests/build. Added deterministic held-lookup regression with real durable saved answer/grade, changed-source refusal and restored immediate equality. Final strict desktop regression preserves the first-read assertion without retry or reopen fallback: both first reads succeed; old saved answer/grade exact, changed hash stale, fresh-run isolation and restart verified.

## Viewer performance

No viewer edits: existing idempotent render cancellation, metrics dedup, cleanup and reverted cooldown were inspected. Retained comparable evidence: Q24 post-stop readiness 3274.8ms, 54 frame intervals p95 16.8ms, 21 cancellations/3 completed renders. Failed cooldown trial exceeded 8s and was reverted. Historical sustained frame p95 breaches 33ms. Twenty active and twenty matched idle cycles released all paper workers, canvases and SQLite descriptors; active main RSS 180 baseline, 218 first close, 228 final, range 217–235 MiB; matched idle 179 baseline to 148 final. This is retained RSS above control but not proof of a leak, with no observed resource teardown failure. Software-only rendering/cancellation churn remains a plausible contributor; exact worker decode/allocator and native GPU/compositor causes are unverified. No speculative change or new performance rerun because viewer runtime was untouched. Native profiling and repeated comparable target-device measurements remain required.

## Verification

- Focused Vitest: 126 passed / 5 files (focused-tests.log).
- Full npm test: 1123 passed, 1 intentional skip, 94 files passed / 1 skipped (npm-test.log).
- Typecheck, production build, git diff --check: exit 0 (gates.tsv, corresponding logs, build-identities.sha256).
- Replacement: 13/13 strict assertions, first read answer and grade both true, 8 loopback Vision + 1 loopback grade (final/replacement.log, final/requests.json). Retained failing baseline and diagnostic/run.log.
- Disclosure: 4/4 assertions, replacement anchor/unchanged host survives 800ms and Escape closes (disclosure.log).
- Readiness: all 3 overlapping get/review pairs succeed, idle review admitted, 4 local Vision and zero grader requests (readiness-v3/run.log). First scratch replay of the old fixture used retired wire fields, timed out before the target check; preserved in readiness/run.log. Migrated only fixture envelopes, not assertions.
- Extraction/pairing projection: 8/8, zero dispatch, persisted source/restart/refusal checks (pairing/run.log, pairing/results.json).
- Headless CDP is not native OS input/GPU certification.
- Verified 257 baseline extraction file hashes, 212 archived build files, 13 original source paths, 267 transport reservations, 13 grade receipts, both ledger/stop/checkpoint pins, 468 case IDs/outcomes. See integrity.json and stop-before.sha256. No baseline score changes.

## Exact cumulative changes for this assignment (relative to the pre-assignment snapshots)

| File | Added | Removed |
|---|---:|---:|
| master-spec.md | 3 | 1 |
| resources/agents/vision.md | 6 | 0 |
| src/app/main/analysis/page-validation.ts | 1 | 1 |
| src/app/main/analysis/prompt-validator-contract.test.ts | 52 | 0 |
| src/app/main/analysis/marks.test.ts | 10 | 0 |
| src/app/main/analysis/session-analysis.ts | 13 | 14 |
| src/app/main/grading/grading.test.ts | 32 | 0 |

Total 117 insertions, 16 deletions; seven files. Pre-existing working-tree changes are excluded from these counts. New scratch evidence is under this directory only.

## Remaining release blockers

Actual corrected live extraction completeness/source fidelity (including objective exclusion, missing/empty pages and disconnected model output), corrected live grading accuracy and historical response cause, actual historical attachment pixel fidelity, authentic Mathematics/Biology and rotated grade-bearing source breadth, live handwriting recognition, native viewer frame/flash/GPU and sustained memory acceptance, and owner-authorized provider campaign setup remain unresolved. No future live run is authorized by this report. The historical sticky stop remains active, and 76 previously screened source candidates are not dispatch authorization.
