# Documentation map

Active documents distinguish the **current unified Vision implementation** from **historical gate evidence**.
Frozen records describe past gates; they are evidence, not implementation instructions.

The authority order is: `master-spec.md` → applicable owner decisions in `docs/handoff/decisions.md`
→ `docs/phase3-contract.md` → everything else. The master spec's v5.0 directive supersedes
the v4.x hybrid extraction, orphan/geometry machinery and Gate 5 campaign/acceptance rules
wherever they appear in the earlier brief and decisions. Unchanged decisions still apply.
Amend the spec before code that depends on it (spec §22 rule 19).

## 1. Active — read these to do work

| File | What it is | When it is updated |
|---|---|---|
| [`../AGENTS.MD`](../AGENTS.MD) | Process rules: session start-up, gates, reporting, security, ambiguity. | When the working agreement changes. |
| [`../master-spec.md`](../master-spec.md) | **The authority.** Product, scope, stack (§4/§4A), shell (§6–§7), analysis (§9–§11), schemas (§16), grading (§18–§19), providers (§20), rules (§22), phases (§23). | Every time behaviour or a decision changes; version + changelog at the top. |
| [`phase3-progress.md`](phase3-progress.md) | Where Phase 3 stopped: close-out, step 0–7 checklist with commit hashes, open questions, and the deferred TODO ledger (D1 resolved; D2–D3 handed off). | Closed Phase 3 record. |
| [`handoff/decisions.md`](handoff/decisions.md) | Binding owner decisions, in order, each with what was rejected and why. | When the owner decides something; recorded **before** the code that relies on it. |
| [`phase3-contract.md`](phase3-contract.md) | **Unified Vision (v5.3 implementation); Gate 5 owner-approved:** unified extraction, previous-page context, page-local continuation marks, `GradableUnit`, normalized overlay and the three [Gate 5 checks](phase3-contract.md#71-gate-5-plan--the-measurements-this-contract-defers). See the [fresh verification table](handoff/gate-5-v5-report.md#follow-up--v53-working-tree-owner-requested-rerun). | With spec-approved Phase 3 interface changes. |
| [`architecture.md`](architecture.md) | Short tour of the build and offline verification through 4d: process boundary, SQLite, Unified Vision, mic-optional answers, settings and scheme debug, providers, schemas and PDF viewer. | When the shipped structure changes. |
| [`phase3-prompt.md`](phase3-prompt.md) | Original Phase 3 brief and rules of record. Read with the v5.0 overrides above; its hybrid design and old Step 5 measurement plan are not active. | Only on owner direction. |
| [`handoff/gate-4-handoff.md`](handoff/gate-4-handoff.md) | The brief Gate 4 was built to (solo build, validate, self-review). **Spent** — Gate 4 is done; keep for provenance, not as an instruction. | Once, when a gate is handed over. |
| [`learnharness-reference.md`](learnharness-reference.md) | The approved reference checkout and exactly which parts were taken, which were deliberately not. | When a new part of the reference is consulted. |

Runtime Markdown is not just documentation: [`../resources/agents/vision.md`](../resources/agents/vision.md)
contains the Vision role prompt; [`../resources/schemas/*.md`](../resources/schemas) contain exam
policy (parked keys are inert). The unified Vision prompt replaces the old prompt, and the
bundled v4.x `resources/agents/structure.md` has been removed. The corresponding parser and page task live in `src/app/main/analysis/`.

Phase 4: [active simplified plan](phase4-plan.md) and [progress / gate results](phase4-progress.md). The [original 4a plan](../PHASE4-PLAN.md) is retained for provenance, not as the remaining implementation checklist. The five schema files now carry active language and section length policies; unrelated grading fields remain parked. Phase 3 progress records the closed phase.

## 2. Record — evidence from a finished gate

These describe the code **at their own commit**. They are not maintained, and reading them as a
description of today's behaviour will mislead. Keep them: the measurements, reproductions and
negative controls are the project's proof that a gate actually passed.

| File | Covers |
|---|---|
| [`handoff/phase4-verification.md`](handoff/phase4-verification.md) | 4d offline evidence for `27fc8a0`: 4/4 SIGKILL, zero reopen replay, canary scans, faults and dual-viewer teardown on Linux Mint. No live testing; awaiting owner review. |
| [`handoff/gate-5-v5-report.md`](handoff/gate-5-v5-report.md) | **Gate 5 [owner-approved](handoff/gate-5-v5-report.md#owner-sign-off)** for `210a5dc`, recorded in `f13306f`. Original blocked v5.2 record plus [v5.3 follow-up](handoff/gate-5-v5-report.md#follow-up--v53-working-tree-owner-requested-rerun): 405 unit checks, 22 smoke, 18 Phase 2 and zero isolated leftovers; raw 7/7 live page results, Biologi continuation and Sejarah Q6 joins, fresh SIGKILL/Continue and dual-fixture teardown. Positive live anchor recall was not demonstrated. |
| [`handoff/unified-vision-report.md`](handoff/unified-vision-report.md) | v5.1 runtime refactor, offline suites, loopback SIGKILL and dual-viewer lifecycle. Not a real-paper accuracy verdict or Gate 5 acceptance. |
| [`handoff/gate-5-plan.md`](handoff/gate-5-plan.md) | **Retired v4.x Gate 5 plan.** Pilot permissions, campaign safeguards, 94-page collection and timing/viewer/heap criteria at their original checkpoints. Collection settled at 85/94 commits with nine failures; the final audit left acceptance blocked. Preserve the plan and evidence; do not use it to authorize or validate a v5.0 run. |
| [`phase3-gate1-report.md`](phase3-gate1-report.md) | Gate 1 result (PASS) on the probe. |
| [`phase3-probe-report.md`](phase3-probe-report.md) · [`phase3-closure-probe.md`](phase3-closure-probe.md) · [`phase3-closure-prompt.md`](phase3-closure-prompt.md) | Gate 1 probe history, the NO-GO findings and the closure run. |
| [`phase3-deepseek-retest.md`](phase3-deepseek-retest.md) · [`phase3-gpt-high-retest.md`](phase3-gpt-high-retest.md) | Model re-tests during the Gate 1 investigation. Both are annotated where they name the `checker` role as in-force configuration: that role was removed at spec v4.18 (decisions §32), and the annotation is how a frozen record stays honest without being rewritten. |
| [`handoff/gate-2-report.md`](handoff/gate-2-report.md) + [`audit-gate-2.md`](handoff/audit-gate-2.md), [`audit-gate-2-round2.md`](handoff/audit-gate-2-round2.md) | Gate 2 contract, its two audit rounds and the fix. |
| [`handoff/review-phase3-plan.md`](handoff/review-phase3-plan.md) | The independent review of the original gate plan. |
| [`handoff/gate-3a-report.md`](handoff/gate-3a-report.md) + [`review-gate-3a.md`](handoff/review-gate-3a.md) | Foundations: config, schema parser, prompt loader, Harness lifecycle, agent log. |
| [`handoff/gate-3b-i-report.md`](handoff/gate-3b-i-report.md) + [`review-gate-3b-i.md`](handoff/review-gate-3b-i.md) | Vision path, rounds 1–7 (deadline, admission, shutdown latch). |
| [`handoff/gate-3b-ii-report.md`](handoff/gate-3b-ii-report.md) + [`review-gate-3b-ii.md`](handoff/review-gate-3b-ii.md) | Digital/native path, rounds 1–6 (marks, geometry, routing). |
| [`handoff/gate-3c-report.md`](handoff/gate-3c-report.md) + [`review-gate-3c.md`](handoff/review-gate-3c.md) | Cross-page stitching, pairing, totals, unit/progress channels. |
| [`handoff/gate-3-doc-housekeeping-report.md`](handoff/gate-3-doc-housekeeping-report.md) | A documentation-only pass: which stale items were fixed. |
| [`handoff/gate-4-report.md`](handoff/gate-4-report.md) | Gate 4 (PASS, owner-approved): session screen, explorer status, question overlay. The box-frame retraction, the estimate channel, 5 self-found defects, and the full GPU/software × forced-cleanup/real-use overlay measurement matrix. |
| [`handoff/gate-5-offline-report.md`](handoff/gate-5-offline-report.md) | Gate 5 first checkpoint: Remove unlinks before viewer teardown on both slots at `83093b6`; baseline and loopback SIGKILL results. |
| [`handoff/gate-5-removal-correction-report.md`](handoff/gate-5-removal-correction-report.md) | Gate 5 second checkpoint: slot removal correction passes; ordinary analysed-session Close retained SQLite handles on that build. |
| [`handoff/gate-5-full-collection-report.md`](handoff/gate-5-full-collection-report.md) · [`collected/expected tables`](handoff/gate-5-full-collected-tables.md) · [`interruption audit`](handoff/audit-gate-5-full-interruption.md) · [`final evidence addendum`](handoff/audit-gate-5-full-final.md) | Full-stage collection settled after same-stage resume:85commits+9failed;115full/119fresh/133aggregate. Independent115witness verification, noBiologi resend, Sejarah36/36 with onecutoff; substantive source defects and incomplete viewer/heap acceptance.31source renders visually audited; mechanical94-page/138-unit tables are not accuracy acceptance. Manual checklist and blocked disposition; no Steps6–7. |
| [`handoff/gate-5-viewer-correction-report.md`](handoff/gate-5-viewer-correction-report.md) · [`review-gate-5-full-readiness.md`](handoff/review-gate-5-full-readiness.md) · [`round 2`](handoff/review-gate-5-full-readiness-round2.md) | Independent readiness review verifies sealed files/full preflight but blocks unbounded renderer workload on CDP loss. Local deadline/heartbeat/run guards pass 15 tests and loopback rehearsal -7; independent follow-up closes the collection blocker and conditionally clears only the unchanged full-stage collection. Extended 160-work-cycle heap series still grows; no heap acceptance. |
| [`handoff/gate-5-v433b-source-acceptance-report.md`](handoff/gate-5-v433b-source-acceptance-report.md) · [`audit-gate-5-v433b-check.md`](handoff/audit-gate-5-v433b-check.md) · [`review-gate-5-v433b-preflight.md`](handoff/review-gate-5-v433b-preflight.md) | Fresh check collected 4/4 in four sends; independent source acceptance with zero substantive findings. Fourteen historical plus four fresh = 18 aggregate. Unchanged-candidate 94/94 offline full preflight passes; no paid full stage. Supplemental viewer control passes 10 tests and loopback rehearsal after retained failures; independent review and heap acceptance remain open. |
| [`handoff/gate-5-fresh-campaign-report.md`](handoff/gate-5-fresh-campaign-report.md) · [`review-gate-5-fresh-campaign-preflight.md`](handoff/review-gate-5-fresh-campaign-preflight.md) | Fresh v4.33 medium campaign: 14 historical attempts pinned, 0/294 fresh, 308 aggregate ceiling; 4/4 offline replay and loopback viewer overlap. First review supports the check but flags full-only overlap; correction/fresh preflight completed, follow-up verdict unavailable after usage-limit error. Repeated heap/Delete evidence, heap still open. No new paid request or full/source acceptance. |
| [`handoff/gate-5-offline-source-fix-report.md`](handoff/gate-5-offline-source-fix-report.md) · [`review-gate-5-live-corrections.md`](handoff/review-gate-5-live-corrections.md) · [`round 2`](handoff/review-gate-5-live-corrections-round2.md) · [`round 3`](handoff/review-gate-5-live-corrections-round3.md) | Offline follow-up to two live-source blockers: own numbered intro/figure derivation and source-referenced Roman mark scope. First reviews blocked scope edge cases; final candidate has 721 tests and saved-evidence replay; round 3 closes the scoped code blockers. No new paid request or source-accepted run. |
| [`handoff/gate-5-live-check-report.md`](handoff/gate-5-live-check-report.md) · [`audit-gate-5-live-check.md`](handoff/audit-gate-5-live-check.md) | Actual §43 medium check: 4/4 commits, 4/12 check attempts, no 40 s warning/60 s cutoff. Independent **BLOCK-FULL** on Biologi `(c)` geometry and maximum scope; exact artifact digests; no 94-page run. |
| [`handoff/gate-5-offline-readiness-report.md`](handoff/gate-5-offline-readiness-report.md) | §43 offline follow-up: verified-estimate UI gating, old-build negative control, fresh four-input preflight, analysed-session Delete ordering and repeated heap measurements. Technical offline evidence only; heap remains open and the live check is unstarted. |
| [`handoff/gate-5-campaign-signal-report.md`](handoff/gate-5-campaign-signal-report.md) · [`review-gate-5-campaign-preflight-round2.md`](handoff/review-gate-5-campaign-preflight-round2.md) · [`round 3`](handoff/review-gate-5-campaign-preflight-round3.md) | Additive §43 checkpoint: round 2 left one early-signal alias blocker; round 3 closes it. Exclusive halt creation after lease plus path validation; fresh 21/21 tests and 4/4 offline replay, zero paid attempts. Retained GTK failure and successful retry. |
| [`handoff/gate-5-campaign-continuation-report.md`](handoff/gate-5-campaign-continuation-report.md) · [`review-gate-5-source-corrections.md`](handoff/review-gate-5-source-corrections.md) · [`review-gate-5-source-corrections-round2.md`](handoff/review-gate-5-source-corrections-round2.md) · [`review-gate-5-frozen-provenance.md`](handoff/review-gate-5-frozen-provenance.md) · [`review-gate-5-campaign-preflight.md`](handoff/review-gate-5-campaign-preflight.md) | §43 offline checkpoint: source correction reviews, preserved 94-page ground truth and 10-send journal, guarded four-payload medium preflight, loopback SIGKILL and lifecycle regressions. First guard review blocked paid use; follow-up controls are offline evidence only. Controlled heap deltas stay open. No paid or Gate 5 acceptance. |
| [`handoff/gate-5-pilot-restart-report.md`](handoff/gate-5-pilot-restart-report.md) + [`audit-gate-5-pilot-restart.md`](handoff/audit-gate-5-pilot-restart.md) | Actual §41 pilot: 10/24 upstream attempts, seven committed outputs and high Sejarah scheme exhausted at three timeouts. Per-input timing/usage and source subparts/marks/tags/styles/boxes; independent source-first audit supports partial publication but identifies 4 P1 findings + 1 P2 glyph. Accepted null geometry/raw-vs-stitched distinctions and correct printed-total handling recorded. Not whole-paper or Gate5 acceptance; no further spending/full run. |
| [`handoff/gate-5-credential-restart-report.md`](handoff/gate-5-credential-restart-report.md) + [`review-gate-5-restart-preflight.md`](handoff/review-gate-5-restart-preflight.md), [`review-gate-5-restart-preflight-addendum.md`](handoff/review-gate-5-restart-preflight-addendum.md) | §41 bootstrap fix before live restart: normal application identity/private paths, synthetic negative controls and main-only availability, exact original eight hashes and fresh 24-local-attempt cap proof. Review supports technical prerequisites; count P2 closed by fresh 696/696, prior skipped/failed runs retained. 0/24 remote attempts at this checkpoint. |
| [`handoff/gate-5-pilot-report.md`](handoff/gate-5-pilot-report.md) + [`audit-gate-5-pilot.md`](handoff/audit-gate-5-pilot.md) | Named pilot driver ran once but all 8 tasks failed local credential resolution before fetch: 0/24 upstream attempts, no quality/latency/cost comparison. Opaque ciphertext staging removed with disposable profile; no rerun/workaround. Independent audit supports the blocked disposition with no findings. Setup/restart approval needed; not Gate 5 acceptance. |
| [`handoff/gate-5-recovery-report.md`](handoff/gate-5-recovery-report.md) + [`review-gate-5-recovery.md`](handoff/review-gate-5-recovery.md), [`review-gate-5-recovery-round2.md`](handoff/review-gate-5-recovery-round2.md) | Authorized recovered-run correction: coherent idle projection, same-run stopping recovery, negative controls and 3/3 actual UI crash recoveries; 696 unit tests. First review found completion/read race; round 2 closes it. Offline pilot fingerprints/cap proof recorded; [`review-gate-5-pilot-preflight.md`](handoff/review-gate-5-pilot-preflight.md) confirms source/settings/budget binding. No live attempts yet at this checkpoint. |
| [`handoff/gate-5-prepilot-report.md`](handoff/gate-5-prepilot-report.md) + [`audit-gate-5-prepilot.md`](handoff/audit-gate-5-prepilot.md) | Pilot authorization recorded; real-paper native import/schema controls, 3 MB real-raster fallback, matched viewer/heap controls and physical-page recovery. **BLOCKED**: all three reopened cases lack UI Continue; 0/24 paid attempts used. |
| [`handoff/gate-5-report.md`](handoff/gate-5-report.md) + [`audit-gate-5-offline.md`](handoff/audit-gate-5-offline.md) | Prior Gate 5 checkpoint on frozen `924c341` including viewer polish: regression, removal, lifecycle, local crash and real-clock deadline evidence; **incomplete, not acceptance**. Independent partial-evidence audit records budget, heap/control, attribution, UI and source-scoring gaps; no final live-evidence verdict. |
| [`handoff/gate-5-blocker-fixes-report.md`](handoff/gate-5-blocker-fixes-report.md) | Pre-measurement validation: Close/switch, estimate cancellation, clean-build assets, smoke cleanup and both Remove probes verified offline. Not Gate 5 acceptance. |
| [`foundation-validation.md`](foundation-validation.md) | Phase 1–2 recovery rehearsal and the PDF viewer regression baseline (measurements). |
| [`pdf-initialization.md`](pdf-initialization.md) | The Phase 3 initialization *design* note. Superseded in places by the contract; read it for rationale, not for current rules. |

## 3. Where things live in the code

Not documentation, listed here so a new session does not have to search:

- `src/shared/` — the IPC contract, shared types, error codes. The one place both processes agree.
- `src/app/main/` — filesystem, providers, subjects/sessions, `schema-service.ts`, IPC handlers.
- `src/app/main/analysis/` — the pipeline: page task, parsers, runners, prompts, pairing.
- `src/app/renderer/` — React shell (`ui/`), PDF viewer (`pdf/`, `ui/PdfViewer.tsx`), `i18n.ts`, `storage.ts`.
- `resources/` — the bundled Markdown the app reads at runtime: role prompts and schemas.

## 4. Conventions worth knowing before editing a doc

### Test temp directories: use the tracked helper, never bare `mkdtemp`

Every suite that needs a disposable `userData` or fixture directory must use
`src/app/main/test-support/temp-dirs.ts`:

| Need | Use | Cleaned by |
|---|---|---|
| A directory for one test | `trackTempDir(prefix)` | global `afterEach` |
| A fixture shared by a whole file | `trackTempDirForSuite(prefix)` or `trackTempDirSync(prefix)` | global `afterAll` |

A bare `mkdtemp` leaks. Twenty-six suites did it, one `npm test` run left ~200
directories and 40+ MB behind, and 413 had accumulated before it was noticed.
`AGENTS.MD`'s "remove temp files" rule is unenforceable while a suite can forget, so
tracking is central and `temp-dirs.test.ts` fails if the sweep is disabled. Standalone smoke
and Phase 2 scripts use [`scripts/test-electron.mjs`](../scripts/test-electron.mjs) to contain the
Electron profile and Chromium process temp files in one root and remove it after child shutdown.

### Documentation conventions

- **Never silently rewrite history.** A gate report stays as written; corrections go in a new
  report or a decision entry.
- **Status lines say what is true now.** If a document's header claims a status that has moved on,
  fix the header in the same commit that changed the truth.
- **Spec first.** If behaviour must change in a way the spec does not describe, amend the spec (and
  bump the version) before writing the code.
- **Record the rejection.** A decision entry that lists only what was chosen loses the argument
  that was had; record the alternative that was rejected and why.
- **Keep this map true.** It is the first thing a new session reads, so a document added, split,
  retired or moved must be reflected here **in the same change** — including a new file in
  `docs/handoff/`, and including a file that moves between the active and record sections.
- **Temp-directory snapshots in reports are history.** A gate report may cite a disposable
  snapshot like `/tmp/spm-3c-final.*`. `AGENTS.MD` requires temp files to be removed when a phase
  finishes, so the path is gone while the measurement it records stands. Do not re-check such a
  path or treat its absence as a discrepancy.
