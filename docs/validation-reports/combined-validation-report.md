# YapExam — consolidated validation reports

This document combines existing reports and audits without altering historical findings. The most recent Round 9 v2 report documents incomplete live validation; earlier live metrics and offline results are historical evidence.

## Report index

1. [docs/marking-scheme-redesign-validation.md](#report-1)
2. [docs/round8-live-validation.md](#report-2)
3. [e2e-schema-validation-report.md](#report-3)
4. [tmp/schema-qa/closure/report-before.md](#report-4)
5. [tmp/schema-qa/closure/retained-audit.md](#report-5)
6. [tmp/schema-qa/continuation/reference-audit.md](#report-6)
7. [tmp/schema-qa/continuation/report-initial.md](#report-7)
8. [tmp/schema-qa/continuation/source-audit.md](#report-8)
9. [tmp/schema-qa/v3-campaign/continuation/performance/report.md](#report-9)
10. [tmp/schema-qa/v3-campaign/continuation/practice/report.md](#report-10)
11. [tmp/schema-qa/v3-campaign/continuation/unmatched/report.md](#report-11)
12. [tmp/schema-qa/v3-campaign/contract-audit.md](#report-12)
13. [tmp/schema-qa/v3-campaign/inventory-audit.md](#report-13)
14. [tmp/schema-qa/v3-campaign/round3/budget-audit/transport-audit.md](#report-14)
15. [tmp/schema-qa/v3-campaign/round3/coverage/report.md](#report-15)
16. [tmp/schema-qa/v3-campaign/round3/performance/evidence-reconciliation.md](#report-16)
17. [tmp/schema-qa/v3-campaign/round3/performance/report.md](#report-17)
18. [tmp/schema-qa/v3-campaign/round4/replacement/report.md](#report-18)
19. [tmp/schema-qa/v3-campaign/round7/projection/report.md](#report-19)
20. [tmp/schema-qa/v3-campaign/round8-full-live/extraction-results.md](#report-20)
21. [tmp/schema-qa/v3-campaign/round8-full-live/preflight-report.md](#report-21)
22. [tmp/schema-qa/v3-campaign/round8-full-live/report.md](#report-22)
23. [tmp/schema-qa/v3-campaign/round9-full-live/report.md](#report-23)
24. [tmp/schema-qa/v3-campaign/round9-full-live-v2/report.md](#report-24)
25. [tmp/schema-qa/v3-release-blockers-20261208/report.md](#report-25)

---

## Report 1

Original path: `docs/marking-scheme-redesign-validation.md`

# Marking-scheme redesign — offline implementation and acceptance record

**2026-12-08 | Spec v6.1 | Milestones A–F | OFFLINE REVIEW READY**

The approved [redesign plan](marking-scheme-redesign-plan.md) is implemented. All six primary desktop acceptance scripts have passing offline runs, and the final integrated test, typecheck and build gates passed. This is not a live-model accuracy or release-readiness sign-off. Retain the historical QA report's NO-GO until the owner reviews the offline assessment and separately authorizes and reviews live comparison.

## Implementation

| Milestone | Status | Delivered |
|---|---|---|
| A — Contracts | PASS | Master spec v6.1 amended before runtime edits; fresh workspace marker 3 and default `yapexam-v3`. Old or unversioned nonempty profiles rejected before store writes; no migration or deletion. Changed analysis/grade/manual durable families use version 2; independent Practice database version 4. |
| B — Vision / stitching / maxima | PASS | Separate minimal scheme wire envelope, exact Markdown text, source fragment indexes and independent parent totals. Question extraction and diagram links retained. Ordered, bounded stitching never joins unknown gaps. Standalone mark resolver handles explicit source disagreement, required child sums, root-total disagreement and local manual confirmation. |
| C — Grader | PASS | Contract 3 flat request/response, whole mark validation, exact total and child/unit caps, unique IDs, empty and unknown non-null scope rejected, explicit `needs_review`, explicit retry. Only the clean literal dependency is independently checked using a simple occurrence count. No method parser, rule arrays, evidence/quote matching or deduction parser. Retired rubric-options, rubric-capacity, rubric-selection and labelled-count modules. |
| D — Repair / Practice | PASS | Markdown repair/read/preview/apply/restore, revision and source guards, explicit maximum conflict confirmation. Practice captures independent Markdown, mark resolution, assets and policy digest; shared grade validator; no source-answer mutation. |
| E — Integration | PASS | Safe React Markdown display, English/Malay review and maximum labels, grade reasons, preserved Clear grade tombstone and feedback identities; role/schema prompts, runtime and offline fixture contracts updated. Benchmark metrics no longer rely on retired rubric structures. |
| F — Offline assessment | PASS (bounded) | Final unit/type/build gates and all named desktop acceptance scripts passed; nine supplemental manual departure scenarios passed. Native OS keyboard and live transcription/semantic accuracy remain unverified. |

The stitched rubric uses the six-field MaximumResolution object. The separate existing host/UI marks projection retains derived child allocations and shared-mark display metadata. The page/manual wire still uses nullable schemeMaxMarks; no duplicate stitched top-level scheme maximum. Source fragments remain in the page documents even when a projection is incomplete or a manual override is active. Old workspace files were not converted. Existing unrelated dirty changes and separately approved concurrent work were preserved.

## Integrated gates

All execution that could dispatch a provider was isolated inside a Linux network namespace with only loopback enabled; only synthetic local HTTP/SSE or mocked transports were used. No live calls, paid requests, model-default changes or credential changes were made.

| Command | Result |
|---|---|
| npm test | PASS — 89 files passed, 1 skipped; 1,022 tests passed, 1 skipped (1,023 total). |
| npm run typecheck | PASS — Node and renderer TypeScript checks, exit 0. |
| npm run build | PASS — main, preload and renderer production bundles, exit 0. |
| npm test -- scripts/benchmark-metrics.test.mjs | PASS — 7/7 (also counted in the full suite). |
| git diff --check | PASS — no whitespace diagnostics. |

The single skip is the explicit opt-in historical Pi Durable storage migration rehearsal (`YAPEXAM_MIGRATION_MODE` unset), not a skipped grading assertion. No old-workspace migration is authorized. The integrated tests include the production validators, persisted grade revision and clear-generation handling, actual grading SIGKILL boundaries, diagram linkage, Practice persistence and safe Markdown rendering.

The first in-progress aggregate run (931 passed, 77 failed, 1 skipped) preceded completion of fixture migrations; the final integrated pass supersedes it. A direct Node test-runner invocation of the Vitest benchmark suite failed at runner setup; the correct Vitest invocation passed all seven tests.

## Desktop acceptance (built Electron, offline)

The machine has no standalone Xvfb. Chromium Ozone headless works without disabling the Electron sandbox or touching the active desktop. The test harness now has an opt-in `YAPEXAM_TEST_HEADLESS=1` launch path with a 1920×1080 screen override. Phase 5 uses CDP key events only in this opt-in path; its default native xdotool path is unchanged. Headless acceptance therefore verifies actual renderer/IPC/SQLite/mocked-provider behavior and pointer hit testing, not OS-level physical keyboard input or native display integration. Earlier successful runs used an equivalent temporary headless spawn shim. Desktop runs span the integrated build and the final small resolver/test hardening; the final unit, typecheck and build gates cover the final runtime source.

| Script | Result | Key evidence |
|---|---|---|
| manual-scheme-repair.mjs | PASS — 29/29 | Cross-page ordered regions, edit valid Markdown, old score invalidated, explicit regrade, Restore, cancel/failure safety, independent sibling and answer, exact 6 repair / 4 grading / 3 page requests, 1 discovery; no extra routes or renderer exceptions. |
| manual-scheme-repair.mjs --departure | PASS — 10/10 | Nine Close/Switch/Delete × read/open/render cancellation cases plus isolated profile cleanup. |
| practice-offline.mjs | PASS — 21/21 | Independent saved question/crop, reveal/hide, dedup, schema identity, archive/delete/restart, no grading admissions. |
| practice-grade-offline.mjs | PASS — 9/9 | Saved original zero grade; independent correct Practice grade, idempotent attempt, Normalize, schema change and in-flight stale response guards; unchanged source grade/answer. |
| phase5-offline.mjs | PASS — 40/40 | Stop/Continue, seven expected mock grader calls, score and answer disclosures, EN/MS keyboard review in CDP mode, pointer geometry, logging/privacy and cleanup. |
| handwriting-offline.mjs | PASS — 26/26 | Pen/pressure/undo, no requests on pen lift, exact-revision scan/grade, cancel and uncertain scan, confirmation and Clear grade preserving saved transcription/unsaved ink. |
| retry-first-offline.mjs | PASS — 5/5 | 3 failed / 4 committed partial run, separate Retry and Analyze all again, Stop, only failed targets with exact neighbor context and unchanged prior commits, fresh confirmed analysis. |

Corrections made during acceptance:
- Manual repair assertion now expects valid edited Markdown to invalidate the old grade without an obsolete rubric-compiler error. Test readiness waits for actual page geometry. First departure attempt timed out reopening a menu; resized headless rerun passed all nine scenarios.
- Retry-first mock was incorrectly trying to JSON-decode the delimited schema context block; 15 synthetic HTTP 500s prevented the expected terminal state. It now parses page metadata separately, preserving its original target/count/neighbor assertions.
- Initial Phase 5 headless run failed at native xdotool with no display. An explicit CDP keyboard option addressed that environment blocker, then a 1×1 reported screen / 940×600 viewport left the saved-answer button under Clear grade. A headless-only 1920×1080 screen override passed the unchanged pointer assertion and all 40 checks. No production layout fix was made based on that artificial screen configuration.

Evidence logs (local scratch, not guaranteed Git-tracked):
- `/tmp/yap-v3-final-assessment-{test,typecheck,build}.log`, `/tmp/yap-v3-final-assessment-metrics-vitest.log`
- `/tmp/yap-v3-desktop-manual-worker3-attempt2.log`, `/tmp/yap-v3-desktop-manual-worker3-departure-screen.log`
- `/tmp/yap-v3-desktop-practice-offline.log`, `/tmp/yap-v3-desktop-practice-grade.log`, `/tmp/yap-v3-desktop-handwriting-offline.log`
- `tmp/schema-qa/headless/phase5-worker5-screen.log`, `phase5-worker5-geometry.log` in the same directory
- `/tmp/yap-retry-worker1-fixed.log`, `/tmp/yap-retry-worker1-diagnostic.log`

Reproduce primary gates with Node v26.13.0 installed, from the repo. Use the installed local dependencies (no downloads):
```sh
export PATH="$HOME/.nvm/versions/node/v26.13.0/bin:$PATH"
unshare -Urn bash -ec 'ip link set lo up; npm test; npm run typecheck; npm run build'
unshare -Urn bash -ec 'ip link set lo up; exec unshare -U --map-user=1000 --map-group=1000 env -u DISPLAY -u WAYLAND_DISPLAY YAPEXAM_TEST_HEADLESS=1 node scripts/phase5-offline.mjs'
```
Replace the last script with the corresponding offline gate. UID/GID mapping is specific to this workstation; adapt to the local user. Do not run the live corpus harness without authorization.

## Source-backed guardrail assessment

| Case | Offline outcome |
|---|---|
| Johor Q2(d), literal and equivalent maths; final-only | Production validator accepts mocked 2/2 literal and equivalent replies, accepts 0/2 final-only, rejects M1=0/M2=1 with the clean printed dependency. All four combinations and ambiguous/missing ID skips covered. |
| Any 2 of 4 | 1,1,0,0 passes with total 2; four positive awards are rejected whether total reports 2 or 4. |
| MRSM Q3(a) / missing scope maximum; Selangor Q4(b/d) | Required-child sum recovers 4; unscoped question fallback resolves 1; conflicting printed 1 vs 2 yields null conflict. Additional question-side disagreement, oversized stitching and removed-leaf aggregate tests pass. Fixtures exercise these rules; not a new extraction of those papers. |
| MRSM Q3(b) / unknown answer / blank | Mocked anchorless polymer answer 2/2 accepted, unknown answer 0 accepted, blank admission refused. |
| Johor root footer | Source-backed allocation witness 1+1+1+2 versus 4 localizes conflict to aggregate, retains leaf maxima. |
| Multi-method continuations, bilingual text, REJECT and mandatory wording | Verbatim preservation tested with bounded Markdown fixtures and ordered page stitching; Grader prompt delegates semantic selection/rejection/method interpretation. No claim that mock scores establish correct nucleus/reject or method semantics. |

Historical source audit remains the reference: 14/237 physical paired pages were live-processed, 20 retained assembled units; 223 pages remain outside that live sample. The plan's fidelity targets (29/29 marking slots, 10/10 conditions, 60/60 alternatives, 21/21 bilingual slots, 9/9 emphasis, nucleus 1/1 and 20/20 printed question maxima) are targets for a separately authorized real-model comparison, not new measured extraction denominators. The tests exercise representative source-backed witnesses and host invariants, not complete new gold transcriptions for all 20 retained units. Actual semantic marks, source omission, malformed model-output rate, latency and costs remain unmeasured with the new prompts. Narrow literal dependency checking intentionally cannot enforce ambiguous or unsupported rules. No separate REJECT parser, word-count deduction parser or exact evidence matching is reintroduced.

## Review decision

**Offline implementation and bounded acceptance: PASS; Milestone F ready for owner review.** Release verdict remains **NO-GO** pending separately approved live comparison and remaining whole-product acceptance. Native X keyboard behavior, GPU/display performance, full-corpus fidelity and real provider behavior are not certified by these tests. No live request was dispatched. Do not change the model defaults or start the live comparison before explicit owner authorization.


---

## Report 2

Original path: `docs/round8-live-validation.md`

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


---

## Report 3

Original path: `e2e-schema-validation-report.md`

# YapExam — simplified schema pre-release QA and debugging report

**Current assessment (v3, spec 6.1, 2026-12-08): NO-GO; offline validation substantially advanced, live semantic validation BLOCKED.** Sections 11–12 are the current campaign's authoritative results; §12 adds continuation evidence. Sections 1–10 retain the historical v2 evidence and must not be interpreted as results for the redesigned Markdown contract.

**Date:** 2026-12-08 (Malaysia). **Baseline:** `8d373ba` plus the owner's existing dirty schema/UI integration. **Verdict: NO-GO.** This report consolidates the initial campaign, continuation, and final QA closure (see §10, which supersedes earlier scope-limited results); the first-pass report is retained as `tmp/schema-qa/continuation/report-initial.md`. Application and tracked test code were left unchanged; all new diagnostic test variants are under `tmp/schema-qa/continuation/` and `tmp/schema-qa/closure/`. The first pass exercised headless tests, the complete corpus viewer and live source-backed samples from all five complete pairs; the continuation completes independent offline and source-audit work with zero additional live calls. Full-paper live extraction and grading remain **BLOCKED** by the three-uncertain-grade guard. Three live grading responses were rejected, two grades refused before dispatch, and no invalid mark was committed in the sampled cases. Five explicitly named E2E subjects retain the original paid-call evidence. Existing routes and user settings were not changed.

## 1. Dataset and source selection — PASS inventory / PARTIAL requested coverage

Persistent manifest: [`test-manifest.json`](test-manifest.json). 13 PDFs, 12 unique SHA-256 hashes, 352 physical pages (301 deduplicated), 5 complete pairs (10 PDFs, 237 physical pages), 3 unmatched files (2 unique). Seven image-only files, no nonzero PDF rotation metadata (0/352), one damaged but readable PDF. Poppler sample rendering 24/24; additional 12 targeted source renders passed. Languages: Malay/English on sampled source pages. No complete Mathematics or Biology pair or authentically rotated grade-bearing source; synthetic rotation fixture now tested separately. Do not count absent coverage as passing.

| Golden pair | Q / scheme physical pages | Live sample (physical pages) | Coverage |
|---|---:|---|---|
| Putrajaya Chemistry | 28 / 19 | q2; s1 | Shared diagram, simple terms, correct/incorrect |
| MRSM Chemistry | 42 / 28 | q6–7; s6 | Roman children, shared polymer diagram, alternatives |
| Pahang Chemistry | 24 / 15 | q1–2; s2 | Scanned bilingual graph, watermark, semantic/partial credit |
| Selangor Set 2 Chemistry | 23 / 18 | q7; s5–7 | Multiple worked solutions across pages, conflicting maxima |
| Johor Physics | 23 / 17 | q5; s3 | Explicit bold/required terms, conditional calculation marks |

Unmatched: both `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES*.pdf` copies are byte-identical; no scheme. `TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf` is a scheme without the question. Putrajaya question p14 has corrupt compressed streams, renders legibly; scheme p13 is visually blank. These are source issues.

## 2. Results matrix

| Area | Status | Fresh evidence and limits |
|---|---|---|
| Schema validation / headless | PASS | 1,028/1,029 tests passed, zero failed, one skipped (opt-in historical Pi migration rehearsal); 88 files passed, one skipped. Parser 32/32, service 16/16, bundled files 10/10, workspace version 10/10, rubric options 4/4, grading 60/60, manual scheme 9/9, Practice store 14/14, capture 6/6, retry-reopen 26/26, staleness 8/8, lifecycle 19/19. |
| Typecheck + production build | PASS | Both exit 0 on the initial campaign; unchanged build reused on continuation. |
| Actual import / persistence | PASS | 5/5 pairs, 10/10 source/destination hashes; picker-token replay refused, 2/2 unique unmatched imports refused, 5/5 pairs persisted across restart. |
| Corpus viewer | PASS (paint criterion) | 8/8 sessions, 352/352 canvases including 237/237 paired pages; zero recorded paint failures. Worst observed wait 835 ms; overlay opening preserved geometry. Canvas presence is not pixel-level fidelity or memory verification. |
| Extended viewer / performance | PASS (bounded viewer) | Continuation passes corrected agent-count assertion, 8 live canvases / 8,071,917 pixels (limits 8 / 32m), 0 stale paints, loading feedback, 0 unexpected network attempts. 4/4 actual synthetic rotation orientations with correct quadrant pixels. See long-viewer stress separately. |
| Motion / overlays | PASS | Three grouped assertions: startup/settings animation, 50%/10% timing/persistence, 75% zoom, overlay geometry/scroll, reduced motion, zero network attempts. |
| General desktop smoke | PASS | 147/147: core 10, providers 19, voice 27, settings 28, editors 27, UX 36. |
| Drawing/handwriting | PASS (offline fixtures) | Prior 25/25, plus 12/12 new multi-page ink persistence, selective erase/undo, zoom/scroll, cancel departure, discard isolation, exact committed text/grade across process restart. Live handwritten recognition/diagram grades BLOCKED by guard. |
| Practice | PARTIAL (real-paper display defect) | Prior 21/21 workflow and 9/9 grade/Normalize checks. MRSM Q3(b) real-paper fixture, 15/15 scripted assertions plus failed visual maximum check (15/16 overall): original 0/2 vs independent Practice 2/2, crop and shared context, idempotency, restart, reanalysis, deletion isolation. Deterministic loopback Vision/Grader, not live accuracy. |
| Failure recovery | PASS (bounded) | Prior 44/44 voice/Formatter, 5/5 retry, 14/14 connected provider. New 10/10 actual crash recovery assertions, 7/7 failure logging/export, 9/9 repair departures, 4/4 raster departure cuts. 92/92 substitute raster pages settled, 68 loopback calls + 24 local blanks; exact historical missing fixtures remain BLOCKED. |
| Rebrand / workspace | PASS | 39/39; older workspace preserved/refused. Disconnected plan 31/31 logged PASS assertions. |
| Manual scheme repair desktop | PASS (current test setup) | 28/28 grouped assertions and 9/9 departure scenarios (10/10 grouped including cleanup). Original test had impossible scroll threshold at 75% and later toast-hit obstruction; new 200% zoom for multi-page fixture and dismissal of prior toast resolves, app unchanged. |
| Extended grading desktop | PASS | 40/40 grouped assertions using scoped Settings selector; 6/6 explicit regrade assertions: revised answer invalidates prior score only, Continue gives 0/1, sibling unchanged, restart preserves grade. |
| UI bug regression suite | PASS (updated fixture) | 25 logged PASS assertions including fresh settings/persistence, filename prefill, rename, press-drag-release, custom provider catalog isolation, typed model ID restart. Corrected obsolete empty-state copy assertion only; original script unchanged. |
| Live extraction | FAIL (sampled); full corpus BLOCKED | 14/14 selected pages eventually committed, independent 20/20 unit audit: 22/22 leaf prompts represented, 20/20 printed question marks, 18/20 printed scheme maxima, 19/20 effective maxima vs scheme (18/20 vs question), 24/29 criterion mark slots, 14/20 materially complete criterion/rule text. Full live papers 0/5; 14/237 physical pages selected, remaining 223 not processed live. |
| Live grading | FAIL | 13 attempted grading cases (11 actual calls + 2 predispatch refusals), 8 matching committed award values, only 7/13 matching both award and denominator, 3 uncertain, 2 predispatch refusals. Johor 2(a) fixture uses abbreviated radiation wording; strict source eligibility ambiguous. |
| Reverse grading | FAIL — feature absent | No renderer action, preload IPC or service operation to clear committed grades alone. Explicit regrading and revision-based invalidation pass but are different. |
| Live Practice / blank answer / full-source comparisons | BLOCKED / NOT TESTED | Real-paper mock Practice isolation passed; maximum display failed; no additional paid dispatch allowed by guard. Actual blank Send live untested; independent source audit covers all retained live output only. |

Headless: `unshare -Urn sh -c 'ip link set lo up && npm test'`; Node v26.13.0; 7.52s. Desktop: `unshare -Un --map-current-user --keep-caps` with loopback and nested Xephyr :94/:95, sandbox intact. Initial root-mapped namespace caused all Electron starts to fail before CDP; this infrastructure fault was corrected, logs preserved under `tmp/schema-qa/attempt1/`. No application behavior was inferred from that failed attempt.

### Desktop commands and exit codes

Run from repository root after setting NVM Node on PATH and starting a dedicated non-root loopback-only Xephyr display as above. All logs are `tmp/schema-qa/<name>.log`.

| Log name | Command | Exit | Interpretation |
|---|---|---:|---|
| corpus-import | `node scripts/paper-corpus-import-offline.mjs test-manifest.json` | 0 | Actual import/restart |
| corpus-viewer | `node scripts/paper-corpus-e2e.mjs` | 0 | All pages |
| pdf-viewer | `node scripts/pdf-viewer-offline.mjs --synthetic --all` | 1 | Obsolete agent count; incomplete final checks |
| paper-motion | `node scripts/paper-motion-offline.mjs` | 0 | PASS |
| smoke | `node scripts/smoke.mjs` | 0 | 147/147 |
| handwriting | `node scripts/handwriting-offline.mjs` | 0 | 25/25 |
| practice | `node scripts/practice-offline.mjs` | 0 | 21/21 |
| practice-grade | `node scripts/practice-grade-offline.mjs` | 0 | 9/9 |
| retry-first | `node scripts/retry-first-offline.mjs` | 1 | Stale schema mock; diagnosed below |
| retry-current-schema2 | `node tmp/schema-qa/retry-current-schema.mjs` | 0 | 5/5 grouped checks with corrected mock only |
| chatgpt-connected | `node scripts/chatgpt-connected-offline.mjs` | 0 | 14/14 logged PASS assertions |
| manual-scheme | `node scripts/manual-scheme-repair.mjs` | 1 | Held-edge drag timeout |
| phase5 | `node scripts/phase5-offline.mjs` | 1 | Appearance palette timeout |
| rasterizer | `node scripts/rasterizer-offline.mjs` | 1 | Missing historical source fixture; BLOCKED |
| phase4 | `node scripts/phase4-offline.mjs` | 0 | 44/44 |
| chatgpt-plan | `node scripts/chatgpt-plan-offline.mjs` | 0 | 31 logged PASS assertions |
| ui-bugs | `node scripts/ui-bugs-offline.mjs` | 1 | Stale empty-state text |
| rebrand | `node scripts/yapexam-rebrand-offline.mjs` | 0 | 39/39 |

## 3. Live source-backed results

Used the existing configured API-compatible Asai route: Vision `asai/gpt-6.1-terra`; Grader and Formatter `asai/minimax-m3.1-flash`. Existing corpus script only admits ChatGPT Plan, so the QA-only copies `tmp/schema-qa/live-qa.mjs --live --smoke` and `tmp/schema-qa/live-targeted.mjs --live --targeted` pinned the actual configured route, checked catalog/hasKey via typed IPC, and captured source evidence and sanitized usage. No credential copy, route change, automatic fallback or production patch. Targeted scope was chosen to detect failures before full dispatch; original full live run was not launched once cumulative three-uncertain threshold was reached. Do not replay uncertain receipts automatically. Guard threshold was 2 new uncertain responses in targeted run because the initial smoke already had one; guard wording reports cumulative three.

| Pair | Selected pages committed | Units observed | Question printed marks | Effective maxima | Source-backed grade outcomes |
|---|---:|---:|---:|---:|---|
| Putrajaya | 2/2 | 3 | 3/3 | 3/3 | 1/2; Q1(a) 1/1, Q1(b) uncertain instead of 0 |
| MRSM | 3/3 | 2 (3 Roman children within 3(a)) | 2/2 | 1/2 | 1/2 score match; Q3(a) 0 with null max, Q3(b) uncertain instead of 2 |
| Pahang | 3/3 after repair | 7 | 7/7 | 7/7 | 5/5 incl. Q1(d) 2→1→0 revisions |
| Selangor | 4/4 | 4 | 4/4 | 4/4 scheme/fallback, one source conflict | 1/2; Q4(a) 1/1, Q4(c) predispatch E_GRADE_GROUP |
| Johor | 2/2 | 4 | 4/4 | 4/4 | 0/2; Q2(a) E_GRADE_RUBRIC, Q2(d) uncertain; guard stopped run |
| **Total** | **14/14** | **20** | **20/20** | **19/20 vs scheme; 18/20 vs question** | **8/13 matching committed scores**, 3 uncertain, 2 predispatch refusals |

The denominator counts displayed units, not individual Roman children or all 55 historical reference roots. Checked unit identity, marks and selected scheme/context evidence against the original sampled pages, not every character or every box. Four complete question roots were sampled (MRSM Q3, Pahang Q1, Selangor Q4, Johor Q2), Putrajaya Q1 and Pahang Q2 partially sampled. MRSM Q3 effective total unresolved; Selangor and Johor sources themselves disagree with printed subtotals. Full root-level 55-root comparison remains unexecuted. Pahang's selected pages contain Q1(a–d), Q2(a–c); no missing Q2(d) claim because its question falls outside the sample. No question IDs hallucinated on sampled pages. Independent continuation audit reviewed all 14 selected original pages and 20 assembled units, including exact source mark/criterion counts, mandatory rules and shared links. Full character-by-character and crop-pixel fidelity cannot be certified from the JSON summaries. See `tmp/schema-qa/continuation/source-audit.md`.

### Individual grade cases

| Case | Expected | Actual | Status |
|---|---:|---:|---|
| Putrajaya 1(a), correct process | 1 | 1 | PASS |
| Putrajaya 1(b), deliberately wrong/unknown | 0 | — | FAIL — uncertain JSON syntax |
| MRSM 3(a), unknown answer | 0 | 0, max unknown | PARTIAL — score correct, maximum missing |
| MRSM 3(b), reuse + reduced waste/production | 2 | — | FAIL — uncertain keyword_count |
| Pahang 1(a), molecule | 1 | 1 | PASS |
| Pahang 1(c), melting temperature from graph | 1 | 1 | PASS |
| Pahang 1(d), full equivalent explanation | 2 | 2 | PASS |
| Pahang 1(d), partial explanation | 1 | 1 | PASS |
| Pahang 1(d), wrong explanation | 0 | 0 | PASS |
| Selangor 4(a), correct definition | 1 | 1 | PASS |
| Selangor 4(c), complete working yielding 51 | 3 | — | FAIL — group_unresolved / E_GRADE_GROUP before dispatch |
| Johor 2(a), definition with “radiation” | 1 harness expectation; strict source credit ambiguous | — | FAIL — E_GRADE_RUBRIC before dispatch |
| Johor 2(d), correct three-half-life calculation | 2 | — | FAIL — uncertain criterion_option |

11 distinct initial answers saved, 2 additional revisions; 4/5 pairs reopened and verified persisted answers/grades. Johor reopen NOT TESTED after guard. Four of five planned case families had a primary source-backed answer, but only Pahang completed additional partial/incorrect variants; MRSM/Selangor variant admission blocked and Johor variants not reached. 11 actual grading calls, 8 committed (all matching expected score); 2 predispatch failures did not consume grader calls. No invalid grade committed. Score/max both established for 7/13 cases. Actual blank/empty Send not covered by live negative text.

## 4. Bug log — release blockers first

The following are reproducible from saved QA test sessions/evidence; do not edit production until a separate fix pass. See raw reports/logs below. Severities refer to release impact, not root-cause certainty.

| ID / severity | Reproduction, observation | Root cause hypothesis / debugging target |
|---|---|---|
| LIVE-001 / High | Putrajaya q2/s1, Q1(b), submit intentionally unknown answer, grade. Expected 0; uncertain `E_GRADE_RESPONSE`. At 04:35:41.168Z `grading.validation=json_syntax`. | Grader returned non-JSON or incomplete JSON; host JSON parser correctly refused. Raw response not retained, do not invent content. Investigate structured output contract on Asai/MiniMax. |
| LIVE-002 / High | MRSM q6–7/s6, Q3(b), submit correct reuse and reduced production/waste explanation. Expected 2; uncertain `E_GRADE_RESPONSE`, `keyword_count` at 04:38:20.894Z. | No mandatory anchors in the two extracted criteria, yet response keyword array count rejected. Inspect Grader prompt and schema response construction; retain host evidence validation. |
| LIVE-003 / High | Johor q5/s3, Q2(d), 72/24 = 3; 80×(1/2)^3 = 10 g. Expected 2; uncertain `criterion_option` at 04:42:25.586Z. | `validateGrade` requires literal option match for multiple anchorless alternatives; a semantically/equationally equivalent response can fail formatting normalization or evidence matching. Verify actual response privately before changing validator; preserve mandatory anchor integrity and printed M2 dependency. |
| LIVE-004 / High | Selangor q7/s5–7, Q4(c). Correct working yields 51, 3 marks; zero flat criteria, `group_unresolved`; E_GRADE_GROUP predispatch. | Vision/host grouping across two scheme pages and multiple alternative worked examples did not resolve. Audit P1/P2/P3 grouping and continuation stitching, no cumulative credit. |
| LIVE-005 / High | Johor q5/s3, Q2(a), abbreviated definition (strict source credit ambiguous). Criterion options empty, E_GRADE_RUBRIC predispatch. Q2(c) also has empty options (not graded). | Repeated bilingual aliases/overlapping bold phrases may be rejected by whole-phrase uniqueness checks. Inspect `verifiedOptions`, source-specific alternatives, anchor extraction. Do not bypass ambiguity. |
| EXTR-001 / High | MRSM q6–7/s6, Q3(a). Source 1+1+2=4, `questionMarks=4`, children correct, but `schemeMaxMarks=null`, effective `maximum=null`; zero grade committed with unknown max. Scheme P1/P2 text lacks the actual printed polymerisation equation example. Q3(b) preserves page-6 stimulus. | Parent maximum inference did not use printed child maxima and question maximum, and equation evidence may be incomplete. Inspect rubric capacity and mark reconciliation; do not sum mutually exclusive options. |
| EXTR-002 / High | Johor scheme p3, Q2(a–c): source explicitly includes reject clauses; Q2(b) requires nucleus wording. Extracted rows omit reject text for a/b/c and b anchors empty. No actual wrong grade demonstrated; b/c not submitted. | Vision did not preserve negative evidence/mandatory wording, potentially making an otherwise admissible rubric too permissive. Add source-specific extraction and independent negative tests. |
| EXTR-003 / Medium | Pahang s2 malformed `criterion.translation` twice then terminal first-pass failure; explicit retry recovered, 6 calls for 3 selected pages. | Translation required to be verbatim suffix; model violated this contract. `boundedValidationFeedback` whitelist does not include `criterion.translation` or `translation` path; investigate whether the exact rejection is lost on retry. |
| EXTR-004 / Medium | Selangor q7/s5–7, Q4(b) prints 1 in both; scheme max null, question fallback resolves 1. Q4(d) question 1, scheme 2, retained `mark_mismatch`, group unresolved. | Q4(b) missing explicit scheme maximum; Q4(d) source conflict genuinely present, review behavior remains untested, not a fabricated mismatch. |
| UI-001 / Low (harness; superseded by §7) | `node scripts/manual-scheme-repair.mjs` in isolated display. After opening unmatched scheme, held-edge drag never reaches p2; `drag` at script line 305, `read` at 321. | Existing reproducible scroll/selection issue or test timing; no model dispatch; capture screen coordinates/scroll state and compare input event handling. |
| UI-002 / Low (harness; superseded by §7) | `node scripts/phase5-offline.mjs`, after nine passing grading assertions, settings Appearance palette selector timeout (line 422, 477, 620). | `OverlayAppearance` still rendered by current source. Could be navigation focus/animation race; inspect actual selected tab and overlay mount, no confirmed palette logic defect. |
| QA-001 / Medium (harness) | Original `retry-first-offline.mjs` first meta parser attempts JSON.parse on separate `<exam_schema_context>` part; mock returns HTTP 500 for all requests. Diagnostic: 15 parse errors, 5/7 failed at watchdog, 0 mock logical calls. | Mock predates schema context. Temporary `retry-current-schema.mjs` selects only JSON text parts and emits options; rerun passed 5/5 retry, Stop, preserved commits, neighbor hashes and fresh-run checks. Original test still fails until fixture updated. |
| QA-002 / Low (harness) | `pdf-viewer-offline.mjs --synthetic --all` expects exactly 3 `.schema-list-item` agents at line 216; current resources contain formatter, grader, handwriting, vision (4). | Obsolete count; preceding viewer checks passed. Budget checks after this assertion not reached. |
| QA-003 / Low (harness) | `ui-bugs-offline.mjs` line 116 expects sentence about subjects holding sessions. Current `App.tsx` intentionally shows just No subjects and Create subject. | Old text assertion, not proof of regression. Remaining UI bug checks not reached. |
| QA-004 / Medium (fixture) | Rasterizer script ENOENT `paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf`; Johor Sejarah scan fixture also absent. | Historical local corpus missing. Restore original fixture or deliberately use a new source with recalibrated expectations. |
| DATA-001 / Medium (source) | Putrajaya q14 reports bad flate stream block headers in Poppler; viewer canvas paints but source completeness unverified. | Corrupt compressed source objects. App should not invent missing content. |
| DATA-002 / Low (source) | Putrajaya scheme p13 blank, Pahang duplicate/missing scheme, Perlis missing question. Johor Q2 scheme footer 4 despite parts summing 5; Selangor Q4(d) printed mismatch. | Dataset issues; maintain independent reference and safe conflict handling. |
| ENV-001 / Low (infrastructure) | Initial root-mapped `unshare -Urn` made Electron exit before CDP with root/sandbox error. | Use `--map-current-user --keep-caps` and loopback; reruns retained sandbox and passed startup. |

## 5. Provider usage and latency

All usage below is measured from the two live reports, not an estimate of unseen requests. 17 Vision starts for 14 selected pages, 5 Formatter requests, 11 Grader dispatches = **33 observed live calls**. Vision completed/failed attempt usage recorded 15/17; two retries lack usage. 5/5 Formatter and 11/11 Grader have reported usage. No external network in offline runs. Mock call counts are script-specific, not included in live cost.

| Role/model | Observed calls | Usage records | Mean reported latency | Input tokens | Output tokens | Reasoning tokens |
|---|---:|---:|---:|---:|---:|---:|
| Vision / Terra | 17 | 15 | 20.912 s (15 records) | 81,567 | 15,519 | 0 |
| Formatter / MiniMax | 5 | 5 | 0.887 s | 10,947 | 248 | 195 |
| Grader / MiniMax | 11 | 11 | 2.079 s | 47,667 | 970 | 129 |
| Total | **33** | **31** | — | **140,181** | **16,737** | **324** |

Cost: **UNKNOWN**; all 31 provider usage records reported `cost:null` and no verified account-specific tariff was available. Do not report $0 for paid calls. Token totals are lower bounds if failed Vision attempts were billed. No uncertain grade was retried. No full-corpus spend was incurred beyond these samples. Reported latency means exclude missing records and are not overall app elapsed time.

## 6. Evidence and debugging handoff

- Manifest: [`test-manifest.json`](test-manifest.json).
- Live JSON (includes actual selected page IDs, extracted question/criteria evidence, grade outcomes, test subject/session IDs and usage events): `tmp/schema-qa/2026-12-08T04-34-53-225Z-live.json` and `tmp/schema-qa/2026-12-08T04-37-48-105Z-live.json`.
- Original safe validation event for LIVE-001 (no raw provider response): `grading.validation`, `json_syntax`, 2026-12-08T04:35:41.168Z; app `yapexam-v2/logs/main.log`. Other validation events included in targeted report.
- Full viewer report: `tmp/overnight-e2e/2026-12-08T04-32-38-587Z-viewer.json` (352/352 canvases).
- Offline logs: `tmp/schema-qa/desktop-a.tsv`, `desktop-b.tsv`, `desktop-extra.tsv`; `headless.log`, `typecheck.log`, `build.log`, individual named script logs, `retry-diagnostic.log`, `retry-current-schema2.log`. Initial root-mapped failed runs retained in `attempt1/`.
- Source images: `tmp/schema-qa/contact.png`, `additional.png`, and `source-{MRSM,Pahang,Selangor,Johor}-*.png`. These are source renders rather than app failure screenshots. First-pass UI failure screenshots were not captured. Continuation captures screenshots and geometry/log diagnostics for failed manual drag, departure and stale Settings assumptions; see §7.
- Test-only harness copies in `tmp/schema-qa` are local diagnostic evidence; tracked application and test code unchanged. Original scripts still require the QA fixture fixes noted above. No build or source patch was committed.

First-pass handoff superseded by the continuation evidence below. The original live stop condition remains in force; no further live calls were made. The original UI failure labels are reclassified below where diagnostic reruns establish a harness issue.


## 7. Continuation — new offline evidence and corrected classifications

All new work uses the unchanged built app, Node v26.13.0, isolated disposable profiles and loopback-only network namespaces. Original scripts and prior logs remain unchanged. Scratch copies update fixture geometry, selectors or provider mock schema only; changes are listed here and in linked supplemental reports. Application/test source and resource diff SHA-256 at continuation start: `92a1220352f373f17910b017b518bfd4136655ba309bacd02c320d7d343f7196`. Final verification below.

| Area | Fresh result | Evidence / exact reproducibility |
|---|---|---|
| Viewer tail and budgets | PASS | `viewer-current.mjs --synthetic`, exit 0; `viewer-current.log` and [viewer report](tmp/schema-qa/continuation/viewer.md). Four filename-only agents, 8 canvases / 8,071,917 pixels, 0 stale, loading seen, independent q49/s31 events. Original 80-page sweep not unnecessarily repeated. |
| Actual synthetic rotation | PASS 4/4 | `viewer-rotated.mjs`, exit 0; `viewer-rotated.pdf` with 0/90/180/270 metadata, correct dominant quadrants TL/TR/BR/BL and portrait/landscape dimensions, 0 blocked requests. Not a real rotated exam pair. |
| Raster / compression / recovery | PASS bounded substitute | `raster-current.mjs`, `raster-mixed.mjs --close-only`, `raster-minimized.mjs --terengganu`; 92/92 successful normal pages, 68 loopback calls, 24 blank pages local, four departure cuts pass. Pahang real scans q/s2–4 substitute absent original fixtures, 2 repeats/profile (rather than 4); six-page minimize IPC case completed, native minimized state not verified. See viewer report for exact MIME, bytes, timing and logs. |
| Extended grading / overlay | PASS 40/40 | `phase5-worker2.mjs`; `grading-phase5.log`. Old global selected-tab query returned underlying Grading tab; scope to `.settings-nav`. All appearance color/opacity/reset/restart and independent disclosure assertions retained. |
| Crash recovery | PASS 10/10 | `phase5-worker2.mjs --gate-8a`; `grading-gate-8a.log`. SIGKILL held second dispatch and SIGKILL after native COMMIT before ACK; exact retained grade, resume only missing tasks, no duplicate grade/dispatch. |
| Failure logging/export | PASS 7/7 | `phase5-worker2.mjs --gate-8b`; `grading-gate-8b.log`. Two loopback 503 failures, one counted toast, safe session-scoped export, cancellation/file failure, no private markers/keys. |
| Regrade | PASS 6/6 | `regrade-worker2.mjs --regrade-worker2`; `grading-regrade.log`. Initial 1/2 and 1/1; revise second answer to incorrect, no dispatch on Send, explicit Continue gives 0/1 on both fragments, first grade unchanged, reopen retains new revision/grade. |
| Manual scheme repair | PASS 28/28 | `manual-adjusted.mjs`, `manual-adjusted-full.log`, exit 0. All 28 grouped assertions reached including multi-page repair, cancel, failed Read, manual edit invalidates stale options, explicit targeted regrading, Restore, scoped fallback 2/2, fresh analysis isolation. 6 local manual Reads, 4 local Grader calls, 3 ordinary Vision pages, 1 discovery. |
| Repair departure | PASS 9/9 scenarios + cleanup | `manual-adjusted.mjs --departure`, `manual-adjusted-departure.log`, exit 0. Close/Switch/Delete × read/open/render. Held endpoint abort, worker termination, descriptor release, no late preview/write; 3 local held Reads, no grader. |
| Handwriting persistence | PASS 12/12 | `ink-persistence.mjs`, `ink-persistence.log`, exit 0. Synthetic 40-page PDF and deterministic two-page continuation, two units, two sessions: actual pen/mouse canvas pixels, eraser and undo per unit, same normalized ink before/after zoom and distant p35 scroll, cancel departure, one scan plus one grader call commits 1/1; clears only selected ink. Confirmed departure discards unsaved strokes by design; other session remains clear; full process restart preserves exact answer and grade, no extra requests. Screens `ink-persistence.png`, `ink-restart.png`. |
| UI regression | PASS 25 logged assertions | `ui-bugs-current.mjs`, `ui-bugs-current.log`, exit 0. Corrected empty-state copy expectation to current minimal copy; original real pointer and provider tests kept. |
| Real-paper Practice | PARTIAL 15/16 | `practice-real.mjs`, `practice-real.log`, real MRSM import, deterministic loopback Vision/Grader. See worker evidence and detailed reconciliation below. |

### Manual repair failure reproduction and diagnosis (supersedes UI-001)

`manual-diagnostic.mjs` preserves original behavior and records hit target, pointer capture, page bounds, scroll extent and screenshot. At default 75% the scheme viewport is 527.53 px high; page heights are 241 px each; `scrollHeight=538`, `clientHeight=528`, maximum `scrollTop=10`. Test insists page 2 top <337.23 px but lowest reachable is 385.47 px. Actual scroll moved 0→10, pointer capture worked and two region marks appeared. This is a geometrically impossible test assertion, not failure of application edge scrolling. See `manual-full.log`, `manual-drag-failure.png`. Separate departure attempt passed Close/read, then hit `toast warning` at start of Close/open; screenshot `manual-departure-failure.png`, log `manual-departure.log`. User-facing toast can cover selection start until dismissed; no confirmed repair defect after dismissal. Test-only adaptation selects normal 200% zoom for multi-page cases (642 px page height and real scroll range), dismisses prior toasts with UI buttons, preserves existing drag and read/apply assertions. Full 28/28 and departure 9/9 pass. Original scripts remain stale; no app fix.

### Other corrected harness failures

- **UI-002 / QA-005 (Low, test)**: old global `[role=tab][aria-selected=true]` picked the paper's Grading tab instead of the floating Settings tab; scoped selector proves actual palette and persistence 40/40.
- **QA-002 (Low, test)**: four bundled agents now include handwriting; fixed count only in diagnostic copy, final viewer budgets passed.
- **QA-003 (Low, test)**: obsolete empty-subject sentence removed in current product; test now asserts actual minimal text and retains icon/action checks. Remaining model-picker/provider/rename checks passed.
- **QA-004 (Medium, fixture)**: original historical biology/history and Terengganu source PDFs absent; substituted Pahang scanned pages with source-specific counts, schema-aware mock and actual raster payload checks. Old mixed raster test expected Settings to leave paper; modern floating Settings keeps call active. Screenshot `raster-webp-failure.png` and main log. Current flow (Stay, Settings, close settings, Close paper, consent) cancels held socket and isolates next session.
- **QA-001 (Medium, test)**: original retry mock parsed schema XML reference text as JSON; corrected local mock passed all five groups in first pass. Remains original script failure until fixed.
- **FEATURE-001 (High, missing requirement)**: reverse grading standalone clear/reset is absent from GradingControls, shared IPC and grade service. See `grading.md` and source lines. Do not conflate with successful regrade or historical-grade invalidation; no endpoint to execute.

### Independent live source audit (no provider replay)

[Per-unit source audit](tmp/schema-qa/continuation/source-audit.md) verified 10/10 source file hashes against historical live inventory and inspected 14/14 admitted source pages (7 question and 7 scheme); 12 old renders match new byte-for-byte. All 20/20 assembled units compared, 22/22 leaf prompts represented (MRSM Roman children). 20/20 question-side marks match (28 total), 18/20 explicit scheme maxima match (29 source marks due Selangor conflict), 19/20 effective maxima vs scheme and 18/20 vs question. Only 24/29 source criterion mark slots retained, 14/20 materially complete positive criterion and explicit rule text; 6 deficient units. 13/13 expected shared figure references and 3/3 cross-page figure links, all stem-source links present; crop pixels and provider payload not available in live JSON. 6/10 explicit alternative-route units fully represented; 1/4 printed reject-rule units retained rules; 0/4 live reject variants tested. 11 scheme-only metadata units outside the chosen Q pages examined, not counted as missing questions or full criteria passes. This audit confirms extraction shortcomings even where page status was `complete`.

| Source area | Actual / expected | Status |
|---|---|---|
| Question leaves/hierarchy | 22/22 visible, all 20 unit IDs | PASS sampled |
| Question print marks | 20/20; 28 marks | PASS sampled |
| Explicit scheme maximum | 18/20; MRSM 3(a) and Selangor 4(b) null | FAIL |
| Effective maximum | 19/20 vs scheme; 18/20 vs question | FAIL; known source conflict |
| Criterion mark slots | 24/29 | FAIL |
| Material criterion/rule text | 14/20 | FAIL |
| Distinct explicit alternative route/form units | 6/10 | FAIL |
| Printed reject-rule text | 1/4 | FAIL |
| Shared figure links | 13/13; 3/3 cross-page | PASS metadata only |
| Source-stem page links | 20/20 | PASS metadata only |
| Live figure crop fidelity | 0/13 independently verified | NOT TESTED (no retained crop bytes) |
| Live reject-rule enforcement | 0/4 independent reject fixtures | BLOCKED |

Reproduction details for LIVE-001–005 and EXTR-001–004 remain in §4. MRSM Q3(a) missing printed equation exemplars is separate from null overall maximum; Johor 2(a) input omitted explicit radioactive modifier, so expected strict credit is ambiguous. Johor grade row identities are inferred from fixture dispatch order plus safe usage events because the guard prevented final rows/reopen; no invented scores. Live grade denominator: 7/13 complete award+max matches; 1/13 award-only with null max; 3/13 uncertain; 2/13 predispatch refused.


## 8. Real-paper Practice, stress and remaining product issues

### Practice isolation — PARTIAL (15/16 distinct checks)

[Detailed Practice evidence](tmp/schema-qa/continuation/practice.md). Actual MRSM pair (42 question and 28 scheme pages) imported byte-identically; deterministic Vision ran two four-page analyses of q5–7/s6, using source-backed Q3(b) criteria. Boundary fixtures are not full-source transcriptions. Source Q3(b) is 2 marks: recycle/reuse plus one printed explanation. Original wrong answer expected/actual 0/2; independent correct Practice attempt expected/actual 2/2, each with one shared diagram. Card count 1 after duplicate save; repeated grading attempt no dispatch. All original answer and grade state unchanged after Practice; saved card/crop/grade unchanged across process restart and fresh source analysis. Source deletion retains Practice data with null source link. Actual PNG crop checked visually against source and by hash. Total 8 loopback Vision + 2 loopback Grader calls, zero other calls/errors. All 15 scripted checks passed, but independent visual review exposed the following defect; combined 15/16, not a full pass.

**PRACTICE-001 / Medium — wrong maximum label.** Reproduce via real MRSM Q3(b), save card and open Practice. UI says `? marks` despite questionMarks=2, schemeMaxMarks=2, original grade max=2 and Practice grade 2/2. `Practice.tsx:297,346` reads only optional `marks.maximum`; update preview at 116/118 likely shares issue. Capture/store already support fallback when `marks` is absent (`practice-capture.ts:135`, `practice-store.ts:357`). Preserve explicitly unresolved maxima rather than indiscriminately overriding them. Evidence: `practice-card.png`, `practice-real-crop.png`, `practice-real.log`, `practice-real-requests.json`. No fix made.

**READY-001 / Medium — investigation, not confirmed user-facing defect.** Attempts 4–5 issued direct answer review immediately after analysis/selection; `E_ANSWER_BUSY` even once with editable textarea. Bounded pre-dispatch retry passed; no premature grade dispatch. Possible renderer readiness vs main admission race. Normal human typing path not independently failed. Evidence `practice-attempt4.log`, `practice-attempt5.log` and associated screenshots. Prior fixture/selectors corrected in test copies only.

### Gate 8c — PARTIAL, functional 10/10 on instrumented rerun, performance FAIL

[Detailed grading/stress evidence](tmp/schema-qa/continuation/grading.md). First 3/10 cycles passed, fourth timed out on initial visible 1/2 score. Instrument-only rerun kept original single click, completed 10/10 cycles (3/3 grouped assertions), one setup grade, no repeated calls, 0 stale paints/errors, max 8 live canvases, released workers/descriptors. Initial closed renderer RSS 188 MiB, maximum live 898 MiB, closed range 230–295 MiB, final closed 248 MiB; no monotonic growth demonstrated. CPU throttled 4x, GPU disabled, nested Linux display: **p95 66.8 ms / 1,820 frame intervals exceeds 33 ms historical target**. Prior historical 66.6 ms does not establish a new regression; native GPU performance untested. No general memory threshold inferred.

**PERF-001 / Medium — software frame budget exceeded.** Run `phase5-worker2-diag.mjs --gate-8c` under the documented environment; inspect `grading-gate-8c-diag.log`. Optimize/profile separately.

**UI-003 / Medium — intermittent score disclosure timeout.** Original `phase5-worker2.mjs --gate-8c` failed cycle 4 (`grading-gate-8c.log`); instrumented rerun did not reproduce, not fixed. Investigate overlay redraw invalidating disclosure or off-pane anchor positioning (`PdfViewer.tsx`, `pdf/controller.ts:#drawOverlay`, `#positionFeedback`). No original screenshot, and diagnostic screenshot hook not triggered. Do not assert root cause or score loss.

### Dataset and all-root source reference audit

[Inventory reconciliation](tmp/schema-qa/continuation/dataset.md), [55-root independent source audit](tmp/schema-qa/continuation/reference-audit.md). All 13 manifest rows match all seven checked fields (91/91), 12 unique hashes, 301/301 unique physical pages freshly rendered (352/352 path-equivalent including duplicate). 141 text-layer pages / 211 without text across paths (210 raster, one blank); 128/237 text-layer paired pages, 109/237 without. Five paired files image-only. Four sideways periodic-table appendices (Putrajaya q27–28, MRSM q41–42), but 0/352 nonzero rotation metadata and no rotated grade-bearing source identified. Synthetic rotation 4/4 supplements viewer coverage only. All 5/5 original complete pairs retained: 4 Chemistry and 1 Physics; bilingual sampled evidence on all 5. No authentic Mathematics/Biology complete pairs or additional complete original pair in accessible roots. One other approved native project root unavailable/changed; no assumption about its contents. No unrelated downloads or synthetic pairs counted toward Golden Set. Existing five satisfy size minimum, not requested subject breadth.

All 55/55 root IDs and original Q/S page ranges independently corroborated. Question mark sums agree with reference 54/55, scheme footer 54/55, unqualified three-way agreement 53/55; scheme-supported reference maxima 55/55 after using Johor row allocations instead of erroneous footer. All 108 image-only paired pages inspected via rendered margins/mark columns; text-layer ranges and root totals checked separately. This is a **source-only root-reference audit**, not per-leaf exhaustive transcription and not actual app extraction of 55 roots. Actual live retained extraction comparison remains 20/20 assembled units on 14/237 physical pages.

**DATA-003 / Medium — printed hierarchy anomalies.** Pahang S5 duplicates Q6(c)(i), S9–10 duplicates Q9(b)(ii); Selangor Q2(b) versus scheme b(i), Q3(b)(i)/(ii) versus scheme a(iii)/b, duplicate Q6(b)(ii) vs scheme b(ii)/b(iii), and Q9(a)(ii) split 3+2 vs aggregate 5. Putrajaya section A header 20 vs sum 60. Johor Q2 footer 4 vs rows 5 and Selangor Q4 question sum 6 vs scheme 7. Reproduce against original pages using ranges and source renders in `reference-audit.md`. Preserve printed ambiguity and fail closed; not automatically application defects. The damaged Putrajaya question p14 reproduced four flate errors despite render exit 0; scheme p13 truly blank. Content completeness of corrupt page unproven.


## 9. Requirement coverage and release gate

| Original requirement | Final status | Scope and remaining limitation |
|---|---|---|
| Manifest and 5–8 authentic Golden Set pairs | PARTIAL | 13/13 inventory entries verified; 5/5 complete pairs retained; missing Mathematics, Biology and authentic rotated grade-bearing sources. |
| All-source independent root references | PASS (root scope) | 55/55 identities/ranges and scheme-supported maxima; 53/55 unqualified printed agreement, conflicts documented. |
| Full corpus import, scroll and paint | PASS (paint scope) | 5/5 pairs, 10/10 hashes, 352/352 canvases; not semantic/crop validation. |
| Schema and integration | PASS (offline scope) | 1,028/1,029 headless (one skipped); build/typecheck pass; 147/147 desktop smoke. |
| Viewer budgets, rotation and raster | PARTIAL | Bounded budgets and synthetic rotation pass; 92/92 substitute raster pages, historical missing fixtures and native minimize state unverified; stress performance fails. |
| Grading, regrade, manual repair and recovery | PASS (offline scope) | 40/40 extended, 6/6 regrade, 28/28 repair, 9/9 departures, 10/10 crash, 7/7 export; no equivalent full live coverage. |
| Reverse grading | FAIL / not executable | FEATURE-001 absent in current app; no grade-only reset control or IPC. |
| Handwriting and drawing | PASS (offline scope) | 25/25 existing plus 12/12 persistence checks; exact answer/grade restart; live recognition and visual-only diagram grading not established. |
| Practice with authentic sources | PARTIAL | 15/16 checks, independent mock grades 0/2 and 2/2 as expected, source isolation preserved; maximum label defect. |
| Full live extraction and source comparison | BLOCKED / sampled FAIL | 14/237 selected pages, 223 not processed; 20/20 retained assembled units audited, 24/29 criterion slots and 14/20 materially complete rule/criterion text. 0/5 full live pairs; no fabricated denominator for unavailable unsampled extraction. |
| Live answers and grading | FAIL / further work BLOCKED | 7/13 complete grade and max matches, 1/13 award-only, 3/13 uncertain, 2/13 refused before dispatch. Three-uncertain guard remains active; blank Send, reject-rule enforcement, further variants and full live Practice not tested. |
| Provider usage and debugging handoff | PASS accounting / cost unavailable | 33 observed initial live calls, 31 usage records, zero additional live calls on continuation; actual costs unavailable. Detailed logs, source comparisons and scratch reproduction scripts preserved. |

### Severity-ranked action list (no fixes applied)

| Priority | Issue IDs | Evidence-based next action |
|---|---|---|
| High | LIVE-001, LIVE-002, LIVE-003 | Diagnose provider output JSON, keyword cardinality and equivalent alternative matching. Preserve safe rejection and no automatic replay. |
| High | LIVE-004, LIVE-005, EXTR-001, EXTR-002 | Resolve group/option ambiguity and printed maxima, preserve mandatory and rejection wording plus equation exemplars. Add source-backed negative and alternative cases. |
| High | FEATURE-001 | Implement standalone grade-only reverse/reset in a separate authorized change; then verify saved answers unchanged. |
| Medium | PRACTICE-001 | Correct effective maximum display without masking explicit unknown/conflicted maxima. |
| Medium | PERF-001, UI-003 | Profile throttled scrolling and capture intermittent disclosure lifecycle; distinguish timing issue from actual grade loss. |
| Medium | READY-001 | Investigate review IPC readiness; not yet confirmed as normal-user failure. |
| Medium | EXTR-003, EXTR-004 | Audit translation retry feedback and explicit scheme maxima/group handling. |
| Medium | DATA-001, DATA-003, QA-001, QA-004 | Preserve damaged/ambiguous source evidence, update reference flags, repair stale mock and restore historical fixtures or document substitutions. |
| Low | DATA-002, QA-002, QA-003, QA-005, UI-001, UI-002, ENV-001 | Maintain source conflict metadata and update stale test setup/selectors/geometry separately. Existing diagnostic passes do not mean original tracked harnesses fixed. |

### Final verdict: NO-GO

Offline independence, import, rendering, persistence, recovery and targeted revision flows have been exercised to the available bounded acceptance scope. Live extraction/grade correctness is not release-ready based on actual source comparisons, reverse grading is absent, Practice label and frame budget fail, and corpus coverage is incomplete. The earlier three-uncertain-grade stop is retained; further live calls are not a permissible way to resolve it. Finish the identified fixes in a separate pass, rerun failing/affected tests, obtain missing authentic source pairs and resume full live validation only after explicit clearance of the stop condition and budget. No claim that the remaining 223 paired pages were semantically processed or that all required tests passed. All new evidence is retained under `tmp/schema-qa/continuation/` alongside original logs. No application code or tracked tests were edited.


## 10. Final QA closure — 2026-12-08

**Campaign status: CLOSED (executable authorized scope completed; blocked/untested items retained). Release verdict: NO-GO.** This section supersedes earlier provisional closure and readiness classifications. No application code or tracked test edits, no application fixes, and zero additional external/live provider calls. Established headless, build, full viewer, and workflow passes were not rerun. Original live stop remains three uncertain grading responses; no bypass, retries, or new route selection. New diagnostics use unchanged built Electron in disposable profiles with loopback-only mocked requests, or deterministic host validation of retained criteria. The original report is preserved in `tmp/schema-qa/closure/report-before.md`.

### 10.1 Readiness (READY-001) — PARTIAL, normal-UI failure not reproduced

Full timing evidence and reproduction instructions: [readiness.md](tmp/schema-qa/closure/readiness.md). Actual trusted UI sends persisted 3/3 (initial 1, independent fresh sessions 2); 0/3 normal UI busy failures. Textarea could be writable while loading, but actual Send stayed disabled until loaded. Four independent direct reviews (2 early, 2 loaded) were admitted 4/4, after the initial read finished. In a controlled direct IPC concurrency probe, **3/3** concurrent `answer:get` and fresh `answer:review` pairs returned OK for get and `E_ANSWER_BUSY` for review within ~1 ms, while get was still pending for 33/74/81 ms; idle retry 1/1 admitted. This establishes a sufficient mechanism, not proof of the precise earlier intermittent cause or a user-visible failure. `src/app/main/voice/answer-service.ts:119,159–181,327–331` includes pending short reads in `busy` and rejects new draft review while busy; `AnswerPanel.tsx:287–293,413–416,522,536,566` distinguishes textarea editability, loaded state and Send enablement. Existing prior direct test used editability as readiness. No code changes. Separate initial navigation exploration: one valid UI send and five excluded trials (three page-shell timeouts, one stale selected run/answer load timeout, one new-run IPC review without confirmed matching UI). These are not added to valid outcome denominators; rapid reanalysis/navigation remains unverified. Independent fresh session probes avoid that confound. Small sample, one environment, instrumentation may perturb timing.

Reproduce from project root, Node v26.13.0, Xephyr :96, loopback-only namespace (`unshare -Un --map-current-user --keep-caps`, `ip link set lo up`), with existing build: `node tmp/schema-qa/closure/readiness-v2.mjs`, then `node tmp/schema-qa/closure/readiness-overlap.mjs`. Trace and logs: `readiness-v2-{trials.json,ipc.jsonl,main.log,requests.json}`, `readiness-v2.log`, `readiness-overlap-{trials.json,ipc.jsonl,main.log,requests.json}`, `readiness-overlap.log`, `readiness-overlap-overlap-busy.png`; exploratory `readiness-initial-*` files preserved. Fresh independent-session run 28/28 mock page requests, overlap run 4/4; no fixture errors. Initial exploratory attempt terminated deliberately; final v2 and overlap runs exit 0. No grading/normalization dispatch for these probes.

**Blank answer offline acceptance — PASS, 4/4 distinct checks in one fresh session:** empty Send disabled, whitespace-only Send disabled, no stored answer, idle whitespace direct review rejected `E_ANSWER_REVIEW`. No grade dispatched; screenshot `readiness-v2-trial-7-blank.png`. Live blank-answer case still NOT TESTED under stop guard.

### 10.2 Grade disclosure (UI-003) — FAIL persistence witness; PARTIAL reproduction of original timing failure

[disclosure.md](tmp/schema-qa/closure/disclosure.md) contains exact timestamps, geometry, identities and reproduction. Three focused runs, 22/22 reopen cycles and 33/33 actual clicks displayed 1/2 (16 programmatic DOM clicks, 17 trusted pointer clicks); one additional early-window precondition timeout without a click, not a product failure. First run: 12/12 DOM and 12/12 subsequent trusted clicks showed score, 1/12 DOM popups disappeared without further input; other 11/12 DOM and 12/12 later pointer popups remained visible at final capture. Second run: 4/4 native-first + 4/4 DOM-first, all 8/8 visible through 800 ms. Third deliberately early pointer run: two reopens, first missed window, second 1/1 actual click landed on replacement anchor and persisted. No original 15-second timeout or native-pointer disappearance reproduced; do not erase first historical gate failure or generalize failure rate. All durable snapshots show unchanged committed revision 1, score 1/2. One setup grade per run (3 local requests), no repeat grades, no other routes/errors. All runs exited 0; exit is not a clean persistence pass.

Concrete witness first-run DOM trial 3: visible score at 24440.4 ms, removed by 24513.1–24515.5 ms (~73 ms visibility), overlay list 9 replaced by 14, anchor 8 by 13, no intervening input or change in anchor/pane geometry. A later pointer click on replacement opened score normally. `src/app/renderer/pdf/controller.ts:331–339,373–380` redraws changed overlay data and closes feedback before replacing children. `PdfViewer.tsx:157,185–208`, `App.tsx:1528–1537,1680–1704`, `AnswerPanel.tsx:331` combine asynchronous Practice and saved-answer state with score controls. Second-run list signatures corroborate unrelated control changes with unchanged score; particular prop that triggered first-run dismissal not directly captured. This is a real transient popup-lifetime defect under diagnostic timing, and plausible explanation of original polling miss, not corrupt grade or exact historical causal proof. Preserve/reanchor feedback only when still valid is a follow-up design consideration, not implemented. Instrumentation and synthetic/CPU-throttled nested display limit generalization.

Reproduce via `node tmp/schema-qa/closure/disclosure-worker2.mjs --gate-8c` (12 reopens), `disclosure-persistence-worker2.mjs --gate-8c` (8 reopens), `disclosure-early-worker2.mjs --gate-8c` (2 reopens), same isolated build, Xephyr :95 1600×1000, software flags/4× CPU throttle. `disclosure*.log`, `disclosure*-trials.jsonl`, `disclosure*.exit` preserve timing/DOM/geometry/state. `disclosure-early-1-pointer.png` captures missed setup window, not transient disappearance; no screenshot of transient witness because momentary appearance assertion passed before dismissal. Full sweep/performance gate was not repeated; prior p95 66.8 ms vs 33 ms target remains FAIL.

### 10.3 Extraction audit closure: retained source and output comparisons

[retained-audit.md](tmp/schema-qa/closure/retained-audit.md) adds exact denominators for all available current retained rows; [source-requirements.md](tmp/schema-qa/closure/source-requirements.md) adds 20 targeted source-only reference cases outside the retained 20 units (R01–R20), not new extraction units, grades, or exhaustive whole-paper rubric count. Prior 55/55 root source references and 14/237 live-page audit retained without double counting. All 20/20 retained assembled units and all 24 retained criterion rows considered; 223 paired pages have no current live extraction to compare. The independent source-only cases cover printed duplicated/mismatched labels, cross-page/context-only stimulus, caps, alternative workings, compulsory groups and dependency rules. One further image-view batch failed (`AioRpcError`); bounded existing margin evidence plus scheme rows support label/mark comparisons, not full center-text inspection. See reference notes for precise scope.

| Comparison | Exact current coverage | Status |
|---|---:|---|
| Question leaf prompts / printed question marks | 22/22 / 20/20 | PASS in retained sample |
| Explicit scheme maxima / effective vs scheme | 18/20 / 19/20 | PARTIAL (source conflicts and missing maxima) |
| Criterion slots / materially complete units | 24/29 / 14/20 | FAIL |
| Printed positive-emphasis occurrences present in text / structured anchors | 9/9 / 2/9 | PASS text; FAIL structured (2/7 deduplicated candidates; emphasis is a candidate, not proof all are mandatory) |
| Explicit nucleus wording condition | 0/1 retained | FAIL |
| Negative/conditional clauses / reject-bearing units retaining rules | 3/10 / 1/4 | FAIL |
| Explicit positive alternative occurrences / complete standalone alternatives | 44/60 / 42/60 | FAIL (counting convention in retained audit; 2 shorthand fragments) |
| Alternative-bearing units complete | 6/10 | FAIL |
| Bilingual criterion body / dedicated translation field | 19/21 / 15/21 expected bilingual slots (15/19 retained bilingual rows) | PARTIAL; separate translation field absence alone is not automatically loss of substantive text |
| Scheme-only metadata families | 11/11 identified, 9/11 known maxima match, 2 null; 0/11 full criterion text exported | PARTIAL; full rubric comparison BLOCKED, not missing question extraction |
| Stimulus root IDs, Roman child scopes | 6/6 / 3/3 MRSM child labels/caps | PASS metadata; MRSM parent maximum unresolved |
| Shared figure references / cross-page references | 13/13 / 3/3 | PASS metadata only |
| Actual live question-figure crops | 0/4 unique figures verified (13 unit links) | BLOCKED; no retained pixels or crop coordinates |
| Additional source-only reference cases | 20/20 bounded reference cases; 0/20 new extraction/grade comparisons | PASS reference scope; extraction BLOCKED |

The 24 retained rows have 58 options, two structured anchor instances, 15 translation fields. Of 29 expected source slots, 21 have substantive printed bilingual wording. Current `analysis.pageEvidence` records figure counts and references, not crop pixel/box data. No current raw response bodies or complete raw page payloads in approved project; live profile location resolves outside the approved root and was not read. Older Dec 6–7 reports retain separate pre-redesign metadata (22/22 root maxima across older Putrajaya/MRSM); they do not certify current output. Actual offline Practice crop is a separate fixture, not current live crop. No grade outcome is inferred from source-only expectations, text presence, render or JSON success.

### 10.4 New deterministic retained-rubric validator diagnostics — FAIL (high severity)

`tmp/schema-qa/closure/retained-validator.ts` invokes actual `verifiedOptions`, `prepareGrade`, and `validateGrade` with no model, application writes, or network. Bundled via existing esbuild; exact JSON and log: `retained-validator.json`, `retained-validator.log`, `retained-validator.mjs`. Of 24 retained criterion rows, 22/24 pass current structural option verification; 16/20 retained units have at least one row and every retained row structurally verifies (2 empty criterion sets, 2 empty option sets). All 15/15 existing translation fields pass suffix check. These checks establish shape/substring integrity only, not printed rule completeness. No raw historical prepared unit or provider reply retained. For the three following probes the unit is a minimal **synthetic** `sum_all` projection with exact Johor Q2(d) retained criteria, marks, question text, fragments and flags; full historical scoringRule, selectionInstruction and markGroups were not exported. The synthetic model response is deliberately constructed with exact answer evidence, anchor spans, points and confidence. No grade committed or live result fabricated. Source scheme physical p3 independently requires M2 zero if M1 zero.

| Probe | Source-expected | Synthetic validator actual | Status |
|---|---:|---|---|
| Printed literal correct calculation control | 2/2 | accepted 2/2 | PASS |
| Correct historical equivalent-math answer text, with synthetic positive response | 2/2 | rejected `E_GRADE_RESPONSE` / `criterion_option` | FAIL |
| Final 10 g alone, synthetic M1=0 and M2=1 | 0/2 | accepted 1/2 | FAIL |

**GRD-DEP-001 / High: printed dependent mark not independently enforced in tested projection.** Existing retained M2 criterion has explicit M1 dependency/rejection in text, and structured 10 g / 0.01 kg anchors, but a positive M2 with zero M1 passed deterministic validation in the isolated fixture. `grader.ts:150–190` checks evidence, anchor/option matches, sums, selection and pools, not arbitrary text dependency. A noncompliant provider could overcredit such a rubric if admitted with this shape. This is a source-backed host weakness witness; actual live grade for this negative case NOT TESTED and no claim that an invalid live grade was committed. Preserve fail-closed and use verified source-dependent rules rather than inventing broad text interpretations in the later fix phase.

**LIVE-003 / High: equivalent expression rejection mechanism reproduced.** Correct retained historical answer used compact equality/notation; `rubric-options.ts:canonicalPhrase/phraseCount` normalizes Unicode/case/whitespace runs but not all mathematically equivalent forms; `grader.ts` requires literal phrase for multi-option rows without anchors. The control matches printed option; compact calculation is rejected at `criterion_option` in constructed response, consistent with original live uncertain result. Exact historical raw response absent, so no claim that provider emitted the same synthetic evidence. Do not weaken actual answer evidence or mandatory anchor validation.

Reproduce (repo root, Node on PATH, existing dependencies):

```sh
node --input-type=module -e 'import {build} from "esbuild"; await build({entryPoints:["tmp/schema-qa/closure/retained-validator.ts"],outfile:"tmp/schema-qa/closure/retained-validator.mjs",bundle:true,platform:"node",format:"esm",packages:"external",tsconfig:"tsconfig.node.json",target:"node22"})'
unshare -Un --map-current-user --keep-caps sh -c 'ip link set lo up && node tmp/schema-qa/closure/retained-validator.mjs'
```

### 10.5 Final original-requirement checklist (authoritative closure status)

PASS means the stated bounded check passed, not a universal product guarantee. PARTIAL = evidence plus a material limitation; FAIL = demonstrated unmet criterion; BLOCKED = executable coverage prevented by stop guard/fixture/access; NOT TESTED = no valid executed evidence. Every scope-limited result in §§1–9 remains traceable to its original log; no sums across overlapping assertions, cases, roots and physical pages.

| Requirement | Status | Evidence / limitation |
|---|---|---|
| No code changes, no secrets/live replay | PASS | Full source snapshot and compiled hash verified below; 0 additional external provider calls. |
| Recursive source manifest, hashes, all PDFs and unmatched/corruption | PASS inventory | 13/13 paths, 12 unique, 91/91 checked manifest fields; 352 path-equivalent paints, 301 unique pages screened; two unmatched unique sources, duplicate counted explicitly; damaged q14 content completeness NOT TESTED. |
| Golden Set size 5–8; subject diversity | PASS size / PARTIAL breadth | 5 genuine pairs (4 Chemistry, 1 Physics); Mathematics and Biology BLOCKED absent sources; no unrelated substitutions. |
| Scanned/image-only, rotation, complex layout, unusual numbering, multilingual | PARTIAL | 5/10 paired image-only files; 5/5 pairs bilingual sampled; 4 sideways appendices, 0/352 nonzero rotations; synthetic 4/4 rotation only; actual rotated grade-bearing source BLOCKED. Source hierarchy conflicts and diagrams documented. |
| Schema parser, bundled inventory, editor, selection/persistence, legacy exclusion and stale snapshot | PASS bounded | Prior headless 32/32 parser, 16/16 service, 10/10 bundled files, 10/10 workspace marker; 147/147 desktop smoke incl. editor/settings; rebrand 39/39; stale analysis tests 8/8. No new rerun. |
| Vision/Grader schema provenance, context wrapping/escaping, no implicit legacy paths; language/formatter | PASS bounded offline / PARTIAL live | Existing wire/provenance suites (unified vision 16/16, prompt-validator 26/26, language policy 7/7, answer service 15/15, formatter 9/9, grade 60/60, smoke); actual live sampled fidelity FAIL. No blanket all-provider/live contract claim. |
| Question identity, text, hierarchy, matching, marks and root/page ranges | PARTIAL | 55/55 source root IDs/ranges, 53/55 unqualified source agreement; current sample 22/22 leaves, 20/20 question marks; explicit scheme max 18/20, effective 19/20 vs scheme; 223 pages absent output. |
| Printed rubric points, mandatory anchors and equivalent alternatives | FAIL | 24/29 slots, 14/20 complete units, 2/9 structured positive-emphasis candidates, 44/60 option occurrences, 42/60 standalone, 0/1 explicit nucleus condition. |
| Bilingual wording and alternatives noncumulative, groups, caps, dependency and deduction | FAIL / PARTIAL | Headless grade/rubric-capacity and existing offline repair/regrade cases pass bounded controls; source-specific multi-method groups unresolved, 3/10 negative/condition clauses retained; new dependent-mark witness 1/2 vs expected 0/2; conditional/capped cases beyond sample source-only, live reject variants 0/4. Printed length-deduction coverage not certified beyond existing synthetic validation. |
| Diagram/figure crops and shared/multipage context | PARTIAL | 13/13 shared metadata links, 3/3 cross-page, 0/4 actual current live crop pixels independently verifiable; real MRSM mocked Practice crop verified; 20 additional reference cases not new extraction. |
| Real desktop import, page order, zoom, scroll, inversion, save/restart | PASS bounded | 5/5 pair imports/persistence, 10/10 hashes, 352/352 canvases, prior bounded viewer/rotation/paper motion; not semantic fidelity. |
| Extended viewer budgets and memory/latency | PARTIAL / FAIL | Prior 8 live canvases / 8,071,917 pixels bounded pass, stale paints 0; substitute raster 92/92; full historical gate functional rerun 10/10 but p95 66.8 ms >33 ms; native GPU/minimized-state claim NOT TESTED. |
| Correct, partial, wrong, equivalent and blank answers | PARTIAL / FAIL | 7/13 complete live score+max matches, one award-only, three uncertain, two refused; Pahang full/partial/wrong tested, correct equivalent source rejection witness; blank offline 4/4 PASS, live blank NOT TESTED. |
| Missing mandatory wording, invalid grade response, stale/manual edits and cap enforcement | PARTIAL / FAIL | Prior rubric 4/4, grade 60/60, manual 28/28 and scoped controls; source-specific anchors/rejects lost, synthetic dependency accepted invalid award. No actual wrong live grade proved; safe rejection remains mandatory. |
| Malformed output, timeouts, rate limit, cancellation, retry, corruption and preserved work | PASS bounded / PARTIAL live | Prior page deadline 4/4, page-plan caller 25/25, runner 21/21, retry-reopen 26/26, cache 9/9, phase4 44/44, targeted retry 5/5, crash 10/10, export 7/7, departure 9/9; real Pahang retry recovered; specific historical missing source and complete live failure matrix BLOCKED. |
| Review readiness and answer persistence | PARTIAL | 3/3 real UI Send commits, 4/4 independent direct reviews admitted, 3/3 deliberate overlap busy, idle recovery 1/1; earlier exact natural failure NOT REPRODUCED, five excluded initial trials. |
| Grade disclosure and stable overlays | FAIL transient persistence / PARTIAL exact reproduction | 33/33 actual clicks reach score; one popup disappears at ~73 ms after overlay replacement; 8/8 later 800ms holds, one early setup miss; original 15s timeout and native dismissal NOT REPRODUCED; grade intact. |
| Drawing/handwriting, zoom, undo, persistence and grading | PASS bounded / PARTIAL live | 25/25 existing, 12/12 new persistence; mock handwriting/revision paths pass; live recognition/learner-drawn visual-only grading NOT TESTED; no new coverage fabricated. |
| Regrading and reverse grading | PASS regrade / FAIL reverse requirement (BLOCKED executable) | Existing Pahang revisions, 6/6 typed regrade, repair and handwriting correction; standalone reverse control/IPC absent. |
| Practice bookmark, dedup, independent grade, context, restart, reanalysis, deletion/archive | PARTIAL | 21/21+9/9 existing mock checks; real MRSM 15/16 incl. preserved source, independent grades/crop; wrong header maximum, live Practice BLOCKED. |
| Full live extraction and grading across corpus | BLOCKED / sampled FAIL | 0/5 full live pairs, 14/237 pages, 20 assembled units, 223 unprocessed; stop at 3 uncertain preserved; no synthetic counts promoted. |
| Provider accounting, latency, estimated cost | PASS recorded / cost unavailable | 33 previous observed live calls, 31 usage records, null cost; 0 new external calls; no verified tariff or unknown cost invented. |
| Report, evidence and closure | PASS | Explicit scope/status and reproducers in this report and closure appendices. Open defects remain for separately authorized fixes, not current QA work. |

### 10.6 Closure handoff and verdict

New issue priorities: High `GRD-DEP-001` (source-required dependency acceptance witness) alongside LIVE-003 equivalent-expression witness and existing LIVE-001–005/EXTR-001–002 and FEATURE-001; Medium UI-003 now confirmed transient redraw dismissal (historical timeout causal chain still partly unverified); READY-001 controlled read/review conflict reproduced but no normal UI failure observed, keep as medium investigation rather than proven user-facing defect. Practice display and software frame budget still fail. Do not automatically reclassify source-document conflicts as app defects. Existing historic/stale harness issues retain their prior classifications. No new app fixes attempted or authorized.

Evidence index: [readiness](tmp/schema-qa/closure/readiness.md), [disclosure](tmp/schema-qa/closure/disclosure.md), [retained rubric audit](tmp/schema-qa/closure/retained-audit.md), [source requirement cases](tmp/schema-qa/closure/source-requirements.md), [validator JSON](tmp/schema-qa/closure/retained-validator.json), plus exact local harnesses, logs and screenshots in `tmp/schema-qa/closure/`. The prior continuation report and evidence remain intact. No new manifest source additions or Golden Set expansion; no valid additional real pairs available. All remaining executable closure steps completed within retained-artifact and bounded diagnostic scope; blocked or untested work is explicitly recorded, not represented as completed validation.

**Final NO-GO.** Source-backed conditional-mark enforcement and equivalent-expression handling now have deterministic offline evidence in addition to prior live failures. The source audit still finds materially incomplete rubric extraction. No further live calls permitted by this assignment. No application fixes undertaken.

Final integrity verification — PASS: `cmp tmp/schema-qa/closure/source-before.sha256 tmp/schema-qa/closure/source-after.sha256` reports identical snapshots of application/resource/script files, including pre-existing untracked files. Compiled application SHA-256 unchanged: `adbef7da9a2bc0c1eaec5bf1c76e857666b7e6474d23d1bbf4e6c61f1c01de5a`. Git binary diff SHA-256 unchanged: `92a1220352f373f17910b017b518bfd4136655ba309bacd02c320d7d343f7196`; `git diff --check` passed. Manifest SHA-256 unchanged: `45006a66281814f1131f208a974646edd30adbd89b1c187469f4cec50ca14754`. All nine closure-report evidence links verified. Diagnostic workers and temporary test displays shut down. Existing working-tree changes preserved. QA closure complete; no fixes performed.

## 11. Current v3 campaign — Markdown marking scheme / spec 6.1

**Release assessment: NO-GO.** This is a new campaign on the implemented v3 contract, distinct from the v2 live results above. The owner requested live analysis and grading as part of this assignment; no initialized v3 user workspace was present at preflight. The old v2 workspace is deliberately incompatible and remains untouched. No credentials were copied or migrated, no provider defaults were changed, and no external provider requests were dispatched. The new live campaign cannot be admitted until the owner initializes v3 and configures the authorized model routes through normal Settings. The historical three-uncertain-grade stop remains respected; no historical receipt was replayed. The tracked corpus harness currently preflights ChatGPT Plan; the older Asai-specific scratch harness targets v2 and cannot be reused as-is. Provider-route admission and strict dispatch accounting must be validated before a full live run.

### 11.1 Inventory and per-paper evidence

Recursive inventory rechecked 13/13 paths against the existing manifest (names, bytes, SHA-256 and page counts), 12 unique hashes, 352/352 rotation metadata entries (all zero), 301 deduplicated physical pages. Five complete pairs (140 question + 97 scheme pages), three unmatched paths (115 pages, 64 unique). No additional source was available for Mathematics, Biology or authentic rotated grade-bearing documents. Five pairs are bilingual in sampled source evidence. Putrajaya question p14 has recoverable stream damage; scheme p13 is blank. No claim of complete semantic fidelity for that damaged page.

| Paper | Q/S pages | Current import and restart | Current paint | v3 live analysis | v3 live grading |
|---|---:|---|---|---|---|
| Putrajaya Chemistry | 28/19 | PASS | 47/47 PASS | 0/47 BLOCKED | BLOCKED |
| MRSM Chemistry | 42/28 | PASS | 70/70 PASS | 0/70 BLOCKED | BLOCKED; 4-page mock workflow below |
| Pahang Chemistry | 24/15 | PASS | 39/39 PASS | 0/39 BLOCKED | BLOCKED |
| Selangor Set 2 Chemistry | 23/18 | PASS | 41/41 PASS | 0/41 BLOCKED | BLOCKED |
| Johor Physics | 23/17 | PASS | 40/40 PASS | 0/40 BLOCKED | BLOCKED |
| Pahang Physics unmatched copy 1 | 51/— | PARTIAL: paired creation correctly refused | 51/51 PASS | BLOCKED: missing scheme | BLOCKED |
| Pahang Physics unmatched copy 2 | 51/— | duplicate of copy 1 | 51/51 PASS | BLOCKED: missing scheme | BLOCKED |
| Perlis Chemistry scheme only | —/13 | PARTIAL: paired creation correctly refused | 13/13 PASS | BLOCKED: missing question | BLOCKED |
| **Total** | **352 physical pages (13 PDF paths)** | **5/5 pairs; 10/10 PDF hashes; 2/2 unique unmatched refusals** | **352/352** | **0/237 paired pages; 0/5 full pairs** | **0 live cases** |

The corpus viewer uses disposable sessions for viewing; actual picker-token imports, byte hashes and restart persistence are separately exercised by the import harness. Paint success is not evidence of question extraction or full pixel fidelity. Raw evidence: [inventory audit](tmp/schema-qa/v3-campaign/inventory-audit.md), [import](tmp/schema-qa/v3-campaign/import.log), [viewer log](tmp/schema-qa/v3-campaign/viewer.log), [viewer JSON](tmp/overnight-e2e/2026-12-08T07-59-03-336Z-viewer.json).

### 11.2 Current verification matrix

| Requirement | Status | Exact evidence / limit |
|---|---|---|
| Final integrated suite | PASS | 1,027/1,028 tests passed, zero failures, one intentional historical migration rehearsal skipped; 90 files passed, one skipped. Five new source-map regressions included. Typecheck/build both exit 0 after the receipt fix; git diff --check clean. |
| Schema creation, editing, selection, language, staleness, persistence | PASS bounded offline | General desktop smoke 147/147 (core 10, providers 19, voice 27, settings 28, editors 27, UX 36), rebrand 38/38 logged checks, separate UI 25/25 logged checks. Final integrated parser, schema service, workspace marker and stale snapshot coverage. |
| Exclusive new schema | PASS bounded offline | v3 workspace rejects old profiles; contract-3 grading and minimal Vision envelope; legacy compiler/structured option and anchor fields intentionally retired. Verbatim Markdown contains source wording and emphasis; no claim of literal anchor-array validation in v3. Source inspection: [contract audit](tmp/schema-qa/v3-campaign/contract-audit.md). |
| Source question hierarchy, text, marks, pairing and extraction fidelity | BLOCKED live / PARTIAL | Historical 14/237 live pages, 20 assembled units, 22/22 sampled leaf prompts, 24/29 marking slots, 14/20 complete units under v2 only. New v3 semantic fidelity 0/237 live pages and 0/5 full pairs. Source-only reference audit retained (55/55 root ranges, 53/55 three-way mark agreement). Current MRSM mock 4/4 selected pages; no new provider accuracy claim. |
| Alternative answers, conditions, mandatory wording, bilingual text, emphasis, context | PASS bounded host fixtures / BLOCKED live | Verbatim Markdown and simple dependency checks, whole marks, known scopes, child/unit caps, review branch and conflict fail-closed tested. Redesign target denominators remain unmeasured live: 29 slots, 10 conditions, 60 alternatives, 21 bilingual slots, 9 emphasis candidates, 1 explicit nucleus condition, 20 question maxima. Actual source-specific semantic interpretation by provider remains unknown. |
| PDF rendering, inversion, page order, navigation, cache limits | PASS bounded | 352/352 paints, no failures, max observed wait 1,335 ms; extended viewer 8 live canvases / 9,225,048 pixels (caps 8/32m), zero stale paints, loading state and inversion checks; zero external requests. Motion retest passes three grouped checks. Native GPU, OS-level native input and sustained memory/frame pacing NOT TESTED in this headless campaign. Historical 66.8 ms p95 versus 33 ms target remains an unresolved performance concern, not newly measured. |
| Handwriting and drawing | PASS bounded offline / BLOCKED live | Earlier v3 acceptance 26/26, including revision-scoped grade and Clear grade preserving ink. Current integrated validator and renderer suites passed. Authentic Mathematics/Biology inputs unavailable; live recognition of drawn graphs/equations/structures/labels, image-context semantic grading NOT TESTED. |
| Grading, correct/partial/incorrect/blank/equivalent answers | PASS bounded offline / BLOCKED live | Earlier v3 phase5 40/40; production validator fixtures include equivalent maths, dependency rejection and caps; real MRSM mock 0/2 exam vs 2/2 Practice. No v3 live accuracy denominator, no claim that mock reply accuracy is model accuracy. Historical v2 7/13 score+maximum cases, three uncertain, two predispatch refusals kept separately. |
| Manual edit/regrade/Clear grade | PASS bounded offline | Earlier v3 manual repair 29/29 and departure 10/10, handwriting 26/26; final integrated tests preserve tombstones and revision/digest guards. Fresh real MRSM clear preserves exact original answer and saved Practice snapshot; explicit regrade, no automatic resurrection covered in earlier current-contract acceptance. |
| Practice workflow | PASS bounded offline / BLOCKED live | Earlier v3 21/21 capture and 9/9 grading; fresh final build 9/9 grade and 15/15 real MRSM source-backed workflow. Exactly four mocked Vision calls and two independent mocked Grader calls; zero errors. Schema change and stale in-flight responses guarded. Archive/delete/restart from earlier v3 acceptance. No live Practice grade. |
| Malformed output, failure recovery, cancellation, retry, restart, stale data | PASS bounded offline / PARTIAL breadth | Integrated validator, SIGKILL and durable receipt cases; earlier v3 retry-first 5/5 and manual departure 10/10. Historical provider, crash and raster substitution evidence remains separate. Complete live failure matrix, native interruptions and missing historical rasterizer inputs BLOCKED or NOT TESTED. |
| Provider usage / latency / cost | BLOCKED live | Zero external calls, zero paid model charges incurred by this campaign. Six deterministic mock requests in final MRSM test; synthetic usage is not billed usage. Real model latency/cost/accuracy not measured. Old 33 observed calls / 31 usage records / unavailable tariff not carried forward as new results. |

Final integrated log: [receipt-fix-integrated.log](tmp/schema-qa/v3-campaign/receipt-fix-integrated.log). General retests: [smoke](tmp/schema-qa/v3-campaign/smoke-retest.log), [rebrand](tmp/schema-qa/v3-campaign/rebrand-retest.log), [motion](tmp/schema-qa/v3-campaign/motion-retest.log), [UI](tmp/schema-qa/v3-campaign/ui.log), [extended viewer](tmp/schema-qa/v3-campaign/extended-viewer.log). Earlier v3 desktop evidence and exact command recipe: [redesign validation](docs/marking-scheme-redesign-validation.md). Those earlier gates predate the final narrow receipt change; final integrated gates and targeted Practice tests cover that change.

### 11.3 Defects found, fixes and retests

| ID / severity | Reproduction and cause | Fix / verified result |
|---|---|---|
| V3-QA-001 / Medium test integrity | Source-map comparison could substitute raw question/scheme marks when the authoritative v3 resolved maximum was null, turning a conflict into an apparently successful source match. | Changed source-map maximum selection to respect unknown/conflict and report conflicting unit IDs. Five regression cases pass in final full suite, including explicit conflict, unknown, partially unknown root and historical-summary control. |
| V3-QA-002 / Medium test infrastructure | General smoke 145/147: compact composer assertion included the new allocation note in the old total-height cap; debug fixture lacked the preceding page's explicit continuation identity, so the new conservative mark resolver correctly hid an unconfirmed question maximum. Diagnostics: voice 69px panel, other row predicates pass; settings observed question maximum absent, scheme 3, safe markup correct. | Measure actual composer height, correct fixture continuation metadata, assert both observed 2/3 allocations and explicit conflict; retain nested Markdown and escaped HTML safety checks. Retest 147/147. |
| V3-QA-003 / Medium test infrastructure | Headless rebrand default launcher exited before CDP (custom spawn lacked opt-in Ozone flags); motion failed a single fixed-time opacity sample. Instrumented motion observed running 2.6s transitions but original timing cause not independently proved. | Apply same headless flags to custom launcher; use bounded polling for intermediate opacity while retaining duration and barrier checks. Rebrand 38/38; motion three grouped checks passed. Native display remains unverified. |
| V3-PRACTICE-001 / Medium runtime contract | Real MRSM q:05–07/s:06 local fixture: save Q3(b), grade independent answer 2/2, resubmit exact attempt ID. Two attempts stopped after check 11, without final request evidence. Source inspection found initial successful grade returned PracticeCard while duplicate receipt returned PracticeDetail, including image bytes; entire-return equality fails and can produce a very large assertion diff. The two interrupted runs do not prove the exact terminal failure mechanism. | In practice:grade, remove images from duplicate receipt projection (same PracticeCard contract as first result; no new dispatch). Strengthened tracked desktop regression to assert no images, full return equality, and exactly one Practice dispatch. Final real MRSM test 15/15, including identical receipt projection, no extra call, exact original answer and snapshot preservation; generic Practice grade 9/9; final integrated gates pass. |

No paper-specific application workarounds; only one narrowly scoped production change (duplicate Practice receipt shape). All other changes are test harness/fixtures/reporting. Pre-existing dirty implementation retained. Original failing logs and scratch diagnostics remain under `tmp/schema-qa/v3-campaign/`.

Real-paper repro evidence: [first run](tmp/schema-qa/v3-campaign/practice-real.log), [second attempt](tmp/schema-qa/v3-campaign/practice-retest/run.log), [final run](tmp/schema-qa/v3-campaign/practice-fixed/run.log), [requests](tmp/schema-qa/v3-campaign/practice-fixed/practice-real-requests.json), [card screenshot](tmp/schema-qa/v3-campaign/practice-fixed/practice-card.png), [crop](tmp/schema-qa/v3-campaign/practice-fixed/practice-real-crop.png), [generic grade regression](tmp/schema-qa/v3-campaign/receipt-fix-practice-grade.log). The final real-paper test is a scratch harness using actual production Electron/PDFs, actual save/grade IPC and deterministic loopback replies; it is not independent real model recognition.

### 11.4 Live harness and release blockers

The earlier acceptance implementation uses a separate configured-profile preflight, not a disposable credential copy. The current v3 profile marker/settings were absent; the existing v2 marker is 2. The owner needs to initialize v3, connect the authorized provider using the application's normal credential flow and assign Vision (Terra where available), Grader and Formatter. The exact route must be verified using the app's public provider summaries; the current tracked live harness only admits ChatGPT Plan. A scratch v3 harness audit/proposal in `tmp/schema-qa/v3-harness-worker2/` adds resolved-max handling, review/maximum/uncertain accounting and prospective budget checks. It was syntax-checked but not live-tested; polling/log-based budget reservations cannot guarantee an exact send ceiling for internal retries and must not be represented as a verified strict cap. Only the independently tested source-map fix was promoted. Further harness work is required to admit the selected authorized route safely and retain full text and crop evidence for independent source comparisons. No automatic fallback or uncertain receipt replay.

**Remaining release blockers:** no v3 live full-corpus extraction/grade accuracy (0/5 pairs, 0/237 pages); no new verified live cost/latency; actual alternative and rejection semantics unverified; no authentic Mathematics/Biology/rotated grade-bearing pair; incomplete native/performance verification. Prior v2 live defects have representative offline v3 witnesses, not live closure. The campaign cannot satisfy the original completion criteria until those executable live cases are run and source-compared. Offline work described above is complete within its stated scope; no unexecuted check counted as a pass.

## 12. v3 continuation — source ground truth and remaining workflow coverage

**NO-GO; PARTIAL / BLOCKED.** This continuation preserves §11 and earlier v2 evidence. The normal v3 provider setup step was requested from the owner (CoS request `ur_aosxcdl58lkw`); no v3 workspace marker was present at the latest check. No old credential files were read, copied or migrated, no new live provider calls were dispatched, and no charges were incurred. The owner’s action remains necessary. No production code changes were made in this continuation.

### 12.1 Source coverage and independent expectations

Five independent source audits are now indexed in [ground-truth/index.json](tmp/schema-qa/v3-campaign/continuation/ground-truth/index.json), with SHA-256 hashes of reference JSONs. All 237 paired physical pages are accounted for in source indexes, and all 55 roots are covered. This is source-only evidence, not model extraction or a claim of pixel inspection of every question diagram. The MRSM and Putrajaya references combine reliable original text layers and selected image inspection; Pahang and Selangor inspect all full-page source renders; Johor inspects all non-cover page renders and text layers.

| Paper | Q/S pages | Source marked reference groups | Expectation records | Potentially admissible text records | Actual v3 live pages / grades |
|---|---:|---:|---:|---:|---|
| [Putrajaya](tmp/schema-qa/v3-campaign/continuation/ground-truth/putrajaya.md) | 28/19 | 52 | 75 | 75 | 0/47; 0 |
| [MRSM](tmp/schema-qa/v3-campaign/continuation/ground-truth/mrsm.md) | 42/28 | 54 | 145 | 143 | 0/70; 0 |
| [Pahang Chemistry](tmp/schema-qa/v3-campaign/continuation/ground-truth/pahang.md) | 24/15 | 56 | 49 | 49 | 0/39; 0 |
| [Selangor Set 2](tmp/schema-qa/v3-campaign/continuation/ground-truth/selangor.md) | 23/18 | 52 | 46 | 35 | 0/41; 0 |
| [Johor Physics](tmp/schema-qa/v3-campaign/continuation/ground-truth/johor.md) | 23/17 | 59 | 153 | 141 | 0/40; 0 |
| Total | 140/97 | 273 | 468 | 443 | 0/237; 0 |

The 273 reference groups are not necessarily application gradable units: Roman children, shared allocations, choices and repeated printed labels need explicit mapping after extraction. Pahang's 56 groups expand to 58 leaf prompts. MRSM counts 142 leaf variants and three parent-unit cases; these overlap. Johor includes 143 base and ten additional variants, with five additional ambiguous expectations and seven exact but blocked/drawing-only records excluded from the potentially admissible count. Selangor's 35 fixed numeric records exclude three source-only, three maximum-block and five review cases. No source-only reference is promoted to an actual model pass. Expected answers are independent short fixtures and source pointers, not replacement Markdown supplied to Vision; true transcription fidelity must be compared to the originals. No comprehensive visual answer assets, exact character transcription or semantic grade result is claimed. Some source-dependent or ambiguous questions intentionally have no executable fixture.

New source issues to distinguish from software defects: Putrajaya's Section A heading/row arithmetic, oxidation/identity and last-scheme submark discrepancies; MRSM continuation and mandatory-versus-alternative selection rules; Pahang repeated labels, inconsistent chemical notation and bilingual instrument wording; Selangor conflicting Q4 maximum, incorrect printed potassium arrangement and inconsistent final-anion answer; Johor conflicting Q2 footer and Q6(e) per-part allocation, repeated scheme labels and overlapping selection guidance. Exact page references, uncertainty and fixture exclusions are recorded in each paper audit. Preserve printed source evidence; do not silently correct the source or weaken the resolver to make a grade pass. These are source observations, not newly observed v3 extraction defects.

### 12.2 New offline workflow executions

| Area | Status | Verified evidence and limits |
|---|---|---|
| Unmatched files | PASS (admission safety) / BLOCKED (downstream) | 12/12 current-build Electron assertions. Both Pahang question filenames and the Perlis scheme-only file individually refused fresh paired creation. Legitimate remove-scheme/replace-question path displays byte-identical Pahang PDF, but UI, estimate and direct analysis start refuse the missing scheme. Zero inference; one local discovery. No fabricated overlays, answers, grade or Practice card. Two-PDF contract is intentional. Prior 352/352 page paints remain valid. |
| Multi-page ink | PASS bounded offline | 13/13 actual v3 Electron assertions: native pointer strokes, per-unit/page isolation, erase and undo, zoom and remount, cancel departure, visual-only refusal, rewrite without ink loss, one subsequent transcription and one targeted grade, retained committed answer/grade after full process restart. Two exported PNGs exactly byte-identical, 125×189, 1,058 opaque dark pixels and 22,366 white pixels, zero nonopaque or colored pixels. Two mocked reads plus one mocked grade, zero mock errors. |
| Drawing and handwriting on actual examination content | PARTIAL / NOT TESTED | Source-grounded diagram, graph and equation requirements indexed; prior real MRSM crop evidence passes. Direct grading of a learner drawing is intentionally unsupported by current text-transcription contract; visual-only response must refuse without committing (tested on synthetic ink). The planned Johor actual-paper drawing/wavelength desktop extension did not execute. No claim of direct visual answer grading, real recognition or mixed-media grading. |
| Real-paper independent Practice lifecycle | PASS bounded offline | MRSM 24/24 current-build assertions, eight mocked Vision and two mock grader requests, zero mock errors. Reveal/hide, exact snapshot and crop across two full process restarts, independent 0/2 original vs 2/2 Practice, source clear preserving original answer and saved card, schema edit blocks new grade, new analysis run leaves original card unchanged, explicit update preview, source deletion and archival, disabled archived grading and source navigation. Explicit recapture apply not tested in this extension; prior receipt idempotency 15/15 and generic 9/9 retained. |
| Sustained viewer performance | FAIL / PARTIAL | Actual real PDF headless measurements: MRSM 4× CPU question p95 100.1/116.7 ms default and 133.4 ms inverted; unthrottled inverted 49.9 ms. Historical 33 ms target unmet in this workload. Peak sampled MRSM renderer RSS 610 MiB, 182 initial/307 after close; max 8 canvases and 9,225,048 pixels, zero stale/error events. Pahang fast scroll p95 as low as 16.7 ms but only one question render and 168 cancellations, zero cache hits; frame intervals alone cannot establish smooth page delivery. Peak sampled renderer RSS 789 MiB; close timed out on that run. Controlled Pahang dwell follow-up 8/8 actual visible nonblank samples, 40.9–1,051.9 ms readiness, first close poll within 1 s, 2 workers/15 canvases/3 SQLite handles → 0; RSS 487→221 MiB (initial 182); zero blocked requests. Original close timeout not reproduced; root cause uncertain. Different workloads preclude before/after regression claims. |

Evidence: [unmatched report](tmp/schema-qa/v3-campaign/continuation/unmatched/report.md), [unmatched results](tmp/schema-qa/v3-campaign/continuation/unmatched/results.json), [ink run](tmp/schema-qa/v3-campaign/continuation/ink/run.log), [ink request counts](tmp/schema-qa/v3-campaign/continuation/ink/requests.json), [Practice report](tmp/schema-qa/v3-campaign/continuation/practice/report.md), [Practice requests](tmp/schema-qa/v3-campaign/continuation/practice/practice-real-requests.json), [performance report](tmp/schema-qa/v3-campaign/continuation/performance/report.md), [rapid-scroll measurements](tmp/schema-qa/v3-campaign/continuation/performance/summary.tsv), [dwell measurements](tmp/schema-qa/v3-campaign/continuation/performance/pahang-dwell-summary.tsv). No production performance fix claimed: cancellation under rapid navigation is observed, but the general optimization and native GPU validation remain outstanding. Existing passing build/unit/desktop gates were retained rather than unnecessarily repeated; `git diff --check` passed. All new tests used loopback-only namespaces.

### 12.3 Authorized access, price estimate and exact prerequisite

A fresh v3 profile is required by the implemented workspace guard. The current app exposes normal Settings provider creation/sign-in but no supported automatic v2 credential import. The owner may launch the existing build from the repo with `./node_modules/electron/dist/electron out/main/index.mjs`, configure the provider privately via Settings → Providers and explicitly assign models in Settings → Models, then close the app. Do not provide API keys in chat, logs, shell commands or the QA report. The CoS setup request is open; the latest check found no initialized v3 marker.

Proposed API-compatible asAi route uses the same exact models as the historical authorized sample: `asai/gpt-6.1-terra` for Vision including handwriting; `asai/minimax-m3.1-flash` for Grader and optional Formatter. Verify exact discovered IDs, image capability, authorized endpoint and sufficient existing account allowance before admission. Alternatively the owner can connect ChatGPT Plan normally and choose explicitly account-eligible models, subject to allowance and diagram-capability checks; no automatic fallback, account switch or unsupported endpoint. Do not initiate a purchase or assume funds.

Public asAi tariff checked 2026-12-08: [model rates](https://serverasai.com/docs/models) and [billing](https://serverasai.com/docs/billing). Terra input/cache/output multipliers 7.5/1.875/37.5; MiniMax M3.1 Flash 1.05/0.13125/5.25. RM5 pack equivalent 16 million credits/RM. Actual account tariff, balance, sponsorship, cache usage, new v3 token lengths and availability must be verified; this is a planning estimate, not actual spend or a guarantee.

| Role | Proposed call envelope | Assumed input/output per request (no cache) | Estimated credits |
|---|---:|---:|---:|
| Terra Vision | 300 (237 paired pages + 63 retry/ink/repair allowance) | 6,000/2,500 | 41,625,000 |
| MiniMax Grader | 500 (source variants, grouped units, revisions, Practice) | 6,500/800 | 5,512,500 |
| MiniMax Formatter | 100 | 2,300/100 | 294,000 |
| Total | 900 | — | 47,431,500 (~RM2.96 at RM5-pack conversion) |

Planning assumptions use conservative rounded historical usage plus allowance for larger v3 outputs; retry and grading counts are estimates before actual unit grouping. Proposed authorization ceiling **60 million existing credits (~RM3.75 at the 16M/RM conversion)** with the indicated role-specific counts and no automatic top-up; extra budget only by new explicit owner approval. Historical three-uncertain guard retained. This ceiling is proposed, not authorized or currently enforced. The old call-budget check can overshoot because it observes logs after dispatch and internal retries. Provider-side bounded allowance or a verified atomic main/transport reservation mechanism must enforce any hard budget; stop if liability is unknown, rate/entitlement failure occurs, or uncertainty guard trips.

The scratch [live gate design](tmp/schema-qa/v3-harness-worker2/LIVE-GATE.md) and companion scripts implement exact-route/budget input validation and separate source and independent-grade accounting, record page-local and stitched Markdown/geometry, and deliberately fail closed before profile access or dispatch until the spend boundary is established. Syntax and five offline safety tests passed; no live admission, strict monetary cap, crash-resume budget carryover, pixel crop extraction or actual profile preflight is certified. The production/tracked live script was not replaced by this unvalidated scratch candidate. Remaining independent harness work includes predeclared fixture-to-assembled-unit mapping, exact at-send reservations (including internal retries), comparison of extracted content and source pixels, and verified durable resume. Do not run the old harness as a way around this gate.

### 12.4 Current verdict

Source indexing **PASS** for all 237 paired physical pages; source expectations **PARTIAL** due to grouping, source ambiguities and absent full visual answer assets. Actual v3 extraction and semantic grading **BLOCKED**, 0/237 paired pages and 0 actual live grades. Performance **FAIL/PARTIAL** under measured software workload; actual native display and direct visual student-answer grading **NOT TESTED/unsupported**. Real-paper Practice and additional offline ink/missing-scheme cases pass only their bounded deterministic checks. No actual external inference, paid calls or charges in this continuation.

The remaining prerequisite is owner completion of normal provider setup and explicit budget/route approval with a verified safe dispatch ceiling. Full live campaign and source comparison remain unexecuted; do not claim comprehensive completion. Current report and manifest supersede prior scope-limited status without deleting any historical evidence.


### Provider setup update (2026-12-08)

The owner reported adding the provider for testing; a subsequent presence-only check confirmed that the v3 workspace marker now exists. This supersedes the earlier missing-profile observation. No credentials or provider settings files were read. Exact configured route and available allowance have not yet been verified via the application, and the proposed spending ceiling has not been explicitly confirmed. Strict dispatch-budget implementation and offline verification remain outstanding; no live requests dispatched.

### Spending authorization update (2026-12-08)

Owner explicitly authorizes up to 80,000,000 existing credits for the v3 campaign. This supersedes the earlier proposed 60,000,000 ceiling. No top-up or purchase is authorized. Route and credit-liability enforcement must still be verified before external inference; estimated token use is not a hard liability bound. Actual new live spend remains zero at this checkpoint.

## 13. Rounds 3–5 — integrated offline results and live admission reconciliation

**NO-GO / PARTIAL.** Supersedes the earlier setup and credit-authorization blockers in §12. The owner confirmed the provider was added and authorized live use, initially 80M existing asAi credits; subsequently explicitly stated that the figure is arbitrary and requested testing without strict credit enforcement. No additional approval is required for this authorized campaign. No purchase/top-up, credential copying, route substitution or authentication bypass. The 80M figure is informational, not a hard monetary guarantee. The actual owner-configured v3 public application route was verified in a loopback-only namespace: asAi API-compatible `https://serveras.click/v1`, exact `asai/gpt-6.1-terra` Vision and `asai/minimax-m3.1-flash` Grader/Formatter, medium preset, both image-capable per retained catalogue, key configured. No credential values in evidence. See [public route](tmp/schema-qa/v3-campaign/round3/preflight/route.json). Normal picker-token workflow imported five separate QA sessions, all ten source hashes matched, no network requests [import log](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208/import.log).

### 13.1 Offline additions (bounded; source-only and mocked are not live accuracy)

| Check | Status | Evidence and limitations |
|---|---|---|
| Full inventory reconciliation | PASS | 13/13 source paths, 12 unique hashes, 352 physical path pages /301 deduplicated pages, 10 paired paths accepted and persisted, 3 unpaired paths correctly refused fresh import; all 352 historical seeded viewer visits attached canvas, not a pixel-fidelity result. Perlis scheme-only displayed as question pane seed, not a paired scheme import. [Coverage](tmp/schema-qa/v3-campaign/round3/coverage/report.md) |
| Johor real-paper ink | PASS (mocked inference) | 9/9 actual Electron checks, diagram pointer ink, visual-only refusal and exact Rewrite retention, separate calculation ink, unclear transcript pause, corrected 1/2, no drawing overwrite, restart persistence of committed answer. Two mock readers and one mock grade. [Log](tmp/schema-qa/v3-campaign/round3/real-ink/run.log) |
| Selangor Malay schema | PASS (offline) | 10/10 real PDF picker imports, bundled Malay schema digest and language label, auto-save and full restart, exact source hashes and zero inference. [Log](tmp/schema-qa/v3-campaign/round3/coverage/malay-run.log) |
| MRSM Practice recapture | PASS (mocked inference) | 22/22; actual Update saved card preview/keep/apply, same identity/crop bytes/original-grade provenance/lifetime attempt count, assessment reset on changed revision, old receipt refused, fresh independent grade and idempotent duplicate receipt across two restarts, original source answer unchanged. Eight mocked Vision and three mocked grades. Initial scratch stale-selection issue corrected by reopening fresh run, preserved first-run evidence. [Log](tmp/schema-qa/v3-campaign/round4/practice/run.log) |
| MRSM valid-pair scheme replacement | PASS bounded; transient readiness PARTIAL | 13/13 actual UI replacement and fresh-analysis tests, eight mock Vision and one mock grade; same authentic scheme rewritten with changed hash (selected S6 pixels identical), question bytes preserved, stale analysis/answer/grade guarded, immutable evidence, restart persistence, restoring exact original hash restores original complete grade/answer without dispatch; fresh run attaches no old answer. Initial post-restoration `E_ANSWER_STALE` despite complete status cleared on next bounded read after 250ms plus intervening IPC; no data loss established and root cause not isolated. [Report](tmp/schema-qa/v3-campaign/round4/replacement/report.md) |
| Retry/Stop/fresh analysis final-build desktop | PASS | 5/5 retry-first current integrated build, deterministic actual loopback, only failed targets admitted, neighboring selected context, committed records preserved, cancel prevents dispatch and fresh analysis is separate. [Log](tmp/schema-qa/v3-campaign/round5/integrated/retry-first.log) |
| Process interruption | PASS offline | Prior integrated suite includes actual SIGKILL mid-second grader dispatch and after atomic COMMIT before ACK; no duplicate charge/replay and earlier commits durable. [Integrated logs](tmp/schema-qa/v3-campaign/round4/integrated/retest.log) |

Real model handwriting recognition and semantic diagram/grade accuracy remain NOT TESTED until live. Direct visual-only learner drawing grading remains intentionally unsupported, with refusal tested. No crop-byte comparison via analysis IPC; no full native-GPU/native OS input certification. All paired physical source pages indexed previously, unchanged.

### 13.2 Performance — measured experiment and rollback

Actual Pahang scanned rapid-scroll default filter, headless 4x CPU: idempotent cancellation and equal-metrics snapshot suppression eliminated duplicate question events 18/194 to 0/176 and scheme events 25/45 to 0/19; question p95 33.4 to 16.7ms, scheme 16.7 to 16.8ms; one render/42 question cancellations and one render/7 scheme cancellations unchanged. No stale paints, canvas caps preserved, both closes pass. RSS sampled peak 559 to 635MiB, after close 212 to 234MiB, initial 182MiB both. Single runs under concurrent changes are not causal performance guarantees. Stop-to-visible test: baseline Q24 nonblank paint 4181.7ms after scroll stop (21 cancellations); scheme pages 13/14/15 903/1118.3/1264.1ms. PDF.js operator-list abort grace plausibly contributes, not proven root cause. Experimental non-extending 100ms admission cooldown regressed Q24 to no paint within 8s, p95 33.4 to 66.7ms, unchanged cancellations; scheme/close not reached. **Reverted only failed cooldown**, prior dedup fixes retained. Focused PDF 30/30 pass; rebuilt renderer hash returns to earlier integrated `index-K6vVF4Rj.js`. Historical 33ms sustained MRSM target remains FAIL, rapid scan readiness PARTIAL; prior close timeout not reproduced. See [controlled performance report](tmp/schema-qa/v3-campaign/round3/performance/report.md), [failed experimental run](tmp/schema-qa/v3-campaign/round3/performance/rapid-settle-after.log), [revert unit gate](tmp/schema-qa/v3-campaign/round3/performance/cooldown-revert-unit.log). No speculative geometry/cache change.

### 13.3 Transport and live runner

Actual SDK fetch-boundary guard for API-compatible Vision, handwriting, Grader, Practice and Formatter. Both SDK retry layers maxRetries=0; exact POST model/endpoint, no route fallback/redirect, per-send durable reservation, immutable config hash, exclusive lock, fsynced highwater state/ordinal receipt, malformed/missing/deleted-tail ledger refused, sticky stop on rate/entitlement/transport and 404; abort before send denies, no refunds for uncertain dispatch. Both strict liability mode (requires real guaranteed bound) and distinct owner-authorized request-count mode (liability null, never zero) available; normal production operation unchanged. Focused 14/14 pass including actual loopback SDK paths and concurrent cap. No strict monetary cap claimed. Discovery/auth/browser/speech separate paths not part of campaign; native and Plan blocked in opt-in gate. [Transport report](tmp/schema-qa/v3-campaign/round3/budget-audit/transport-audit.md).

`qa-corpus-reference.mjs` normalizes 468 reference cases (443 potential exact, 8 source blocked, 7 non-executable, 10 review); explicit structural and review-bound mapping only, groups not identical to app units, grouped child not graded standalone. Grade accuracy denominator only exact verified numeric receipts, other outcomes separately counted. Fidelity evaluator 237 pages, 55 roots, 273 groups, 4,171 check slots all unreviewed at baseline; seven synthetic accounting tests passed. Review against original source pixels/text, no automatic semantic accuracy claim. [Fidelity baseline](tmp/schema-qa/v3-campaign/round3/fidelity/baseline.json) and [review contract](tmp/schema-qa/v3-campaign/round3/fidelity/README.md). Runner retains actual page/unit Markdown and geometry, safe diagnostics, immutable source fingerprints, durable checkpoint before admission, no replay of uncertain outcomes; partial evidence retained. Actual submitted crop bytes not exposed by IPC.

First live launch [stopped checkpoint](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208/checkpoint.json) was stopped by harness readiness, not provider failure. All five pending, zero model reservations, empty receipt dir, sticky stop preserved, no live spend. Confirmed Promise-vs-number selector bug (28 actual Putrajaya pages; awaited true) and redundant cancellable estimate returning null in real app loopback diagnostic. Fixed awaited predicate; replaced redundant estimate with exact persisted ranges and main analysis-start validation. Added regression and stage diagnostics; runner contract tests 10/10 before next attempt work; capture preserves raw page first, checks counters/provenance and separately records errors/unknowns. No real-provider result claimed. [Readiness diagnostic](tmp/schema-qa/v3-campaign/round3/live/readiness-offline.log). Old evidence not reset.

Integrated prior suite 1059 pass/1 skip included one now-reverted experimental cooldown test; fresh final suite pending. Post-revert typecheck and production build PASS [build log](tmp/schema-qa/v3-campaign/round5/integrated/build.log). Current live accuracy denominator 0/237 pages, 0/468 grading cases executed, no verified live source checks, no actual credit consumption as of first stopped attempt. Provider setup is complete; next attempt only after explicit zero-dispatch reconciliation. No comprehensive release-ready verdict.

## 14. Live v3 attempt reconciliation — terminal partial captures and current QA gates

**NO-GO / PARTIAL — snapshot 2026-12-08T17:41:21+08:00 (Malaysia time).** This section supersedes the pre-dispatch observations in §13 without changing their historical results. The campaign is active, not complete. No provider dispatch, real-profile access or runtime modification was performed for this report reconciliation.

### 14.1 Immutable attempts, prompt correction and bounded continuation

- Attempt 1 remains stopped at zero dispatch. Attempt 2 retained 50 Vision reservations and finalized Putrajaya with failures; the original [checkpoint](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt2/checkpoint.json), [parent-paper-stop latch](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt2/budget.json.stop), [failure diagnostic](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt2/failure.json) and raw extraction remain immutable. Both failed scheme pages exhausted three attempts, with `scheme unit fields` validation diagnostics. No provider-stop event was substituted or cleared.
- The bundled Vision prompt was corrected to the strict four-field scheme unit envelope (`unitId`, `isContinuation`, `schemeMaxMarks`, `schemeText`), with whole-family totals only in page-level `parentTotals`. The original correction happened during attempt 2. Attempt 3 initially failed before dispatch on carried prompt provenance; the unchanged empty ledger was safely reused after exact mixed-provenance reconciliation.
- Same logical campaign and existing imported session identities; attempt 3 has a separate ledger and checkpoint, cap 850 = 900 − 50 already reserved. Prior raw page identities and exact units/summary hashes are preserved and compared through normal app IPC; prior settled partial is not replayed. Other settled validation-only partials continue; uncertain/provider-stop outcomes fail closed. No price ceiling is claimed.

Bundled prompt hashes: old `6cd15a7721028ab83484b6b21c91ac5d2117dd1d298ad32aa4f5bfd7fe7a53be`; corrected `751111691655d476a4be34567e340bdf85f76ccfb46b36d8434ff0e383efe521`. The retained [per-page proof](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/putrajaya-inherited-prompt-change.json) pins every Vision page and its raw document SHA-256, with both approved hashes and no unknown/user prompt. Exact old inventory (43): `q:01`, `q:02`, `q:03`, `q:04`, `q:05`, `q:06`, `q:07`, `q:08`, `q:09`, `q:10`, `q:11`, `q:12`, `q:13`, `q:14`, `q:15`, `q:16`, `q:17`, `q:18`, `q:19`, `q:20`, `q:21`, `q:22`, `q:23`, `q:24`, `q:25`, `s:01`, `s:02`, `s:03`, `s:04`, `s:05`, `s:06`, `s:07`, `s:08`, `s:09`, `s:10`, `s:11`, `s:12`, `s:14`, `s:15`, `s:16`, `s:17`, `s:18`, `s:19`. Corrected inventory (3): `q:26`, `q:27`, `q:28`. `s:13` is local blank, not Vision. Inherited mixed-prompt Putrajaya is excluded from live grading (75 reference cases, 0 eligible, 0 scored).

### 14.2 Terminal extraction, request accounting and latency

| Paper / origin | Settled physical | Committed | Failed | Local blank | Vision reservations | Retry attempts | Assembled units |
|---|---:|---:|---:|---:|---:|---:|---:|
| Putrajaya / attempt2 | 47 | 45 | 2 | 1 | 50 | 4 | 37 |
| MRSM / attempt3 | 70 | 68 | 2 | 0 | 75 | 5 | 73 |
| Pahang / attempt3 | 39 | 35 | 4 | 0 | 47 | 8 | 74 |
| Selangor / attempt3 | 41 | 41 | 0 | 0 | 41 | 0 | 75 |
| **Terminal totals** | **197/237** | **189** | **8** | **1** | **213** | **17** | — |

Three captured runs are `complete_with_failures`; Selangor is `complete` with all 41 physical pages committed. Thus 4/5 papers have settled terminal captures and 1/5 has complete page processing; neither number certifies source fidelity. Exact terminal failed-page diagnostics:

- Putrajaya: `s:06` malformed_output (scheme unit fields), `s:17` malformed_output (scheme unit fields). [summary](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt2/putrajaya/extraction/summary.json); [units](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt2/putrajaya/extraction/units.json), SHA-256 `03b95effe7dd6c00360ae329eb3aad2fdf24f6a1d64c77f249d0a4f83438195a`.
- MRSM: `s:18` malformed_output (scheme continuation identity), `s:19` malformed_output (unit.unitId). [summary](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/mrsm/extraction/summary.json); [units](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/mrsm/extraction/units.json), SHA-256 `48729ac6e459d98424b96e43700f63518facb1e4e97e7186f1a4227d2cccf126`.
- Pahang: `q:08` malformed_output (unit.stimulusOnly), `q:09` empty_model_result (empty reply), `q:10` malformed_output (question sibling without parent), `q:11` malformed_output (question sibling without parent). [summary](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/pahang/extraction/summary.json); [units](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/pahang/extraction/units.json), SHA-256 `8a42048cd816c8d00bce4b67fe5010792caad8c8e9af9c595b6b59bd1afacd62`.
- Selangor: no failed pages. [summary](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/selangor/extraction/summary.json); [units](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/selangor/extraction/units.json), SHA-256 `80bb7dd04f1a00aa287e495955745d5d6ea887b17ad2164d0e6e499815eb216b`.

| Paper | Final usage records | Retained input tokens | Retained output tokens | Reported reasoning tokens | Final latency p50 / p95 |
|---|---:|---:|---:|---:|---:|
| Putrajaya | 46 | 229,921 | 20,255 | 0 | 11.161s / 15.847s |
| MRSM | 70 | 341,564 | 25,175 | 0 | 10.291s / 15.175s |
| Pahang | 39 | 182,633 | 20,524 | 0 | 13.420s / 20.947s |
| Selangor | 41 | 197,100 | 21,805 | 0 | 13.192s / 20.908s |

Read-only accounting [snapshot](tmp/schema-qa/v3-campaign/continuation/accounting/report-section14-snapshot.json) and [script](tmp/schema-qa/v3-campaign/continuation/accounting/terminal-accounting.py) reconcile every terminal receipt ordinal and role with exact page/run `modelCalls`. 951,218 input + 87,759 output tokens across 196 retained final-attempt records; 17 earlier attempts are not included. Nearest-rank latency percentiles describe retained final responses, not full retry/wall-clock time. All pricing fields are null; full billed usage and actual monetary cost are unknown. No live grade receipts.

**Ledger snapshot at 2026-12-08T17:41:21+08:00:** attempt 2 = 50, attempt 3 = 178/850 reserved (role counts `{"vision":178}`), cumulative = 228/900, remaining = 672, liability credits null. Terminal-accounted = 213; 15 further reservations are not yet allocated to settled paper captures. Ledger prefix checked against immutable config hash; active lock observed = True, stop latch observed = False. This is not a synchronized final ledger; snapshot may already have advanced. Checkpoint states: johor inflight.

### 14.3 Independent source review — not semantic grade accuracy

| Paper | Mapped leaves | Actual / mapped reviewed units | Question exact / reviewed | Markdown exact / reviewed | Adapter exact candidates / reference cases | Live scored |
|---|---:|---:|---:|---:|---:|---:|
| Putrajaya | 52/52 | 37/37 | 36/37 | 30/37 | 49/75 (all inherited cases excluded) | 0 |
| MRSM | 54/54 | 73 / 33 mapped reviewed | 13/33 | 28/33 | 21/145 before narrower grade policy | 0 |
| Pahang | review pending | 74 assembled, verdict pending | — | — | 49 reference, admission unverified | 0 |
| Selangor | review pending | 75 assembled, verdict pending | — | — | 46 reference, admission unverified | 0 |

Independent AI source comparison, not human sign-off: [Putrajaya report](tmp/schema-qa/v3-campaign/round3/source-review/putrajaya-review.md), [combined MRSM report](tmp/schema-qa/v3-campaign/round3/source-review/mrsm-review.md), [Pahang terminal inventory](tmp/schema-qa/v3-campaign/round3/source-review/pahang-terminal-review-inventory.json). Exact means grading-relevant original source content/context with typographic normalization; not byte equality or actual transmitted crop proof. MRSM has 40 wrong-paper extras from S1–2 (11 root-stimulus collisions, 29 scheme-only extras), detached shared context, incorrect cap Q7(b), missing Q9 guidance and Q10 parent/child maximum conflicts. Putrajaya has detached context, missing S6/S17, Q9(b) continuation lost at assembly, source/label/diagram discrepancies. Distinguish authentic printed source errors from model/host issues; do not rewrite the evidence. The historic review report wording about blanket full-extraction gating predates the newer partial-grade policy; candidates are not actual admitted or graded cases.

Worker 8 detailed fidelity sidecars add independent check-level failure/blocked/unreviewed denominators, distinct from the unit-level adapter above:
- Putrajaya: 430 verdict records; identity mapping 52/52, root continuity 6 pass/5 fail, group verbatim Markdown 35 pass/8 fail/9 unreviewed. [Detailed score](tmp/schema-qa/v3-campaign/round3/fidelity/putrajaya-attempt2-review-score.json); no all-check pass claimed.
- MRSM: 504 verdict records; identity mapping 54/54, root continuity 0 pass/11 fail, group verbatim Markdown 45 pass/5 fail/4 unreviewed. [Detailed score](tmp/schema-qa/v3-campaign/round3/fidelity/mrsm-attempt3-review-score.json); no all-check pass claimed.

### 14.4 Newly verified offline regressions and remaining gaps

| Gate | Result and scope |
|---|---|
| Last complete integrated run | 1061 pass, 1 skip before latest prompt, host and runner changes; [log](tmp/schema-qa/v3-campaign/round5/integrated/final-unit.log) |
| Corrected bundled prompt contract | 21/21 focused pass as reported by prime; independent log not located in this reconciliation; no fresh full suite claim |
| Host pairing/shared stimulus and marks | 47/47 focused (11 unified Vision, 14 marks, 6 Practice capture, 16 benchmark), [log](tmp/schema-qa/v3-campaign/round3/host-regression/unit.log); preserve positive stimulus even with same-number scheme-only root; no promote unrelated scheme to task, preserve closed evidence and max conflict checks. Existing captured units are not rewritten. |
| Additional real-paper graph/waveform/table ink | 9/9 actual headless desktop checks; independent strokes, erase/undo, 150% zoom, visual-only refusal, cancel mixed ink, explicit transcript replacement without merge/grade, only target ink cleared. Two mock readers, zero grades, zero errors. [log](tmp/schema-qa/v3-campaign/round4/real-ink-extra/run.log) |
| Partial-grade admission | 23/23 targeted runner/reference tests (15+8), plus isolated actual main mock 1/1: valid unit one mock call, max conflict zero additional dispatch. [log](tmp/schema-qa/v3-campaign/continuation/partial-grade-audit/applied-regression.log). No live grading. |

Runtime grade entry supports `complete_with_failures`, but the harness requires exact digest-bound independent source review, unchanged run/schema/prompt/source, committed question/stimulus/scheme spans, complete and closed Markdown/maximum, no identity/family/drift conflict, and exact ungraded current answer revision with no transport movement on read-only preflight. Inherited partial Putrajaya remains excluded. Terminal grade receipts retained without replay; blocked/inflight/uncertain admissions stop. Separate source-exact, eligible, policy-excluded and all-excluded denominators; no paid dispatch for missing/maximum-conflict cases. No grade launch while extraction lock is active.

**Remaining:** Johor terminal extraction and independent source review; Pahang and Selangor source verdicts pending at snapshot; 0/468 live grade cases; actual grade admission needs exact current source review, committed closed complete unit, no ambiguity or maximum conflict; inherited Putrajaya 75 cases excluded; Source review confirms real question-context and scheme-pairing/continuity defects; focused fixes not replayed on historical immutable captures; New integrated test/typecheck/build after latest host changes still needed; historical and targeted results cannot be summed as a fresh full run; No exact transmitted crop bytes, live handwriting recognition or direct visual-only grading; authentic paired Maths/Biology and rotated grade-bearing sources absent; Sustained frame target FAIL; desktop L3 restart/all-page warm, flash continuity/native display and long-run memory unverified; Unknown provider billing, final-attempt-only token and latency samples; no monetary cap claim. Viewer evidence remains bounded: 33ms sustained target unmet, Pahang eventual/nonblank readiness not equivalent to frame smoothness; desktop L3 warm/restart/flash and long-cycle tests remain unexecuted. [Viewer reconciliation](tmp/schema-qa/v3-campaign/round3/performance/evidence-reconciliation.md).

**Release verdict: NO-GO.** Terminal processing is not extraction accuracy, source review is not numeric grading, and focused tests are not an integrated current-build certificate. This snapshot records progress without asserting completion.

### 14.5 All-five extraction terminal — subsequent snapshot

**NO-GO / PARTIAL — 2026-12-08T18:00:26+08:00 (Malaysia time).** Subsequent snapshot; §14.1–14.4 and their original ledger/evidence remain intact. All five extraction runs are terminal; the retained [phase outcome](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/phase-outcome-extract.json) explicitly has `extractionOutcome=complete_with_validation_failures`, `extractionComplete=false`. No grade case has run.

| Paper | Settled / committed | Failed | Local blank | Calls | Retries | Assembled units |
|---|---:|---:|---:|---:|---:|---:|
| Putrajaya | 47 / 45 | 2 | 1 | 50 | 4 | 37 |
| MRSM | 70 / 68 | 2 | 0 | 75 | 5 | 73 |
| Pahang | 39 / 35 | 4 | 0 | 47 | 8 | 74 |
| Selangor | 41 / 41 | 0 | 0 | 41 | 0 | 75 |
| Johor | 40 / 40 | 0 | 0 | 41 | 1 | 40 |
| **Total** | **237 / 229** | **8** | **1** | **254** | **18** | — |

Johor: all 40 physical pages committed, 41 calls (one retry), 40 assembled units; [units](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/johor/extraction/units.json), SHA-256 `701d7ef2c7c53b851282b6e20f8c2e82c43a63c0eb14fad9b2b34e5fb5a625c6`. Complete page processing in Selangor/Johor (2/5) is not source fidelity. Earlier failures in Putrajaya/MRSM/Pahang unchanged. The manifest pins each terminal page document and state/summary/unit capture hash.

**Ledger reconciliation:** attempt 2: 50; attempt 3: 204/850; cumulative 254/900, 646 finite reservations remaining, all Vision, zero grader/formatter. Every retained ordinal/role reconciles to the exact settled per-paper modelCalls; zero unallocated reservations. No stop latch on attempt 3, no active lock at snapshot; prior stopped attempt remains intact. Liability null; not a credit or cash guarantee. [Terminal checkpoint](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/checkpoint.json) SHA-256 `09cbbe3fb6030a463ed6e5186a58a7a2a0024f0450329ff0edb8dcac60d7f567`.

| Paper | Final response samples | Input tokens | Output tokens | Final-response p50 / p95 |
|---|---:|---:|---:|---:|
| Putrajaya | 46 | 229,921 | 20,255 | 11.161s / 15.847s |
| MRSM | 70 | 341,564 | 25,175 | 10.291s / 15.175s |
| Pahang | 39 | 182,633 | 20,524 | 13.420s / 20.947s |
| Selangor | 41 | 197,100 | 21,805 | 13.192s / 20.908s |
| Johor | 40 | 192,087 | 23,536 | 15.849s / 20.434s |

All-five read-only [accounting result](tmp/schema-qa/v3-campaign/continuation/accounting/terminal-all-five.json) (exit 0, zero errors) retains 1,143,305 input + 111,295 output tokens across 236 final-attempt samples; 18 earlier model attempts are not included. Reported reasoning tokens sum to 0; pricing fields null. Full billed totals/cost unknown. Latency uses nearest-rank per-paper percentiles, not end-to-end retry timing.

**New independent source review results:**

| Paper | Mapped-unit question exact / reviewed | Markdown exact / reviewed | Adapter case admission |
|---|---:|---:|---|
| Pahang | 24/32 (7 mismatch, 1 unreviewed) | 26/32 (5 mismatch, 1 unreviewed) | 8 exact candidates, 41 review / 49; no grade |
| Selangor | 19/35 | 31/35 | 0 exact; 40 review, 3 blocked, 3 non-executable / 46 |
| Johor | Pending | Pending | 153 reference cases; unverified |

Pahang: 74 assembled units (32 mapped, 42 extras); 56 reference groups = 12 structurally exact, 39 review, 5 missing. All 74 actual rows have digest-bound reviewer decisions, not all exact. Wrong-paper objective entries and detached shared context remain; Q8–11 failed. [Independent review](tmp/schema-qa/v3-campaign/round3/source-review/pahang-review.md), [sidecar](tmp/schema-qa/v3-campaign/round3/source-review/pahang-reviews.json), [score](tmp/schema-qa/v3-campaign/round3/source-review/pahang-independent-score.json). Eight candidates precede the narrower harness partial-grade gate, not eight executed or approved grades.

Selangor: worker 5 reviewed Q1–8 (33 unit records: 25 task units, 8 wrong-paper roots); worker 8 reviewed remaining Q9–11 and extras (42 records). Independently recomputed adapter comparison from both exact evidence/reference digests with 75 unique reviewed actual IDs. Merged [sidecar](tmp/schema-qa/v3-campaign/round3/source-review/selangor-reviews.json), [comparison](tmp/schema-qa/v3-campaign/round3/source-review/selangor-reviewed-comparison.json), [reconciliation](tmp/schema-qa/v3-campaign/continuation/accounting/selangor-combined-reconciliation.json). Adapter has 52 reference groups (48 review, 1 blocked, 3 ambiguous); 41 extra units and no extra scopes. Distinct mapped-unit review denominator 35 includes an ambiguous mapping, not 35 unambiguous units. All intended parents show section mismatch; no exact grade admission. Worker 8 detailed [fidelity score](tmp/schema-qa/v3-campaign/round3/fidelity/selangor-attempt3-review-score.json) separately contains 434 check verdict records: 51/52 identity mapping, 40/41 page classification, root continuity 0 pass/11 fail, group verbatim Markdown 44 pass/3 fail/5 unreviewed. Different denominators must not be conflated with combined unit judgments. No transmitted crop bytes established.

**Additional bounded chemistry ink acceptance:** 7/7 actual isolated headless Electron checks, one mocked read (93×74 crop), zero mock grades/errors. Aligned pointer stroke in original safe structure region, exact normalized canvas retained on zoom, visual-only save/grade refusal, rewrite retention, cancel departure preservation, actual reopened run/unit identity and confirmed discard leaving no ink/saved answer. First 5/6 run retained stale-reopen failure; corrected isolated rerun passed. [Passing log](tmp/schema-qa/v3-campaign/round4/chemistry-ink/run.log), [request manifest](tmp/schema-qa/v3-campaign/round4/chemistry-ink/requests.json), [prior failure](tmp/schema-qa/v3-campaign/round4/chemistry-ink/first-run/run.log). Exact log/request/script/source/canvas hashes stored in manifest; exact request manifest confirmed by prime (session 12762, exit 0), SHA-256 `0d6d3df6db2f4fa26b237ed0835a0cf701b462e12fdc49a38ed59981b503a68a`. No live handwriting/crop-fidelity claim.

**Post-live viewer cache/restart acceptance:** worker 1 executed the existing bounded test, exit 0. Five persistent L3 hits on restart (0 cold), warm pages 5/8, 91/92 rAF samples (183 total), zero blank samples, min ink 141, zero stale paints/page errors/warm failures, both close assertions pass and no blocked requests. [Raw log](tmp/schema-qa/v3-campaign/round3/performance/cache-restart-flash.log), [reconciliation](tmp/schema-qa/v3-campaign/round3/performance/evidence-reconciliation.md). This supersedes the earlier unexecuted desktop L3 test status, but verifies partial idle warming and attached-canvas continuity only, not full all-page warm completion or absence of compositor-level white flash. Native GPU/sustained frame target and long-run memory remain unresolved.

**Remaining:** Johor source review and grade admission; 0/468 numeric grades scored; Putrajaya inherited 75 excluded; MRSM/Pahang partial-policy and current-state proof still required; Selangor zero eligible in current review. Host fixes require current integrated verification and must not silently overwrite old captures. Native performance, authentic paired maths/biology, actual provider crop bytes and billed cost remain unresolved. No completion claim.

### 14.6 Baseline live grading stopped — full receipt reconciliation

**NO-GO / PARTIAL — 2026-12-08T18:14:36+08:00 (Malaysia time).** Baseline grading used the pinned approved original build and immutable extraction evidence, not the latest source-only projection. All five extraction captures remain terminal as §14.5. No further live dispatch is authorized. The grade run stopped on the thirteenth grader reservation; no retry or replay. The original score, checkpoint, receipts, and earlier snapshots remain intact.

Original [preflight](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/baseline-grade-preflight.json) covers all 468 cases; 20 admitted after policy and safety checks (17 figure-free, 3 source-region reviewed; zero actual provider crop-byte verifications), 9 safety excluded, 439 other excluded. All 299 captured units have digest-bound independent reviewer records; this does not establish exactness or eligibility for every record.

| Paper | Reference cases | Eligible | Excluded | Attempted | Exact scored | Uncertain | Eligible unattempted |
|---|---:|---:|---:|---:|---:|---:|---:|
| Putrajaya | 75 | 0 | 75 | 0 | 0 | 0 | 0 |
| MRSM | 145 | 15 | 130 | 13 | 12 | 1 | 2 |
| Pahang | 49 | 5 | 44 | 0 | 0 | 0 | 5 |
| Selangor | 46 | 0 | 46 | 0 | 0 | 0 | 0 |
| Johor | 153 | 0 | 153 | 0 | 0 | 0 | 0 |
| **Total** | **468** | **20** | **448** | **13** | **12** | **1** | **7** |

The original [grade-score.json](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/mrsm/grade-score.json) has 12 committed scores and counts the blocked case as not attempted because the runner stops before rewriting that summary. The independent create-only [reconciled score](tmp/schema-qa/v3-campaign/continuation/accounting/baseline-grade-reconciled.json) uses all 13 on-disk receipts, exact checkpoint receipt equality, case/source/run/revision binding through the existing score adapter and exact transport ordinals 205–217. MRSM 11(c):137 is `uncertain`, `E_GRADE_RESPONSE`, checkpoint state `blocked`, reason `grade_uncertain_E_GRADE_RESPONSE`; no award/max committed for it. The generic failure diagnostic reports `unknown`, so the durable case receipt is authoritative. MRSM eligible outcomes = 12 correct, 1 uncertain, 2 not attempted (not 3). Overall 12/12 committed scored awards and maxima match independent expectations, including applicable child checks. This is a selected subset (12/468 scored, 13/20 eligible attempted), not a 100% corpus grade-accuracy claim. All 13 retained grade rows lack usage; no billed token/cost estimate for grades. No raw answer content is reproduced.

**Exact stopped ledger:** attempt 2: 50 Vision; attempt 3: 217 (204 Vision + 13 Grader); cumulative 267/900 = 254 Vision + 13 Grader, zero Formatter, 633 finite reservations remaining. Both contiguous receipt directories, config hash and checkpoint match, no unresolved accounting ordinal. Liability credits null, actual bill unknown. `parent-paper-stop` sticky latch present; `explicit_reconciliation_required` checkpoint; no lock. [Stop latch](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/budget.json.stop), [checkpoint](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/checkpoint.json), [grade log](tmp/schema-qa/v3-campaign/round3/live/v3-e2e-20261208-attempt3/grade.log). Accounting reconciliation is not permission to clear latch, spend the remainder or retry. Retained extraction token/latency totals from §14.5 unchanged; uncertain dispatch is counted, never refunded.

**Completed independent source reviews on baseline captures:**

| Paper | Actual reviewed units | Question exact / denominator | Scheme exact / denominator | Adapter exact candidates before final preflight |
|---|---:|---:|---:|---:|
| Putrajaya | 37 | 36/37 | 30/37 | 49 |
| MRSM | 73 | 13/33 | 28/33 | 21 |
| Pahang | 74 | 24/32 | 26/32 | 8 |
| Selangor | 75 | 19/35 | 31/35 | 0 |
| Johor | 40 | 38/39 | 24/39 | 0 |

Johor final independent review: all 40 actual units reviewed, 39 mapped (one extra 7(d)), question 38 exact/1 mismatch, scheme 24 exact/15 mismatch; 59 reference groups = 57 review +2 blocked, 153 grade cases = 146 review +5 blocked +2 non-executable, zero eligible on original projection. [Summary](tmp/schema-qa/v3-campaign/round3/source-review/johor-review-summary.json), [sidecar](tmp/schema-qa/v3-campaign/round3/source-review/johor-reviews.json). No source-fidelity closure from committed pages alone. Pahang and Selangor completed results as §14.5, updated detailed score references below.

- Putrajaya: 430 detailed verdict records, group identity 52 pass/0 fail, root continuity 6 pass/5 fail, Markdown 35 pass/8 fail/9 unreviewed. [Score](tmp/schema-qa/v3-campaign/round3/fidelity/putrajaya-attempt2-review-score.json).
- MRSM: 504 detailed verdict records, group identity 54 pass/0 fail, root continuity 0 pass/11 fail, Markdown 45 pass/5 fail/4 unreviewed. [Score](tmp/schema-qa/v3-campaign/round3/fidelity/mrsm-attempt3-review-score.json).
- Pahang: 428 detailed verdict records, group identity 49 pass/7 fail, root continuity 2 pass/9 fail, Markdown 38 pass/2 fail/16 unreviewed. [Score](tmp/schema-qa/v3-campaign/round3/fidelity/pahang-attempt3-review-score.json).
- Selangor: 434 detailed verdict records, group identity 51 pass/1 fail, root continuity 0 pass/11 fail, Markdown 44 pass/3 fail/5 unreviewed. [Score](tmp/schema-qa/v3-campaign/round3/fidelity/selangor-attempt3-review-score.json).
- Johor: 363 detailed verdict records, group identity 59 pass/0 fail, root continuity 5 pass/6 fail, Markdown 0 pass/0 fail/59 unreviewed. [Score](tmp/schema-qa/v3-campaign/round3/fidelity/johor-attempt3-review-score.json).

These independent AI source review denominators differ from the unit-level adapter. Johor detailed Markdown remains unreviewed in the fidelity evaluator, while the separate unit-level comparison has 39 mapped unit judgments. Do not sum or substitute these denominators.

**New offline gates and current source-only projection:**

- Uncertainty guard 24/24 focused, original patch-placement failure retained in [first log](tmp/schema-qa/v3-campaign/round7/integrated/grade-guard-first.log); latest combined safety/runner gate 25/25 (17+8) [log](tmp/schema-qa/v3-campaign/round7/integrated/safety-guard.log). Across papers terminal `needs_review` outcomes count durably, third stops after receipt/score, resume guard included. The actual baseline stopped earlier on an uncertain response, not the three-review limit.
- Section newline/slash focused source tests 58/58 (prime-reported, standalone log not located); combined section/host tests 96/96 (55 retag +11 unified Vision +16 benchmark +14 marks) from [projection report](tmp/schema-qa/v3-campaign/round7/projection/report.md). No new build or current integrated-suite result claimed.
- Source projection 1/1 [log](tmp/schema-qa/v3-campaign/round7/projection/run.log): all 257 retained files unchanged (237 raw pages +20 other extraction artifacts); all 299 units preserved, 155 evidence digests changed and 144 unchanged; no old review reused. MRSM paired 42→31 and stimulus-linked 0→33; Pahang paired 37→30 and stimulus-linked 0→23; Selangor section mismatch 35→0, structural exact reference groups 0→21; Johor section mismatch 38→1, exact groups 0→22. Remaining Johor Q8(c) crosses conflicting explicit headings, retained mismatch. Combined changes reflect stimulus/root/mark and section compatibility fixes, not new model extraction or live correctness. Fresh digest-bound reviews required; [exact counts](tmp/schema-qa/v3-campaign/round7/projection/changed-counts.json).
- Schema snapshot desktop 8/8, exact 5 initial +5 fresh mocked Vision calls, zero stale retry calls/errors; partial run pins old schema, edits flag context change, stale retry refused without data loss, reopen/cancel preserve prior run, explicit fresh analysis pins revised digest and completes selected pages. [log](tmp/schema-qa/v3-campaign/round4/schema-snapshot/run.log), [request manifest](tmp/schema-qa/v3-campaign/round4/schema-snapshot/requests.json).
- Post-revert Pahang rapid-settle actual desktop exit 0: Q24 nonblank after 3274.8 ms (54 sampled frame intervals p95 16.8 ms), 21 cancellations, 3 renders; S13/14/15 ready 1188.7/1314.3/1432.3 ms, 6 intervals p95 16.8 ms, 5 renders/4 cancellations. Zero stale/error, close passed, no blocked requests; sampled RSS 182→368→508→218 MiB. [log](tmp/schema-qa/v3-campaign/round3/performance/rapid-settle-reverted.log). Restores bounded liveness after failed cooldown; single run not a causal speedup, no general frame-budget/peak memory claim. §14.5 L3 restart/attached-canvas test remains bounded; compositor flash and sustained native performance not certified.

**Remaining:** sticky stop, one uncertain case with no replay; 448 excluded and seven eligible unattempted; current-build integration pending. Newly projected evidence cannot inherit old review digests. Actual provider crop bytes, full billed cost, live handwriting recognition, authentic Maths/Biology/rotation and native performance gaps remain. No further live calls or profile access in this reconciliation. Final integrated result will be recorded in a subsequent append, not assumed here.


### 14.7 Final integrated offline reconciliation — 2026-12-08T18:29:51+08:00

**NO-GO. Offline assignment complete within its authorized scope; release acceptance remains unmet.** This section supersedes the pending-integration status of §14.6, not the original observations. No new external request, paid inference, credential access, active-profile inspection, account-owner setup, stop reset, or uncertain replay. All 267 historical reservations, both immutable stopped ledger prefixes and the uncertain grade remain preserved.

#### Final build and confirmed fixes

- The retained baseline build was archived before rebuilding: 212 file hashes verified. Approved baseline main fingerprint `a67a6ddb3c2cbdada5bf917c1b0b96dd464eb63bdd23af95bfde280c0303f416`; corrected main fingerprint `20e5a6d19da0d406b70b98c958783df88408ac9923a2c3d8036de63712e9f757`; renderer unchanged `index-K6vVF4Rj.js`. [Build identities](tmp/schema-qa/v3-campaign/round7/integrated/build-identities.json).
- Full integrated offline gate exited 0: **1,116 passed, 1 intentional historical migration rehearsal skipped, zero failures; 94 test files passed, 1 skipped; typecheck and production build passed**. [Log](tmp/schema-qa/v3-campaign/round7/integrated/final-gates.log).
- General source fixes: retain positive stimulus-only roots as context rather than allowing a same-number unrelated scheme to become a question; preserve separated raw scheme evidence; resolve neutral empty lead-in only with explicitly closed connected required-child scope and consistent instruction; preserve conflicts instead of silently applying the smaller cap. Normalize equivalent bilingual heading separators and narrow compatible printed-mark annotations without merging distinct section IDs or conflicting explicit totals. Exact prompt envelope correction retains page-level parentTotals and four scheme fields. No paper-specific workarounds or legacy rubric compiler reinstated.
- Runner corrections: read actual awaited readiness and exact selected scope; reconcile partial extraction only with immutable terminal evidence; gate source/run/revision-bound cases, explicit safety screening, sticky stop, three settled review outcomes across papers/resume, and immediate stop for uncertain dispatch. Persist score summary including blocked receipt before throwing and retain safe typed diagnostic; historical original score was not rewritten. Actual baseline stopped on first uncertain response, not the three-review ceiling.
- Continuation metadata audit: 299 units, 171 paired, 237 pages. Putrajaya 9(b) and Pahang 9(b) are the two disconnected scheme chains; both already incomplete with maximum conflict. Zero complete disconnected chains, zero observed provenance spans crossing failed/uncommitted pages, zero paired open question/incomplete scope with resolved cap. Genuine Johor 8(c) cross-section mismatch and four Pahang section-uncertain units remain QA-ineligible. No demonstrated host basis to autojoin malformed model fragments or weaken validation. Runtime section flags remain nonblocking warnings under existing contract; QA admission is stricter. Do not claim new runtime section-only grade refusal.

| Corrected actual Electron gate (local/seeded where specified) | Result | Scope |
|---|---:|---|
| Phase 5 grading/revisions/recovery | 40/40 | Actual local grading, SIGKILL recovery, saved score/answer and Clear grade, no uncertain replay |
| Practice grading | 9/9 | Independent card, duplicate receipt, schema/digest guards |
| Retry first | 5/5 | Explicit failed-page neighbor repair, stop, preserved commits, fresh-run isolation |
| Pairing/marks/section focused | 8/8 | Actual projection of seeded records, root refusal, recovered child 5 vs scheme 2 conflict, zero inference, full restart |
| Shared figure delivery | 5/5 | Real Johor source region, seeded safe persisted records, actual linked image to local grader; one mock request, 2/2 committed, sibling and source unchanged |

Logs and hashes: [phase5](tmp/schema-qa/v3-campaign/round7/integrated/phase5-offline.log), [Practice](tmp/schema-qa/v3-campaign/round7/integrated/practice-grade-offline.log), [retry](tmp/schema-qa/v3-campaign/round7/integrated/retry-first-offline.log), [pairing](tmp/schema-qa/v3-campaign/round7/pairing-desktop/run.log), [shared figure](tmp/schema-qa/v3-campaign/round7/shared-figure/run.log). Headless CDP keyboard is not native OS input certification.

#### Immutable baseline and corrected independent source reconciliation

All 237 physical page records remain terminal: 229 committed, 8 failed. All 299 baseline assembled units have digest-bound reviewer records; not every review dimension is exact. The 257 extraction-file hashes, 13 grade receipts, 267 reservation hashes and both sticky-stop/state/checkpoint hashes match retained evidence. All 13 source paths (12 distinct hashes; 352 path-counted pages, 301 unique-content pages; 237 paired pages) independently reverified. Ten paired imports persisted; three unmatched path imports refused, 352 attached canvas visits. No new extraction or source mutation.

Source-only corrected projection preserves 299 unit identities; 155 evidence digests changed, 144 unchanged. Every changed digest has explicit current review or bounded structural/semantic exclusion accounting. 113 changed question content, 42 retained identical question/scheme content; no scheme Markdown changed. False positive scheme pairings detached: MRSM paired 42→31 and stimulus-linked 0→33; Pahang 37→30 and 0→23; Selangor 44→35 and 0→30. Selangor section mismatches 35→0, direct structurally exact groups 0→21; Johor 38→1 and 0→22. These are source projections, not new model extraction. Wrong-paper scheme-only evidence still exists.

| Paper | Original planned cases | Structural corrected candidates before fidelity/policy | Offline source-and-safety candidates | Changed digests accounted | Corrected actual grades |
|---|---:|---:|---:|---:|---:|
| Putrajaya | 75 | 52 | 0 (inherited mixed prompt) | 0 | 0 |
| MRSM | 145 | 42 | 25 | 44 | 0 |
| Pahang | 49 | 13 | 10 | 30 | 0 |
| Selangor | 46 | 26 | 23 | 44 | 0 |
| Johor | 153 | 53 | 18 | 37 | 0 |
| **Total** | **468** | **186** | **76** | **155** | **0** |

Review details: MRSM 15 candidate units freshly reviewed (25 cases exact/safety-screened); the other 29 changed units are separately accounted: 11 detached wrong-paper roots, eight safe noncandidate contexts independently reviewed (six question exact/two mismatch, eight Markdown exact), ten metadata-only semantic exclusions. Pahang four changed candidate units plus one unchanged candidate reviewed at current digest; 13 source-exact policy candidates, ten safe, three excluded; seven detached roots and 19 changed noncandidate children explicitly unreviewed for semantic fidelity. Selangor 44 changed: 15 source-reviewed safe units, 29 explicitly unreviewed; complete-state policy yields 23 exact safe cases, three withheld, not the inapplicable partial-state filter result. Johor 40 current review records, 37 drift-only digest changes; 18 safe cases, 29 structural cases withheld by conservative whole-context scope, six fidelity-blocked; original scheme omissions/mispairing and remaining cross-section mismatch persist. Exact per-unit question and Markdown judgments are in separate bound sidecars; no re-use of stale review digest.

**Every original grading case reconciled** in [case matrix](tmp/schema-qa/v3-campaign/round7/final-reconciliation/case-reconciliation.json) (468 unique case IDs, category, expected numeric awards/maxima, baseline outcome, corrected structural and source/policy/safety disposition and current evidence SHA). Baseline: 12 correct numeric, one uncertain, seven eligible not attempted, 448 excluded. Corrected (offline only): 76 screened source candidates, 75 inherited mixed-prompt exclusions, 244 nonstructural admissions refused, 55 structural candidates with fidelity/safety unproved, three policy/safety exclusions, eight source-conflict blocked, seven non-executable. Sum 468. Original category counts preserved in matrix; no numeric score extrapolation from 12/12 or structural counts. The 76 are not dispatch authorization, no corrected live grades, and source-region screening does not establish the acceptability or byte fidelity of all actual full-page attachment context. [Projection counts](tmp/schema-qa/v3-campaign/round7/projection/changed-counts.json), [corrected inventory](tmp/schema-qa/v3-campaign/round7/corrected-review/inventory.json), [MRSM candidate review](tmp/schema-qa/v3-campaign/round7/corrected-review/mrsm-worker5-corrected-summary.json), [MRSM residual](tmp/schema-qa/v3-campaign/round7/corrected-review/mrsm-worker5-corrected-noncandidate-evidence.json), [Pahang](tmp/schema-qa/v3-campaign/round7/corrected-review/pahang-worker6-corrected-summary.json), [Selangor complete state](tmp/schema-qa/v3-campaign/round7/corrected-review/selangor-worker8-complete-state-admission.json), [Johor](tmp/schema-qa/v3-campaign/round7/johor-review/johor-summary.json).

#### Figure delivery, other actual desktop workflows and performance

The actual safe shared-figure test found that grading attaches a rendered **full question page with normalized figure coordinates**, not a standalone crop. Decoded local grader attachment 1131×1600 vs independent Poppler 1132×1600; normalized compared region 386×192; after grayscale/bilinear alignment and blur radius 2, region MAE 2.109/255 and full page MAE 0.997/255, both below predefined 12. One local grader request, revision 1, 2/2, no errors or sibling/source mutation. Comparison-derived region images are not transmitted crops. Practice has separate actual crop evidence. Prior live attachment bytes remain unavailable; no crop-only or corpus pixel fidelity claim. The approved grading redesign retains linked diagrams, not a new crop-only transport requirement. [Pixel evidence](tmp/schema-qa/v3-campaign/round7/shared-figure/pixel-comparison.json).

Reuse completed v3 bounded desktop evidence rather than repeat unrelated gates: Johor real ink 9/9 (two readers, one grade), waveform/table/mixed typed+ink 9/9 (two readers, zero grade), real safe chemistry drawing restart 7/7 (one reader, zero grader; initial 5/6 readiness failure preserved), Practice recapture 22/22 (8 Vision/3 grade), real-pair replacement 13/13 (8 Vision/1 grade; earlier transient readiness refusal retained), schema snapshot 8/8 (5 initial +5 fresh Vision, zero stale retry/grade). The schema gate preserves pinned partial run/answer on changed schema and canceled fresh analysis; explicitly confirmed new run pins revised schema. Other established editor, inventory/import, rotation, handwriting, Practice archive/delete, manual repair and crash-recovery gates remain in §§11–14; do not aggregate overlapping checks or certify real OCR/model recognition from mocks.

Viewer: idempotent render cancellation and duplicate metric suppression retained; the failed 100 ms cooldown was reverted. Actual bounded post-revert rapid settle Q24 3,274.8 ms after scroll stop, 54 intervals p95 16.8 ms, 21 cancellations/3 renders; scheme pages 13/14/15 ready 1,188.7/1,314.3/1,432.3 ms. No stale/error in this run. Cache restart five L3 hits; 183 attached-canvas rAF samples, zero blank (canvas proxy, not compositor capture). Actual 20 session open/close cycles plus 20 matched idle intervals both passed; all opens had two PDF workers, three session descriptors and five canvases; all closes/idle zero. Open latency min/median/max 346/633/1,631 ms, close 150/257/557 ms. Main-process sampled RSS active baseline 180 MiB, first close 218, final 228, range 217–235; idle baseline 179, final 148. No monotonic growth or resource teardown failure in bounded run, but retained RSS versus idle is real and does not prove absence of leaks. Historical sustained MRSM frame p95 >33 ms remains FAIL; no native compositor/GPU or all-load flash absence certification. [Memory cycles](tmp/schema-qa/v3-campaign/round3/performance/memory-cycles.log), [matched idle](tmp/schema-qa/v3-campaign/round3/performance/memory-idle.log), [cache restart](tmp/schema-qa/v3-campaign/round3/performance/cache-restart-flash.log), [rapid settle](tmp/schema-qa/v3-campaign/round3/performance/rapid-settle-reverted.log), [performance reconciliation](tmp/schema-qa/v3-campaign/round3/performance/evidence-reconciliation.md).

#### Provider and release acceptance

Baseline ledger remains exactly 267/900 count reservations: 50 previous +217 attempt3 (254 Vision, 13 Grader, 0 Formatter overall). 633 unspent count reservations do not authorize any further work. All 267 receipt hashes verified and sticky stop retained. Actual monetary charge unknown: retained extraction final-attempt usage has 236 samples (1,143,305 input, 111,295 output), extra attempts and grader usage/cache breakdown absent; no full-bill estimate promoted to actual. No additional external dispatch in offline continuation.

Remaining release criteria (not passed merely because the integrated tests passed):

| Blocker | Status | Required acceptance evidence |
|---|---|---|
| V3-EXTRACT | FAIL | On a separately authorized future campaign, all applicable selected physical pages settle with correct paper identity, complete verbatim source including shared stimulus and continuation, resolved or explicitly blocked source-supported maxima, alternatives/conditions/reject rules and true section membership; independent review every applicable source dimension; no silent wrong-paper pairing, missing rubric or invented cap. Retain raw and review digests. Current evidence: 8 failed pages, 120 unrelated Paper 1 roots retained as evidence, missing text/geometry and repeated/mispaired tasks remain; projection alone does not repair extraction. |
| V3-GRADE | BLOCKED / PARTIAL | No further inference under this stopped attempt. Separately authorized safe fresh evidence and exact source/run/revision binding required for every applicable admissible case, correct award and effective maximum/child caps, all actual requests accounted, no uncertain replay or unresolved response treated as score. 12 numeric exact of 13 attempted, 7 eligible unattempted and 448 excluded at baseline; no corrected live grade. The uncertain response cause is not recoverable from retained safe diagnostics. |
| V3-IMAGE | PARTIAL | Define attachment scope explicitly, verify actual safe linked image bytes against independent source, all relevant geometry/context, and ensure any full-page context is independently acceptable; if crop-only behavior is required, separately approve and test true transmitted crops rather than post hoc regions. Scheme-exemplar geometry/vision grading needs explicit design, not fabricated transcription. One actual offline shared full-page linked image comparison passes, not a corpus or live crop claim. |
| V3-VIEWER | FAIL / PARTIAL | Reproduce equivalent MRSM/Pahang cold/warm, rapid-scroll, zoom/inversion and restart conditions on the target native desktop, repeated comparable measurements; sustain original p95 frame interval <=33 ms, bounded nonblank readiness, no visible compositor flash/stale paint, honor cache/canvas limits and resource teardown, explain retained RSS versus matched idle. Historical sustained p95 failures remain, 20-cycle resource release and bounded cache/settle pass are not native compositor or leak certification. |
| V3-SOURCE-BREADTH | BLOCKED / NOT TESTED | Supply authentic paired Mathematics and Biology and genuine rotated grade-bearing PDFs; test source extraction, physical geometry, mixed/handwritten answer review and submission. Live handwriting recognition, physical stylus/native input and visual-only learner drawing grading are not established; visual-only refusal is intentional current behavior. |
| V3-READINESS | PARTIAL | Repeat the exact real session restore/departure and disclosure timing scenario with observed current run/composer readiness, no stale answer read after ready and no transient unwanted dismissal. Bounded current schema snapshot/reopen and chemistry restart passed; earlier transient E_ANSWER_STALE and disclosure timing witnesses are retained, not silently reclassified as proven fixed. |
| V3-PROVIDER | BLOCKED | Keep immutable sticky stop and all existing reservations; no account-owner authentication/key setup, credential inspection, profile access, paid calls, stop reset or new authorization in this offline assignment. Actual charge and missing retry/grade token usage remain unknown; future owner-authorized work would need separate normal setup and verified admission, not an automatic replay. |

Final evidence index: [final verification snapshot](tmp/schema-qa/v3-campaign/round7/final-reconciliation/final-integration.json), [all-case matrix](tmp/schema-qa/v3-campaign/round7/final-reconciliation/case-reconciliation.json), [baseline archive hashes](tmp/schema-qa/v3-campaign/round7/baseline-build/original.sha256), [source capture pins](tmp/schema-qa/v3-campaign/round7/projection/baseline-hashes.json). The independently executable bounded offline work is reconciled; remaining blockers are explicit, not represented as successful tests. **Release verdict remains NO-GO.**


## Round 8 — fresh live validation (2026-12-08)

The additive [Round 8 live validation report](docs/round8-live-validation.md) records the fresh guard-aligned campaign, including 235/237 committed pages before retry, six recovered historical failures, objective-root exclusion, remaining maximum/continuation defects, and evidence-bound grading status. It supersedes only the corresponding current-status claims, not the immutable Attempt 3 or Round 7 evidence. Release acceptance remains open.

Final admitted-scope outcome: MRSM targeted retry recovered both remaining failures; **237/237 pages committed**, 243 Vision and 49 Grader reservations. **48/49 attempted cases exact**, one terminal `E_GRADE_RESPONSE` (`total_award`); no uncertain replay or provider hard stop. No committed numeric score mismatch; 419 references unadmitted. The linked Round 8 report contains full per-paper metrics, coverage boundaries and the remaining release NO-GO.


---

## Report 4

Original path: `tmp/schema-qa/closure/report-before.md`

# YapExam — simplified schema pre-release QA and debugging report

**Date:** 2026-12-08 (Malaysia). **Baseline:** `8d373ba` plus the owner's existing dirty schema/UI integration. **Verdict: NO-GO.** This report consolidates both campaign passes; the first-pass report is retained as `tmp/schema-qa/continuation/report-initial.md`. Application and tracked test code were left unchanged; all new diagnostic test variants are under `tmp/schema-qa/continuation/`. The first pass exercised headless tests, the complete corpus viewer and live source-backed samples from all five complete pairs; the continuation completes independent offline and source-audit work with zero additional live calls. Full-paper live extraction and grading remain **BLOCKED** by the three-uncertain-grade guard. Three live grading responses were rejected, two grades refused before dispatch, and no invalid mark was committed in the sampled cases. Five explicitly named E2E subjects retain the original paid-call evidence. Existing routes and user settings were not changed.

## 1. Dataset and source selection — PASS inventory / PARTIAL requested coverage

Persistent manifest: [`test-manifest.json`](test-manifest.json). 13 PDFs, 12 unique SHA-256 hashes, 352 physical pages (301 deduplicated), 5 complete pairs (10 PDFs, 237 physical pages), 3 unmatched files (2 unique). Seven image-only files, no nonzero PDF rotation metadata (0/352), one damaged but readable PDF. Poppler sample rendering 24/24; additional 12 targeted source renders passed. Languages: Malay/English on sampled source pages. No complete Mathematics or Biology pair or authentically rotated grade-bearing source; synthetic rotation fixture now tested separately. Do not count absent coverage as passing.

| Golden pair | Q / scheme physical pages | Live sample (physical pages) | Coverage |
|---|---:|---|---|
| Putrajaya Chemistry | 28 / 19 | q2; s1 | Shared diagram, simple terms, correct/incorrect |
| MRSM Chemistry | 42 / 28 | q6–7; s6 | Roman children, shared polymer diagram, alternatives |
| Pahang Chemistry | 24 / 15 | q1–2; s2 | Scanned bilingual graph, watermark, semantic/partial credit |
| Selangor Set 2 Chemistry | 23 / 18 | q7; s5–7 | Multiple worked solutions across pages, conflicting maxima |
| Johor Physics | 23 / 17 | q5; s3 | Explicit bold/required terms, conditional calculation marks |

Unmatched: both `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES*.pdf` copies are byte-identical; no scheme. `TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf` is a scheme without the question. Putrajaya question p14 has corrupt compressed streams, renders legibly; scheme p13 is visually blank. These are source issues.

## 2. Results matrix

| Area | Status | Fresh evidence and limits |
|---|---|---|
| Schema validation / headless | PASS | 1,028/1,029 tests passed, zero failed, one skipped (opt-in historical Pi migration rehearsal); 88 files passed, one skipped. Parser 32/32, service 16/16, bundled files 10/10, workspace version 10/10, rubric options 4/4, grading 60/60, manual scheme 9/9, Practice store 14/14, capture 6/6, retry-reopen 26/26, staleness 8/8, lifecycle 19/19. |
| Typecheck + production build | PASS | Both exit 0 on the initial campaign; unchanged build reused on continuation. |
| Actual import / persistence | PASS | 5/5 pairs, 10/10 source/destination hashes; picker-token replay refused, 2/2 unique unmatched imports refused, 5/5 pairs persisted across restart. |
| Corpus viewer | PASS (paint criterion) | 8/8 sessions, 352/352 canvases including 237/237 paired pages; zero recorded paint failures. Worst observed wait 835 ms; overlay opening preserved geometry. Canvas presence is not pixel-level fidelity or memory verification. |
| Extended viewer / performance | PASS (bounded viewer) | Continuation passes corrected agent-count assertion, 8 live canvases / 8,071,917 pixels (limits 8 / 32m), 0 stale paints, loading feedback, 0 unexpected network attempts. 4/4 actual synthetic rotation orientations with correct quadrant pixels. See long-viewer stress separately. |
| Motion / overlays | PASS | Three grouped assertions: startup/settings animation, 50%/10% timing/persistence, 75% zoom, overlay geometry/scroll, reduced motion, zero network attempts. |
| General desktop smoke | PASS | 147/147: core 10, providers 19, voice 27, settings 28, editors 27, UX 36. |
| Drawing/handwriting | PASS (offline fixtures) | Prior 25/25, plus 12/12 new multi-page ink persistence, selective erase/undo, zoom/scroll, cancel departure, discard isolation, exact committed text/grade across process restart. Live handwritten recognition/diagram grades BLOCKED by guard. |
| Practice | PARTIAL (real-paper display defect) | Prior 21/21 workflow and 9/9 grade/Normalize checks. MRSM Q3(b) real-paper fixture, 15/15 scripted assertions plus failed visual maximum check (15/16 overall): original 0/2 vs independent Practice 2/2, crop and shared context, idempotency, restart, reanalysis, deletion isolation. Deterministic loopback Vision/Grader, not live accuracy. |
| Failure recovery | PASS (bounded) | Prior 44/44 voice/Formatter, 5/5 retry, 14/14 connected provider. New 10/10 actual crash recovery assertions, 7/7 failure logging/export, 9/9 repair departures, 4/4 raster departure cuts. 92/92 substitute raster pages settled, 68 loopback calls + 24 local blanks; exact historical missing fixtures remain BLOCKED. |
| Rebrand / workspace | PASS | 39/39; older workspace preserved/refused. Disconnected plan 31/31 logged PASS assertions. |
| Manual scheme repair desktop | PASS (current test setup) | 28/28 grouped assertions and 9/9 departure scenarios (10/10 grouped including cleanup). Original test had impossible scroll threshold at 75% and later toast-hit obstruction; new 200% zoom for multi-page fixture and dismissal of prior toast resolves, app unchanged. |
| Extended grading desktop | PASS | 40/40 grouped assertions using scoped Settings selector; 6/6 explicit regrade assertions: revised answer invalidates prior score only, Continue gives 0/1, sibling unchanged, restart preserves grade. |
| UI bug regression suite | PASS (updated fixture) | 25 logged PASS assertions including fresh settings/persistence, filename prefill, rename, press-drag-release, custom provider catalog isolation, typed model ID restart. Corrected obsolete empty-state copy assertion only; original script unchanged. |
| Live extraction | FAIL (sampled); full corpus BLOCKED | 14/14 selected pages eventually committed, independent 20/20 unit audit: 22/22 leaf prompts represented, 20/20 printed question marks, 18/20 printed scheme maxima, 19/20 effective maxima vs scheme (18/20 vs question), 24/29 criterion mark slots, 14/20 materially complete criterion/rule text. Full live papers 0/5; 14/237 physical pages selected, remaining 223 not processed live. |
| Live grading | FAIL | 13 attempted grading cases (11 actual calls + 2 predispatch refusals), 8 matching committed award values, only 7/13 matching both award and denominator, 3 uncertain, 2 predispatch refusals. Johor 2(a) fixture uses abbreviated radiation wording; strict source eligibility ambiguous. |
| Reverse grading | FAIL — feature absent | No renderer action, preload IPC or service operation to clear committed grades alone. Explicit regrading and revision-based invalidation pass but are different. |
| Live Practice / blank answer / full-source comparisons | BLOCKED / NOT TESTED | Real-paper mock Practice isolation passed; maximum display failed; no additional paid dispatch allowed by guard. Actual blank Send live untested; independent source audit covers all retained live output only. |

Headless: `unshare -Urn sh -c 'ip link set lo up && npm test'`; Node v26.13.0; 7.52s. Desktop: `unshare -Un --map-current-user --keep-caps` with loopback and nested Xephyr :94/:95, sandbox intact. Initial root-mapped namespace caused all Electron starts to fail before CDP; this infrastructure fault was corrected, logs preserved under `tmp/schema-qa/attempt1/`. No application behavior was inferred from that failed attempt.

### Desktop commands and exit codes

Run from repository root after setting NVM Node on PATH and starting a dedicated non-root loopback-only Xephyr display as above. All logs are `tmp/schema-qa/<name>.log`.

| Log name | Command | Exit | Interpretation |
|---|---|---:|---|
| corpus-import | `node scripts/paper-corpus-import-offline.mjs test-manifest.json` | 0 | Actual import/restart |
| corpus-viewer | `node scripts/paper-corpus-e2e.mjs` | 0 | All pages |
| pdf-viewer | `node scripts/pdf-viewer-offline.mjs --synthetic --all` | 1 | Obsolete agent count; incomplete final checks |
| paper-motion | `node scripts/paper-motion-offline.mjs` | 0 | PASS |
| smoke | `node scripts/smoke.mjs` | 0 | 147/147 |
| handwriting | `node scripts/handwriting-offline.mjs` | 0 | 25/25 |
| practice | `node scripts/practice-offline.mjs` | 0 | 21/21 |
| practice-grade | `node scripts/practice-grade-offline.mjs` | 0 | 9/9 |
| retry-first | `node scripts/retry-first-offline.mjs` | 1 | Stale schema mock; diagnosed below |
| retry-current-schema2 | `node tmp/schema-qa/retry-current-schema.mjs` | 0 | 5/5 grouped checks with corrected mock only |
| chatgpt-connected | `node scripts/chatgpt-connected-offline.mjs` | 0 | 14/14 logged PASS assertions |
| manual-scheme | `node scripts/manual-scheme-repair.mjs` | 1 | Held-edge drag timeout |
| phase5 | `node scripts/phase5-offline.mjs` | 1 | Appearance palette timeout |
| rasterizer | `node scripts/rasterizer-offline.mjs` | 1 | Missing historical source fixture; BLOCKED |
| phase4 | `node scripts/phase4-offline.mjs` | 0 | 44/44 |
| chatgpt-plan | `node scripts/chatgpt-plan-offline.mjs` | 0 | 31 logged PASS assertions |
| ui-bugs | `node scripts/ui-bugs-offline.mjs` | 1 | Stale empty-state text |
| rebrand | `node scripts/yapexam-rebrand-offline.mjs` | 0 | 39/39 |

## 3. Live source-backed results

Used the existing configured API-compatible Asai route: Vision `asai/gpt-6.1-terra`; Grader and Formatter `asai/minimax-m3.1-flash`. Existing corpus script only admits ChatGPT Plan, so the QA-only copies `tmp/schema-qa/live-qa.mjs --live --smoke` and `tmp/schema-qa/live-targeted.mjs --live --targeted` pinned the actual configured route, checked catalog/hasKey via typed IPC, and captured source evidence and sanitized usage. No credential copy, route change, automatic fallback or production patch. Targeted scope was chosen to detect failures before full dispatch; original full live run was not launched once cumulative three-uncertain threshold was reached. Do not replay uncertain receipts automatically. Guard threshold was 2 new uncertain responses in targeted run because the initial smoke already had one; guard wording reports cumulative three.

| Pair | Selected pages committed | Units observed | Question printed marks | Effective maxima | Source-backed grade outcomes |
|---|---:|---:|---:|---:|---|
| Putrajaya | 2/2 | 3 | 3/3 | 3/3 | 1/2; Q1(a) 1/1, Q1(b) uncertain instead of 0 |
| MRSM | 3/3 | 2 (3 Roman children within 3(a)) | 2/2 | 1/2 | 1/2 score match; Q3(a) 0 with null max, Q3(b) uncertain instead of 2 |
| Pahang | 3/3 after repair | 7 | 7/7 | 7/7 | 5/5 incl. Q1(d) 2→1→0 revisions |
| Selangor | 4/4 | 4 | 4/4 | 4/4 scheme/fallback, one source conflict | 1/2; Q4(a) 1/1, Q4(c) predispatch E_GRADE_GROUP |
| Johor | 2/2 | 4 | 4/4 | 4/4 | 0/2; Q2(a) E_GRADE_RUBRIC, Q2(d) uncertain; guard stopped run |
| **Total** | **14/14** | **20** | **20/20** | **19/20 vs scheme; 18/20 vs question** | **8/13 matching committed scores**, 3 uncertain, 2 predispatch refusals |

The denominator counts displayed units, not individual Roman children or all 55 historical reference roots. Checked unit identity, marks and selected scheme/context evidence against the original sampled pages, not every character or every box. Four complete question roots were sampled (MRSM Q3, Pahang Q1, Selangor Q4, Johor Q2), Putrajaya Q1 and Pahang Q2 partially sampled. MRSM Q3 effective total unresolved; Selangor and Johor sources themselves disagree with printed subtotals. Full root-level 55-root comparison remains unexecuted. Pahang's selected pages contain Q1(a–d), Q2(a–c); no missing Q2(d) claim because its question falls outside the sample. No question IDs hallucinated on sampled pages. Independent continuation audit reviewed all 14 selected original pages and 20 assembled units, including exact source mark/criterion counts, mandatory rules and shared links. Full character-by-character and crop-pixel fidelity cannot be certified from the JSON summaries. See `tmp/schema-qa/continuation/source-audit.md`.

### Individual grade cases

| Case | Expected | Actual | Status |
|---|---:|---:|---|
| Putrajaya 1(a), correct process | 1 | 1 | PASS |
| Putrajaya 1(b), deliberately wrong/unknown | 0 | — | FAIL — uncertain JSON syntax |
| MRSM 3(a), unknown answer | 0 | 0, max unknown | PARTIAL — score correct, maximum missing |
| MRSM 3(b), reuse + reduced waste/production | 2 | — | FAIL — uncertain keyword_count |
| Pahang 1(a), molecule | 1 | 1 | PASS |
| Pahang 1(c), melting temperature from graph | 1 | 1 | PASS |
| Pahang 1(d), full equivalent explanation | 2 | 2 | PASS |
| Pahang 1(d), partial explanation | 1 | 1 | PASS |
| Pahang 1(d), wrong explanation | 0 | 0 | PASS |
| Selangor 4(a), correct definition | 1 | 1 | PASS |
| Selangor 4(c), complete working yielding 51 | 3 | — | FAIL — group_unresolved / E_GRADE_GROUP before dispatch |
| Johor 2(a), definition with “radiation” | 1 harness expectation; strict source credit ambiguous | — | FAIL — E_GRADE_RUBRIC before dispatch |
| Johor 2(d), correct three-half-life calculation | 2 | — | FAIL — uncertain criterion_option |

11 distinct initial answers saved, 2 additional revisions; 4/5 pairs reopened and verified persisted answers/grades. Johor reopen NOT TESTED after guard. Four of five planned case families had a primary source-backed answer, but only Pahang completed additional partial/incorrect variants; MRSM/Selangor variant admission blocked and Johor variants not reached. 11 actual grading calls, 8 committed (all matching expected score); 2 predispatch failures did not consume grader calls. No invalid grade committed. Score/max both established for 7/13 cases. Actual blank/empty Send not covered by live negative text.

## 4. Bug log — release blockers first

The following are reproducible from saved QA test sessions/evidence; do not edit production until a separate fix pass. See raw reports/logs below. Severities refer to release impact, not root-cause certainty.

| ID / severity | Reproduction, observation | Root cause hypothesis / debugging target |
|---|---|---|
| LIVE-001 / High | Putrajaya q2/s1, Q1(b), submit intentionally unknown answer, grade. Expected 0; uncertain `E_GRADE_RESPONSE`. At 04:35:41.168Z `grading.validation=json_syntax`. | Grader returned non-JSON or incomplete JSON; host JSON parser correctly refused. Raw response not retained, do not invent content. Investigate structured output contract on Asai/MiniMax. |
| LIVE-002 / High | MRSM q6–7/s6, Q3(b), submit correct reuse and reduced production/waste explanation. Expected 2; uncertain `E_GRADE_RESPONSE`, `keyword_count` at 04:38:20.894Z. | No mandatory anchors in the two extracted criteria, yet response keyword array count rejected. Inspect Grader prompt and schema response construction; retain host evidence validation. |
| LIVE-003 / High | Johor q5/s3, Q2(d), 72/24 = 3; 80×(1/2)^3 = 10 g. Expected 2; uncertain `criterion_option` at 04:42:25.586Z. | `validateGrade` requires literal option match for multiple anchorless alternatives; a semantically/equationally equivalent response can fail formatting normalization or evidence matching. Verify actual response privately before changing validator; preserve mandatory anchor integrity and printed M2 dependency. |
| LIVE-004 / High | Selangor q7/s5–7, Q4(c). Correct working yields 51, 3 marks; zero flat criteria, `group_unresolved`; E_GRADE_GROUP predispatch. | Vision/host grouping across two scheme pages and multiple alternative worked examples did not resolve. Audit P1/P2/P3 grouping and continuation stitching, no cumulative credit. |
| LIVE-005 / High | Johor q5/s3, Q2(a), abbreviated definition (strict source credit ambiguous). Criterion options empty, E_GRADE_RUBRIC predispatch. Q2(c) also has empty options (not graded). | Repeated bilingual aliases/overlapping bold phrases may be rejected by whole-phrase uniqueness checks. Inspect `verifiedOptions`, source-specific alternatives, anchor extraction. Do not bypass ambiguity. |
| EXTR-001 / High | MRSM q6–7/s6, Q3(a). Source 1+1+2=4, `questionMarks=4`, children correct, but `schemeMaxMarks=null`, effective `maximum=null`; zero grade committed with unknown max. Scheme P1/P2 text lacks the actual printed polymerisation equation example. Q3(b) preserves page-6 stimulus. | Parent maximum inference did not use printed child maxima and question maximum, and equation evidence may be incomplete. Inspect rubric capacity and mark reconciliation; do not sum mutually exclusive options. |
| EXTR-002 / High | Johor scheme p3, Q2(a–c): source explicitly includes reject clauses; Q2(b) requires nucleus wording. Extracted rows omit reject text for a/b/c and b anchors empty. No actual wrong grade demonstrated; b/c not submitted. | Vision did not preserve negative evidence/mandatory wording, potentially making an otherwise admissible rubric too permissive. Add source-specific extraction and independent negative tests. |
| EXTR-003 / Medium | Pahang s2 malformed `criterion.translation` twice then terminal first-pass failure; explicit retry recovered, 6 calls for 3 selected pages. | Translation required to be verbatim suffix; model violated this contract. `boundedValidationFeedback` whitelist does not include `criterion.translation` or `translation` path; investigate whether the exact rejection is lost on retry. |
| EXTR-004 / Medium | Selangor q7/s5–7, Q4(b) prints 1 in both; scheme max null, question fallback resolves 1. Q4(d) question 1, scheme 2, retained `mark_mismatch`, group unresolved. | Q4(b) missing explicit scheme maximum; Q4(d) source conflict genuinely present, review behavior remains untested, not a fabricated mismatch. |
| UI-001 / Low (harness; superseded by §7) | `node scripts/manual-scheme-repair.mjs` in isolated display. After opening unmatched scheme, held-edge drag never reaches p2; `drag` at script line 305, `read` at 321. | Existing reproducible scroll/selection issue or test timing; no model dispatch; capture screen coordinates/scroll state and compare input event handling. |
| UI-002 / Low (harness; superseded by §7) | `node scripts/phase5-offline.mjs`, after nine passing grading assertions, settings Appearance palette selector timeout (line 422, 477, 620). | `OverlayAppearance` still rendered by current source. Could be navigation focus/animation race; inspect actual selected tab and overlay mount, no confirmed palette logic defect. |
| QA-001 / Medium (harness) | Original `retry-first-offline.mjs` first meta parser attempts JSON.parse on separate `<exam_schema_context>` part; mock returns HTTP 500 for all requests. Diagnostic: 15 parse errors, 5/7 failed at watchdog, 0 mock logical calls. | Mock predates schema context. Temporary `retry-current-schema.mjs` selects only JSON text parts and emits options; rerun passed 5/5 retry, Stop, preserved commits, neighbor hashes and fresh-run checks. Original test still fails until fixture updated. |
| QA-002 / Low (harness) | `pdf-viewer-offline.mjs --synthetic --all` expects exactly 3 `.schema-list-item` agents at line 216; current resources contain formatter, grader, handwriting, vision (4). | Obsolete count; preceding viewer checks passed. Budget checks after this assertion not reached. |
| QA-003 / Low (harness) | `ui-bugs-offline.mjs` line 116 expects sentence about subjects holding sessions. Current `App.tsx` intentionally shows just No subjects and Create subject. | Old text assertion, not proof of regression. Remaining UI bug checks not reached. |
| QA-004 / Medium (fixture) | Rasterizer script ENOENT `paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf`; Johor Sejarah scan fixture also absent. | Historical local corpus missing. Restore original fixture or deliberately use a new source with recalibrated expectations. |
| DATA-001 / Medium (source) | Putrajaya q14 reports bad flate stream block headers in Poppler; viewer canvas paints but source completeness unverified. | Corrupt compressed source objects. App should not invent missing content. |
| DATA-002 / Low (source) | Putrajaya scheme p13 blank, Pahang duplicate/missing scheme, Perlis missing question. Johor Q2 scheme footer 4 despite parts summing 5; Selangor Q4(d) printed mismatch. | Dataset issues; maintain independent reference and safe conflict handling. |
| ENV-001 / Low (infrastructure) | Initial root-mapped `unshare -Urn` made Electron exit before CDP with root/sandbox error. | Use `--map-current-user --keep-caps` and loopback; reruns retained sandbox and passed startup. |

## 5. Provider usage and latency

All usage below is measured from the two live reports, not an estimate of unseen requests. 17 Vision starts for 14 selected pages, 5 Formatter requests, 11 Grader dispatches = **33 observed live calls**. Vision completed/failed attempt usage recorded 15/17; two retries lack usage. 5/5 Formatter and 11/11 Grader have reported usage. No external network in offline runs. Mock call counts are script-specific, not included in live cost.

| Role/model | Observed calls | Usage records | Mean reported latency | Input tokens | Output tokens | Reasoning tokens |
|---|---:|---:|---:|---:|---:|---:|
| Vision / Terra | 17 | 15 | 20.912 s (15 records) | 81,567 | 15,519 | 0 |
| Formatter / MiniMax | 5 | 5 | 0.887 s | 10,947 | 248 | 195 |
| Grader / MiniMax | 11 | 11 | 2.079 s | 47,667 | 970 | 129 |
| Total | **33** | **31** | — | **140,181** | **16,737** | **324** |

Cost: **UNKNOWN**; all 31 provider usage records reported `cost:null` and no verified account-specific tariff was available. Do not report $0 for paid calls. Token totals are lower bounds if failed Vision attempts were billed. No uncertain grade was retried. No full-corpus spend was incurred beyond these samples. Reported latency means exclude missing records and are not overall app elapsed time.

## 6. Evidence and debugging handoff

- Manifest: [`test-manifest.json`](test-manifest.json).
- Live JSON (includes actual selected page IDs, extracted question/criteria evidence, grade outcomes, test subject/session IDs and usage events): `tmp/schema-qa/2026-12-08T04-34-53-225Z-live.json` and `tmp/schema-qa/2026-12-08T04-37-48-105Z-live.json`.
- Original safe validation event for LIVE-001 (no raw provider response): `grading.validation`, `json_syntax`, 2026-12-08T04:35:41.168Z; app `yapexam-v2/logs/main.log`. Other validation events included in targeted report.
- Full viewer report: `tmp/overnight-e2e/2026-12-08T04-32-38-587Z-viewer.json` (352/352 canvases).
- Offline logs: `tmp/schema-qa/desktop-a.tsv`, `desktop-b.tsv`, `desktop-extra.tsv`; `headless.log`, `typecheck.log`, `build.log`, individual named script logs, `retry-diagnostic.log`, `retry-current-schema2.log`. Initial root-mapped failed runs retained in `attempt1/`.
- Source images: `tmp/schema-qa/contact.png`, `additional.png`, and `source-{MRSM,Pahang,Selangor,Johor}-*.png`. These are source renders rather than app failure screenshots. First-pass UI failure screenshots were not captured. Continuation captures screenshots and geometry/log diagnostics for failed manual drag, departure and stale Settings assumptions; see §7.
- Test-only harness copies in `tmp/schema-qa` are local diagnostic evidence; tracked application and test code unchanged. Original scripts still require the QA fixture fixes noted above. No build or source patch was committed.

First-pass handoff superseded by the continuation evidence below. The original live stop condition remains in force; no further live calls were made. The original UI failure labels are reclassified below where diagnostic reruns establish a harness issue.


## 7. Continuation — new offline evidence and corrected classifications

All new work uses the unchanged built app, Node v26.13.0, isolated disposable profiles and loopback-only network namespaces. Original scripts and prior logs remain unchanged. Scratch copies update fixture geometry, selectors or provider mock schema only; changes are listed here and in linked supplemental reports. Application/test source and resource diff SHA-256 at continuation start: `92a1220352f373f17910b017b518bfd4136655ba309bacd02c320d7d343f7196`. Final verification below.

| Area | Fresh result | Evidence / exact reproducibility |
|---|---|---|
| Viewer tail and budgets | PASS | `viewer-current.mjs --synthetic`, exit 0; `viewer-current.log` and [viewer report](tmp/schema-qa/continuation/viewer.md). Four filename-only agents, 8 canvases / 8,071,917 pixels, 0 stale, loading seen, independent q49/s31 events. Original 80-page sweep not unnecessarily repeated. |
| Actual synthetic rotation | PASS 4/4 | `viewer-rotated.mjs`, exit 0; `viewer-rotated.pdf` with 0/90/180/270 metadata, correct dominant quadrants TL/TR/BR/BL and portrait/landscape dimensions, 0 blocked requests. Not a real rotated exam pair. |
| Raster / compression / recovery | PASS bounded substitute | `raster-current.mjs`, `raster-mixed.mjs --close-only`, `raster-minimized.mjs --terengganu`; 92/92 successful normal pages, 68 loopback calls, 24 blank pages local, four departure cuts pass. Pahang real scans q/s2–4 substitute absent original fixtures, 2 repeats/profile (rather than 4); six-page minimize IPC case completed, native minimized state not verified. See viewer report for exact MIME, bytes, timing and logs. |
| Extended grading / overlay | PASS 40/40 | `phase5-worker2.mjs`; `grading-phase5.log`. Old global selected-tab query returned underlying Grading tab; scope to `.settings-nav`. All appearance color/opacity/reset/restart and independent disclosure assertions retained. |
| Crash recovery | PASS 10/10 | `phase5-worker2.mjs --gate-8a`; `grading-gate-8a.log`. SIGKILL held second dispatch and SIGKILL after native COMMIT before ACK; exact retained grade, resume only missing tasks, no duplicate grade/dispatch. |
| Failure logging/export | PASS 7/7 | `phase5-worker2.mjs --gate-8b`; `grading-gate-8b.log`. Two loopback 503 failures, one counted toast, safe session-scoped export, cancellation/file failure, no private markers/keys. |
| Regrade | PASS 6/6 | `regrade-worker2.mjs --regrade-worker2`; `grading-regrade.log`. Initial 1/2 and 1/1; revise second answer to incorrect, no dispatch on Send, explicit Continue gives 0/1 on both fragments, first grade unchanged, reopen retains new revision/grade. |
| Manual scheme repair | PASS 28/28 | `manual-adjusted.mjs`, `manual-adjusted-full.log`, exit 0. All 28 grouped assertions reached including multi-page repair, cancel, failed Read, manual edit invalidates stale options, explicit targeted regrading, Restore, scoped fallback 2/2, fresh analysis isolation. 6 local manual Reads, 4 local Grader calls, 3 ordinary Vision pages, 1 discovery. |
| Repair departure | PASS 9/9 scenarios + cleanup | `manual-adjusted.mjs --departure`, `manual-adjusted-departure.log`, exit 0. Close/Switch/Delete × read/open/render. Held endpoint abort, worker termination, descriptor release, no late preview/write; 3 local held Reads, no grader. |
| Handwriting persistence | PASS 12/12 | `ink-persistence.mjs`, `ink-persistence.log`, exit 0. Synthetic 40-page PDF and deterministic two-page continuation, two units, two sessions: actual pen/mouse canvas pixels, eraser and undo per unit, same normalized ink before/after zoom and distant p35 scroll, cancel departure, one scan plus one grader call commits 1/1; clears only selected ink. Confirmed departure discards unsaved strokes by design; other session remains clear; full process restart preserves exact answer and grade, no extra requests. Screens `ink-persistence.png`, `ink-restart.png`. |
| UI regression | PASS 25 logged assertions | `ui-bugs-current.mjs`, `ui-bugs-current.log`, exit 0. Corrected empty-state copy expectation to current minimal copy; original real pointer and provider tests kept. |
| Real-paper Practice | PARTIAL 15/16 | `practice-real.mjs`, `practice-real.log`, real MRSM import, deterministic loopback Vision/Grader. See worker evidence and detailed reconciliation below. |

### Manual repair failure reproduction and diagnosis (supersedes UI-001)

`manual-diagnostic.mjs` preserves original behavior and records hit target, pointer capture, page bounds, scroll extent and screenshot. At default 75% the scheme viewport is 527.53 px high; page heights are 241 px each; `scrollHeight=538`, `clientHeight=528`, maximum `scrollTop=10`. Test insists page 2 top <337.23 px but lowest reachable is 385.47 px. Actual scroll moved 0→10, pointer capture worked and two region marks appeared. This is a geometrically impossible test assertion, not failure of application edge scrolling. See `manual-full.log`, `manual-drag-failure.png`. Separate departure attempt passed Close/read, then hit `toast warning` at start of Close/open; screenshot `manual-departure-failure.png`, log `manual-departure.log`. User-facing toast can cover selection start until dismissed; no confirmed repair defect after dismissal. Test-only adaptation selects normal 200% zoom for multi-page cases (642 px page height and real scroll range), dismisses prior toasts with UI buttons, preserves existing drag and read/apply assertions. Full 28/28 and departure 9/9 pass. Original scripts remain stale; no app fix.

### Other corrected harness failures

- **UI-002 / QA-005 (Low, test)**: old global `[role=tab][aria-selected=true]` picked the paper's Grading tab instead of the floating Settings tab; scoped selector proves actual palette and persistence 40/40.
- **QA-002 (Low, test)**: four bundled agents now include handwriting; fixed count only in diagnostic copy, final viewer budgets passed.
- **QA-003 (Low, test)**: obsolete empty-subject sentence removed in current product; test now asserts actual minimal text and retains icon/action checks. Remaining model-picker/provider/rename checks passed.
- **QA-004 (Medium, fixture)**: original historical biology/history and Terengganu source PDFs absent; substituted Pahang scanned pages with source-specific counts, schema-aware mock and actual raster payload checks. Old mixed raster test expected Settings to leave paper; modern floating Settings keeps call active. Screenshot `raster-webp-failure.png` and main log. Current flow (Stay, Settings, close settings, Close paper, consent) cancels held socket and isolates next session.
- **QA-001 (Medium, test)**: original retry mock parsed schema XML reference text as JSON; corrected local mock passed all five groups in first pass. Remains original script failure until fixed.
- **FEATURE-001 (High, missing requirement)**: reverse grading standalone clear/reset is absent from GradingControls, shared IPC and grade service. See `grading.md` and source lines. Do not conflate with successful regrade or historical-grade invalidation; no endpoint to execute.

### Independent live source audit (no provider replay)

[Per-unit source audit](tmp/schema-qa/continuation/source-audit.md) verified 10/10 source file hashes against historical live inventory and inspected 14/14 admitted source pages (7 question and 7 scheme); 12 old renders match new byte-for-byte. All 20/20 assembled units compared, 22/22 leaf prompts represented (MRSM Roman children). 20/20 question-side marks match (28 total), 18/20 explicit scheme maxima match (29 source marks due Selangor conflict), 19/20 effective maxima vs scheme and 18/20 vs question. Only 24/29 source criterion mark slots retained, 14/20 materially complete positive criterion and explicit rule text; 6 deficient units. 13/13 expected shared figure references and 3/3 cross-page figure links, all stem-source links present; crop pixels and provider payload not available in live JSON. 6/10 explicit alternative-route units fully represented; 1/4 printed reject-rule units retained rules; 0/4 live reject variants tested. 11 scheme-only metadata units outside the chosen Q pages examined, not counted as missing questions or full criteria passes. This audit confirms extraction shortcomings even where page status was `complete`.

| Source area | Actual / expected | Status |
|---|---|---|
| Question leaves/hierarchy | 22/22 visible, all 20 unit IDs | PASS sampled |
| Question print marks | 20/20; 28 marks | PASS sampled |
| Explicit scheme maximum | 18/20; MRSM 3(a) and Selangor 4(b) null | FAIL |
| Effective maximum | 19/20 vs scheme; 18/20 vs question | FAIL; known source conflict |
| Criterion mark slots | 24/29 | FAIL |
| Material criterion/rule text | 14/20 | FAIL |
| Distinct explicit alternative route/form units | 6/10 | FAIL |
| Printed reject-rule text | 1/4 | FAIL |
| Shared figure links | 13/13; 3/3 cross-page | PASS metadata only |
| Source-stem page links | 20/20 | PASS metadata only |
| Live figure crop fidelity | 0/13 independently verified | NOT TESTED (no retained crop bytes) |
| Live reject-rule enforcement | 0/4 independent reject fixtures | BLOCKED |

Reproduction details for LIVE-001–005 and EXTR-001–004 remain in §4. MRSM Q3(a) missing printed equation exemplars is separate from null overall maximum; Johor 2(a) input omitted explicit radioactive modifier, so expected strict credit is ambiguous. Johor grade row identities are inferred from fixture dispatch order plus safe usage events because the guard prevented final rows/reopen; no invented scores. Live grade denominator: 7/13 complete award+max matches; 1/13 award-only with null max; 3/13 uncertain; 2/13 predispatch refused.


## 8. Real-paper Practice, stress and remaining product issues

### Practice isolation — PARTIAL (15/16 distinct checks)

[Detailed Practice evidence](tmp/schema-qa/continuation/practice.md). Actual MRSM pair (42 question and 28 scheme pages) imported byte-identically; deterministic Vision ran two four-page analyses of q5–7/s6, using source-backed Q3(b) criteria. Boundary fixtures are not full-source transcriptions. Source Q3(b) is 2 marks: recycle/reuse plus one printed explanation. Original wrong answer expected/actual 0/2; independent correct Practice attempt expected/actual 2/2, each with one shared diagram. Card count 1 after duplicate save; repeated grading attempt no dispatch. All original answer and grade state unchanged after Practice; saved card/crop/grade unchanged across process restart and fresh source analysis. Source deletion retains Practice data with null source link. Actual PNG crop checked visually against source and by hash. Total 8 loopback Vision + 2 loopback Grader calls, zero other calls/errors. All 15 scripted checks passed, but independent visual review exposed the following defect; combined 15/16, not a full pass.

**PRACTICE-001 / Medium — wrong maximum label.** Reproduce via real MRSM Q3(b), save card and open Practice. UI says `? marks` despite questionMarks=2, schemeMaxMarks=2, original grade max=2 and Practice grade 2/2. `Practice.tsx:297,346` reads only optional `marks.maximum`; update preview at 116/118 likely shares issue. Capture/store already support fallback when `marks` is absent (`practice-capture.ts:135`, `practice-store.ts:357`). Preserve explicitly unresolved maxima rather than indiscriminately overriding them. Evidence: `practice-card.png`, `practice-real-crop.png`, `practice-real.log`, `practice-real-requests.json`. No fix made.

**READY-001 / Medium — investigation, not confirmed user-facing defect.** Attempts 4–5 issued direct answer review immediately after analysis/selection; `E_ANSWER_BUSY` even once with editable textarea. Bounded pre-dispatch retry passed; no premature grade dispatch. Possible renderer readiness vs main admission race. Normal human typing path not independently failed. Evidence `practice-attempt4.log`, `practice-attempt5.log` and associated screenshots. Prior fixture/selectors corrected in test copies only.

### Gate 8c — PARTIAL, functional 10/10 on instrumented rerun, performance FAIL

[Detailed grading/stress evidence](tmp/schema-qa/continuation/grading.md). First 3/10 cycles passed, fourth timed out on initial visible 1/2 score. Instrument-only rerun kept original single click, completed 10/10 cycles (3/3 grouped assertions), one setup grade, no repeated calls, 0 stale paints/errors, max 8 live canvases, released workers/descriptors. Initial closed renderer RSS 188 MiB, maximum live 898 MiB, closed range 230–295 MiB, final closed 248 MiB; no monotonic growth demonstrated. CPU throttled 4x, GPU disabled, nested Linux display: **p95 66.8 ms / 1,820 frame intervals exceeds 33 ms historical target**. Prior historical 66.6 ms does not establish a new regression; native GPU performance untested. No general memory threshold inferred.

**PERF-001 / Medium — software frame budget exceeded.** Run `phase5-worker2-diag.mjs --gate-8c` under the documented environment; inspect `grading-gate-8c-diag.log`. Optimize/profile separately.

**UI-003 / Medium — intermittent score disclosure timeout.** Original `phase5-worker2.mjs --gate-8c` failed cycle 4 (`grading-gate-8c.log`); instrumented rerun did not reproduce, not fixed. Investigate overlay redraw invalidating disclosure or off-pane anchor positioning (`PdfViewer.tsx`, `pdf/controller.ts:#drawOverlay`, `#positionFeedback`). No original screenshot, and diagnostic screenshot hook not triggered. Do not assert root cause or score loss.

### Dataset and all-root source reference audit

[Inventory reconciliation](tmp/schema-qa/continuation/dataset.md), [55-root independent source audit](tmp/schema-qa/continuation/reference-audit.md). All 13 manifest rows match all seven checked fields (91/91), 12 unique hashes, 301/301 unique physical pages freshly rendered (352/352 path-equivalent including duplicate). 141 text-layer pages / 211 without text across paths (210 raster, one blank); 128/237 text-layer paired pages, 109/237 without. Five paired files image-only. Four sideways periodic-table appendices (Putrajaya q27–28, MRSM q41–42), but 0/352 nonzero rotation metadata and no rotated grade-bearing source identified. Synthetic rotation 4/4 supplements viewer coverage only. All 5/5 original complete pairs retained: 4 Chemistry and 1 Physics; bilingual sampled evidence on all 5. No authentic Mathematics/Biology complete pairs or additional complete original pair in accessible roots. One other approved native project root unavailable/changed; no assumption about its contents. No unrelated downloads or synthetic pairs counted toward Golden Set. Existing five satisfy size minimum, not requested subject breadth.

All 55/55 root IDs and original Q/S page ranges independently corroborated. Question mark sums agree with reference 54/55, scheme footer 54/55, unqualified three-way agreement 53/55; scheme-supported reference maxima 55/55 after using Johor row allocations instead of erroneous footer. All 108 image-only paired pages inspected via rendered margins/mark columns; text-layer ranges and root totals checked separately. This is a **source-only root-reference audit**, not per-leaf exhaustive transcription and not actual app extraction of 55 roots. Actual live retained extraction comparison remains 20/20 assembled units on 14/237 physical pages.

**DATA-003 / Medium — printed hierarchy anomalies.** Pahang S5 duplicates Q6(c)(i), S9–10 duplicates Q9(b)(ii); Selangor Q2(b) versus scheme b(i), Q3(b)(i)/(ii) versus scheme a(iii)/b, duplicate Q6(b)(ii) vs scheme b(ii)/b(iii), and Q9(a)(ii) split 3+2 vs aggregate 5. Putrajaya section A header 20 vs sum 60. Johor Q2 footer 4 vs rows 5 and Selangor Q4 question sum 6 vs scheme 7. Reproduce against original pages using ranges and source renders in `reference-audit.md`. Preserve printed ambiguity and fail closed; not automatically application defects. The damaged Putrajaya question p14 reproduced four flate errors despite render exit 0; scheme p13 truly blank. Content completeness of corrupt page unproven.


## 9. Requirement coverage and release gate

| Original requirement | Final status | Scope and remaining limitation |
|---|---|---|
| Manifest and 5–8 authentic Golden Set pairs | PARTIAL | 13/13 inventory entries verified; 5/5 complete pairs retained; missing Mathematics, Biology and authentic rotated grade-bearing sources. |
| All-source independent root references | PASS (root scope) | 55/55 identities/ranges and scheme-supported maxima; 53/55 unqualified printed agreement, conflicts documented. |
| Full corpus import, scroll and paint | PASS (paint scope) | 5/5 pairs, 10/10 hashes, 352/352 canvases; not semantic/crop validation. |
| Schema and integration | PASS (offline scope) | 1,028/1,029 headless (one skipped); build/typecheck pass; 147/147 desktop smoke. |
| Viewer budgets, rotation and raster | PARTIAL | Bounded budgets and synthetic rotation pass; 92/92 substitute raster pages, historical missing fixtures and native minimize state unverified; stress performance fails. |
| Grading, regrade, manual repair and recovery | PASS (offline scope) | 40/40 extended, 6/6 regrade, 28/28 repair, 9/9 departures, 10/10 crash, 7/7 export; no equivalent full live coverage. |
| Reverse grading | FAIL / not executable | FEATURE-001 absent in current app; no grade-only reset control or IPC. |
| Handwriting and drawing | PASS (offline scope) | 25/25 existing plus 12/12 persistence checks; exact answer/grade restart; live recognition and visual-only diagram grading not established. |
| Practice with authentic sources | PARTIAL | 15/16 checks, independent mock grades 0/2 and 2/2 as expected, source isolation preserved; maximum label defect. |
| Full live extraction and source comparison | BLOCKED / sampled FAIL | 14/237 selected pages, 223 not processed; 20/20 retained assembled units audited, 24/29 criterion slots and 14/20 materially complete rule/criterion text. 0/5 full live pairs; no fabricated denominator for unavailable unsampled extraction. |
| Live answers and grading | FAIL / further work BLOCKED | 7/13 complete grade and max matches, 1/13 award-only, 3/13 uncertain, 2/13 refused before dispatch. Three-uncertain guard remains active; blank Send, reject-rule enforcement, further variants and full live Practice not tested. |
| Provider usage and debugging handoff | PASS accounting / cost unavailable | 33 observed initial live calls, 31 usage records, zero additional live calls on continuation; actual costs unavailable. Detailed logs, source comparisons and scratch reproduction scripts preserved. |

### Severity-ranked action list (no fixes applied)

| Priority | Issue IDs | Evidence-based next action |
|---|---|---|
| High | LIVE-001, LIVE-002, LIVE-003 | Diagnose provider output JSON, keyword cardinality and equivalent alternative matching. Preserve safe rejection and no automatic replay. |
| High | LIVE-004, LIVE-005, EXTR-001, EXTR-002 | Resolve group/option ambiguity and printed maxima, preserve mandatory and rejection wording plus equation exemplars. Add source-backed negative and alternative cases. |
| High | FEATURE-001 | Implement standalone grade-only reverse/reset in a separate authorized change; then verify saved answers unchanged. |
| Medium | PRACTICE-001 | Correct effective maximum display without masking explicit unknown/conflicted maxima. |
| Medium | PERF-001, UI-003 | Profile throttled scrolling and capture intermittent disclosure lifecycle; distinguish timing issue from actual grade loss. |
| Medium | READY-001 | Investigate review IPC readiness; not yet confirmed as normal-user failure. |
| Medium | EXTR-003, EXTR-004 | Audit translation retry feedback and explicit scheme maxima/group handling. |
| Medium | DATA-001, DATA-003, QA-001, QA-004 | Preserve damaged/ambiguous source evidence, update reference flags, repair stale mock and restore historical fixtures or document substitutions. |
| Low | DATA-002, QA-002, QA-003, QA-005, UI-001, UI-002, ENV-001 | Maintain source conflict metadata and update stale test setup/selectors/geometry separately. Existing diagnostic passes do not mean original tracked harnesses fixed. |

### Final verdict: NO-GO

Offline independence, import, rendering, persistence, recovery and targeted revision flows have been exercised to the available bounded acceptance scope. Live extraction/grade correctness is not release-ready based on actual source comparisons, reverse grading is absent, Practice label and frame budget fail, and corpus coverage is incomplete. The earlier three-uncertain-grade stop is retained; further live calls are not a permissible way to resolve it. Finish the identified fixes in a separate pass, rerun failing/affected tests, obtain missing authentic source pairs and resume full live validation only after explicit clearance of the stop condition and budget. No claim that the remaining 223 paired pages were semantically processed or that all required tests passed. All new evidence is retained under `tmp/schema-qa/continuation/` alongside original logs. No application code or tracked tests were edited.


---

## Report 5

Original path: `tmp/schema-qa/closure/retained-audit.md`

# Retained evidence closure — worker 4

Scope: incremental source comparison using `continuation/source-audit.md`, the two Dec 8 live JSON reports, their corresponding original PDFs and existing source renders. No fresh provider calls, Electron launch, profile mutation, tracked edits or repeated desktop tests. The prior report establishes all 20 assembled unit identities, physical pages and question mark allocations; this addendum does not count them as new passes. Page numbers below are physical. Sources and hashes are identified in the prior report.

## Anchor and condition denominator

Counting convention: count a contiguous emphasized positive answer phrase once per printed occurrence, regardless of wrapping across lines; exclude bold task headings, P/M labels, source notes and negative rejection wording. Source schema `resources/schemas/spm-science-en.md:20–29` says emphasis is potential mandatory wording and only source-established requirements are mandatory. The following is a visual positive-emphasis candidate denominator, not a claim that every bold glyph is an independently mandatory lexical requirement. In the selected 20 assembled units, all nine candidates occur in Johor scheme physical p3. No positive answer underline identified in the other selected assembled rows. Unassembled scheme-only rows excluded (some contain emphasized words, but structured content not exported).

| Source row | Printed positive emphasis occurrences | In criterion markup | In option anchors |
|---|---:|---:|---:|
| Johor 2(a), Malay first alternative: unstable nucleus, stable, emitting radioactive radiation | 3 | 3 | 0 |
| Johor 2(a), Malay second alternative: contiguous unstable-nucleus/emission phrase across wrap, stable | 2 | 2 | 0 |
| Johor 2(c), alpha symbol once per language | 2 | 2 | 0 |
| Johor 2(d) M2, 10 g and 0.01 kg | 2 | 2 | 2 |
| Total | 9 | 9 | 2 |

Thus 9/9 positive highlighted occurrences survive display markup, 2/9 survive structured anchors; after deduplicating identical normalized highlighted phrases within a row (stable twice, alpha twice), 2/7 distinct candidates survive. There are exactly two structured anchor instances across all 24 retained criteria and 58 options, both for Johor 2(d). Johor 2(a,c) options empty; their text markup cannot substitute for explicit structured anchors under the redesigned grader. English variants of 2(a) are unbolded in print; do not invent an English anchor solely from Malay formatting. The two retained numeric anchors are verifiable source substrings.

Explicit wording condition separate from positive emphasis: Johor 2(b) requires nucleus in the instability wording, and rejects generic big nucleus; 0/1 explicit mandatory-word condition retained. This is conditional to the relevant answer route, not a universal nucleus keyword requirement across all seven alternatives. Source s3 reject/conditional rule occurrences: 2(a) one rejection; 2(b) two rejected responses (with mandatory-word clarification); 2(c) four distinct rejected notation forms; 2(d) three clauses (wrong arrow values, correct final answer with wrong working, M2 zero if M1 zero). 3/10 negative/conditional clauses retained, all in 2(d); 1/4 units with any reject instruction retains its reject text. The last two 2(d) clauses overlap in meaning but are separately printed. No negative alternatives are explicitly encoded as positive options in the retained 24 rows. No live verification of a reject/conditional case in Johor; successful enforcement remains unproved.

## Explicit positive alternatives — per-option audit

Denominator counts visibly enumerated complete answer routes/forms, preserving bilingual occurrences separately where printed, not ordinary synonymous words within a single criterion or translation-only rows. Formulae shared between languages counted once if printed once. A printed slash abbreviation counts as an occurrence but can be incomplete as a standalone option. For grouped routes, count each complete printed route once even when it spans criteria; no inference that each route is a separate mark. The following counts are independently traceable to original source renders.

| Unit / source | Printed option occurrences | Structured present | Standalone complete | Detail |
|---|---:|---:|---:|---|
| MRSM 3(a)(iii), s6 | 2 | 0 | 0 | Condensed and structural equation alternatives both missing; P1/P2 labels alone do not represent either. |
| MRSM 3(b) method, s6 | 4 | 4 | 4 | Recycle/reuse in both languages. |
| MRSM 3(b) explanation, s6 | 8 | 8 | 8 | Four resource/waste explanations in each language. |
| Pahang 2(a), s2 | 4 | 4 | 2 | Two acids in each language; Malay nitrik lacks shared Asid, English Hydrochloric lacks shared acid. Two complete standalone options, all four fragments source-verbatim. |
| Pahang 2(b), s2 | 3 | 3 | 3 | Malay name, ion formula, English name. |
| Pahang 2(c), s2 | 4 | 4 | 4 | Molecular state/no hydrogen ions in both languages. |
| Selangor 4(c), s6–7 | 2 | 0 | 0 | Two three-point sample solution routes; neither in assembled criteria. |
| Johor 2(a), s3 | 4 | 0 | 0 | Two definition phrasings in both languages survive text only. |
| Johor 2(b), s3 | 14 | 14 | 14 | Seven accepted explanations in each language; reject conditions missing separately. |
| Johor 2(c), s3 | 8 | 0 | 0 | Alpha/helium/correct nuclide symbol/alpha symbol in each language survive text only. |
| Johor 2(d) M1, s3 | 5 | 5 | 5 | Count half-lives; two exponent expressions; repeated halving; arrows. |
| Johor 2(d) M2, s3 | 2 | 2 | 2 | Both mass/unit forms. |
| Total | 60 | 44 | 42 | 16 printed occurrences missing as structured alternatives; 2 partial fragments. |

Across the 24 retained criteria, JSON contains 58 options: 44 enumerated alternatives plus 14 ordinary whole-text options (including MRSM P1/P2 generic labels). Two criteria have zero options. The 60 denominator covers 10 assembled units with explicit answer-route alternatives (12 row/subpart entries); positive option content in the criterion body can be more complete than structured options. For example, Johor 2(a,c) have 12/12 positive textual variants visible, 0/12 in structured options. MRSM 3(a)(i) basic-unit/monomer and Pahang 1(d) particles/molecules are within-phrase synonym pairs, not additional full-answer routes in this denominator; both present in criterion text. Pahang 2(a) literal check risk is an independent issue from source substring fidelity. No alternative answer execution inferred from this source audit.

## Bilingual fields and hierarchy

Of 29 expected scheme criterion slots, 21 contain separately printed Malay and English substantive wording: Putrajaya 3, MRSM 4, Pahang 7, Selangor 4 (4a/b + 4d P1/P2), Johor 3. Remaining eight slots have only Malay labels or numerical/formula content (Selangor 4c includes bilingual table labels/context but not separately translated criterion phrases). Of the 21 explicitly bilingual slots, 19 survive with both languages in criterion text, 2 lost (Selangor 4d). Of the 19 retained bilingual criteria, 15 have a dedicated translation string and 4 do not (Pahang 1a,1b,2a,2b). Thus body coverage 19/21; translation-field coverage 15/21 expected or 15/19 retained. Of 24 retained criteria total, 15 have a translation field. All 15 translation values match the substantive printed English wording; MRSM four contain source `//` delimiters where printed or within field. Some text-layer punctuation/spacing normalization and original Pahang spelling errors are not translation hallucinations. No separately printed translation exists for the five other retained criteria (MRSM 3a P1/P2, Pahang 1c, Johor 2d M1/M2); do not penalize absence. No grading-language performance inferred.

Current reports retain 6/6 expected stimulus root IDs as page evidence: Putrajaya 1, MRSM 3, Pahang 1 and 2, Selangor 4, Johor 2. Each root has null marks in page evidence, correctly identifying stimulus rather than a scoring item. Stem text is present in child `questionText` and substantively matches both printed languages in all six roots (no independent root text property exported). MRSM 3(a) child labels (i),(ii),(iii), caps 1/1/2 and respective criterion scopes match 3/3; the parent effective max is null (fail). Question prompt text bilingual on 22/22 source leaf prompts (same prior audit, no new pass); MRSM 3(b) improperly includes Q3 total 6 as tail text, but 2-point cap is correct. Root sums only for selected leaves: Putrajaya Q1 3 of full 5; MRSM Q3 6 source vs 2 known effective + one unknown parent 4; Pahang Q1 5 complete, Q2 3 of full 5; Selangor Q4 6 Q vs 7 S and effective 7; Johor Q2 5 row sum vs S footer 4. Cross-subpart context: Selangor 4(c) has common mass/formula stem but lacks O=16 from 4(b), which is needed for standalone calculation; no prior-subpart link exported. Pahang 2(b) explicitly references 2(a) and retains that reference; no actual prior response/answer context exported. Neither should be claimed to have independent prior-subpart data fidelity.

## Eleven scheme-only units visible in page evidence

These rows were extracted as metadata on admitted scheme pages but excluded from assembled evidence by selected question ranges. Counts below are incremental, not false missing-question defects. Only ID, continuation, stimulus, figureRefs and max are exported, not criterion text, options, conditions or leaf scope metadata. Positive content below is independent source expectation only.

| Source physical page / scheme unit | Source expected | Retained page-evidence max / status |
|---|---|---|
| Putrajaya s1 1(d) | Detergent effective in seawater; no scum with Ca/Mg or soluble salts, 2 | 2, match; source bold conditions/alternatives not auditable from metadata |
| Putrajaya s1 2(a) | Alloy, 1 | 1, match |
| Putrajaya s1 2(b) | Any one of malleable/ductile/soft, 1 | 1, match; selection wording unavailable |
| Putrajaya s1 2(c) | Tin, 1 | 1, match |
| Putrajaya s1 2(d) | Bronze harder than pure copper or inverse comparison, 1 | 1, match |
| Pahang s2 2(d) | No, formic acid produces one mole hydrogen ions, 2 | 2, match |
| Selangor s5 3(a) | Roman i glass characteristic 1, ii fused silica glass 1, iii glass A 1 | null, 3-point child sum unavailable in exported metadata |
| Selangor s5 3(b) | Lead glass contains lead oxide, softer/denser/heavier, high refractive index, 3 | 3, match |
| Selangor s7 5(a) | Rubber cross-links improve elasticity/quality, 1 | 1, match |
| Selangor s7 5(b) | Any one of six printed characteristics (elastic/returns shape/heat resistance/harder/stronger/oxidation resistance), 1 | 1, match; options unavailable |
| Selangor s7 5(c) | Visible child (i) structural polymer drawing, 1, alternative continues beyond admitted page | null, figureRefs=1; parent may have further children, no claim about full max |

11/11 visible metadata row families correspond to the source; 9/11 have known maxima matching printed allocations; 2/11 null. Selangor 3(a) represents three visible leaf IDs and 5(c) one visible leaf on this page, so 13 visible leaf prompts represented by 11 families. 0/11 have separately exported criterion text; 0/11 can be certified for criterion, anchor, option, bilingual or condition fidelity. Source totals and anchors for these rows not added to the assembled 29-mark denominator. Older Putrajaya report (see below) independently supplies max for five of these rows, but no raw text.

## Other retained evidence and crop limits

Workspace discovery: `find tmp -name workspace-version -o -type d -name subjects` found no matching profile. Current live harness `tmp/schema-qa/live-qa.mjs:237–239`, `live-targeted.mjs:238–240` selects XDG config or home `.config/yapexam-v2`; resolving this path reports it is outside approved `/yapexam`. No profile files, settings, credentials, or private data read; no outside-root traversal. No actual live figure pixel files or raw provider body located in approved workspace. The current report export at `live-targeted.mjs:359–366` contains figure counts, refs and source pages only, not crop boxes/pixels or full raw page payload. Therefore actual current-live crop fidelity is 0/4 source figures independently verifiable (13 unit attachments, 3 cross-page refs); prior 13/13 metadata linkage and 3/3 cross-page links remain valid. The independent mocked Practice crop `continuation/practice-real-crop.png` and hash evidence in `continuation/practice.md:20,32` verifies MRSM source geometry in that isolated offline case, not any live provider crop; no promotion to live evidence. Selangor scheme-only 5(c) figure count retained but crop unverified. Source render images are not extracted crops.

Other artifacts: current `live-smoke.log` and `live-targeted.log` duplicate the JSON stage output and add progress/diagnostic events; no raw provider body surfaced. `retry-diagnostic.log` and `retry-current-schema.log` contain failure/retry metadata; `retry-current-schema2.log` is offline loopback pass evidence. `continuation/practice-*-requests.json` are deterministic local mock request evidence, not original live provider responses. `tmp/overnight-e2e/` contains 11 older Dec 6–7 live reports, pre-current schema redesign, including two latest full-paper metadata reports. They expose analysis-unit counts/maxima, page evidence and root audit summaries, but no `extracted-evidence` stage or criterion/anchor/option text. Do not conflate versions.

For the two latest full older runs, cross-check root maximum arrays against independently verified current-source reference in `continuation/reference-audit.md:19–49`: Putrajaya `2026-12-07T00-33-40-540Z-live.json` and MRSM `2026-12-07T00-36-22-219Z-live.json` each have actual root maxima 5,5,6,7,8,9,10,10,20,20,20; 22/22 match the independent printed reference, 0 unknown. They are historical metadata evidence, not new-schema extraction passes. Putrajaya's older five scheme-only units above have Q/S/effective values 2/2/2 then 1/1/1 four times, all 5/5 matching source. MRSM older 3(a) question 4, scheme null, effective 4 (current effective null); older 3(b) 2/2/2 (current same). Old data cannot establish criterion equivalence or current behavior. No other retained current-schema page/grade bodies located. Current full 55-root extraction still unexecuted; independent root source map review already completed by separate worker.

Closure verdict: all requested comparisons possible from current retained artifacts completed, explicit inaccessible evidence recorded. Source option/anchor/translation completeness remains deficient, raw profile/crops and raw provider outputs blocked by approved-root and artifact limits. No code changes, provider calls, or additional pass claims.


---

## Report 6

Original path: `tmp/schema-qa/continuation/reference-audit.md`

# Independent root reference audit — 2026-12-08

Scope: the five complete pairs in `test-manifest.json`, original physical PDF page numbering, all 55 roots of `scripts/paper-corpus-source-map.mjs`. This is a **source-only** independent recheck; no current application extraction was performed or inferred by this worker. No providers, network, application changes, or tracked test changes.

## Results

- Root IDs 1–11 in each paper: 55/55 observed in questions and schemes. All 55 historical question and scheme page ranges match the source root content inspected. Root page range means pages containing prompts or needed context, not answer-only pages; shared boundary pages belong to both roots.
- Printed question submark sums match historical maximum on 54/55 roots. Selangor Q4 prints 6 in its subparts versus 7 on the cover and in the scheme. All 55 questions were checked; none have an unknown root sum.
- Printed scheme root totals/footers match historical maximum on 54/55 roots. Johor Q2 footer says 4, while its individual allocations and question sum are 5. Scheme-supported historical maximum (using row allocation for Johor Q2) matches 55/55; ordinary printed totals were used for other roots, not a second independent criterion-by-criterion sum for every text-layer scheme.
- Unqualified agreement of question sum, scheme footer and historical reference: 53/55; explicit source conflicts: 2/55. If the Johor erroneous footer is disregarded in favor of its printed row allocations, question and scheme maxima agree on 54/55. These are root-level results, not proof of every leaf's identity, content, criterion, required anchor or alternative. Additional hierarchy anomalies are recorded below.
- No changes recommended to the historical numerical ranges/maxima themselves; preserve the Selangor Q4 conflict flag. Add explicit source-conflict metadata for Johor Q2 footer and the newly observed numbering ambiguities when future acceptance fixtures need leaf-level comparisons. Do not silently repair printed labels or treat a root-total match as permission to grade ambiguous leaves.

## Method and evidence

`pdftotext -layout` on original question PDFs for Putrajaya, MRSM and Johor and original schemes for Putrajaya and Johor. Count bilingual mark labels once; omit section maxima, repeated English translation, and answer-only pages. Inspect root boundaries, numbered parts and scheme footers. Johor question uses combined bilingual mark labels; its Q2 individual allocation is 1+1+1+2, corroborated by question p5 and scheme p3. For the image-only source files, `pdftoppm -r 115 -png` rendered every page (108 physical pages across MRSM scheme 28, Pahang Q24/S15, Selangor Q23/S18). Margin contact sheets retain root IDs, subpart labels, mark columns and totals; they were visually inspected, with full-page renders for selected ambiguous/context pages. No OCR; no model inference. The strips omit center content, so they are not exhaustive semantic reviews. Retained evidence: `reference-renders/*-sheet*.jpg` and targeted full-page PNGs in the same directory; physical page numbers in filenames. Putrajaya Q14 rendered despite four flate stream diagnostics, and S13 rendered blank. MRSM Q17/Q26/Q28 rendered to confirm context-only pages. Text-layer scheme root totals were inspected but detailed row text was not exhaustively audited.

Each row below records independent physical ranges and the printed question submarks counted once; scheme column is the printed root footer. Historical reference is the source-map maximum; differences are deliberately preserved. `Q`/`S` denote question/scheme. A dagger indicates a source conflict.

### Putrajaya Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 2-3 | 1 | 1+1+1+2 | 5 | 5 | 5 |
| 2 | 3-4 | 1-2 | 1+1+1+1+1 | 5 | 5 | 5 |
| 3 | 5-6 | 2 | 1+1+2+2 | 6 | 6 | 6 |
| 4 | 7-8 | 3 | 1+1+1+2+2 | 7 | 7 | 7 |
| 5 | 9-10 | 4-5 | 1+1+2+2+2 | 8 | 8 | 8 |
| 6 | 11-12 | 5-6 | 1+2+2+1+3 | 9 | 9 | 9 |
| 7 | 13-15 | 7-8 | 1+1+3+3+2 | 10 | 10 | 10 |
| 8 | 16-18 | 9-10 | 1+1+3+3+2 | 10 | 10 | 10 |
| 9 | 19-20 | 11-12,14 | 3+6+5+4+2 | 20 | 20 | 20 |
| 10 | 21-23 | 15-17 | 2+2+8+6+2 | 20 | 20 | 20 |
| 11 | 24-26 | 18-19 | 3+4+5+8 | 20 | 20 | 20 |

### MRSM Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 2-3 | 4 | 1+1+1+1+1 | 5 | 5 | 5 |
| 2 | 4-5 | 5 | 1+1+1+2 | 5 | 5 | 5 |
| 3 | 6-7 | 6 | 1+1+2+2 | 6 | 6 | 6 |
| 4 | 8-9 | 7-8 | 1+1+1+2+2 | 7 | 7 | 7 |
| 5 | 10-12 | 9-10 | 1+1+1+3+2 | 8 | 8 | 8 |
| 6 | 13-14 | 11-12 | 1+1+4+3 | 9 | 9 | 9 |
| 7 | 15-18 | 13-14 | 1+1+3+3+2 | 10 | 10 | 10 |
| 8 | 19-21 | 15-16 | 1+1+3+3+2 | 10 | 10 | 10 |
| 9 | 22-24 | 17-19 | 4+3+4+6+3 | 20 | 20 | 20 |
| 10 | 25-29 | 20-23 | 1+5+2+2+1+6+3 | 20 | 20 | 20 |
| 11 | 34-36 | 24-28 | 1+2+4+5+8 | 20 | 20 | 20 |

### Pahang Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 1-2 | 2 | 1+1+1+2 | 5 | 5 | 5 |
| 2 | 2-3 | 2 | 1+1+1+2 | 5 | 5 | 5 |
| 3 | 3-4 | 3 | 2+1+1+1+1 | 6 | 6 | 6 |
| 4 | 4-6 | 3 | 1+1+1+1+1+2 | 7 | 7 | 7 |
| 5 | 7-9 | 4 | 1+1+2+1+3 | 8 | 8 | 8 |
| 6 | 9-11 | 5 | 1+1+3+3+1 | 9 | 9 | 9 |
| 7 | 12-14 | 6 | 1+1+1+2+1+1+1+2 | 10 | 10 | 10 |
| 8 | 14-16 | 7-8 | 1+1+2+3+3 | 10 | 10 | 10 |
| 9 | 17-18 | 9-10 | 2+2+6+10 | 20 | 20 | 20 |
| 10 | 19-21 | 11-13 | 2+2+3+3+2+8 | 20 | 20 | 20 |
| 11 | 22-24 | 14-15 | 3+4+5+8 | 20 | 20 | 20 |

### Selangor Set 2 Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 2-3 | 4 | 1+1+1+1+1 | 5 | 5 | 5 |
| 2 | 3-4 | 4 | 1+1+1+2 | 5 | 5 | 5 |
| 3 | 5-6 | 5 | 1+1+1+3 | 6 | 6 | 6 |
| 4 | 7 | 5-7 | 1+1+3+1 | 6 | 7 | 7 † |
| 5 | 8-9 | 7-8 | 1+1+1+3+2 | 8 | 8 | 8 |
| 6 | 10-11 | 9 | 1+1+2+2+3 | 9 | 9 | 9 |
| 7 | 12-13 | 10 | 1+1+3+3+2 | 10 | 10 | 10 |
| 8 | 14-15 | 11 | 1+3+4+2 | 10 | 10 | 10 |
| 9 | 16-18 | 12-13 | 3+3+2+4+6+2 | 20 | 20 | 20 |
| 10 | 19-21 | 13-16 | 1+1+2+10+4+2 | 20 | 20 | 20 |
| 11 | 22-23 | 17-18 | 1+2+4+5+8 | 20 | 20 | 20 |

### Johor Physics

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 4 | 2 | 1+1+1+1 | 4 | 4 | 4 |
| 2 | 5 | 3 | 1+1+1+2 | 5 | 4 | 5 † |
| 3 | 6 | 4 | 1+2+3 | 6 | 6 | 6 |
| 4 | 7-8 | 5 | 1+3+2+1+1+1 | 9 | 9 | 9 |
| 5 | 8-10 | 6-7 | 1+1+1+1+1+1+2+1 | 9 | 9 | 9 |
| 6 | 10-12 | 7-8 | 1+1+1+1+1+1+2+1 | 9 | 9 | 9 |
| 7 | 13-15 | 8-9 | 1+3+2+2+1 | 9 | 9 | 9 |
| 8 | 15-16 | 9-10 | 1+2+2+2+2 | 9 | 9 | 9 |
| 9 | 17-19 | 11-13 | 1+4+2+1+2+10 | 20 | 20 | 20 |
| 10 | 20-21 | 13-14 | 1+4+1+2+2+10 | 20 | 20 | 20 |
| 11 | 22-23 | 15-17 | 1+5+4+10 | 20 | 20 | 20 |

## Conflicts and hierarchy cautions

- Putrajaya Q p2 Section A heading prints 20 twice bilingually; Q1–8 individually total 60. Q14 belongs to Q7 and includes a visible red correction in Q7(d); text layer alone does not reliably convey a strikeout/insert. S13 is visually blank and intentionally excluded from Q9's range (S11–12,14). Four damaged flate streams reported on Q14 render despite legible text and marks; content completeness outside inspected regions is not certified.
- MRSM S1–2 are Paper 1 and S3 is Paper 2 cover; Q17 is shared table context for Q7(b) on p18; Q26 and Q28 contain diagrams/tables for Q10(b)/(c) on pp27/29, respectively. Q30–33 and Q37–40 are answer sheets (text layer); Q41–42 lack question text. Do not omit a context page merely because no mark label occurs there. S18–19 Q9(b) has a continuation without a new root; S22 Q10(c)(ii) has more candidate points than its cap of six. S27–28 Q11(d) continues across the page boundary with eight marks in total.
- Pahang S5 Q6(c)(i) label occurs twice; Question physical p11 instead has c(i) (3) and c(ii) (1). The second scheme row is consistent in marks with c(ii), but the printed identity conflicts. Pahang S9–10 Q9(b)(ii) occurs twice (3 then 4 marks), while Q p18 has three Roman prompts with one aggregate 10-mark allocation; the 3+3+4 scheme totals fit, but the third label differs. Q8(b) uses table p15 and the marked response p16; Q10(b) diagram p20 serves p21. S1 is Paper 1. Scans show bleed-through/watermarks, so marks/root IDs read from foreground rather than reverse-page ghosting.
- Selangor Q4(d) p7 prints 1, S7 awards 2 and root footer 7, cover maximum 7. Q4(c) scheme runs across S6–7 with alternative calculation methods for the same three marks. Q2(b) Q4 printed inputs produce non-integral nucleon number: `(10.81 - 11*0.8)/0.2 = 10.05`; cannot silently treat exact 10 as mathematically identical. Q2(b) versus S4 Q2(b)(i) has a single extra Roman label. Q3(b)(i) (question p6, one mark) appears as S5 Q3(a)(iii); Q3(b)(ii) three marks appears as scheme Q3(b). Q6(b)(ii) printed twice, question pp10–11, for different two-mark prompts; S9 labels them b(ii) and b(iii). Q9(a)(ii) on Q16–17 is marked 3 and 2 separately; scheme S12 aggregates 5 under same Roman label. Q10(a)(iv) scheme spans S14–16, repeating criterion labels in alternative rows; do not add variants or bilingual equivalents as extra marks. Q11(c) Q22 groups Roman prompts under one 4-mark maximum, likewise S17. S1–3 are Paper 1 cover/answers and Paper 2 cover, excluded from root ranges.
- Johor Q2 p5 sum 5, S3 printed individual 1+1+1+2=5 yet footer 4. Source scheme includes explicit required wording and dependency for Q2; footer must not override item allocation. Q5 starts question p8 with prior root ending there; Q6 starts question p10 and Q8 starts question p15, after preceding root's marks. Q9(c) Q18 is diagram context before aggregate 10-mark prompt on Q19; Q10/Q11 contain 10-mark aggregates on Q21/Q23. Scheme p10 has generic marking instructions after Q8; do not treat them as an extra question.

## Coverage limits and disposition

5/5 complete pairs, 55/55 root source identities/ranges and question/scheme maximum references checked. 0/55 actual current live-extraction roots independently compared by this worker; this report cannot turn historical evidence or successful rendering into current extraction accuracy. No exhaustive per-leaf semantic denominator, option/anchor matching, image-bounds inspection or actual grader comparison claimed. Unmatched Pahang Physics and Perlis Chemistry are outside the 55-root paired denominator. No Mathematics or Biology complete pair here. No provider calls. No source or tracked-code modifications. Source conflicts require separate adjudication before affected leaf grading is treated as correct.


---

## Report 7

Original path: `tmp/schema-qa/continuation/report-initial.md`

# YapExam — simplified schema pre-release QA and debugging report

**Date:** 2026-12-08 (Malaysia). **Baseline:** `8d373ba` plus the owner's existing dirty schema/UI integration. **Verdict: NO-GO.** Application source was not modified. The campaign ran the headless suite, real PDF import/rendering, desktop acceptance and live source-backed samples on all five complete pairs. Full-paper live extraction and grading are **BLOCKED** by the campaign's repeated-uncertain-grade guard; do not describe this report as full-paper acceptance. Three live grading responses were rejected, two other grades were refused before dispatch, and no invalid mark was committed. All test commands and nested displays have exited. Existing user settings/routes were not changed; five explicitly named E2E subjects in the v2 profile retain the paid-call evidence for debugging.

## 1. Dataset and source selection — PASS

Persistent manifest: [`test-manifest.json`](test-manifest.json). 13 PDFs, 12 unique SHA-256 hashes, 352 physical pages (301 deduplicated), 5 complete pairs (10 PDFs, 237 physical pages), 3 unmatched files (2 unique). Seven image-only files, no nonzero PDF rotation metadata (0/352), one damaged but readable PDF. Poppler sample rendering 24/24; additional 12 targeted source renders passed. Languages: Malay/English on sampled source pages. No complete Mathematics or Biology pair or rotated-PDF fixture. Do not count absent coverage as passing.

| Golden pair | Q / scheme physical pages | Live sample (physical pages) | Coverage |
|---|---:|---|---|
| Putrajaya Chemistry | 28 / 19 | q2; s1 | Shared diagram, simple terms, correct/incorrect |
| MRSM Chemistry | 42 / 28 | q6–7; s6 | Roman children, shared polymer diagram, alternatives |
| Pahang Chemistry | 24 / 15 | q1–2; s2 | Scanned bilingual graph, watermark, semantic/partial credit |
| Selangor Set 2 Chemistry | 23 / 18 | q7; s5–7 | Multiple worked solutions across pages, conflicting maxima |
| Johor Physics | 23 / 17 | q5; s3 | Explicit bold/required terms, conditional calculation marks |

Unmatched: both `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES*.pdf` copies are byte-identical; no scheme. `TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf` is a scheme without the question. Putrajaya question p14 has corrupt compressed streams, renders legibly; scheme p13 is visually blank. These are source issues.

## 2. Results matrix

| Area | Status | Fresh evidence and limits |
|---|---|---|
| Schema validation / headless | PASS | 1,028/1,029 tests passed, zero failed, one skipped (opt-in historical Pi migration rehearsal); 88 files passed, one skipped. Parser 32/32, service 16/16, bundled files 10/10, workspace version 10/10, rubric options 4/4, grading 60/60, manual scheme 9/9, Practice store 14/14, capture 6/6, retry-reopen 26/26, staleness 8/8, lifecycle 19/19. |
| Typecheck + production build | PASS | Both exit 0 on this continuation. |
| Actual import / persistence | PASS | 5/5 pairs, 10/10 source/destination hashes; picker-token replay refused, 2/2 unique unmatched imports refused, 5/5 pairs persisted across restart. |
| Corpus viewer | PASS (paint criterion) | 8/8 sessions, 352/352 canvases including 237/237 paired pages; zero recorded paint failures. Worst observed wait 835 ms; overlay opening preserved geometry. Canvas presence is not pixel-level fidelity or memory verification. |
| Extended viewer / performance | PARTIAL | Synthetic 40+40 page scroll, page map, raw-pixel-safe inversion, toolbar metrics toggles passed; blocked at obsolete 3-agent expectation (now 4). Final canvas/pixel budgets not reached. |
| Motion / overlays | PASS | Three grouped assertions: startup/settings animation, 50%/10% timing/persistence, 75% zoom, overlay geometry/scroll, reduced motion, zero network attempts. |
| General desktop smoke | PASS | 147/147: core 10, providers 19, voice 27, settings 28, editors 27, UX 36. |
| Drawing/handwriting | PASS (offline fixtures) | 25/25 assertions; undo/ink/replacement/scan cancellation and grade workflow. Live real-paper handwritten grades NOT TESTED. |
| Practice | PASS (offline fixtures) | 21/21 workflow, 9/9 independent grade/Normalize checks, stale schema changes discard responses, no mutation of source grade. Real-paper saved cards NOT TESTED. |
| Failure recovery | PASS / PARTIAL | 44/44 voice/Formatter recovery and privacy; 5/5 retry checks after adapting test-only mock, 14/14 mocked connected provider checks. Real Pahang retry recovered scheme. Legacy rasterizer corpus test BLOCKED (missing PDFs). |
| Rebrand / workspace | PASS | 39/39; older workspace preserved/refused. Disconnected plan 31/31 logged PASS assertions. |
| Manual scheme repair desktop | FAIL | 1 assertion passed, timed out while held-edge drag should reach page 2; model not dispatched. |
| Extended grading desktop | PARTIAL | 9 assertions passed (grading, Stop, feedback/review); timed out on Appearance palette. |
| UI bug regression suite | PARTIAL | First welcome assertion passed; second checks obsolete empty-subject copy; remainder NOT TESTED. |
| Live extraction | PARTIAL | 5/5 pairs sampled, 14/14 selected pages ultimately committed, 20 displayed gradable units. Full paper extraction 0/5; 14/237 physical pages selected. |
| Live grading | FAIL | 13 expected grading cases submitted across five pairs incl. revisions; 8 matching committed scores, 3 uncertain, 2 predispatch refusals; one committed score had unknown overall maximum. |
| Live reverse grading / live Practice / blank answer | NOT TESTED | Relevant offline evidence exists; no live real-paper execution before guard. Pahang revised answers were regraded, not reverse grading. |

Headless: `unshare -Urn sh -c 'ip link set lo up && npm test'`; Node v26.13.0; 7.52s. Desktop: `unshare -Un --map-current-user --keep-caps` with loopback and nested Xephyr :94/:95, sandbox intact. Initial root-mapped namespace caused all Electron starts to fail before CDP; this infrastructure fault was corrected, logs preserved under `tmp/schema-qa/attempt1/`. No application behavior was inferred from that failed attempt.

### Desktop commands and exit codes

Run from repository root after setting NVM Node on PATH and starting a dedicated non-root loopback-only Xephyr display as above. All logs are `tmp/schema-qa/<name>.log`.

| Log name | Command | Exit | Interpretation |
|---|---|---:|---|
| corpus-import | `node scripts/paper-corpus-import-offline.mjs test-manifest.json` | 0 | Actual import/restart |
| corpus-viewer | `node scripts/paper-corpus-e2e.mjs` | 0 | All pages |
| pdf-viewer | `node scripts/pdf-viewer-offline.mjs --synthetic --all` | 1 | Obsolete agent count; incomplete final checks |
| paper-motion | `node scripts/paper-motion-offline.mjs` | 0 | PASS |
| smoke | `node scripts/smoke.mjs` | 0 | 147/147 |
| handwriting | `node scripts/handwriting-offline.mjs` | 0 | 25/25 |
| practice | `node scripts/practice-offline.mjs` | 0 | 21/21 |
| practice-grade | `node scripts/practice-grade-offline.mjs` | 0 | 9/9 |
| retry-first | `node scripts/retry-first-offline.mjs` | 1 | Stale schema mock; diagnosed below |
| retry-current-schema2 | `node tmp/schema-qa/retry-current-schema.mjs` | 0 | 5/5 grouped checks with corrected mock only |
| chatgpt-connected | `node scripts/chatgpt-connected-offline.mjs` | 0 | 14/14 logged PASS assertions |
| manual-scheme | `node scripts/manual-scheme-repair.mjs` | 1 | Held-edge drag timeout |
| phase5 | `node scripts/phase5-offline.mjs` | 1 | Appearance palette timeout |
| rasterizer | `node scripts/rasterizer-offline.mjs` | 1 | Missing historical source fixture; BLOCKED |
| phase4 | `node scripts/phase4-offline.mjs` | 0 | 44/44 |
| chatgpt-plan | `node scripts/chatgpt-plan-offline.mjs` | 0 | 31 logged PASS assertions |
| ui-bugs | `node scripts/ui-bugs-offline.mjs` | 1 | Stale empty-state text |
| rebrand | `node scripts/yapexam-rebrand-offline.mjs` | 0 | 39/39 |

## 3. Live source-backed results

Used the existing configured API-compatible Asai route: Vision `asai/gpt-6.1-terra`; Grader and Formatter `asai/minimax-m3.1-flash`. Existing corpus script only admits ChatGPT Plan, so the QA-only copies `tmp/schema-qa/live-qa.mjs --live --smoke` and `tmp/schema-qa/live-targeted.mjs --live --targeted` pinned the actual configured route, checked catalog/hasKey via typed IPC, and captured source evidence and sanitized usage. No credential copy, route change, automatic fallback or production patch. Targeted scope was chosen to detect failures before full dispatch; original full live run was not launched once cumulative three-uncertain threshold was reached. Do not replay uncertain receipts automatically. Guard threshold was 2 new uncertain responses in targeted run because the initial smoke already had one; guard wording reports cumulative three.

| Pair | Selected pages committed | Units observed | Question printed marks | Effective maxima | Source-backed grade outcomes |
|---|---:|---:|---:|---:|---|
| Putrajaya | 2/2 | 3 | 3/3 | 3/3 | 1/2; Q1(a) 1/1, Q1(b) uncertain instead of 0 |
| MRSM | 3/3 | 2 (3 Roman children within 3(a)) | 2/2 | 1/2 | 1/2 score match; Q3(a) 0 with null max, Q3(b) uncertain instead of 2 |
| Pahang | 3/3 after repair | 7 | 7/7 | 7/7 | 5/5 incl. Q1(d) 2→1→0 revisions |
| Selangor | 4/4 | 4 | 4/4 | 4/4 scheme/fallback, one source conflict | 1/2; Q4(a) 1/1, Q4(c) predispatch E_GRADE_GROUP |
| Johor | 2/2 | 4 | 4/4 | 4/4 | 0/2; Q2(a) E_GRADE_RUBRIC, Q2(d) uncertain; guard stopped run |
| **Total** | **14/14** | **20** | **20/20** | **19/20** (one conflict retained) | **8/13 matching committed scores**, 3 uncertain, 2 predispatch refusals |

The denominator counts displayed units, not individual Roman children or all 55 historical reference roots. Checked unit identity, marks and selected scheme/context evidence against the original sampled pages, not every character or every box. Four complete roots were sampled (MRSM Q3, Pahang Q1, Selangor Q4, Johor Q2), Putrajaya Q1 and Pahang Q2 partially sampled. MRSM Q3 effective total unresolved; Selangor and Johor sources themselves disagree with printed subtotals. Full root-level 55-root comparison remains unexecuted. Pahang's selected pages contain Q1(a–d), Q2(a–c); no missing Q2(d) claim because its question falls outside the sample. No question IDs hallucinated on sampled pages. Full text accuracy, diagram boundaries, every anchor and every scheme alternative are not exhaustively certified.

### Individual grade cases

| Case | Expected | Actual | Status |
|---|---:|---:|---|
| Putrajaya 1(a), correct process | 1 | 1 | PASS |
| Putrajaya 1(b), deliberately wrong/unknown | 0 | — | FAIL — uncertain JSON syntax |
| MRSM 3(a), unknown answer | 0 | 0, max unknown | PARTIAL — score correct, maximum missing |
| MRSM 3(b), reuse + reduced waste/production | 2 | — | FAIL — uncertain keyword_count |
| Pahang 1(a), molecule | 1 | 1 | PASS |
| Pahang 1(c), melting temperature from graph | 1 | 1 | PASS |
| Pahang 1(d), full equivalent explanation | 2 | 2 | PASS |
| Pahang 1(d), partial explanation | 1 | 1 | PASS |
| Pahang 1(d), wrong explanation | 0 | 0 | PASS |
| Selangor 4(a), correct definition | 1 | 1 | PASS |
| Selangor 4(c), complete working yielding 51 | 3 | — | FAIL — group_unresolved / E_GRADE_GROUP before dispatch |
| Johor 2(a), correct definition | 1 | — | FAIL — E_GRADE_RUBRIC before dispatch |
| Johor 2(d), correct three-half-life calculation | 2 | — | FAIL — uncertain criterion_option |

11 distinct initial answers saved, 2 additional revisions; 4/5 pairs reopened and verified persisted answers/grades. Johor reopen NOT TESTED after guard. Four of five planned case families had a primary source-backed answer, but only Pahang completed additional partial/incorrect variants; MRSM/Selangor variant admission blocked and Johor variants not reached. 11 actual grading calls, 8 committed (all matching expected score); 2 predispatch failures did not consume grader calls. No invalid grade committed. Score/max both established for 7/13 cases. Actual blank/empty Send not covered by live negative text.

## 4. Bug log — release blockers first

The following are reproducible from saved QA test sessions/evidence; do not edit production until a separate fix pass. See raw reports/logs below. Severities refer to release impact, not root-cause certainty.

| ID / severity | Reproduction, observation | Root cause hypothesis / debugging target |
|---|---|---|
| LIVE-001 / High | Putrajaya q2/s1, Q1(b), submit intentionally unknown answer, grade. Expected 0; uncertain `E_GRADE_RESPONSE`. At 04:35:41.168Z `grading.validation=json_syntax`. | Grader returned non-JSON or incomplete JSON; host JSON parser correctly refused. Raw response not retained, do not invent content. Investigate structured output contract on Asai/MiniMax. |
| LIVE-002 / High | MRSM q6–7/s6, Q3(b), submit correct reuse and reduced production/waste explanation. Expected 2; uncertain `E_GRADE_RESPONSE`, `keyword_count` at 04:38:20.894Z. | No mandatory anchors in the two extracted criteria, yet response keyword array count rejected. Inspect Grader prompt and schema response construction; retain host evidence validation. |
| LIVE-003 / High | Johor q5/s3, Q2(d), 72/24 = 3; 80×(1/2)^3 = 10 g. Expected 2; uncertain `criterion_option` at 04:42:25.586Z. | `validateGrade` requires literal option match for multiple anchorless alternatives; a semantically/equationally equivalent response can fail formatting normalization or evidence matching. Verify actual response privately before changing validator; preserve mandatory anchor integrity and printed M2 dependency. |
| LIVE-004 / High | Selangor q7/s5–7, Q4(c). Correct working yields 51, 3 marks; zero flat criteria, `group_unresolved`; E_GRADE_GROUP predispatch. | Vision/host grouping across two scheme pages and multiple alternative worked examples did not resolve. Audit P1/P2/P3 grouping and continuation stitching, no cumulative credit. |
| LIVE-005 / High | Johor q5/s3, Q2(a), correct definition. Criterion options empty, E_GRADE_RUBRIC predispatch. Q2(c) also has empty options (not graded). | Repeated bilingual aliases/overlapping bold phrases may be rejected by whole-phrase uniqueness checks. Inspect `verifiedOptions`, source-specific alternatives, anchor extraction. Do not bypass ambiguity. |
| EXTR-001 / High | MRSM q6–7/s6, Q3(a). Source 1+1+2=4, `questionMarks=4`, children correct, but `schemeMaxMarks=null`, effective `maximum=null`; zero grade committed with unknown max. Scheme P1/P2 text lacks the actual printed polymerisation equation example. Q3(b) preserves page-6 stimulus. | Parent maximum inference did not use printed child maxima and question maximum, and equation evidence may be incomplete. Inspect rubric capacity and mark reconciliation; do not sum mutually exclusive options. |
| EXTR-002 / High | Johor scheme p3, Q2(a–c): source explicitly includes reject clauses; Q2(b) requires nucleus wording. Extracted rows omit reject text for a/b/c and b anchors empty. No actual wrong grade demonstrated; b/c not submitted. | Vision did not preserve negative evidence/mandatory wording, potentially making an otherwise admissible rubric too permissive. Add source-specific extraction and independent negative tests. |
| EXTR-003 / Medium | Pahang s2 malformed `criterion.translation` twice then terminal first-pass failure; explicit retry recovered, 6 calls for 3 selected pages. | Translation required to be verbatim suffix; model violated this contract. `boundedValidationFeedback` whitelist does not include `criterion.translation` or `translation` path; investigate whether the exact rejection is lost on retry. |
| EXTR-004 / Medium | Selangor q7/s5–7, Q4(b) prints 1 in both; scheme max null, question fallback resolves 1. Q4(d) question 1, scheme 2, retained `mark_mismatch`, group unresolved. | Q4(b) missing explicit scheme maximum; Q4(d) source conflict genuinely present, review behavior remains untested, not a fabricated mismatch. |
| UI-001 / High | `node scripts/manual-scheme-repair.mjs` in isolated display. After opening unmatched scheme, held-edge drag never reaches p2; `drag` at script line 305, `read` at 321. | Existing reproducible scroll/selection issue or test timing; no model dispatch; capture screen coordinates/scroll state and compare input event handling. |
| UI-002 / Medium | `node scripts/phase5-offline.mjs`, after nine passing grading assertions, settings Appearance palette selector timeout (line 422, 477, 620). | `OverlayAppearance` still rendered by current source. Could be navigation focus/animation race; inspect actual selected tab and overlay mount, no confirmed palette logic defect. |
| QA-001 / Medium (harness) | Original `retry-first-offline.mjs` first meta parser attempts JSON.parse on separate `<exam_schema_context>` part; mock returns HTTP 500 for all requests. Diagnostic: 15 parse errors, 5/7 failed at watchdog, 0 mock logical calls. | Mock predates schema context. Temporary `retry-current-schema.mjs` selects only JSON text parts and emits options; rerun passed 5/5 retry, Stop, preserved commits, neighbor hashes and fresh-run checks. Original test still fails until fixture updated. |
| QA-002 / Low (harness) | `pdf-viewer-offline.mjs --synthetic --all` expects exactly 3 `.schema-list-item` agents at line 216; current resources contain formatter, grader, handwriting, vision (4). | Obsolete count; preceding viewer checks passed. Budget checks after this assertion not reached. |
| QA-003 / Low (harness) | `ui-bugs-offline.mjs` line 116 expects sentence about subjects holding sessions. Current `App.tsx` intentionally shows just No subjects and Create subject. | Old text assertion, not proof of regression. Remaining UI bug checks not reached. |
| QA-004 / Medium (fixture) | Rasterizer script ENOENT `paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf`; Johor Sejarah scan fixture also absent. | Historical local corpus missing. Restore original fixture or deliberately use a new source with recalibrated expectations. |
| DATA-001 / Medium (source) | Putrajaya q14 reports bad flate stream block headers in Poppler; viewer canvas paints but source completeness unverified. | Corrupt compressed source objects. App should not invent missing content. |
| DATA-002 / Low (source) | Putrajaya scheme p13 blank, Pahang duplicate/missing scheme, Perlis missing question. Johor Q2 scheme footer 4 despite parts summing 5; Selangor Q4(d) printed mismatch. | Dataset issues; maintain independent reference and safe conflict handling. |
| ENV-001 / Low (infrastructure) | Initial root-mapped `unshare -Urn` made Electron exit before CDP with root/sandbox error. | Use `--map-current-user --keep-caps` and loopback; reruns retained sandbox and passed startup. |

## 5. Provider usage and latency

All usage below is measured from the two live reports, not an estimate of unseen requests. 17 Vision starts for 14 selected pages, 5 Formatter requests, 11 Grader dispatches = **33 observed live calls**. Vision completed/failed attempt usage recorded 15/17; two retries lack usage. 5/5 Formatter and 11/11 Grader have reported usage. No external network in offline runs. Mock call counts are script-specific, not included in live cost.

| Role/model | Observed calls | Usage records | Mean reported latency | Input tokens | Output tokens | Reasoning tokens |
|---|---:|---:|---:|---:|---:|---:|
| Vision / Terra | 17 | 15 | 20.912 s (15 records) | 81,567 | 15,519 | 0 |
| Formatter / MiniMax | 5 | 5 | 0.887 s | 10,947 | 248 | 195 |
| Grader / MiniMax | 11 | 11 | 2.079 s | 47,667 | 970 | 129 |
| Total | **33** | **31** | — | **140,181** | **16,737** | **324** |

Cost: **UNKNOWN**; all 31 provider usage records reported `cost:null` and no verified account-specific tariff was available. Do not report $0 for paid calls. Token totals are lower bounds if failed Vision attempts were billed. No uncertain grade was retried. No full-corpus spend was incurred beyond these samples. Reported latency means exclude missing records and are not overall app elapsed time.

## 6. Evidence and debugging handoff

- Manifest: [`test-manifest.json`](test-manifest.json).
- Live JSON (includes actual selected page IDs, extracted question/criteria evidence, grade outcomes, test subject/session IDs and usage events): `tmp/schema-qa/2026-12-08T04-34-53-225Z-live.json` and `tmp/schema-qa/2026-12-08T04-37-48-105Z-live.json`.
- Original safe validation event for LIVE-001 (no raw provider response): `grading.validation`, `json_syntax`, 2026-12-08T04:35:41.168Z; app `yapexam-v2/logs/main.log`. Other validation events included in targeted report.
- Full viewer report: `tmp/overnight-e2e/2026-12-08T04-32-38-587Z-viewer.json` (352/352 canvases).
- Offline logs: `tmp/schema-qa/desktop-a.tsv`, `desktop-b.tsv`, `desktop-extra.tsv`; `headless.log`, `typecheck.log`, `build.log`, individual named script logs, `retry-diagnostic.log`, `retry-current-schema2.log`. Initial root-mapped failed runs retained in `attempt1/`.
- Source images: `tmp/schema-qa/contact.png`, `additional.png`, and `source-{MRSM,Pahang,Selangor,Johor}-*.png`. These are source renders rather than app failure screenshots. No UI failure screenshots were captured; stack traces and logs available.
- Test-only harness copies in `tmp/schema-qa` are local diagnostic evidence; tracked application and test code unchanged. Original scripts still require the QA fixture fixes noted above. No build or source patch was committed.

Next: fix LIVE-001–005 and EXTR-001–003 while retaining fail-closed behavior, then rerun the independent positive/partial/negative grading cases; address UI-001 and UI-002 and stale fixtures. Only after repeated-uncertain guard clears should full five-paper extraction (all selected source ranges, 55 reference roots), source audit, real-paper drawing/Practice, reverse grading, full viewer budgets and remaining acceptance execute. The current campaign is concluded at its stop condition, not a full release pass.


---

## Report 8

Original path: `tmp/schema-qa/continuation/source-audit.md`

# Independent source audit — worker 4

## Scope and method

Audited the two existing reports `tmp/schema-qa/2026-12-08T04-34-53-225Z-live.json` (Putrajaya) and `2026-12-08T04-37-48-105Z-live.json` (remaining four). No new provider calls, application/test code changes or external network. Compared each `extracted-evidence` unit, `analysis.pageEvidence` and `analysis.units` against original physical PDF pages in `paper-pdfs/`, visually inspecting all 14 selected pages; searchable pages also checked with `pdftotext -layout`. All ten source file SHA-256 values matched the live report inventories. Fresh 1400px renders in `continuation/source-audit-pages/`; all 12 previously rendered pages are byte-identical to fresh renders. The two Putrajaya renders are new. All page references below are physical PDF pages, not printed folios. This is a source comparison, not a fresh live or desktop test.

| Paper | Question / scheme file (under paper-pdfs) | Physical pages Q / S | Assembled units / source leaf prompts |
|---|---|---|---:|
| Putrajaya | KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf / PERATURAN PERMARKAHAN K2 2026 put.pdf | 2 / 1 | 3 / 3 |
| MRSM | SPMRSM_2026_Kimia_K2_Soalan.pdf / SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf | 6–7 / 6 | 2 / 4 |
| Pahang | SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf / SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf | 1–2 / 2 | 7 / 7 |
| Selangor | SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf / SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf | 7 / 5–7 | 4 / 4 |
| Johor | k2 joh.pdf / joh SKEMA P2.pdf | 5 / 3 | 4 / 4 |

## Denominators and verdicts

- 5/5 paired reports sampled, 7/7 selected question pages and 7/7 selected scheme pages independently visually reviewed. Not all pages of these papers, nor all corpus subjects.
- 20/20 assembled units reviewed; all 22/22 visible leaf prompts represented with correct IDs/text substance (MRSM 3(a) contains three Roman children). All 20/20 question marks agree with print (28 total); source scheme row marks total 29 because Selangor 4(d) differs. Johor's printed total is also internally inconsistent, see below. Source rows, not printed erroneous aggregate, used for denominator.
- 18/20 assembled `schemeMaxMarks` non-null and agree with actual scheme row marks; missing MRSM 3(a)=4 and Selangor 4(b)=1. 18/20 effective maximum agrees with question print; MRSM 3(a) null, Selangor 4(d) 2 instead of question 1. 19/20 effective maximum agrees with scheme rows (MRSM null). The Selangor discrepancy is genuinely in source, not invented by extraction.
- 24/29 source criterion mark slots present in assembled criteria (all rows carry 1 mark here), 5 missing: Selangor 4(c) three and 4(d) two. Presence does not imply correct content: MRSM 3(a)(iii) loses equation exemplars; Johor 2(a–c) omit rejection rules. 14/20 units have materially complete positive criterion and explicit rule text on source comparison; 6/20 deficient (MRSM 3(a), Selangor 4(c,d), Johor 2(a,b,c)). This text-content metric does not claim exact formatting, host grading correctness, or that alternatives work semantically.
- 13/13 units with a shared question figure have the expected reference and source-page link (Putrajaya 3, MRSM 2, Pahang 4, Johor 4). 3/3 cross-page shared-question figure references preserved (MRSM 3(b), Pahang 1(c,d)). All 20/20 source stem links point to correct source page. Actual extracted figure crop pixels and provider image payload not retained in these JSON summaries; crop fidelity/admission cannot be independently established here. Scheme equation/diagram content absent in MRSM 3(a)(iii) despite question-side figure link.
- Explicit answer-alternative coverage, counting units with distinct printed alternative routes/forms (not bilingual translation or simple within-sentence synonym): 6/10 complete positive alternatives represented in options or preserved criterion text with usable explicit options (MRSM 3(b), Pahang 2(a,b,c), Johor 2(b,d)); deficient MRSM 3(a)(iii), Selangor 4(c), Johor 2(a,c). Pahang 2(a) abbreviated options retain shared acid noun only in surrounding text; literal host enforcement risk. Johor 2(b) positive alternatives retained but rejection rules omitted.
- Four units have explicit rejection instructions (Johor 2(a–d)): 1/4 preserves these instructions in criterion text (2(d)); 0/4 independently live-verified against reject variants. Johor 2(a) bold mandatory phrase groups absent from structured options/anchors; 2(b) explicit nucleus wording condition lost; 2(c) bold alpha form and forbidden notation not represented structurally; 2(d) M2 anchors and M1 dependency in text retained, but condition enforcement not proven. Do not count 2(d) as a successful conditional grade.
- 14/14 pages marked analysis complete, but this is not extraction correctness. Pahang scheme p2 first returned malformed output and was retried. All 20 assembled rows have a report `pass:true` at extracted-evidence stage even with the material failures above.

## Per-unit comparison

Legend: PASS = source criteria/rules materially present and effective max correct; FAIL = material extraction or mark loss; REVIEW = printed source discrepancy, blocked group or unverified host condition. Question text/IDs match for every row; all question-side source marks match. Alternative/anchor notes are separate from grades.

| Unit (Q/S physical page) | Independently expected criterion and max | Actual extraction and verdict |
|---|---|---|
| Putrajaya 1(a) (2/1) | Soap formation by saponification, 1 | Correct bilingual answer, one mark, no mandatory anchors/reject rules; shared soap/detergent formula figure ref. PASS. |
| Putrajaya 1(b) (2/1) | Sodium hydroxide, 1 | Correct one criterion/mark; formula figure ref retained. PASS. |
| Putrajaya 1(c) (2/1) | Hydrophilic part, 1 | Correct one criterion/mark; figure ref retained. PASS. |
| MRSM 3(a) (6/6) | (i) long chain from repeating units 1; (ii) addition polymerisation 1; (iii) monomer/polymer formula 1, balanced equation 1. Both condensed and structural equation examples printed. Total 4. | All three child IDs and 1/1/2 caps, four criteria with proper scopes, but scheme/effective max null; (iii) has generic P1/P2 labels only, omits condensed and structural equation exemplars, no scheme figure. FAIL. A zero grade with null max is insufficient validation. |
| MRSM 3(b) (7/6) | Recycle or reuse 1, one appropriate explanation concerning waste/new polymer/resource reduction 1. Total 2. | All two method and four explanation alternatives (both languages) preserved, max 2. Cross-page monomer figure source q6 linked; extraneous root total 6 appended to question text but not used as unit max. PASS for content/max; grade uncertain. |
| Pahang 1(a) (1/2) | Molecule, 1 | Correct bilingual criterion/mark; graph q1 retained. PASS. |
| Pahang 1(b) (1/2) | Water bath, 1 | Correct bilingual criterion/mark; graph retained. PASS. |
| Pahang 1(c) (2/2) | t2 in degrees Celsius, 1 | Correct subscript/unit and mark, cross-page graph q1 linked. PASS. |
| Pahang 1(d) (2/2) | Heat absorbed by particles/molecules 1; used to overcome attraction between them 1. Total 2. | Both criteria and marks correct, graph q1 linked; Malay spelling anomalies are present in original printed scheme, not hallucinated. Synonym pairs within each criterion preserved. PASS. |
| Pahang 2(a) (2/2) | Hydrochloric or nitric acid, 1 | Both alternatives visible in criterion and split options; shared acid noun omitted from two individual options as in printed shorthand. Max correct. PASS with literal matching risk. |
| Pahang 2(b) (2/2) | Hydrogen ion or H+, 1 | All printed forms present, max 1. PASS. |
| Pahang 2(c) (2/2) | Molecular state or lack of H+ ions, 1 | Both alternative forms retained, max 1. PASS. |
| Selangor 4(a) (7/5) | Simplest atom ratio definition, 1 | Correct bilingual criterion/mark, common compound/mass stem retained. PASS. |
| Selangor 4(b) (7/5) | Oxygen mass 8 g from 18.2−10.2, 1 | All working and correct criterion mark retained, but scheme max null despite printed 1; effective max 1 falls back to question. PASS content/effective max, scheme max extraction defect. |
| Selangor 4(c) (7/6–7) | P1 mole expressions, P2 ratios, P3 relative atomic mass 51; two sample routes across page boundary, total 3. | Correct page association and max, zero assembled criteria, `group_unresolved`; first route has 0.2 mol V then 10.2/0.2; second route ratio expression ends on s7. FAIL, pre-dispatch E_GRADE_GROUP. The saved independent solution matches source route 1. |
| Selangor 4(d) (7/7) | Correct formulae 1 + balanced equation 1; source scheme 2, question print 1. | Question max 1, scheme/effective 2 with `mark_mismatch`, but zero criteria and `group_unresolved`; source explicitly has both criteria. FAIL/REVIEW. Do not silently select a maximum as correct for both sources. |
| Johor 2(a) (5/3) | Unstable nucleus emits radioactive radiation to become stable, 1; two phrasing variants, optional random/spontaneous; reject release of radioactive substance. | Positive text present with Malay bold markup, options empty (no structured anchors), rejection omitted. FAIL; E_GRADE_RUBRIC pre-dispatch recorded. |
| Johor 2(b) (5/3) | Seven positive alternatives (nuclear instability/heaviness, nucleon or mass number, atomic mass, etc.), 1; explicit rejection of bare U-238 instability without nucleus, and of big nucleus. | Positive alternatives present (14 bilingual options), max 1; mandatory nucleus wording and both rejects omitted. FAIL; potentially overcredits explicitly rejected wording. |
| Johor 2(c) (5/3) | Alpha particle/helium/correct nuclide notation/alpha symbol, 1. Explicit rejects include alpha with mass/atomic numbers, reversed helium notation, bare He and He-4. | Positive text present, options empty, reject line wholly absent; max 1. FAIL; cannot differentiate accepted helium wording from explicitly rejected symbol forms using retained rule text. |
| Johor 2(d) (5/3) | M1 1 for three half-lives / exponent / correct repeated halving / correct arrows; M2 1 for 10 g or 0.01 kg only with correct M1. Wrong arrow values rejected. | All routes and M2 alternatives present, explicit rejects and M1 dependency retained as text; M2 two structured anchors. Max 2. PASS source text, REVIEW enforcement: grade uncertain `criterion_option`; no dependency/reject variants tested. |

Johor source scheme footer says total 4 while 1+1+1+2=5 in both question and scheme rows. Selangor scheme Q4 total 7 while question allocations sum to 6. These are source defects; individual row allocations were used for independent expected results. MRSM Q3 total 6 belongs to whole Q3, not 3(b).

## Scheme-only metadata outside selected question range

The selected scheme pages also expose 11 page-evidence units absent from selected question pages, intentionally not assembled in `extracted-evidence`: Putrajaya 1(d) (2), 2(a–d) (1 each); Pahang 2(d) (2); Selangor 3(a) (three Roman children, 1 each), 3(b) (3), 5(a) (1), 5(b) (1), 5(c) (visible child (i), 1). Source row correspondence checked. Selangor 3(a) and 5(c) metadata max null; their printed child marks visible; not infer full criterion fidelity from metadata. No full assembled criteria available for these 11 units; do not count as extraction accuracy passes or missing question units. They are outside the admitted Q ranges.

## Independent grading comparison (historical receipts, no replay)

| Paper/unit | Source expected | Actual / status |
|---|---|---|
| Putrajaya 1(a) | 1/1 | 1/1 committed; known positive fixture from live-qa.mjs. |
| Putrajaya 1(b) | 0/1 for no-answer fixture | E_GRADE_RESPONSE uncertain; smoke JSON does not retain exact submitted text; script synthetic negative is no-answer wording. |
| MRSM 3(a) | 0/4 for no-answer fixture | 0 committed, max null; award only matches, full grade contract does not. |
| MRSM 3(b) | 2/2 for reuse and less waste/new polymer | E_GRADE_RESPONSE uncertain, `keyword_count`; additional variant not admitted. |
| Pahang 1(a), 1(c), 1(d) | 1/1, 1/1, 2/2 | All three committed with correct max and award. |
| Pahang 1(d) partial, wrong | 1/2, 0/2 | Both committed with expected award; alternate wording and incorrect no-energy claim genuinely source-independent. |
| Selangor 4(a) | 1/1 | 1/1 committed. |
| Selangor 4(c) | 3/3 for correct mole ratio and 51 | E_GRADE_GROUP before dispatch; variant not admitted. |
| Johor 2(a) | harness expects 1/1; fixture says radiation without explicit radioactive modifier, strict mandatory-phrase credit ambiguous | E_GRADE_RUBRIC before dispatch inferred from order and empty options; no grading row emitted due guard. Do not count as confirmed correct or incorrect award. |
| Johor 2(d) | 2/2 for three half-lives and 10 g | E_GRADE_RESPONSE uncertain (`criterion_option`), inferred from saved fixture order and usage metrics; no grading row emitted due guard. |

Primary historical fixtures 11, 9 dispatches, 6 committed (5 fully correct award/max, 1 award-only null max), 3 uncertain, 2 pre-dispatch failures. Two additional variants executed and matched; two variant attempts explicitly not admitted. Thus 7 fully correct outcomes across 13 executed/attempted primary+actual variant fixtures, one incomplete committed, three uncertain, two local failures; do not include the two not-admitted variants in executed denominator. Johor primary identities inferred from ordered evidence, not row receipts. No new grades counted as fresh. Explicit reject fixtures for Johor unexecuted; no real evidence that M2 dependency works. Source comparison independently establishes expected examples (correct helium notation vs forbidden bare symbol; correct computation vs correct final number with wrong work), not provider outcomes.

## Debugging evidence / likely causes

- Selangor 4(c): inspect `src/app/main/analysis/pairing.ts:282–300,327–336` and scoped scheme/group resolver. Source contains two multi-row sample solutions with second P3 continuing onto s7; JSON has both pages but empty criteria. Conservative unresolved group is appropriate until the two equivalent routes can be mapped to three marks without double-counting. Exact originating Vision payload is not exported by these report summaries; distinguish extraction vs assembly in follow-up offline replay of retained raw page records if available. 4(d) is independently affected (s7 standalone row), suggesting group handling also fails on single-page P1/P2 examples. No speculative fix.
- MRSM 3(a): separate Roman cap fields and criterion scopes survive; scheme and resolved maximum null despite source caps summing 4. Inspect scoped mark resolution and scheme image/text extraction. Generic equation criteria without example are inadequate for independent formula grading. Q3(b) tail includes layout total despite correct 2 cap.
- Johor 2(a,c): original bold and red reject styles visible, retained positive text has literal bold markup but empty structured options. `src/app/main/grading/grader.ts:114–139` prepares rubric before dispatch; `:155–171` requires exact keyword count and accepted option evidence. Johor 2(d) conditional rule text alone is not proof of enforcement; current validator checks option/anchor matches, and the receipt explicitly reports criterion_option failure. MRSM 3(b) reports keyword_count despite no extracted anchors in JSON: likely provider returned unexpected keyword array or downstream preparation differs; response body not in report, so cannot isolate. Putrajaya response has no validation subcode in report. The `E_GRADE_RESPONSE` uncertain results cannot be interpreted as scored rejections or retried under current guard.
- Pahang s2 malformed-output first failure recovered with retry, not a guarantee of repeatable extraction; no new calls. Pahang 2(a) slash shorthand and Johor 2(b) positive alternatives illustrate risk of treating verbatim fragments as exact response words even when the source permits equivalent phrasing.

Overall source audit: complete for all 20 assembled units and 14 selected pages, material extraction/grading defects remain. No claim of full corpus or full live provider coverage. No tracked modifications made by this worker.


---

## Report 9

Original path: `tmp/schema-qa/v3-campaign/continuation/performance/report.md`

# v3 sustained viewer performance (bounded)
Current built desktop, two sequential disposable profiles, network namespace loopback only, headless software rendering, actual viewport 1280×860, default 75% zoom and preload radius 2, debug metrics enabled. MRSM Chemistry 42/28 and Pahang Chemistry 24/15 source pairs. Each question pass traverses down/up in 0.8 viewport steps per rAF, no idle intervals in frame statistics; scheme pass uses default small scheme zoom. No forced GC or cache clear. RSS is sampled renderer process RSS (MiB), not total app memory. Raw rAF intervals and cumulative viewer events in mrsm.log and pahang.log; summary.tsv derived from those events. No prior passing paint test repeated.

MRSM: p95 100.1/116.7 ms at 4x without filter, 133.4 ms at 4x inverted, 49.9 ms at 1x inverted; scheme 66.7 ms (25 intervals). 191 intervals each question pass. 8 canvases, 9,225,048 pixels peak; 0 stale/error events. Cumulative question cache L2 hits 93, L3 0, encodes 28, skips 138, renders 169, cancellations 55 by fourth pass. RSS initial 182, max sampled 610, after close 307; no memory leak conclusion from single close. Exit 0, blocked network log empty.

Pahang: p95 33.4/16.8 ms at 4x without filter, 50 ms at 4x inverted, 16.7 ms at 1x inverted; scheme 33.4 ms (13 intervals). 109 intervals each question pass. **Not a valid smooth-paint pass**: cumulative renders stayed at 1, cancellation count reached 168, zero cache hits, only 1 encode; rapid scroll outran scan renders. Scheme similarly one render. Peak 3 canvases, 3,459,393 pixels, no stale/error events; RSS initial 181, max observed 789 after scheme pass. Close timed out (exit 1), no final RSS or blocked-log read; harness finally kills process and deletes disposable profile. Namespace still prevented external connectivity. No retry in this bounded campaign. Do not infer a leak or confirmed app close defect without diagnosing teardown.

Historical 66.8 ms p95 vs 33 ms remains unresolved; different workload, viewport, display, active-only sampling and metrics instrumentation prevent direct regression comparison. Inversion is associated with higher p95 in both sequences, but order/cache effects not controlled. MRSM demonstrates poor cache retention during sustained scroll; controller defers encode when busy and increments skips when canvas freed, plausible bottleneck. Pahang demonstrates frame-time alone is insufficient: pair with visible-page readiness/paint coverage and cancellation. Suggested next controlled investigation: same source/viewport, fixed-rate scrolling with dwell, metrics-off baseline, matched filter A/B and preload radius 0/2/all, measure blank visible duration and encode queue; separately instrument Pahang close. No runtime changes.

## Controlled Pahang dwell follow-up
One successful targeted run (initial scratch interpolation error `n is not defined` before first recorded sample, corrected once; retained `pahang-dwell-harness-error.log`). Same source, isolated profile, headless 1280×860, 4× CPU, default filter, max 5s dwell per target until attached nonzero canvas with >10 sampled dark pixels, plus 400ms settle. All 8 visits visible and nonblank: question pages 2/8/16/24/8/2 readiness 232.8/305/612.2/754.1/40.9/118.5ms; scheme pages 3/12 1051.9/687.6ms. Question cumulative renders12/cancels6/encodes10/L2 hit1; scheme renders6/cancels3/encodes5. Prior rapid scroll outran rendering; dwell permits successful rendering and cache reuse. This does not establish an internal CPU bottleneck or certify every page. No inversion comparison in this follow-up. Close at 1× CPU completed by first 1s poll, two PDF workers to zero, 15 canvases to zero, three SQLite descriptors to zero, renderer RSS 487→221MiB (baseline182; max sampled visit500). No blocked requests; exit0. Prior close timeout not reproduced, root cause uncertain because workload differs. No runtime edits. Raw evidence `pahang-dwell.log`, `pahang-dwell-summary.tsv`, `pahang-dwell.mjs`.


---

## Report 10

Original path: `tmp/schema-qa/v3-campaign/continuation/practice/report.md`

# Real-paper Practice lifecycle — current v3 Electron

**PASS 24/24, exit 0.** MRSM Chemistry 2026 Q3(b), actual source PDFs imported via picker tokens, byte hashes verified. Source-backed deterministic Vision on question physical pages 5–7 and scheme physical page 6, mock grader. Isolated v3 profile, Ozone headless 1920×1080 and loopback-only Linux network namespace. Current build used without runtime edits. Source PDFs were not changed.

## Assertions

1. Real import matches original PDF bytes.
2. All four selected pages commit with no failures.
3. Projected question contains shared page-6 stem and page-7 prompt, exact fixture Markdown and resolved maximum 2.
4. Original exam answer `Store it.` grades 0/2.
5. Saved card includes cross-page context, original 0/2 and no grading block.
6. Independent q:06/f1 crop bytes match stored checksum.
7. Duplicate bookmark unchanged, one card.
8. Practice shows decoded cross-page diagram with scheme hidden.
9. Snapshot carries v3 resolved maximum 2 and both independent observed maxima 2; exact fixture Markdown.
10. Header displays `2 marks`.
11. Independent answer `Recycle. Reduce the production of new polymer P.` commits 2/2, one attempt, correct status.
12. Reveal displays both scoring rows.
13. Hide removes rubric DOM.
14. Full Electron process restart retains deep-equal complete card and exact crop bytes; header 2 marks and scheme hidden.
15. Clear original grade gives ungraded/null; exact original saved answer retained (asserted immediately afterward).
16. Entire saved Practice detail deep-equal after original grade clear.
17. Changed schema file rejects new AI attempt with E_GRADE_SCHEMA; no grader request and entire card unchanged.
18. Explicit fresh four-page analysis under revised schema commits a new run and exact scheme fixture; card and crop remain unchanged.
19. Save from fresh run returns explicit update preview with changed schema digest; no implicit card mutation.
20. Actual source session Delete removes source folder and source link, exact Practice detail and crop unchanged.
21. Actual Delete subject / Keep in Practice detaches live subject, preserves original identity, unit, images, latest grade, original grade, attempt count, schema/content digest, source, status and assessment revision; crop bytes unchanged.
22. Second full restart retains deep-equal archived detail and exact crop; rubric hidden.
23. Archived UI has no Open original or enabled Grade.
24. Exact 8 Vision + 2 grade requests, original then Practice answers; no later inference; mock errors empty.

## Evidence and limits

`practice-real-requests.json` records all ten inference calls and zero mock errors. Both grade calls carry q:06/f1 with one image; original references source box and Practice references normalized full saved crop. Crop SHA-256 `17c627ec5b3c2d914674d8b4ad6228c89879d23fd88a32555fe4ec45438900cf`. Screenshots: card, revealed, restarted, archived-restart. Full assertions in `practice-lifecycle.mjs`, terminal `run.log`.

This extends the earlier interrupted real-paper run and establishes its original-answer/grade-clear assertions. Duplicate grading-attempt replay was omitted from this extension; duplicate bookmark passed. Existing synthetic Practice-grade gate verifies attempt idempotency, but no fresh real-paper duplicate grading-attempt result is claimed. Update preview was deliberately not applied, so preservation of the independently stored card rather than explicit recapture was verified. Model replies are deterministic source-backed fixtures, not real extraction or semantic accuracy measurements. Full process restarts use the harness's controlled stop; native window/keyboard behavior and arbitrary crash timing are not certified. Network namespace has loopback only and the wrapper blocks nonfixture fetches; this run did not independently count blocked external attempts. No external or live provider calls.


---

## Report 11

Original path: `tmp/schema-qa/v3-campaign/continuation/unmatched/report.md`

# Unmatched corpus QA — v3 built Electron

**PASS 12/12, process exit 0.** Isolated disposable workspace v3, headless Ozone 1920×1080, loopback-only Linux namespace. One local model discovery GET, zero inference requests and zero recorded external network attempts. No tracked/runtime changes.

## Inventory and applicability

- Pahang Physics question PDF: `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf`, 51 pages, SHA-256 `cfb9e218849f39efff8d21ac6d348dcbce64907b59578aa227dd97a584ad3a41`.
- `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf` is a byte duplicate (same hash, same 51 pages). Both picker tokens tested, count one unique document.
- Perlis scheme-only `TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf`, 13 pages, SHA-256 `0273cb23ef9b40ae8361e88c7c6d2de328f31813d671a6016c6ff41706497315`. No matched question paper in corpus.

## Actual app evidence

1. New-session UI disables Create after Pahang question selection alone; screenshot `question-only-import.png`.
2. All three unmatched filenames individually selected using real picker IPC tokens; single-slot create refused `E_SLOT_MISSING` for each; no partial session persisted.
3. To exercise the legitimate missing-scheme state, created a valid MRSM pair in the isolated profile, removed its scheme through supported IPC, then replaced the question slot with the real Pahang file. No unrelated scheme was ever paired with Pahang; copied bytes match original SHA-256 and scheme.pdf is absent.
4. Opened the resulting session in actual UI; Pahang page 1 renders. Analysis button is disabled with title `Import the Marking scheme first.` Screenshot `question-only-viewer.png`.
5. Configured loopback model route. Estimate refused `E_INVALID`, `The scheme PDF could not be read.` Direct start refused `E_INVALID`, `Answer scheme: the PDF's page count could not be verified`. State remained `not_started`, runId null, all page/model counters zero. No question overlay, answer editor, Write Mode or Practice bookmark controls. Practice list empty. No fabricated grading request or score.

## Contract and limits

Master spec lines 489 and 1544 explicitly require two PDFs at creation; renderer App.tsx:746 onward requires both selections, session-store.ts:73–85 enforces the same in main. Existing-session slot removal is supported (session-store.ts:247 onward). App.tsx:1672–1678 and SessionAnalysisPanel.tsx:104–131 block analysis admission without both slots; analysis-ipc.ts:330–346 and 613–632 require trusted readable page counts in both. Question-only viewing is supported after slot removal/replacement, but fresh question-only analysis is intentionally unsupported, so downstream per-question answer/drawing/Practice/grade workflows are not executable in this state. This test does not certify partially matched units from a valid analyzed pair or stale historical answer behavior. It does not infer that a missing scheme is equivalent to a zero-mark answer. No live-model fidelity was tested. No invented scheme, synthetic session manifest, or runtime edits used.

Artifacts: `unmatched.mjs`, `run.log`, `results.json`, two PNG screenshots. The result manifest records each of the 12 assertions and the sole GET /v1/models request. Source hashes in `results.json`.


---

## Report 12

Original path: `tmp/schema-qa/v3-campaign/contract-audit.md`

# V3 contract audit — 2026-12-08

Scope: read-only runtime audit against master-spec v6.1 normative paragraphs and approved redesign plan; this scratch report is the only change. No provider calls, profile initialization or test reruns. Existing dirty tree preserved.

## Findings

- No confirmed runtime regression established by the bounded inspection. The removed anchors/options/compiled criteria, translation suffix, exact evidence checks and separate deduction rules are intentional contract changes, not failures. Grader owns semantic equivalence, alternative selection, REJECT and mandatory wording.
- `grader.ts:75–116` validates exact item shape, known nonempty scope or null, integer marks, item award cap, total arithmetic, unit and known child caps; `scheme-rules.ts:4–19` enforces only uniquely occurring literal M dependencies, skipping ambiguous/missing IDs. `grading.test.ts:65–97` exercises source-backed Johor equivalent/literal/final-only cases, scope/child caps. These are production validator calls with synthetic replies, not real semantic grading results.
- `pairing.ts:153–165` bounds ordered text stitching and marks unreadable fragments incomplete; `marks.ts:7–34` separately reconciles question, scheme and required-child maxima. `marks.test.ts:35–139` covers required child sum, alternatives and bilingual text retention, fallback, conflict, gaps, localized Johor footer, oversized stitching and explicit manual override. `scheme-wire.test.ts:8–11` preserves verbatim text and independent totals and rejects legacy fields/fractional marks/orphan continuation. Source-backed examples are representative rather than complete fresh gold transcriptions.
- Manual repair: `session-analysis.ts:365–383` requires explicit numeric conflict confirmation and rechecks run/source/schema before commit. `manual-scheme.test.ts:117–121` verifies conflict admission and confirmed maximum. Original page evidence survives override; active projected schemeMaximum represents manual value. No claim that edited text is factually accurate.
- Practice: `practice-marks.ts:5` uses resolved maximum only; renderer tests cover known 2, explicit zero, manual 3 and unknown/conflict. This matches fresh v3 projection contract (no legacy migration). Validation report documents 21/21 capture and 9/9 grade desktop checks with source answer/grade unchanged. Real MRSM v3 grading is not established.

## Independent standalone fixes evidence

The scratch `standalone-fixes/clear-grade.log` records selected-only clear, cancellation, saved-answer preservation, restart tombstone with zero automatic dispatch, explicit Continue and stale clear guard (6 PASS). `grading.test.ts:425–440` contains migrated tombstone/explicit Resume regression coverage. `handwriting-clear-final.log` records exact saved transcription and unsaved ink retained with zero extra calls. `popup-redraw.log` records one actual late overlay replacement preserving feedback and grade for 800ms and Escape closing it; this is a targeted persistence witness, not a statistically complete dismissal study. `readiness-overlap.log` records 3/3 real overlapping get/review pairs in one trial, four requests, zero errors and no grading; `answer-service.test.ts:21,88` tests passive reads vs mutations and invalidation drainage. These standalone desktop logs predate v3 and must not be passed off as fresh v3 repetitions. V3 phase5/handwriting checks in redesign validation support migrated interactions, and v3 integrated tests cover current source. No evidence of independently rerunning the full standalone real-paper scenarios on v3.

## Current evidence and limits

`v3-campaign/integrated.log` shows 89 passed files, one skipped; 1022 passed tests, one skipped; production bundle completed. `import.log` confirms five real pairs with byte hashes and restart plus two rejected unpaired files; import is not extraction. `ui.log` confirms deliberate model selection vs press-drag, persistence, filename and synthetic discovery tests. `extended-viewer.log` confirms page map, inversion and independent debug toolbar checks, zero external network attempts. `docs/marking-scheme-redesign-validation.md:40–48` records six main desktop gates and manual departure supplemental gate passing. Headless CDP keyboard/pointer and resized viewport do not certify native keyboard/display or GPU frame performance. Earlier failed harness attempts retained; no new live comparison.

Historical `e2e-schema-validation-report.md` and `closure/source-requirements.md` establish 14/237 physical paired pages and 20 retained assembled units of prior live evidence. V3 has no fresh measured extraction or semantic accuracy denominator: the targets 29/29 marking slots, 10/10 conditions, 60/60 alternatives, 21/21 bilingual wording, 9/9 emphasis, nucleus 1/1, 20/20 maxima remain targets. Johor Q5(d) alternative dependency routes, Section B shared guidance and Selangor Q10 multi-page methods remain meaningful future real-source probes. The old equivalent-maths false rejection and dependency acceptance are addressed by synthetic production validator witnesses; model compliance remains unmeasured. No initialized v3 user profile/authorized provider access. Release remains NO-GO pending authorized comparison and remaining acceptance; performance remains a separate unresolved concern.


---

## Report 13

Original path: `tmp/schema-qa/v3-campaign/inventory-audit.md`

# v3 campaign: source inventory audit

2026-12-08. PASS inventory; PARTIAL source breadth; BLOCKED v3 live semantic comparison. Recursive enumeration of paper-pdfs, fresh SHA-256, byte count and pdfinfo per-file page count and per-page rotation. No rendering or extraction repeated; historical source-only observations reused because hashes match. No provider calls or profile access.

| Source path | Pages | Bytes | SHA-256 (fresh, matches manifest) | Rotation |
|---|---:|---:|---|---|
| KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf | 28 | 1186911 | `97eabdef35841a2deb0ddeb47d732e688710003d23fa56b5ae83105c358e390a` | 0/28 |
| PERATURAN PERMARKAHAN K2 2026 put.pdf | 19 | 551280 | `bc7f61670fa5b5965e745655b84d9b8df21fa781bf553674a299f734dce097b5` | 0/19 |
| SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf | 28 | 6069256 | `e8f50e1f61bfa245a6eaad6d23634e35c1529bf99465f6f22d94db9621b222e9` | 0/28 |
| SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf | 15 | 3287518 | `28aac018121bee0de8e0a5d685d3d89f9efb5cac766619eac1577b6c3056608d` | 0/15 |
| SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf | 18 | 3872679 | `76110c1119a6008d8015670d2e8107e320d4c98075910a2cd053b70b8729bd9d` | 0/18 |
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf | 51 | 4660028 | `cfb9e218849f39efff8d21ac6d348dcbce64907b59578aa227dd97a584ad3a41` | 0/51 |
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf | 51 | 4660028 | `cfb9e218849f39efff8d21ac6d348dcbce64907b59578aa227dd97a584ad3a41` | 0/51 |
| SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf | 24 | 6531452 | `1e8e9a711a5f57342628cf00152b753654ab4ca7b4cc9aa3a33fb878369e069e` | 0/24 |
| SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf | 23 | 5133305 | `4a8796fec8636755f6e86b379edfe40e5c0a2c3d1ae798481b8b5f4bc10072a3` | 0/23 |
| SPMRSM_2026_Kimia_K2_Soalan.pdf | 42 | 3570672 | `a14f0a89f53475535616cb83c86e02da2a06b5b96a925fc2607a3352b1b7423d` | 0/42 |
| TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf | 13 | 303824 | `0273cb23ef9b40ae8361e88c7c6d2de328f31813d671a6016c6ff41706497315` | 0/13 |
| joh SKEMA P2.pdf | 17 | 1050441 | `fa742d099924e73ccb8945bd3e11d14c4f2eb6d51a28cdfb12731548d7336923` | 0/17 |
| k2 joh.pdf | 23 | 1583083 | `140eb799ddb560f030acc56f8663baa4f0aeff9a3e8cafa77f1dfd928c061792` | 0/23 |

13/13 paths, hashes, byte counts and page counts match; zero extra/missing paths. 352 physical path pages, 12 unique hashes and 301 unique pages. 352/352 rotation entries checked, all zero.

| Complete pair | Q/S pages | Historical live physical sample | v3 live pages |
|---|---:|---|---:|
| Putrajaya Chemistry | 28/19 | q2; s1 (2) | 0/47 |
| MRSM Chemistry | 42/28 | q6–7; s6 (3) | 0/70 |
| Pahang Chemistry | 24/15 | q1–2; s2 (3) | 0/39 |
| Selangor Set 2 Chemistry | 23/18 | q7; s5–7 (4) | 0/41 |
| Johor Physics | 23/17 | q5; s3 (2) | 0/40 |

Five complete pairs, 10 files, 237 pages (140 question, 97 scheme). Four Chemistry, one Physics. Historical live sample 14/237, 223 unprocessed, 0/5 full live pairs; 20 assembled units, 22 leaf prompts, 24/29 retained criterion slots and 14/20 materially complete units. Three uncertain historical grades stopped the campaign. v3 has no initialized profile or new live semantic measurements: 0/237, 0/5 full pairs; no v3 grade accuracy denominator. Existing v3 offline validation covers mocked representative source-backed cases and host invariants, not a fresh full-corpus extraction.

## Unmatched

| File | Pages | Status |
|---|---:|---|
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf | 51 | missing marking scheme |
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf | 51 | duplicate of unmatched question paper |
| TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf | 13 | missing question paper |

115 path pages, 64 unique unmatched pages; no authentic scheme for Pahang Physics and no question for Perlis Chemistry. No Mathematics/Biology pair or authentic rotated grade-bearing source in this corpus.

## Historical source-only evidence retained

Earlier dataset audit checked 91/91 manifest fields, rendered 301/301 unique pages (352 path-equivalent), found 141 text-layer and 211 no-text path pages (210 raster, one blank), 7 image-only paths (5 paired). Paired text-layer 128/237; no-text 109/237. Putrajaya Q p14 recoverable stream damage, content completeness unverified; S p13 blank. Four sideways appendices (Putrajaya Q27–28 and MRSM Q41–42) despite zero rotation metadata. Bilingual sampled evidence on all five pairs. Root source-only reference audit 55/55 ranges, 54/55 question sums, 54/55 scheme footers, 53/55 three-way agreement, 55/55 scheme-supported maxima after Johor footer correction. None is v3 extraction evidence.

References: `test-manifest.json`; `e2e-schema-validation-report.md` §§1, 8, 10; `tmp/schema-qa/continuation/dataset.md`, `reference-audit.md`, `source-audit.md`; `docs/marking-scheme-redesign-validation.md` source-backed guardrail assessment. Fresh checks used Python pathlib/hashlib and Poppler pdfinfo -f 1 -l <manifest pages>. No tracked edits.


---

## Report 14

Original path: `tmp/schema-qa/v3-campaign/round3/budget-audit/transport-audit.md`

# Round 3: independent at-send budget audit

Scope: read-only inspection of current application source, local installed SDK code and harness; no profile, credentials, external network or application execution. This report is advice for the campaign harness, not evidence that a new implementation is safe. At initial inspection scripts/paper-corpus-e2e.mjs still used callBudget=12/900 and log counting at 291–305; no new guard file was visible.

## Actual transport map

| Operation | Implementation / final application HTTP boundary | Observations |
|---|---|---|
| Custom Vision / handwriting / manual scheme | src/app/main/analysis/page-model-caller.ts:249–265,301–332; globalThis.fetch with redirect:error | Pi completes using explicit fetch and maxRetries:0. All use same page caller; no exception for hand ink. |
| Custom grader / Practice grading / formatter | src/app/main/voice/formatter-caller.ts:148–183; (deps.fetch ?? fetch), redirect:error, abort signal | beforeDispatch receipt/log runs before SDK model setup and actual send; cannot be the budget. Practice uses the same role caller. |
| Plan resource calls | src/app/main/ipc-handlers.ts:128,139; chatgpt-plan-service.ts:107–119; chatgpt-plan-transport.ts:53–73,464 | Service captures fetch at registration; both /v1/models GET and /v1/responses POST use this fetcher. No redirect, no client fallback. |
| Plan automatic refresh | chatgpt-plan-auth.ts:167,233–265,349–378 | Auth captures fetch at construction. Refresh token POST; if returned ID token is present, OIDC metadata GET and JWKS GET; model POST only after refresh completes. Shared rotation has generation signal and 30s deadline independently of original caller cancellation. Explicit refresh also GETs model catalog. |
| Custom provider discovery | provider-service.ts:41–46; ipc-handlers.ts:530–533 | GET /models; saving a provider auto-discovers; do not change routes during a campaign. |
| Native Pi (out of admitted routes) | pi-native-transport.ts:15,30–50; pi-native-service.ts:230–265 | Only OpenRouter formatter, its own request wrapper, one attempt and allow_fallbacks:false. Native catalog GET uses captured fetcher. Do not allow this route when campaign authorizes only custom/Plan. |
| Non-fetch paths | deepgram-stream.ts:48 (Node WebSocket); index.ts:178–185 (external browser), chatgpt-plan-auth.ts:167,318–331 (browser auth); renderer production CSP | Explicitly disable WebSocket and external browser/network during harness runs; no speech, interactive auth or sign-in inside budgeted run. Chromium background networking switch alone does not govern Node fetch. Electron renderer production CSP restricts connect-src, but deny external webRequest independently. |

SDK source: node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js:130–140 passes maxRetries:0 to OpenAI SDK, passes caller maxRetries to retryProviderRequest; :498 uses injected fetch. utils/provider-retry.js defaults to 0 and retries only when remaining positive. Custom Vision and role callers explicitly set maxRetries:0. Native also sets zero. These are two distinct retry layers, currently disabled. Application analysis retries still occur: page-task.ts:315–356 logs task start and increments modelCalls before invoking transport; :418–434 retries validation/network faults after backoff. Grading receipt is committed before actual outbound (grade-task.ts:80–89). Polling receipts/logs may undercount auxiliary sends, overcount denied sends, and admit new requests between checks. Denial may appear as network/response error through SDK error mapping; keep stop state independent of projected error.

## Required guard properties

1. Install the wrapper before *dynamic* import of out/main/index.mjs, with zero external sends before this boundary. PlanAuth constructed index.ts:113, PlanService captures at ipc-handlers.ts:128, native and Deepgram likewise. Guard every child process that is admitted to external networking, including probe and explicit refresh. A patch after boot or after a static import misses captured fetchers. Probe must be truly offline or charged to the same budget.
2. Single global, monotonic reservation ledger across all papers, slots, operations, app launches and allowed resumes, not per role or process. Use exclusive process/ledger ownership; prevent overlapping campaign process or concurrent re-open. Reject missing/corrupt/changed ledger, budget or campaign identity. Persist reservation synchronously/durably before handing a request to fetch; count failure/timeout/abort after admission even if no response. Crash between reserve/send conservatively consumes one. Never refund uncertain reservations. Use filesystem sync+atomic creation or equivalent; protect permissions and prohibit untrusted path redirection. A per-process counter alone resets at relaunch and cannot enforce cross-launch limit.
3. Validate finite positive safe integer cap and absolute campaign deadline before launch; refuse invalid flags or missing explicit approval. Check terminal stop latch, deadline and actual Request.signal (including init signal override) at send. If guard reserves asynchronously, ensure re-check after awaiting and before raw fetch; preferably sync reserve/check/handoff, avoiding interleaving. Parent marks stop before asking IPC to stop and before closing child. Child checks shared sticky stop file/ledger on each send, including automatic refresh. A caller abort alone cannot stop auth rotation. Never reuse same budget after stop without explicit safe resume authorization; retain previous reservations and deadline policy.
4. Admit only exact selected endpoint origin/path/method and model on model POST. Normalize Request/URL/string inputs, reject userinfo, fragments, unexpected queries, unapproved models, redirects, and fallback fields; force redirect:error on actual transport even if caller differs. Build allowed API base and full endpoint from approved role route; verify all three selected roles and subject overrides. Plan exact resource origins and OAuth auxiliary endpoints must come from actual pinned code. Validate model in actual request payload without persisting content/headers/token/URLs with secrets. Use sanitized classes and monotonically increasing sequence/clock only. Scope guard to approved routes; reject unexpected external GET or POST, do not exempt all GET or all loopback blindly. Auth calls consume a budget or a separately explicit and bounded authorized sub-budget; no silent unlimited auth lane. Prefer no refresh if owner did not authorize auth mutation; fail before starting if renewal required, or budget enough to finish refresh chain without truncating rotating credential persistence.
5. Treat hard cap as permission to issue at most N admissions, not a spending estimator; actual tokens/pricing unknown. Permit Nth response to complete while blocking N+1. If parent poll halts merely when count==cap it may cancel the final admitted response and turn grading receipt uncertain; distinguish exhausted vs denied/stop. Existing beforeDispatch records for custom roles can mark a blocked send uncertain; preserve attempt evidence and distinguish guard denial via ledger, not guessed receipt state. On 429/permission/quota/etc close future admission in child before returning failure; parent polling is advisory. No retry even if classification maps denial to a generic network error. Stop does not undo an in-flight send or provider billing.
6. Fetch-level admission counts application HTTP invocations, not literal TCP packets or provider-side retries. Installed undici/lib/core/request.js:177–179 defaults GET/HEAD idempotent and dispatcher/client-h1.js:898 comments on pipelining retry. The bundled Electron Node/undici version is not proved identical to npm package. If requirement is wire-level exactness, verify dispatcher behavior using loopback server and diagnostic events, disable pipelining/retry/redirect, and use a guarded transport with one-request semantics. Do not claim external-provider internal routing/retry/physical send guarantees from fetch wrapping alone. No external I/O in this audit.

## Targeted offline acceptance

Use an isolated synthetic profile, fake tokens only, loopback HTTP with externally blocked network; invoke actual built Electron entry. Assert *server-observed requests* and ledger separately; count denied attempts without logging secrets.

- Budget=1; concurrently submit two requests from distinct Vision slots and a role request, one response intentionally held. Exactly one admission and one request. Nth completes without parent auto-aborting. Retry from application after validation failure or HTTP 500/429 does not increase count beyond 1.
- Exact route negative tests: same origin wrong endpoint, suffix/lookalike host, unexpected query, wrong method, wrong model, Request object versus URL/string, redirects to alternate path/host (zero target requests), unsupported native/Deepgram paths. No request body/token persisted. Check policy on mock authorized loopback only.
- Mock 429 with x-should-retry:true, 500, dropped socket and interrupted SSE; SDK should not internally retry; deliberately permit app retry while budget remains and prove each send consumes one. With cap exhausted expect no more server hits; record error mappings and preserve uncertain grade receipts.
- Fake Plan auth nearing renewal; test token + OIDC + JWKS + catalog and/or model POST in ordered sequence with each counted. Two concurrent requests share one refresh, both model POSTs accounted. Stop original caller while refresh runs; sticky campaign stop must block further aux/model sends. If auth is excluded, preflight must refuse without any send. Do not exercise real token rotation.
- Parent SIGINT/TERM, stop between admission and network handoff, deadline during backoff, stop while a response stream is held, and subsequent retry; no fresh admissions after sticky stop/deadline; pre-existing requests may settle/abort. Ensure ledger reservations survive child death after reserve before reply, restart and resume; corrupt/missing/forged ledger fail closed. Concurrent starts with same budget cannot both launch. Audit exact safe denominator.
- Fresh startup before renderer preflight: any background/unexpected network request denied. Attempt browser external and WebSocket in isolated test; reject. Verify source and bundle entry ordering, then exercise custom and Plan paths with existing mock tests, no credentials.

## Coordination and limitations

Prime was sent the main transport findings. Direct worker-2 message rejected by CoS: "Workers may only message the prime agent. Send it there and let the prime decide." Prime needs to relay this report. New implementation was not yet visible at first inspection; this is a baseline audit, not a signed acceptance. No runtime or tracked files touched. No live calls, no credential/profile reads, no tests executed against real app or provider.

## Implementation addendum (prime reassignment)

After the baseline audit, prime explicitly reassigned the narrow actual API-compatible send gate. Implemented src/app/main/qa-budget.ts, qa-budget.test.ts, page-model-caller.ts, and formatter-caller.ts. Opt-in environment variable YAPEXAM_QA_BUDGET_FILE points to precreated immutable config. Config version 1 requires a positive safe integer cap, deadlineMs, creditCap (at most 80 million approved credits), and exact vision/grader/formatter route records containing providerId, modelId, endpoint, maxCreditsPerSend, liabilityBasis="provider-guaranteed-per-request". The per-request upper bound is an externally verified prerequisite, not a tariff estimate. Parent creates <file>.receipts and <file>.state with version=1, count=0, liabilityCredits=0, configSha256=SHA256 of exact config bytes. Main serializes reservations with an exclusive <file>.lock, fsyncs numbered receipt and updated highwater state, and never refunds. Corrupt/missing ledger, stale lock, deleted receipt including tail, altered config hash, credit exhaustion, call exhaustion, deadline or stop latch deny send. The receipt stores only role, ordinal, timestampMs and liabilityCredits. Actual POST body model and exact endpoint are checked, fallback/tool fields refused, redirects disabled. Plan/native model calls are blocked before auth in campaign mode; separate discovery/browser/WebSocket paths are outside this gate and must remain disabled/excluded by campaign launch controls.

Local validation: 10/10 targeted tests pass including actual Pi SDK custom Vision and Grader loopback sends, shared last-slot concurrency, synthetic credit bounds, 429 with retry header, redirect refusal, stop/cancellation during async validation, stale/missing/tail-deleted state, and final admitted response completing. Typecheck passed. Related 5 test files (qa-budget, page-model-seam, formatter-task, pi-native-role, Plan-service) 48/48 passed. Prime reported integrated npm tests 1046 pass / 1 skip plus typecheck and build. No external dispatch, credential or real profile access. Direct worker coordination unavailable; integration concerns relayed to prime, including parent receipt polling during main atomic reservation.

Actual Asai credit liability guarantee remains unverified. No verified per-request absolute bound including images, input, output and reasoning was supplied; therefore no real campaign admission is certified. A config asserting a bound without establishing it externally is not evidence of a valid limit. This gate enforces admitted application HTTP request liability under the supplied verified bounds; it cannot independently prove a provider's billing policy or undo already-admitted in-flight sends. It is not a wire-level packet counter or general-purpose network sandbox.

## Follow-up re-audit and explicit count-only mode

Public documentation reviewed 2026-12-08: https://serverasai.com/docs/models lists GPT-6.1 Terra input/cache/output multipliers 7.5/1.875/37.5, context 1.05M and output cap 16384; GPT-6.1 Sol 10/2.5/50. https://serverasai.com/docs/billing describes prepaid reservation and settlement, not a fixed individual request ceiling. https://serverasai.com/docs/reference lists 20 RPM, 7 concurrent requests and accounting/model errors; billing documentation still says 5 concurrent. https://serverasai.com/terms section 7 warns estimates and request counts can differ from billed usage. These are public displayed rates, not proof of a hard spend bound. No provider endpoint or real account was contacted.

Rechecked installed Pi and OpenAI SDKs: both explicit maxRetries=0, with injected fetch used by both API-compatible caller factories. Vision/handwriting/manual repair, grading/Practice, formatter share these hooks. Plan/native model routes blocked in campaign mode before auth dispatch. Discovery, authentication IPC, external browser and speech WebSocket remain outside this model gate; harness exclusion required. Worker4's updated credit-mode parent ledger reads now check lock/state consistency and verify exact routes/approval evidence.

Narrow fixes: removed campaign-specific 80M maximum from generic app gate (owner ceiling belongs to strict campaign harness), subtraction-safe arithmetic, sticky stop on documented HTTP 404 model-not-found. After explicit owner decision relayed by prime, added mode="request-count-only" to qa-budget.ts. This mode omits creditCap and per-route credit fields, requires liabilityCredits:null in both state and receipts, and preserves immutable config digest, exclusive durable reservation, stop/deadline checks and exact route enforcement. Existing mode absent or mode="credit-bound" retains strict credit validation; no silent downgrade. Count-only mode guarantees a finite number of admitted model requests, not a credit ceiling. Harness must require explicit approval and present spending as estimate, not guarantee.

Validation: 14/14 focused tests and npm run typecheck passed after final changes. Added actual SDK handwriting and formatter sends over loopback, Plan/native pre-auth non-dispatch tests, generic safe-integer credit cap and 404 stop tests, explicit count-only validation including null liability, concurrent reservation and deletion detection. No live calls, profile or credential reads. Prime notified and worker4 coordination via prime. Final build/integration revalidation belongs to prime.


---

## Report 15

Original path: `tmp/schema-qa/v3-campaign/round3/coverage/report.md`

# Round 3 — exact corpus workflow reconciliation

Scope: current 13 PDFs in `paper-pdfs/`; all filenames, lengths and SHA-256 values independently matched retained v3 viewer report `tmp/overnight-e2e/2026-12-08T07-59-03-336Z-viewer.json`. Report finished, not sampled, no blocker; no extra/missing path. 13 paths, 12 hashes, 352 path pages / 301 unique pages; five paired papers with 10 files / 237 pages, three unmatched paths / 115 path pages. Previous evidence preserved; no full repaint or provider dispatch repeated here.

| Exact path | Pages | Actual picker/import | Actual viewer receipt | Additional v3 evidence |
|---|---:|---|---|---|
| `paper-pdfs/KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf` | 28 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 28/28 seeded question pane | No actual real-source extraction/answer/grade receipt located; source-only audit and synthetic host tests. |
| `paper-pdfs/PERATURAN PERMARKAHAN K2 2026 put.pdf` | 19 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 19/19 seeded scheme pane | No actual real-source extraction/answer/grade receipt located; source-only audit and synthetic host tests. |
| `paper-pdfs/SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf` | 28 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 28/28 seeded scheme pane | Round 1/2 real imported Q5–7/S6 deterministic Vision; Q3(b) typed mock grade 0/2 then independent Practice 2/2, exact crop, restart, clear and archive; performance. Also valid-pair starting point for unmatched removal. |
| `paper-pdfs/SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf` | 15 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 15/15 seeded scheme pane | Round 2/3 real-source sustained viewer and controlled dwell; scan nonblank selected pages, teardown/cache metrics. No actual source-backed semantic grade receipt in v3. |
| `paper-pdfs/SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf` | 18 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 18/18 seeded scheme pane | Round 3 real imported Malay schema selection + persistence (10/10, no inference), opened Q1. Source-only mark-conflict review and synthetic guards. |
| `paper-pdfs/SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf` | 51 | actual picker token; fresh create refused E_SLOT_MISSING | 51/51 seeded question pane | Byte duplicate; seeded viewer and real picker refusal; no separate supported question-only lifecycle. |
| `paper-pdfs/SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf` | 51 | actual picker token; fresh create refused E_SLOT_MISSING | 51/51 seeded question pane | Actual question-only slot replacement after MRSM scheme removal; Q1 renders; estimate/start refused; no answer/Practice/grade. |
| `paper-pdfs/SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf` | 24 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 24/24 seeded question pane | Round 2/3 real-source sustained viewer and controlled dwell; scan nonblank selected pages, teardown/cache metrics. No actual source-backed semantic grade receipt in v3. |
| `paper-pdfs/SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf` | 23 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 23/23 seeded question pane | Round 3 real imported Malay schema selection + persistence (10/10, no inference), opened Q1. Source-only mark-conflict review and synthetic guards. |
| `paper-pdfs/SPMRSM_2026_Kimia_K2_Soalan.pdf` | 42 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 42/42 seeded question pane | Round 1/2 real imported Q5–7/S6 deterministic Vision; Q3(b) typed mock grade 0/2 then independent Practice 2/2, exact crop, restart, clear and archive; performance. Also valid-pair starting point for unmatched removal. |
| `paper-pdfs/TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf` | 13 | actual picker token; fresh create refused E_SLOT_MISSING | 13/13 seeded question pane | Seeded question-pane viewer only (scheme file). No actual supported scheme-only session. |
| `paper-pdfs/joh SKEMA P2.pdf` | 17 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 17/17 seeded scheme pane | Round 3 real PDFs in seeded desktop ink fixture: Q4 physical drawing/adjacent math, confirmed transcript 1/2 via loopback grader, restart; nine checks. Seeded units, no Vision extraction. |
| `paper-pdfs/k2 joh.pdf` | 23 | accepted paired picker-token import; bytes verified; replay refused; restart persisted | 23/23 seeded question pane | Round 3 real PDFs in seeded desktop ink fixture: Q4 physical drawing/adjacent math, confirmed transcript 1/2 via loopback grader, restart; nine checks. Seeded units, no Vision extraction. |

## Evidence interpretation

- Round 1 `import.log` and `scripts/paper-corpus-import-offline.mjs`: five complete pairs through actual picker IPC (native picker mocked), byte-exact copies, token reuse refusal, persistence across restart. 10/10 applicable paths successfully accepted. Its unmatched loop deduplicated identical hashes; round 2 `continuation/unmatched/results.json` independently covers all three exact names (12/12 assertions). Therefore 13/13 paths have actual picker admission evidence; 10 success + 3 expected refusal. Perlis is a scheme-only source, not a question.
- Round 1 `viewer.log` and named viewer report: 352/352 visits had attached canvas width >1 and no failed pages in eight sessions. The corpus viewer seeds local session metadata directly; each unmatched path was loaded in the question pane. This is real renderer/byte evidence, not actual import evidence or proof all pixels are correct/nonblank. No all-page latest-build replay. Round 2/3 performance receipts are distinct, including rapid-scroll starvation; canvas existence and smooth rendering are different outcomes.
- Round 2 `continuation/practice/report.md`: 24/24 actual desktop assertions on the real MRSM pair, deterministic source-backed Vision and mock grade, full Practice lifecycle. Round 2 `continuation/ink/run.log` used synthetic PDF, not a corpus file. Round 3 `real-ink/run.log`: nine actual desktop checks using Johor source bytes and seeded source-backed units, including visual-only refusal, correction, math confirmation, independent ink persistence, one mock grade and restart. This does not establish actual extraction of the Johor PDF. `round3/performance/report.md` compares real Pahang before/after but still identifies starvation at rapid scroll; no universal performance pass.
- Ground-truth files under `continuation/ground-truth/` are source-only. Historical pre-v3 sample 14/237 pages is not a v3 pass. Current live v3 comparison 0/237; zero real model grades. Unmatched no authentic counterpart; no fabricated pair or grading fixture claimed. Full source inventory is independent of release acceptance.

## New missing workflow check: Selangor Malay schema assignment

**PASS 10/10, exit 0.** Actual built Electron in isolated disposable v3 workspace; Ozone headless, 1920×1080, loopback-only Linux namespace, explicit denial of external fetch/browser/Chromium networking. No provider configured or called. Actual subject initially unconfigured, exact real Q/S picker-token copies verified; actual bundled `spm-science-ms` listed with language `ms` and distinct digest vs English. Read schema matches listed digest. UI selector changed and autosaved without save button; UI label Malay, source/session hashes unchanged. Complete process stop/relaunch retained chosen schema and language label; actual real-paper session opens and page 1 canvas renders. Fresh analysis state remains not_started, zero model calls and zero blocked external attempts. Initial scratch script syntax preflight failed because of selector quoting; corrected before first Electron launch. No runtime or tracked file edits. No claim of actual provider answer-language compliance or native display/input verification.

Artifacts: `malay-real.mjs`, `malay-run.log`, `malay-results.json`, `malay-selected.png`, `malay-restored.png`, `malay-paper.png`. Exact checks in JSON. Command used: Node v26.13.0 with `node --check` and `unshare -Urn` enabling lo, then mapped UID/GID 1000 with DISPLAY/WAYLAND_DISPLAY unset, `YAPEXAM_TEST_HEADLESS=1 timeout 90s node .../malay-real.mjs`.

## Independent remaining gaps

1. Authentic extraction, matching, Markdown fidelity and grade correctness on every paired paper (237 pages) remain unverified; source-only and loopback fixture metrics cannot substitute. Full current application workflow breadth beyond viewer/import is strongest MRSM and Johor, with no full real-source downstream evidence for Putrajaya/Pahang Chemistry/Selangor.
2. Real valid-pair partial source replacement after an existing analyzed/graded session remains unverified in this reconciliation. Missing-scheme lifecycle was checked only before analysis and uses Pahang Physics replacement. Properly matched replacements, retained answers/invalidation, schema revision, selective recovery and source changes merit a source-backed test; do not reuse unrelated scheme as if authentic. Explicit Practice update recapture and duplicate grading-attempt on real source are not certified (synthetic gate covers latter).
3. Real Malay schema provider prompt/response language behavior and graded Malay answers remain unverified; the new test establishes assignment/persistence only. Full native handwriting/drawing recognition, native input and display/GPU remain separate from headless CDP tests. Pahang/Perlis missing authentic counterpart is a corpus limitation, not an app defect.
4. No full latest-build repaint rerun after concurrent changes, by instruction. Rapid scrolling still lacks nonblank readiness guarantee; sample dwell pass and frame p95 do not eliminate that gap.


---

## Report 16

Original path: `tmp/schema-qa/v3-campaign/round3/performance/evidence-reconciliation.md`

# Viewer evidence reconciliation (read-only, live extraction active)
Paths relative to tmp/schema-qa/v3-campaign unless otherwise specified. No desktop run, provider call or runtime edit in this reconciliation.

| Gate | Status | Exact evidence / limitation | Path |
|---|---|---|---|
| Corpus eventual paint | PASS | 352/352 path pages (237 paired +115 unmatched; 301 unique). Max per-paper visit 1335ms MRSM scheme; not cold/warm controlled or continuous frame sampling. | viewer.log; tmp/overnight-e2e/2026-12-08T07-59-03-336Z-viewer.json |
| Synthetic cold paint | PASS bounded | 40+40 scan pages, first question layout/paint 1513/1699ms, scheme371/524ms; digital control91/383ms. | extended-viewer.log |
| Warm revisit/L2 | PASS bounded | Pahang Q8 305→40.9ms, Q2 232.8→118.5ms; cumulative 1 L2 hit, 10 encodes. MRSM 93 L2 hits, 28 encodes, 138 skips; no L3. | continuation/performance/pahang-dwell.log, mrsm.log |
| Cache correctness | PASS unit | Renderer identity, resolution, LRU, PNG validation, serial decode, clear race; main persistent store tests cover corruption/limits/epoch/mutation. Not desktop L3 restoration. | src/app/renderer/pdf/render-cache.test.ts; src/app/main/pdf-render-cache.test.ts; round3/performance/cooldown-revert-unit.log (renderer 30/30) |
| Preload all/L3 restart | UNVERIFIED desktop | Default radius2 tests do not exercise idle all-page warming or process restart cache hits. | prepared round3/performance/cache-restart-flash.mjs |
| White flash | UNVERIFIED | Eventual ink checks and zero stale paints do not prove continuity across zoom or revisit; no compositor capture. | same prepared script checks attached-canvas ink each rAF during zoom, not compositor pixels |
| Inversion/overlay | PASS functional | Raw pixels unaffected; question geometry preserved across scheme overlay; independent metrics toolbars. | extended-viewer.log |
| Rotation | PASS synthetic | 0/90/180/270 asymmetric ink quadrants correct; historical build, no authentic rotated grade-bearing source. | ../continuation/viewer-rotated.log |
| Sustained frame budget | FAIL/UNRESOLVED | MRSM 4x p95 100.1/116.7ms normal,133.4 inverted; Pahang rapid one render/42 cancels before/after dedup; Q24 stop-to-visible4181.7ms. Failed cooldown reverted; after revert desktop not yet rerun. Historical66.8 vs33ms not directly comparable. | continuation/performance/{summary.tsv,report.md}; round3/performance/{before.log,after.log,rapid-settle.log,rapid-settle-after.log,report.md} |
| Caps/stale | PASS sampled | Max8 canvases/9,225,048 pixels in extended/MRSM, zero stale/errors in measured rapid/dwell; dedup removed43 duplicate events. | extended-viewer.log; round3/performance/report.md |
| Teardown | PASS targeted; historical timeout unresolved | Pahang dwell close first1s poll, workers2→0, canvases15→0, SQLite descriptors3→0, RSS487→221MiB. Rapid baseline/after dedup close pass. Earlier sustained close timeout not reproduced. | continuation/performance/{pahang.log,pahang-dwell.log}; round3/performance/{before.log,after.log} |
| Long-run memory | UNVERIFIED current build | Single close RSS does not prove leak/no leak; existing scripts/measure-viewer.mjs has 20-cycle test, no matching current evidence located. | continuation/performance/report.md; scripts/measure-viewer.mjs |

## Minimal post-live test (prepared, not executed)
`cache-restart-flash.mjs` reuses isolated seed/wrapper, two process launches in same disposable profile, one real Pahang pair. Enables all-page warming and waits for >=4 warmed pages plus encode; restart requires L3 hit; samples attached canvas ink during visible zoom replacement (1.5s rAF), checks caps/stale/errors, close and blocked log. Syntax check only PASS; runtime selectors/timing unverified. This is a narrow canvas-continuity proxy, not proof of compositor-level absence of white flashes. Use after live extraction ends, no broad corpus rerun. Existing rapid-settle.mjs is already prepared for post-revert liveness check; do not duplicate. For actual compositor flash evidence, targeted native capture under stable viewport/zoom is separate, not a reason to rerun full corpus.

Run with Node v26.13.0, same loopback-only namespace as prior: `timeout 100s unshare -Urn bash -ec 'ip link set lo up; exec unshare -U --map-user=1000 --map-group=1000 env -u DISPLAY -u WAYLAND_DISPLAY YAPEXAM_TEST_HEADLESS=1 node tmp/schema-qa/v3-campaign/round3/performance/cache-restart-flash.mjs "$@"' _ 'paper-pdfs/SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf' 'paper-pdfs/SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf'`.

## Post-live execution (authorized)
Prepared cache-restart-flash.mjs executed unchanged, exit0, existing build, isolated loopback and disposable profile. Raw cache-restart-flash.log. Cold/restart respectively: warmPages5/8, L2 hits3/0, L3 hits0/5, decodes3/5, encodes11/2, renders12/2, cancels1/0, warm failures0/0, max canvases5/4, max pixels8869955/7959236. 91/92 rAF samples over1507.5/1509.3ms, min ink141 both, zero blank samples, stale paints/errors0, both close assertions pass, blocked logs empty. Confirms partial all-page idle warming and L3 process-restart restoration; not all24 pages warmed or compositor flash certification. No rebuild or runtime edits.

## Post-revert rapid settle
Existing renderer index-K6vVF4Rj.js (17:13), identical rapid-settle.mjs, exit0. Raw rapid-settle-reverted.log. Q24 readiness3274.8ms (ink663), 54 intervals p95 16.8ms; at stop1 render/21 cancels/3 queued, settled3/21/0. S13/14/15 readiness1188.7/1314.3/1432.3ms, 6 intervals p95 16.8ms; settled5 renders/4 cancels/0 queued. Max Q4 canvases4612524 pixels, S5/204000; stale/errors0. RSS baseline182, Q ready368, S ready508, close218MiB (point samples, not peak). Close passed; blocked empty. Restored bounded liveness after cooldown failure; single-run variability, no general smoothness/leak claim.

## Bounded long-run plan (not executed)
Do not run stock measure-viewer concurrently with live grading: CPU/RSS contention invalidates comparison, namespace isolates network not CPU. Stock script spawns Electron directly (no shared headless flags), uses fixed sleeps, baseline before closing active viewer, reports cycles without asserting each, no matched idle control; therefore not a release-grade leak test unchanged. After prime confirms no live workloads, scratch-only adaptation of existing isolated rapid-settle wrapper: same Pahang pair, 1280x860, 1x CPU, 20 open/close cycles, each open wait <=15s for nonblank first page, close wait <=10s for zero canvases/workers/session descriptors, sample RSS/JS heap at fixed 1s post-close, paired idle profile same elapsed time and sampling cadence. No forced GC in normal-use arm; optional separate forced cleanup arm only if needed. Bound each arm 360s, stop first failed lifecycle assertion, retain per-cycle timestamps and RSS/heap/resource counts, no reruns without review. Use same Node26/unshare namespace and withTestElectron disposable profile. This is plan only; no stock run or source changes. Historical <=10% pass1/pass3 criterion needs matched controlled workload and does not prove leak absence.

## Long-run normal-use and matched idle (executed after live stop)
Prepared run-memory-cycles.sh unchanged exit0, both arms20/20, no blocked attempts. Active duration42.388s, idle44.217s (matched requested durations plus sampling overhead). Active baseline180MiB RSS/7.88MiB JS heap; post-close RSS first218 last228 range217–235 median226; heap first8.98 last7.17 range6.25–10.66 median6.95. Idle baseline179MiB/7.90MiB; first179 last148 RSS range148–179 median172; heap first7.90 last4.45 range4.45–7.91. Active open latency min/median/max346/633/1631ms, close150/257/557ms; open RSS284/293/394MiB (point samples). Every open2 workers/3 descriptors/5 canvases, every close and idle sample zero. Active RSS first-to-last +4.59%, baseline-to-last +48MiB; idle baseline-to-last -31MiB. Heap falls in both arms, no monotonic active RSS growth; retained RSS relative to idle remains, not proof of leak or leak absence. Short repeated first-page workload, no forced GC, no full-paper sustained stress or historical forced-cleanup pass comparison. Raw memory-cycles.log, memory-idle.log, memory-cycle-durations.json. No runtime/build changes.


---

## Report 17

Original path: `tmp/schema-qa/v3-campaign/round3/performance/report.md`

# Round 3 narrow viewer performance diagnosis
Read AGENTS.MD, doc-map, relevant master-spec §4A.10–11 and §23, architecture, git log/status. Existing controller overlay changes preserved. Baseline built renderer timestamp 16:12; concurrent integrated changes mean subsequent before/after comparison cannot isolate attribution.

Pahang 24/15 pages, fresh isolated headless profile, 1280×860, default filter, 75% question zoom, 4× CDP throttle. Same rAF-driven 0.8 viewport step down/up, 109 question intervals and 13 scheme intervals. Baseline question p95 33.4ms, 1 render/42 cancellations, 194 metric events of which 18 identical consecutive per-document snapshots; scheme p95 16.7ms, 1 render/7 cancellations, 45 events of which 25 identical. Peak sampled RSS 559MiB, after close212MiB, initial182MiB; close passed, blocked log empty. No reproduced teardown defect. Rapid scroll outruns rendering; no proven internal scan decoding root cause. Earlier dwell confirms actual page readiness with slower pace.

Narrow changes in controller: cancellationRequested reset at render start; first cancellation invalidates epoch and calls PDF.js, subsequent callbacks for same task no-op. Existing generation, active window, canvas caps, and disposal checks unchanged. Deduplicate identical metric snapshots before React callback/event dispatch, retaining every changed snapshot and independent toolbar setting. Helper viewer-counters.ts and regression test. Focused PDF unit suite 30/30 pass. No geometry caching, no admission change, no cap change. Integrated build requested from prime; after comparison pending new build. No external calls.

## Integrated post-fix comparison
Build renderer index-K6vVF4Rj.js timestamp 16:39:38. Same rapid.mjs, fresh profile and isolated loopback namespace, same source, viewport, throttle, default filter and 109/13 frame intervals. Exit 0, blocked log empty.

| Metric | Before | After |
|---|---:|---:|
| Question p95 ms | 33.4 | 16.7 |
| Scheme p95 ms | 16.7 | 16.8 |
| Question metric events (duplicates) | 194 (18) | 176 (0) |
| Scheme metric events (duplicates) | 45 (25) | 19 (0) |
| Question renders/cancellations | 1/42 | 1/42 |
| Scheme renders/cancellations | 1/7 | 1/7 |
| Question peak sampled RSS MiB | 399 | 426 |
| Scheme peak sampled RSS MiB | 559 | 635 |
| RSS after close MiB | 212 | 234 |
| Initial RSS MiB | 182 | 182 |

Both runs had zero stale paints/page errors, max three canvases per viewer, question max 3,459,393 pixels, scheme max 122,400 pixels. Both close checks passed; no reproduced teardown timeout. Duplicate events eliminated, but rapid-scroll render starvation unchanged; frame p95 improvement does not establish smooth visible paint. Memory higher on this single run, not a leak finding. Concurrent changes and single-run variability prevent attribution of frame/RSS differences to this patch. No runtime changes in after run. Raw after.log retained.

## Rapid scroll stop-to-visible diagnostic
New scratch regression `rapid-settle.mjs` uses same 4× throttle and 0.8 viewport rAF steps down only, then measures time until every final visible page has a nonblank attached canvas (80×100 sample, >10 dark pixels). Eight-second bounded assertion is a diagnostic liveness bound, not a product latency target. Before cooldown, Q24 4181.7ms after stop (54 frame intervals, 21 cancellations, one render at stop, three at readiness); S13/14/15 903/1118.3/1264.1ms (6 intervals, four cancellations). All visible pages eventually paint; zero stale/errors, caps preserved, close RSS205MiB baseline183, exit0, blocked empty. No permanent starvation, but post-scroll delay substantial compared with earlier isolated dwell Q24 754ms. PDF.js pinned source `build/pdf.mjs:16197,16983–17026` confirms 100ms delayed stream abort after display task cancellation; this establishes potential overlap, not exact worker decode backlog. Implemented narrow non-extending 100ms admission cooldown after actual off-window RenderTask cancellation, with disposal cleanup and latest queue retained. Unit fake timer regression plus existing PDF tests 31/31. Integrated build requested; controlled identical after run pending.

### Cooldown controlled after run — FAIL
Confirmed build index-DNA4J-ec.js 16:54:00. Identical rapid-settle.mjs, loopback namespace, fresh profile. Q24 did not paint within 8000ms vs baseline 4181.7ms; 54 frame intervals both, p95 33.4→66.7ms. Cancellations 21→21, completed renders at settle 3→1, queued jobs 0→3, sampled RSS 339→402MiB (baseline initial183→182). Max Q canvases3 and pixels3459393 unchanged, zero stale paints/errors. Assertion aborted before scheme and close checks; blocked-log read not reached, namespace still prevents external connectivity. No evidence of improved admission; exact root cause remains unproven and single-run concurrent load may confound timing. Recommend revert cooldown only; retain prior dedup and cancellation idempotence. No further runtime edits. Raw rapid-settle-after.log.

### Experimental cooldown reverted
Removed only the ScrollAdmission import/instance, off-window cancellation flags and admission trigger, pump gate and disposal call from controller.ts; removed experimental scroll-admission.ts and scroll-admission.test.ts. Preserved cancellationRequested epoch dedup, sameCounters/lastMetrics suppression, concurrent overlay changes and all desktop diagnostic scripts/logs. Rationale: identical after workload failed Q24 readiness at 8s (before 4181.7ms), no cancellation reduction (21 both), p95 33.4→66.7ms; insufficient evidence to retain the experiment. PDF unit gate `npx --no-install vitest run src/app/renderer/pdf` exit0, 30/30 tests, 5 files, raw cooldown-revert-unit.log. Integrated build pending prime. No further speculative changes or live calls.


---

## Report 18

Original path: `tmp/schema-qa/v3-campaign/round4/replacement/report.md`

# Round 4 — real paired-paper scheme replacement

**PASS 13/13, exit 0, bounded second run.** Actual built Electron with disposable v3 workspace, headless Ozone 1920×1080, loopback-only Linux network namespace, deterministic source-backed Vision and Grader. No live provider, existing profile/credential access, or tracked/runtime edits. The source files were not modified.

## Contract and fixture

Master spec lines 1546–1556, architecture line 65 and Phase 3 contract §10.2 (lines 444–448) specify explicit single-slot mutation, stale analysis when bytes/ranges differ, hiding overlays while retaining old evidence, and no automatic analysis. Phase 3 decision §33.3 specifies distinct new run identity and retained old evidence. `session-store.ts:189–228` implements atomic slot replacement; `session-analysis.ts:1764–1796` compares actual source hashes/ranges. Answer addresses are run/unit scoped (`answer-docs.ts`); active reads reject stale source/run (`session-analysis.ts:1114–1120`); grading reads/starts reject stale (`grade-task.ts:306–308,402–404`), and identity includes run, answer revision and source digest. Hence restoring exactly the original hashes/ranges before any new run should expose the same answer/grade; fresh analysis must not silently carry either forward. This is a validity check, not a deletion of the answer.

Real MRSM 2026 Chemistry pair: original Q42 and S28. `pdfunite` reserialized the authentic scheme into `mrsm-scheme-rewritten.pdf` (still 28 pages, different bytes), keeping the question file unchanged. Selected physical S6 renders at 90 dpi are byte-identical (SHA-256 `e74653515438c5ba5d057f4a42d64010c2e9bd8de9f7d605746e2a1379f50bf0`). This is a same-content legitimate replacement, not a different-paper mismatch or a substantive scheme correction. Other 27 scheme pages were not pixel-compared. Actual picker IPC, original source copies and UI second-slot Replace file exercised. Deterministic fixture Q5–7/S6 and MRSM Q3(b) grade from previous source-backed Practice harness reused solely to establish required precondition.

| Source | SHA-256 |
|---|---|
| `paper-pdfs/SPMRSM_2026_Kimia_K2_Soalan.pdf` | `a14f0a89f53475535616cb83c86e02da2a06b5b96a925fc2607a3352b1b7423d` |
| `paper-pdfs/SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf` | `e8f50e1f61bfa245a6eaad6d23634e35c1529bf99465f6f22d94db9621b222e9` |
| Scratch rewritten scheme | `b50e9d702543b9d78127afa9dcbc39deec685bb08c527e93841298d2d9f422e1` |

## Actual checks

1. Imported original full question and scheme through picker tokens; source/copy hashes exact.
2. Four selected actual PDF pages commit through deterministic local Vision, zero failures.
3. Cross-page Q3(b) stem, exact v3 Markdown and resolved 2-mark maximum projected.
4. UI typed answer commits; explicit mock grade 2/2.
5. Actual scheme-slot Replace file copies new bytes and updates slot metadata only, retains question hash; current run becomes stale (`pdf_replaced_or_removed`, pageStates empty); overlay and composer hidden.
6. Previous committed S6 evidence remains deep-equal through normal `analysis:page` IPC.
7. Stale `answer:get`, `answer:listAnswered` refuse `E_ANSWER_STALE`; `grading:state`, `grading:startUnit` refuse `E_GRADE_STALE`. No inference dispatch.
8. Full process stop/relaunch while changed scheme is present retains stale state and hidden overlay/composer; no calls.
9. UI Replace file restores exact original scheme bytes, analysis becomes complete. Exact entire saved answer object and grade row deep-equal original; no inference. Initial same-visit read briefly refused stale; see below.
10. Replace scheme again; explicitly start fresh analysis: distinct run id, four selected pages committed, zero failures, identical fixture Markdown and cap.
11. New run has no saved answer/grade; answered list and grading rows empty; old-run answer and grade addresses refuse typed stale codes. No extra grade call.
12. Full process stop/relaunch preserves replacement hashes, new complete run and empty new answer/grade state.
13. Exact eight local Vision requests and one local Grader request total, no fixture errors, no additional inference from replacing/restoring/reopening; empty external-network denial witness, picker queue consumed exactly.

## Readiness caveat and scope

Attempt 1 passed checks 1–8, but immediate `answer:get` after exact restoration returned E_ANSWER_STALE. Second bounded diagnostic run preserved those assertions, waited for the restored composer, then probed both answer and grade state. Read 0: both stale, analysis already complete. Read 1 after 250 ms sleep and intervening IPC work: both successful, exact original answer and grade. No restart was needed to recover the same-visit read on attempt 2; the fallback diagnostic branch was not executed. This establishes a transient status/readiness discrepancy, not data loss or a persistent guard failure; exact duration/root cause unproven. No runtime changes made. Initial attempt logs retained. The test does not prove physical retention of old AnswerDoc after explicit fresh run because the public IPC intentionally cannot read old-run answers; preservation before the fresh run is directly witnessed by exact restore after restart. No genuine model accuracy, native display/input, arbitrary crash timing, changed-content replacement, reverse question-slot replacement, or Practice recapture claim.

Artifacts: `replacement.mjs`, `run.log`, `requests.json`, `attempt1.log`, `attempt1-requests.json`, source rewrite and matching S6 renders, four actual UI screenshots. Reproduction: Node v26.13.0, `node --check`, then `unshare -Urn` with loopback enabled and mapped UID/GID 1000, DISPLAY/WAYLAND_DISPLAY unset, `YAPEXAM_TEST_HEADLESS=1 timeout 150s node tmp/schema-qa/v3-campaign/round4/replacement/replacement.mjs`. No full unrelated campaign repeated.


---

## Report 19

Original path: `tmp/schema-qa/v3-campaign/round7/projection/report.md`

# Round 7 — read-only source projection and section comparison

The active schema simplification plan §Remove section configuration, not section evidence requires printed full headings, no invented aliases or fixed A/B/C vocabulary. The Johor evidence shows identical single-label section identities with a single explicit mark annotation on the scheme. The source-only change uses pairwise compatibility, not a lossy canonical key: preserve the complete normalized tag; accept exactly one positive safe-integer parenthetical mark/marks/markah suffix on an otherwise identical single-label heading with explicit identifier. Compare all known fragment headings before waiving a mismatch; conflicting explicit totals remain a mismatch even when a bare heading appears. No changes to section extent/continuity, marks, raw page evidence or other pairing fixes.

Focused tests PASS 96/96 (retag 55, unified-vision 11, benchmark-p1 16, marks 14). `git diff --check` passed for three changed source/test files. Source-only projection test PASS 1/1, executed through Vitest, no app build.

## Changed counts from retained export to current combined source projection

| Paper | Section mismatches | Structurally exact reference groups | Paired units | Stimulus-linked units | Changed evidence digests |
|---|---:|---:|---:|---:|---:|
| Putrajaya | unchanged | unchanged | unchanged | unchanged | 0 |
| MRSM | unchanged | unchanged | 42→31 | 0→33 | 44 |
| Pahang | unchanged | unchanged | 37→30 | 0→23 | 30 |
| Selangor | 35→0 | 0→21 | 44→35 | 0→30 | 44 |
| Johor | 38→1 | 0→22 | unchanged | unchanged | 37 |

Johor's remaining mismatch is retained: Q8(c), q:16 has A, s:09 has A with mark annotation, and s:10 has B with mark annotation. The unit spans the heading boundary in the actual export. The comparison cannot certify that all headings are compatible; do not suppress this flag merely because the first fragment agrees. No inference about why the model emitted that heading.

Current combined projection changes, not an isolated measurement of this suffix fix. MRSM/Pahang/Selangor paired-count reductions reflect prior stimulus-root fixes; unpaired scheme evidence remains present. No units added or removed (299 total). Evidence digests changed on 155 units, unchanged on 144; do not reuse stale review verdicts. Current projection is not a new extraction, a correction of raw model text, or proof of grade eligibility. Source review remains necessary. Full detailed changed-counts, field-level counts, page counts and pairing reasons are in `changed-counts.json`.

## Immutable evidence

Five pinned terminal captures: Putrajaya attempt2 and MRSM, Pahang, Selangor, Johor attempt3. All 237 raw page files (229 committed/8 failed) and 20 other retained extraction artifacts, 257 files total, had identical SHA-256 before and after. All 299 units belong to the same respective capture run. No manual correction present in exported units. Selected scope reconstructed from terminal summary, no removed IDs supplied (removal history not exported). No provider call, profile/credential read or mutation. No raw extracted question/scheme contents copied into round7 artifacts. No old reviews reused; source hashes of the relevant derivation modules pinned across execution.

`baseline-hashes.json` SHA-256 `a648af278b91420c9b5209f9388a2b1e511e83a60ffd228b794ca0fc917e669a`; `changed-counts.json` SHA-256 `c08ef3fcf190537a3654483a1b123c8bed569e22b6ab09d3bf4e1863869561f0`. Output files are create-only. For another projection, use a new scratch destination rather than replace this evidence.


---

## Report 20

Original path: `tmp/schema-qa/v3-campaign/round8-full-live/extraction-results.md`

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


---

## Report 21

Original path: `tmp/schema-qa/v3-campaign/round8-full-live/preflight-report.md`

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


---

## Report 22

Original path: `tmp/schema-qa/v3-campaign/round8-full-live/report.md`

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


---

## Report 23

Original path: `tmp/schema-qa/v3-campaign/round9-full-live/report.md`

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


---

## Report 24

Original path: `tmp/schema-qa/v3-campaign/round9-full-live-v2/report.md`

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


---

## Report 25

Original path: `tmp/schema-qa/v3-release-blockers-20261208/report.md`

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

