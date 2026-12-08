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
