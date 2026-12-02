# Phase 3 — Progress

## CURRENT STATE

**Phase 3 closed.** Gate 5 is owner-approved, Steps 6–7 are complete, and Phase 4 has not started.

### Step 7 — registry and published exports checked (2026-12-02)

Read-only `npm view <package>@latest version license repository exports main types dist.tarball --json`
against `https://registry.npmjs.org/`, plus static inspection of published tarballs. Full findings:
[master spec §4A.3b](../master-spec.md#4a3b-phase-3-close-out-registry-and-export-check).

| Package | Latest | License | Registry repository URL / directory |
|---|---|---|---|
| `pi-listen` | `1.0.3` | MIT | `git+https://github.com/codexstar69/pi-listen.git` |
| `@codexstar/pi-listen` | `7.2.2` | MIT | `https://github.com/codexstar69/pi-listen.git` |
| `@earendil-works/pi-durable` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/durable` |
| `@earendil-works/pi-ai` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/ai` |
| `@earendil-works/chord` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/chord` |

Neither voice package exposes a standalone Electron streaming API: unscoped `pi-listen` submits
recorded files over HTTP; the scoped version's WebSocket lifecycle is internal to the Pi CLI
extension. Phase 4 needs a main-process Deepgram adapter, not a direct renderer import. No live
STT was tested. `pi-ai@1.7.0` still exposes `Models.classify()`; no named `Judge` or `JudgmentRequest`
was found in the inspected declarations. The three shipped Earendil pins stay at `1.5.2`.

Validation: **405/405** unit tests (35 files), typecheck and build passed again; no `/tmp/spm-*`
leftovers. No package installs, runtime changes or paid model calls in Steps 6–7.

### Step 6 — spec housekeeping complete

Reconciled the master spec (v5.5), architecture, Phase 3 contract and doc map with the
shipped Unified Vision code. D1 is resolved: main parses the active schema at analysis admission
and re-tags committed evidence on read; the prose and parked grading policy do not drive Vision.
No runtime code, package files, prompts, schemas or frozen gate evidence changed. No paid model
calls. Both before and after validation, `/tmp` had zero top-level `spm-*` paths; nothing to remove.
`npm test`: **405/405** (35 files); `npm run typecheck` and `npm run build`: pass.

### Gate 5 v5.0 on v5.3 — OWNER-APPROVED

[Owner sign-off](handoff/gate-5-v5-report.md#owner-sign-off) and [raw results table](handoff/gate-5-v5-report.md#follow-up--v53-working-tree-owner-requested-rerun).
Accepted implementation: `210a5dc`. All required automated commands pass:
**405/405** unit (35 files), typecheck, PDF assets, build, **22/22** smoke, **18/18** Phase 2.
At sign-off, fixed the Phase 2 subject-delete re-seed that had written outside the isolated
root. Final isolated commands left **zero** paths and no repo-local test fixture.

- **Live marks/joins verified:** `asai/gpt-6.1-terra` / `medium`, **7/7** committed in seven
  attempts. Biologi `s:02` validates on attempt 1 and passes `1(c)` to `s:03`; `1(a)`, `1(b)`
  and stitched `1(c)` are 2 question marks each, and SQLite has `parentTotalMarks: {"1": 6}`.
  The old `malformed_output` field cannot be recovered; new failures would log a redacted check name.
  Sejarah question p.9 and scheme printed p.14 join `6(a)` 4/4 and `6(b)` 8/8, both `any_k_of_n`
  with 9 and 13 criteria. The unified architecture is unchanged.
- **Live anchor recall open:** all three scheme commits had zero literal `<b>` / `<u>` in criteria.
  The parser/projection preserve both tags offline; sampled bold stems/descriptors/labels were not
  tagged answer points, and no clear underlined answer keyword was present. No synthetic fills.
- **Recovery and teardown reverified on Linux:** same-run UI Continue after SIGKILL, **4/4**
  loopback commits, no committed resend. Both 40-page panes painted pp.20 and 40 before both
  Close and Delete; workers **4→0** and **2→0**, SQLite descriptors **3→0** both times, no
  `EBUSY`/`EPERM`. Originals unchanged; verification profiles cleaned. Windows untested.
- Owner signed off on the recorded results. Positive live anchor recall remains unverified;
  approval is not a claim otherwise. No Steps 6–7 or Phase 4 work started in this sign-off.

### Gate 5 v5.0 verification on v5.2 — prior blocked result

[Test report and source comparison](handoff/gate-5-v5-report.md). Tested the current working tree
based on `83093b6`; no new product changes or commit. All seven commands exited 0:
**403/403** unit, **22/22** smoke, **18/18** Phase 2, zero TypeScript errors. Smoke and Phase 2
left a Chromium `scoped_dir*` each on isolated reruns; zero verification temp directories remain
**after manual cleanup**, not on automatic cleanup alone.

- **Live accuracy failed** at the configured `asai/gpt-6.1-terra` / `medium`. Biologi’s question
  text and boxes for `1(c)(i)` and `(ii)` stitched, but the parent retained 1 instead of 2 question
  marks. Printed scheme p.1 failed validation; p.2 put the one-mark continuation on a spurious
  unit `1`. `JUMLAH: 6` was extracted separately, but the scheme join was not correct. Sejarah
  scheme printed p.14 correctly produced 9 and 13 one-mark criteria, both `any_k_of_n`, capped
  at 4 and 8. No `<b>` markers were emitted; the requested question pp.1–2 do not contain Q6
  (it is on p.9), so the Q6 question-to-scheme join was not tested.
- **Recovery and teardown passed on Linux.** After actual SIGKILL, UI Continue resumed the same
  run, skipped committed `q:01`, and re-sent only the held, uncommitted `q:02`; 4/4 committed.
  Both 40-page fixtures painted after scrolling to pp.20 and 40; Close drained 4→0 workers,
  Delete drained 2→0 (one per pane) and 3→0 SQLite descriptors, with 0 `EBUSY`/`EPERM`.
- Stopped for owner disposition. No Steps 6–7 or Phase 4/5 work; no Gate 5 acceptance.

### v5.2 — current-run renderer fragments and drift warnings validated offline

Working tree; no new commit. Every current-run question fragment uses its own normalized box
and selects its parent unit. The viewer multiplies by the current CSS viewport dimensions;
canvas release leaves the sibling overlay intact. Drift badges explain the discrepancy in English
or Bahasa Melayu. Stale runs and late reads cannot supply boxes to the active document.

- `npm test`: **403/403** across 35 files. `npm run typecheck`: pass. The standalone
  `node scripts/copy-pdf-assets.mjs` completed before `npm run build`, which also copies the assets
  before bundling. Build passed. Smoke **22/22**; Phase 2 **18/18**.
- Built-app `node scripts/gate-3b-i-kill-driver.mjs --offline-lifecycle`: pass. Two fragments
  from the same unit, the mark-mismatch tooltip, shared selection, sibling survival on canvas
  release, and placement within 0.05 CSS px after zoom/re-render were asserted. Session switch
  removed old overlays and closed old SQLite handles; 20/20 dual-viewer Close cycles released
  workers, SQLite handles and overlays. Analysed-session Delete and Phase 2 subject deletion passed.
- The retired `scripts/measure-overlay.mjs` injection seam no longer writes synthetic boxes into the
  shipped viewer. The loopback lifecycle test exercises real committed fragments instead.
- No live provider calls or real-paper accuracy verdict. Windows teardown is untested. Gate 5
  acceptance remains pending; no Steps 6–7 work.

### v5.1 — Unified Vision refactor implemented; Gate 5 acceptance pending

Working tree, not a new commit. Both slots now use the same sequential Vision task. Continue reads
context from the adjacent same-slot SQLite commit; the projection joins by unitId, retains
per-page boxes, and reports drift only after full coverage. Owner clarifications: decisions §45.

- `npm test`: 399/399 across 35 files; `npm run typecheck` and `npm run build`: pass.
- Built-app loopback SIGKILL: eight selected pages; one committed and one in flight at kill.
  Same run resumed, seven new calls, eight successful commits, no committed-page resend.
- Built-app offline lifecycle: UI Stop/Continue, schema re-tag without new calls, both viewers
  through 20 Close cycles, slot removal and session Delete passed on this host.
- No paid calls. No real Biologi/Sejarah source-accuracy verdict, no Gate 5 acceptance, no
  advancement to Steps 6–7. [Implementation report](handoff/unified-vision-report.md).

### Earlier checkpoints

### v5.0 — Unified Vision prompt resource updated

Replaced `resources/agents/vision.md` with the supplied cross-exam prompt and removed
`resources/agents/structure.md`. Updated the doc map. This resource-only checkpoint does not
verify runtime compatibility or advance Gate 5. No live provider calls or runtime suites run.

### v5.0 — Gate 5 architecture specified; implementation and verification pending

Documentation only: [master spec](../master-spec.md) v5.0 and the [Phase 3 contract](phase3-contract.md)
now specify one Vision path for both slots, same-slot previous-page context, normalized question
regions and a flat `GradableUnit`. The [doc map](doc-map.md) retires the v4.x campaign plan to
provenance. The v4.x blocked result below is historical, not a result on v5.0. No app source,
runtime prompts, schemas, dependencies or frozen reports were changed by this revision.

- **Commit:** documentation changes in the working tree; no new commit.
- **Validation:** `git diff --check`, schema parity and Markdown reference checks passed. No
  runtime suite, live provider call or Gate 5 verification run for this documentation update.
- **Next:** implement the v5.0 refactor before running the three checks (Biologi and Sejarah K2
  source accuracy; SIGKILL/Continue with zero committed-page resends; dual-viewer Close/Delete
  with zero `EBUSY`). New paid validation is not authorized by this document. No gate advanced
  and Steps 6–7 remain unstarted.

### v4.x checkpoints (historical)

### v4.18 — dual-model grading removed (owner decision, 2026-11-23)

Not a gate, and **not a change to shipped behaviour**: nothing was ever built for the checker.
Grading now rests on the **grader role alone**. Spec **v4.17 → v4.18**; decisions §32 records the
decision, the four reasons dual-provider checking was rejected (it re-grades under a second
prompt, cross-provider disagreement has no resolver, it doubles cost on the 60 s-cap path for an
unmeasured benefit, and it is the wrong failure mode for a practice tool), what replaces its
safety function, and the two rejected alternatives.

| Item | Change | Where |
| ---- | ------ | ----- |
| Spec §15 Checker | Retired to a stub; **sections not renumbered** because 45+ references cite §15–§24 | `master-spec.md` |
| §22 rule 15 | "different provider family from grader" → "one grader, no cross-check" | `master-spec.md` |
| §20 routing | Three roles; Checker row removed, ranks renumbered 1–3 | `master-spec.md` |
| §13 / §6 / §9 / §17 / §18 / §19 / §24 | `CHECK`+`REOPEN_GRADE` phases, `checker.md`, the fifth architecture box, checker flags in the panel, the "Worker name" list, the checker notification trigger, two recovery rows, the acceptance criterion | `master-spec.md` |
| Phase 5 row | "Grading Task + Checker Task + agent log" → "Grading Task + agent log" | `master-spec.md` §23 |
| Parked-vocabulary notes | One future reader (the grader), not "grader and checker" | `docs/phase3-contract.md` §15 |
| Schema preambles | Same correction in all five bundled files | `resources/schemas/*.md` |
| `ROLES` | `["vision","grader","formatter"]` | `src/shared/types.ts` |
| Stale on-disk entries | Dropped **on load** (settings + subject overrides), never thrown, never rewritten on read | `settings-store.ts`, `subject-store.ts` (already role-driven) |
| Tests | New `role-vocabulary.test.ts` (5) + a no-checker rule in `schema-files.test.ts` | — |

Frozen evidence is **annotated, not rewritten**: `docs/phase3-gpt-high-retest.md` and
`docs/phase3-deepseek-retest.md` record which model was tried for the checker at a past commit, and
`docs/doc-map.md` §2 forbids editing a finished gate's measurements. The Settings → Models UI needed
no edit: it renders `ROLES`, so the Checker row disappeared with the vocabulary. Same for `i18n.ts`,
which had no role strings to remove.

### Temp files: `/tmp/spm-*` is cleared, and suites no longer litter (2026-11-23)

`AGENTS.MD` requires temp files to be removed once a phase is finished. Doing that check
found **413** `/tmp/spm-*` directories totalling **47 MB**, and the cause was not a
forgotten manual step: **26 test suites called bare `mkdtemp` and never removed the
result**, so every `npm test` run left ~200 more. One run was measured recreating **199**
directories.

All 413 are removed, and the suites now cannot forget:

| Need | Use | Cleaned by |
| ---- | --- | ---------- |
| A directory for one test | `trackTempDir(prefix)` in `src/app/main/test-support/temp-dirs.ts` | global `afterEach` |
| A fixture shared by a whole file | `trackTempDirForSuite` / `trackTempDirSync` | global `afterAll` |

The two scopes are load-bearing, not tidiness. A single per-test sweep deleted the
module-scope fixture PDF that `native-pdf.test.ts` shares across its tests, failing 10 of
them — the first wiring of this helper did exactly that. `temp-dirs.test.ts` pins both
scopes, and its **negative control** (disabling the `afterEach` sweep) fails and leaves a
directory behind, so a broken sweep cannot look like a clean run.

Measured: **639/639 across 45 files** in both the default and serial run, **0 directories
left** after each, typecheck and build PASS, smoke 22/22. Test-only change; no product
behaviour, dependency or CSP change.

**Status:** Step 0 complete · **Gate 1 PASSED** · **Gate 2 approved** · **Gate 3a passed review** · **Gate 3b-i reviewed at `105f9d9` (approve with conditions)** · **Gate 3b-ii owner-approved at `3a1cb86`** · **Gate 3c Round 2 OWNER-APPROVED** · **Gate 4 OWNER-APPROVED (PASS with one recorded limitation)** · **Gate 5 BLOCKED / incomplete: full collection settled at85/94 successful commits, nine failed; independent final evidence audit confirms source/viewer/heap acceptance unmet**
**Branch:** `main`. Gate 3c implementation `76bc3c0`, close-out `1401176`. Gate 4 start `b187f2d`, implementation and close-out `4c79222`. The owner approved Gate 4 with one recorded estimate-drain limitation (report §9), addressed in the blocker-fix checkpoint.
**Current spec:** **v4.33** — owner §43 authorizes continuing through Gate5 with necessary fixes and bounded medium-only paid validation/full94-page run. Preserve prior10 attempts, source truth, security and unchanged40s/60s/two-retry criteria; no default hardcoding or owner-profile damage. Current v4.33b campaign closed at **119/294** attempts (four check +115 full), **133 aggregate** including14 preserved historical sends; no remaining allowance authorizes manual Retry or resetting the closed stages. Steps6–7 remain excluded.
**Owner decisions of record:** [`handoff/decisions.md`](handoff/decisions.md) — all chat decisions consolidated
**Gate 1 report:** [`phase3-gate1-report.md`](phase3-gate1-report.md)
**Gate 2 contract:** [`phase3-contract.md`](phase3-contract.md) · report [`handoff/gate-2-report.md`](handoff/gate-2-report.md) · audits round 1 [`handoff/audit-gate-2.md`](handoff/audit-gate-2.md), round 2 [`handoff/audit-gate-2-round2.md`](handoff/audit-gate-2-round2.md)
**Doc-housekeeping report:** [`handoff/gate-3-doc-housekeeping-report.md`](handoff/gate-3-doc-housekeeping-report.md)
**Prompt of record:** [`phase3-prompt.md`](phase3-prompt.md)
**Authorized continuation (§40):** narrow correction validated: `analysis:state` projects coherent recovered idle work as stopped, raw `stopping` resumes the same run, and runner/admission revisions prevent a completion/read race found by independent review. **696/696** unit (51 files), typecheck/build PASS, smoke **22/22**, Phase 2 **18/18**, Gate 4 **40/40**, meter **8/8**. All **three** strict GPU real-PDF crash cases pass through UI Continue with the same run/first unfinished keys and no committed resends, without diagnostic IPC bypass. Two recovered-state and two completion/admission-race negative controls fail old code by assertion. Reviewer round 2 closes the code-race P1 with no residual finding in the narrow fix. Earlier raster-stall/driver-test failures are retained, not counted as passes. See [correction report](handoff/gate-5-recovery-report.md).

**Latest §43 checkpoint:** the owner authorizes bounded medium-only paid work through Gate 5, not an acceptance waiver. The persistent isolated checkout is `tmp/gate-5/source-corrections/execution`, based on `gate5-pilot-collected`; `main` and the owner lockfile remain unchanged. Source corrections passed independent round 2 and reproduced **711/711** unit, typecheck/build PASS, smoke **22/22**, Phase 2 **18/18**, Gate 4 **40/40**, three real-PDF UI recoveries and both offline Remove probes. Source baselines (94 renders, 3 ledgers, 4 original PDFs) and prior 10-attempt journal were rehashed; no source truth edited. See [continuation report](handoff/gate-5-campaign-continuation-report.md).

**Earlier campaign preflight (before collection):** first independent guard review **BLOCKED** paid execution (journal rollback, movable admission, aliased evidence, mutable boot config, audit independence). The next candidate anchors admission and the per-reservation witness outside the campaign tree, refuses path aliases, uses immutable launch configs, and binds the separately managed reviewer result. Offline **20/20** component tests, loopback controller SIGKILL **2 before / 3 after** with no committed-page resend, moved-stage/old-bootstrap controls, **4/4** exact medium payload replay, and main-only no-transport credential availability. [Guard review round 2](handoff/review-gate-5-campaign-preflight-round2.md) closed four findings but flagged early signal writes through a potential alias. The correction arms the exclusive halt marker only after lease/path validation. [Round 3](handoff/review-gate-5-campaign-preflight-round3.md) closed that finding; fresh **21/21** components and **4/4** offline medium replay with no transport to the provider. No paid attempt had been made at that checkpoint. Details and the retained GTK chooser failure/successful retry are in the [addendum](handoff/gate-5-campaign-signal-report.md). The independent reviews were received and published as managed artifacts. The owner clarified that no separate reviewer session ever existed. Use the on-disk review artifacts and report directly to the owner; no Intercom handoff is required (decisions §44). First too-early Continue rehearsal preserved as a failure. Prior pilot attempts **10** unchanged; at that preflight checkpoint the new campaign was **0/294**. Full run still needs a source-accepted check and its own 94-page offline preflight; Steps 6–7 not started.

**Resource controls:** matched viewer-off-scroll vs active scrolling (both PDF panes open), same two loopback payloads and timing, 2/2 commits each, no aborts (frame p95 17.7 / 18.0 ms on this GPU-enabled host). Both 20-cycle series returned viewers, boxes, canvases, PDF workers and SQLite descriptors to zero after Close. Heap criterion remains open: GC-controlled renderer **+45,388 B** and main **+95,360 B**, versus **0 B** in the matched idle series; the real-use matched series and RSS are in the report. Reproduced residual growth is not proof of a leak or a pass. No real-provider timeout or full-source acceptance, no final human verdict.

**Offline readiness follow-up (before live collection):** [report](handoff/gate-5-offline-readiness-report.md). Start, Analyze again, and Continue require verified counts bound to the current PDFs and range drafts (§4A.35); scope changes discard stale confirmation. **711/711** unit, typecheck/build PASS, smoke **22/22**, Phase 2 **18/18**, built-app Gate 4 **44/44**, same-run UI recovery **3/3**, guards **21/21**, and whole-session Delete PASS on Linux (Harness Close acknowledgement before Delete admission, no retained handles, other session/originals unchanged). Old build **40/44** expected failure; first test-driver failure retained. Rebuilt offline preflight **4/4** against loopback. Repeated 20-cycle controlled blocks on this build drained all handles after Close and passed Delete; renderer idle deltas were **0 / 0 B** versus work **+183,440 / +45,368 B**; main idle **−242,052 / +1,984 B** versus work **+266,704 / +68,288 B**. The preceding build reproduced the work-associated deltas and timed out setting up its last scheme viewer; the failure and the separate successful Delete control are both retained. No leak diagnosis or heap pass. The new campaign was **0/294** before live collection; the original ten remain unchanged.

**Latest live check:** the provider account holder ran the preflight-bound medium check on candidate `4e0fda2` (execution tip `b1f79f7`). **4/4 pages** committed on the first attempt; **4/12** check attempts (**4/294** new), **0/4** reached the 40 s warning or 60 s cutoff, and 26,472 input / 3,832 output tokens reported, no price reported. Prior pilot **10** unchanged. The [live check report](handoff/gate-5-live-check-report.md) and [independent source audit](handoff/audit-gate-5-live-check.md) record **BLOCK-FULL**: Biologi `(c)` only boxes the Roman line, excluding its own intro/figure; the Biologi scheme assigns the printed `(i)` maximum to `1(c)` as a whole. Three of four accepted question boxes meet the frozen source check. Correct transport does not establish source acceptance. No acceptance receipt; **do not start full or rerun the one-shot check**.

**Offline source fix (`fa65507`):** owner requested continuation; [report](handoff/gate-5-offline-source-fix-report.md). Same-page printed parent/Roman-only intro ownership now contributes its own figure to a safely accepted union. Source-referenced native `markScopes` preserve child maxima and explicitly unresolved scope instead of inventing a parent maximum. Initially **717/717**, focused **21/21**; independent review found three scope P1s (alphabetic legacy fallback, fabricated sibling nesting, unnumbered mapping exception). Final corrected candidate **721/721**, focused **25/25**, typecheck/build PASS, Gate 4 **44/44**, smoke **22/22**, Phase 2 **18/18**. Old-code negative **5 failed / 1 passed**; private replay **1/1**, original evidence unchanged. Independent [round 3](handoff/review-gate-5-live-corrections-round3.md) closes the residual source-identity mismatch with **OK with notes**; both earlier blocked reviews preserved. Scoped code fixes only, not live-source acceptance. No fresh provider output or source acceptance; campaign stays **4/294**, prior10 preserved, full locked.

**Fresh campaign checkpoint (`c65f395`, `557540e`):** [report](handoff/gate-5-fresh-campaign-report.md). Spec v4.33 binds the closed four-attempt check alongside the prior ten; **14 historical actual**, **0/294 fresh**, **308 aggregate ceiling**. The new `campaign-source-v433b` preflight learned/replayed 4/4 medium inputs; its independent source acceptance/full stage remains locked. Final **721/721**, typecheck/build PASS, components **22/22**; unchanged-product GUI regressions **22/22**, **18/18**, **44/44**. Independent [preflight](handoff/review-gate-5-fresh-campaign-preflight.md) supports only the exact check and flags active viewer overlap; `557540e` corrects it, refreshed loopback rehearsal records active overlap with both panes. Follow-up managed review `c5d56cbf-2bc6-4172-b66c-e5e5b4077e18` status returned subscription-sharing usage-limit error; no final artifact verified. Do not launch paid work on an assumed review verdict. Repeated controlled heap work blocks still grow (renderer **+175,996 / +49,472 B**, main **+259,640 / +64,356 B**) despite zero handles and successful Delete. Separate diagnostic sampling finds main generated-code metadata contributes but does not close retention acceptance. No new paid request or owner lockfile/source-truth change.

**Resume attempt:** querying retained managed review `c5d56cbf-2bc6-4172-b66c-e5e5b4077e18` again returned the subscription-sharing usage-limit error. No final review artifact was found in the local Gate 5 evidence tree, and the fresh check has no live stage. Stopped without switching reviewer tools or sending paid requests. Accounting is unchanged: **14 historical, 0/294 fresh**. The fresh managed redo (`4996ffb4-c2ff-462b-afcc-363fba323e39`) cleared only the exact four-page check; both preflight digests were verified. The redo closed the prior pre-Start timing defect but found a remaining full-only P1: samples can count off-screen or same-pane canvases and attempted rather than actual scrolls. The exact check then collected **4/4 commits on 4/12 attempts**, taking v4.33b to **4/294 fresh, 18 actual aggregate**. Independent source audit `33637c96-3b96-4dbe-9a38-f5c592f4d60c` reported preliminary closure of both Biologi issues, then failed with HTTP 402 `insufficient_credits` before producing a managed verdict. Parent rehashed all three collection artifacts; they match `finished`. No managed report or audit reference was present. Preliminary findings do not unlock full. At the owner's request, resumed the same managed source audit as run `40314fa5-da12-474e-bd3b-19689f95f9c6` against the existing evidence. The retry also failed with HTTP 402 `insufficient_credits`; no managed output or audit reference was produced. Stopped after the retry without treating preliminary findings as acceptance. The owner then explicitly requested retry with the newly configured `viewer` agent/current inherited model. Fresh independent managed source audit `59a28a2d-84c5-4519-9e6c-023ef395e582` is running read-only on the existing four-page evidence; no app rerun or additional upstream inference request. No further paid app requests or full-stage launch.

**Earlier source acceptance/full readiness and first-launch interruption:** [checkpoint](handoff/gate-5-v433b-source-acceptance-report.md). Fresh managed `viewer` audit `59a28a2d-84c5-4519-9e6c-023ef395e582` independently accepts the exact check with **zero unresolved substantive source issues**, all **4/4** accepted question overlays and **5/5** listed scheme body-bold anchors; underlines unexercised. Report and machine-readable reviewer judgment are linked through the external managed artifact. Unchanged sealed candidate full preflight passes **94/94 learn + 94/94 replay**, no upstream traffic. Accounting **4/294 fresh, 18 actual aggregate**. Full not launched. Separate supplemental viewer workload leaves all sealed bindings unchanged, stops the defective legacy sampler, and qualifies actual small-scroll painted-pane overlap; **10/10** unit and fresh loopback `-6` **4/4** commits, Biologi **260 frames /16.8 ms /14 actual scrolls**, Sejarah **245 /16.7 ms /13**. Earlier failed tests/rehearsals retained. Independent supplemental review `2fa453e2-3a08-4edb-ad51-9727f44cb739` verifies identical sealed/full bindings but blocks CDP-loss workload containment. Corrected with renderer-local 60 s deadline, 1.5 s heartbeat expiry and same-run state guards; **15/15** tests, heartbeat-disabled negative **14 pass /1 fail**, fresh loopback `-7` passes both pair receipts. Independent follow-up `c872a145-549e-49a5-a11d-341f78a76f76` closes the P1 and conditionally clears collection of the unchanged full stage only; [round 2](handoff/review-gate-5-full-readiness-round2.md). Fresh **721/721**, typecheck/build PASS; all **220/220** bindings still match after rebuild. The one-shot full stage collected **78 attempts**, Biologi **49 committed /9 native-scheme failures** across58terminalpages, then exited1 on Sejarah viewer paint timeout before any Sejarah send. Fresh **82/294**, aggregate **96** at interruption. Error cases: seven independent-Roman-block rejections and two missing validated parent mark-scope rejections; first journal/export frozen in `v433b-full-interruption`. Supplemental Biologi-only receipt has~59s valid small-scroll frames but later observer error/no Sejarah receipt; no full viewer acceptance. Copied-profile no-egress offline probe paints Sejarah within1s; cause of original timeout unestablished. The existing stage was then resumed via sealed `resume` for still-unsent Sejarah36; the final independent audit verifies no Biologi resend and deep equality of its entire case/export. Independent interruption audit `ae45ec39-9eaf-49c9-ab90-4efadcd0327e` completed on the frozen checkpoint and is preserved separately from the final addendum. No new acceptance claim. [Correction report](handoff/gate-5-viewer-correction-report.md). Extended eight-work-block (160 cycles) controlled heap series drains handles and passes Delete but remains work-linked: last work block renderer **+9,128 B**, main **+26,644 B**; final idle **0/0 B**. No bounded plateau or heap acceptance.

**Latest full checkpoint commit:** `23f81b2` in the persistent isolated execution checkout; main and the owner's lockfile remain untouched. This records evidence and supplemental tooling, not a new product candidate or acceptance.

**Latest full result:** [report](handoff/gate-5-full-collection-report.md), [all collected/expected tables](handoff/gate-5-full-collected-tables.md), [interruption audit](handoff/audit-gate-5-full-interruption.md), [final evidence addendum](handoff/audit-gate-5-full-final.md). **94 terminal =85 committed +9 failed**, full **115/282**, current campaign **119/294**, historical14 +119 = **133 actual aggregate**. Sejarah **36/36 committed**, oneof36 pages hit cutoff then succeeded: narrow timeout criterion passes. Bio49/58 committed, nine native orphan-continuation failures; source-first independent review finds accepted invented IDs, missing/unsafe own/shared geometry, criterion role/loss and native underline errors. Sejarah sample adds promotional QR figure and transcript glyph defects. Direct visual coverage31/94 sources (including9failed), not exhaustive source acceptance. Two isolated live small-scroll receipts are reproducible but both global observer summaries error; no whole viewer PASS. Snapshot summaries independently verified: code dominates JS deltas, but no complete retaining-path/plateau or heap acceptance. Fresh regressions **721/721**, typecheck/build PASS, smoke **22/22**, Phase2 **18/18**, Gate4 **44/44**, observer **15/15**; owner lock digest unchanged. Manual checklist published. Managed final audit `01b19d75-43f5-47fa-be09-0d4385160f1b` confirms **BLOCKED / acceptance incomplete**, not an owner verdict. No new paid campaign, Retry, Steps6–7, original truth or owner-profile changes.

**Remaining Gate 5 / open decision:** establish a safe source-referenced representation for unparented Roman/criterion continuation fragments spec-first—do not invent/borrow a parent or weaken current guards. Correct the independently measured identity/box/criterion/underline/transcription defects offline, finish source reconciliation, resolve whole-viewer and heap acceptance, then independently review any newly declared finite campaign before more paid validation. This closed stage cannot be reused. Stop at this incomplete evidence report for owner disposition; no Intercom handoff/reviewer session required. Planning clarification requested: proposed order is orphan-continuation contract first, offline source corrections and remaining source review, viewer/heap closure, independent readiness review, then explicitly bounded same-candidate live revalidation and final owner verdict. This explanation is not an accepted contract or authorization to reset the closed campaign; no new implementation or paid request.

**Earlier §42 continuation (superseded paid restriction):** owner approved the no-paid-request source-quality correction pass and chose medium for future Gate5 analysis. Implementation is in progress; native source-referenced composite IDs, same-page unresolved Roman families/accepted geometry and explicit linked text-stimulus blocks are specified before code. No new paid request or credential staging; accounting stays **10/24**. Source replay/contract tests will remain offline evidence, not new model-quality acceptance. Premature Start, credential-message, heap, confusable-glyph fix and Steps6–7 remain outside scope.

**Latest measured §41 pilot collection (unchanged evidence):** the single authorized restart ran at `6fc037c`: **10/24 upstream attempts used** (8 initial + 2 automatic retries), **7/8 page/effort trials committed**. Sejarah scheme page2/high exhausted three 60 s timeouts; all requests returned HTTP200 headers, which are not completed-response proof. No more requests/restarts/full run are authorized; unused14 is not permission to continue. Preliminary source review finds Bio scheme missing printed parent1, duplicated/split Roman structure and **accepted medium Bio `(c)` box null**, so its introduction/own diagram are not overlaid. Medium Sejarah raw child suggestions mislabel answer entries, but those suggestions do not materialize as stitched Roman children. Unlinked stimulus unit1 causes `question_only` drift; this is not detection of the genuine stem mismatch. All **7 committed outputs** have the expected page-local tag; per-group mark roles/counts are listed in the report, but terminal complete is not source acceptance. Real-provider cost and timed-out usage remain unknown. The [pilot result](handoff/gate-5-pilot-restart-report.md) records per-input/subpart tables, 42,546 reported input + 6,251 output tokens for seven commits (not all billed usage), and unknown cost. The [independent source-first audit](handoff/audit-gate-5-pilot-restart.md) supports publication only: four P1 findings (native parent loss, Roman grouping/null accepted diagram box, unlinked stimulus/drift, high-scheme noncompletion) plus one P2 confusable glyph. It credits the valid printed40-total projection; raw medium Sejarah false children are not accepted stitched children. All disposable credential profiles removed; no plaintext exported; owner source PDFs/lockfile preserved. Gate5 remains incomplete, heap open and premature Start unchanged.

**Earlier pilot preflight / zero-send failure (§39), historical:** four page-2 source ledgers frozen locally before live output. Offline production-flow learning produced **8 unique bound wire fingerprints** with distinct medium/high efforts and expected vision/native routes; integrated synthetic 503 retries used **24 local attempts**, then the extra request was refused before transport. Source/build/tooling/prompt/schema/gold hashes are bound. The [preflight review](handoff/review-gate-5-pilot-preflight.md) confirms source/settings binding and the integrated cap, with no findings. The authorized live driver then ran once: all **8 page tasks failed locally as `unauthorized` before transport**, with **0/24 upstream attempts** (ledger has only its approval record, no attempt/header event). Normal product-main resolution did not establish usable authentication from the isolated ciphertext-only setup; exact cause is unestablished. The generic page message says the provider rejected the credential, but no HTTP response occurred. The opaque encrypted blob was copied only into the private disposable profile, never decrypted by a script or exported; that profile is removed. Collection exit 0 is **not** an extraction pass. No manual rerun, credential workaround or product-message fix has been made. The [independent blocked-result audit](handoff/audit-gate-5-pilot.md) supports this disposition with no findings, not Gate 5 acceptance. See [blocked pilot report](handoff/gate-5-pilot-report.md); owner §41 has now approved correcting only the isolated credential bootstrap and one restart, conditional on offline synthetic-key proof and fresh source/settings/budget binding. The failed run/sentinel remain preserved; further manual reruns are forbidden. **§41 preflight update:** synthetic missing-key/wrong-application-name controls fail, correct package identity with blob-only succeeds. Real-credential availability becomes true only inside product main, through a synthetic no-transport discovery response that checks header presence, never its value. No real discovery/inference sent. Instrument now uses the package-derived application name before storage initialization and explicitly private userData/sessionData; live needs no Local State copy. Fresh preflight reproduces exactly the original eight fingerprints, binds old zero-send receipts/proof hashes, and repeats the 24-local-attempt cap proof. Final 696 unit, typecheck/build, 12 meter/staging component tests, smoke22/Phase2-18/Gate4-40 and all3 UI recovery cases pass. Initial missing-fixture/source-link failures, 687-passed/9-skipped run and intervening 695-passed/1-deadline-failure run are retained. The [restart report](handoff/gate-5-credential-restart-report.md), [independent review](handoff/review-gate-5-restart-preflight.md) and [addendum](handoff/review-gate-5-restart-preflight-addendum.md) support technical readiness; count P2 closed by latest 696/696 receipt. At that pre-restart checkpoint no §41 request had been sent; actual collection is recorded in the latest update above. The original named endpoint/model/input/effort/budget permission is not being re-requested. Controlled heap and premature-Start findings remain open; no full run or Steps 6–7 work.

**Interruption/resume:** the independent correction reviewer failed at the subscription usage limit without a verdict. Its retained run and disposable worktree were removed by runtime cleanup; the attempted resume returned `Async run not found`. A fresh read-only retry found the completion/read race, round 2 closed it after correction, and recreated-checkout final validation/preflight review passed. The working code and private evidence survived in this repository. No paid app requests or credential staging occurred during the interruption; the later one-shot live collection staged only opaque ciphertext and failed before transport as recorded above.

**Previous checkpoint:** **Gate 5 (Measure), BLOCKED before paid pilot** — see [pre-pilot report](handoff/gate-5-prepilot-report.md). Explicit pilot permission is recorded in decisions §39 and is not being requested again. Native GTK import of the real Biologi pair, malformed-YAML toast/log, actual 3 MB fallback branches and matched viewer/lifecycle controls are measured offline. All **three** new real-PDF SIGKILL cases (mid-vision, between-pages, mid-native) reopen as `running` with **Stop only**, no Continue; Stop leaves the run unchanged. Diagnostic `analysis:start` IPC resumes the same run at the correct physical page without resending committed keys, but this is **not a UI recovery pass**. The recovery command exits **1**. No product fix was made; the plan requires owner authorization before fixing a blocking finding. **0/24 approved paid attempts used**; full run unapproved. Controlled heap acceptance remains open (+44,280 B renderer post-GC across 20 cycles versus flat idle endpoint). Source ledgers, integrated meter/mapping/credential preflight and live measurements are not complete. Fresh closeout: **690/690** unit, typecheck/build PASS, smoke **22/22**, Phase 2 **18/18**, Gate 4 **40/40**, meter **8/8**; dedicated three-case recovery **FAIL (exit 1)**. Fresh [independent pre-pilot audit](handoff/audit-gate-5-prepilot.md) confirms BLOCK progression; no new product fix was authorized or made.

**Prior current-candidate checkpoint (before this continuation):** owner accepted interview round 1 and authorized continuation. Frozen candidate **`924c341`** includes blocker fixes and viewer polish, excluding the owner's lockfile diff; `main` remains at `83093b6`. Fresh results: **690/690** unit, typecheck/build PASS, smoke **22/22**, Phase 2 **18/18**, Gate 4 **40/40**, both slot Remove probes PASS, both SIGKILL modes **10/10** with no previously answered request digest observed resent; full physical-page attribution remains open. All 20 analysed-session Close cycles release SQLite descriptors, workers, viewers and boxes. Shipped caller wall-clock proof: vision warning **40,002 ms**, cutoff **60,015 ms**; structure warning **40,000 ms**, cutoff **60,015 ms**, one local request per route. This is not the live timeout-rate test or full heap acceptance. See [prior checkpoint](handoff/gate-5-report.md) and the completed [independent partial offline audit](handoff/audit-gate-5-offline.md). The reviewer accepts only an explicitly incomplete checkpoint, not Gate 5 acceptance. **0 live/paid requests**; no dependencies or lockfile changes by this work. That checkpoint predates §39 pilot permission and the newly measured safeguards/controls/recovery finding; its unmeasured items are historical, not a claim that pilot authorization is still missing.

**Viewer polish (owner request, not a gate):** the question viewer fills its pane; opening the scheme gives each viewer its own column. Zoom changes page and overlay geometry once, preserving the reading position and using already-painted canvases as previews while replacement renders finish. No tests or app validation ran at the time of that change, as requested. The later frozen-candidate checkpoint and this continuation include that polish; the earlier blocker-fix results predate it.

**Gate 5 interview round 1 accepted:** owner answered yes to all four recommendations and requested completion. Decisions §38 records the v4.23 candidate (viewer polish included), at most 1/36 Sejarah pages with any cutoff and all completing, matched loopback viewer comparison with live causal attribution unverified, and heap-series versus matched idle control. **Superseded authorization status:** decisions §39 now explicitly authorizes the named four-page medium/high pilot at asai, 24 attempts maximum, after remaining offline safeguards. Full-run approval is still pending. No provider requests made as this continuation starts. Earlier blocker-fix validation predates viewer polish; the `924c341` checkpoint above includes polish.

### Gate 4 — session screen, explorer status, question overlay (owner-approved)

Built solo, **0 paid app-model calls**, implementation and close-out at `4c79222` from `b187f2d`.

| Item | Result |
|---|---|
| Channels added | `analysis:estimate`, `analysis:units`, `session:setPdf`, `session:removePdf`, `session:setPageRanges` — **11 analysis invokes + 3 pushes** (was 9 + 3). `analysis:rerun` deliberately **not** added: `analysis:start` already owns run identity |
| Contract §12 reconciled | Its "stored boxes are already points" was **false** and is retracted; the reader converts, per `Box.unit` (spec v4.19 §4A.28, decisions §33.1) |
| Confirmation | One dialog per Analyse press; \[Not now] never suppresses; Resume does not re-confirm; **nothing runs before an explicit Start** (decisions §33.4) |
| Overlay | Sibling of `canvasHost`; both frames exact; `null` safe box draws **nothing**; evidence bound to subject+session+**run**; stale hides without deleting |
| Defects fixed | 5, all found by this gate's own harness (missing-PDF toast spam, estimate loop, stale subject snapshot disabling Analyze, 2 leaked PDF.js workers, uncancellable estimate walk) |
| Validation | **683/683** across 50 files (default **and** serial), typecheck, build, smoke **22/22**, Phase 2 **18/18** prepared, built-app **40/40** |
| Overlay placement | worst **0.01 px** across GPU × software × forced-cleanup × real-use, through zoom/resize/scroll release |
| 20 open/close cycles | **20/20** with boxes actually mounted; 0 layers/boxes/pages/viewers/workers leaked in every configuration |
| Known limitation | An in-flight `analysis:estimate` walk is not cancelled on close — bounded to one document, never accumulates, clears itself (report §9, owner-approved) |
| NOT claimed | Windows, packaging, real-paper accuracy, live providers; software p95 still exceeds 33 ms in one configuration; Gate 5 measurements not started |

**Phase 1–2 references:** [Desktop foundations](architecture.md) and [validation and recovery](foundation-validation.md) replace the earlier separate guides. The validation guide points to the original evidence in Git. This was documentation only; no gate advanced.

### Viewer regression fixed after Gate 3c approval (not a gate)

The v4.17 shell restyle left the question paper at **zero width**: opening a session
auto-collapses the sidebar, and the grid was `0 minmax(0, 1fr)` while the sidebar was
`display: none`, so the main column took the 0px first track. The restyle also dropped
the `.question-paper` / `.pdf-pane` / `.scheme-pane` geometry, collapsing the height
chain. Both are fixed at `bdf4f7b`, verified in the built app: page 1 paints 618×875,
the scheme pane opens, and 20 open/close cycles leave 0 viewers, 0 canvases and
0 workers.

**The measurement tools had the same problem as the app.** `test:phase2` and
`measure-viewer` still drove selectors the restyle removed, so they measured nothing —
the Phase 2 suite had fallen to **9/17** and the measurement harness hung without
printing a report. A broken harness hid a broken viewer. Both are ported and bounded
at `f9543ca`; `npm run test:phase2` is now **18/18** (three consecutive runs) and the
20-cycle leak test reports per-cycle data.

**Launch baseline now:** `npm test` **630/630** across 43 files, `test:phase2` **18/18**,
smoke **22/22**, typecheck and build pass. Phase 2's check count is 18, not the
historical 17, because the shell-reachability check was added.

**Cleanup note:** the repeated ad-hoc Electron runs left ~21 stray processes and 1,025
`/tmp/spm-*` directories behind. They were leaking into later runs and made the suite
look flaky; they are removed. Kill stray Electron processes before believing a
built-app failure.

### Shell, sidebar and schema-file work (owner directive, 2026-11-23)

Not a gate. No `src/` behaviour of the analysis pipeline changed, **0 paid model calls**.

| Item | Status | Where |
| ---- | ------ | ----- |
| Learn Harness restyle: palette, type ramp, hairlines, control shapes (greyscale default) | ✅ built | `src/app/renderer/ui/palette.ts`, `styles.css`, `pdf-viewer.css`, `WindowChrome.tsx`, `App.tsx` |
| Sidebar: `SESSIONS` + reserved `PRACTICE` rows, search, session list, `SETTINGS` pinned | ✅ built | `App.tsx` |
| `TEACHING / PRACTICE / ALL` filter removed; welcome screen shows real recent sessions and subjects | ✅ built | `App.tsx` |
| Settings → Schemas = file list + inline editor (bundled read-only, user copy shadows) | ✅ built | `App.tsx`, `schema-service.ts` |
| `schema:read` / `schema:write` / `schema:delete` (validated ids, atomic writes, 512 KiB cap) | ✅ built | `src/shared/ipc.ts`, `ipc-handlers.ts`, `schema-service.ts` |
| Bundled schemas rewritten as human-readable English; grading-rule keys **parked as comments**, not deleted (option 1) | ✅ built | `resources/schemas/*.md` |
| Tests | ✅ 15 new (`schema-service.test.ts`), 15 new (`schema-files.test.ts`, incl. the parked-keys rule) | — |
| Validation | ✅ typecheck, `npm run build` | — |

Owner decisions: [`handoff/decisions.md`](handoff/decisions.md) §31. Spec: §6, §7, §16 (v4.17).
Contract: §15.1–§15.2. Shell/schema doc: [`architecture.md`](architecture.md).

### Deferred TODOs (do not lose these)

| # | Where | TODO | When |
| - | ----- | ---- | ---- |
| D1 | `docs/architecture.md` | **Resolved in Step 6.** The guide distinguishes Phase 1 listing from shipped Phase 3 analysis admission parsing and read-time re-tagging. | Complete |
| D2 | `master-spec.md` §14 (lines ~863, ~878, ~889), §20 (~line 1098), and the §23 Phase 5 row | These sections still say the grading primitive is `Judge::evaluate` with a `JudgmentRequest`. §4A.3 already records that no such export exists; the real primitive is **`classify()`** in `pi-ai@1.5.2`. **Replace `Judge::evaluate` with `classify()` in §14, §20 and §23 before Phase 5 starts** (rule 19: spec amended before the code that relies on it). §4A.3 line ~197 is *correct* — it is describing the old claim, not asserting it. | Before Phase 5 |
| D3 | `resources/schemas/*.md` | The prose body is documentation today; nothing quotes it into a prompt, and the parked grading-rule keys have no reader. Phase 4/5 uncomments `length_limit`/`matching`, `language`, `matching_policy`, `diagram_policy`, `judge` **in the commit that adds each reader**, and wires `ParsedSchema.body` into the grader prompt (spec §16). Each key has **one** reader, the grader role — the checker was removed at v4.18 (decisions §32). | Phase 4/5 |

### Checklist

| Step | Description | Status | Commit | Open questions |
| ---- | ----------- | ------ | ------ | -------------- |
| 0 | Pre-flight: spec/doc/localStorage hygiene | ✅ done | `d59e624` | — |
| 1 | Probe: hybrid analysis go/no-go | ✅ **PASS** | `fea79a5` | Residual risks listed in report; 1024 null did not reproduce |
| 2 | Spike + contract (Durable facts, IPC, config) | ✅ **contract approved** | `fdac9b1` · `c035058` · `a956281` · `5001acc` · `97f953f` (content) · `f0dfd51` (handoff consolidation) | 60 s cap medium-safety to be validated at Gate 5 (§7.1); image cap unverified against provider |
| 3 | Build (harness, analysis, schema parser) | ✅ **complete — 3a, 3b-i, 3b-ii and 3c all closed** | — | Split into 3a/3b-i/3b-ii/3c by the owner |
| **3a** | **Foundations: config, schema parser, prompt loader, roleOverrides, Harness lifecycle, agent-log** | ✅ **passed review** | `dd41073` (first round) + corrections commit | Review: `handoff/review-gate-3a.md`. Report: [`handoff/gate-3a-report.md`](handoff/gate-3a-report.md) |
| **3b-i** | **Vision path end to end** (renderer rasteriser, one Task per page, main-only call, validation, retries, ranges, staleness, guardrails, kill/resume) | ✅ **built + 7 correction rounds; reviewed at `105f9d9` (approve with conditions)** | see report | **0 paid calls** (owner §21.1). Digital producer, stitching, pairing, `analysis:progress`, UI all deferred (§21.4) |
| **3b-ii** | **Native/digital path + shared normaliser** (Step 3, second half) | ✅ **built + rounds 2–6 corrections; owner-approved at `3a1cb86`** | `fc7bfff` + `1942238` + `6641db4` + `379dbc5` + `c49dcb5` + `3a1cb86` | **0 paid calls.** Underline BUILT for the digital path only (§4A.21); real-body recall still NOT MEASURED |
| **3c** | **Cross-page stitching, pairing/drift, totals, `analysis:unit` + `analysis:progress`** (Step 3, third part) | ✅ **owner-approved** | Round 1 `2ee5a9c`; Round 2 `76bc3c0` | 600/600 default + serial, typecheck/build, smoke 22/22, Phase 2 prepared 17/17, focused 137/137. Built-app kill/IPC tests passed both modes; 0 paid calls. Report: [`gate-3c-report.md`](handoff/gate-3c-report.md) |
| 4 | UI (session screen, explorer status, overlay) | ✅ **owner-approved (PASS, one recorded limitation)** | `4c79222` | 683/683 unit across 50 files (default and serial), typecheck, build, smoke 22/22, Phase 2 18/18 prepared, built-app gate 40/40, overlay placement 0.01 px across GPU/software × cleanup/real-use, 20/20 cycles with mounted boxes and 0 leaks. **0 paid calls.** Report: [`handoff/gate-4-report.md`](handoff/gate-4-report.md) |
| 5 | Measure (gate) | ✅ **OWNER-APPROVED** — [sign-off](handoff/gate-5-v5-report.md#owner-sign-off) | `210a5dc` (shipped build; hashes in report) · `f13306f` (recorded approval) | All automated checks, zero-orphan cleanup, 7/7 live commits with the target marks/joins, same-run UI Continue and Linux teardown verified. Positive live scheme-body anchor recall was not demonstrated; historical error lacks a field diagnostic. The [v4.x full result](handoff/gate-5-full-collection-report.md) is historical. |
| 6 | Spec housekeeping | ✅ complete | `6be425d` | D1 resolved; D2/D3 remain deferred |
| 7 | Report-only: registry check | ✅ complete | v5.6 registry report (this revision) | Phase 4 must verify its main-process Deepgram adapter; no live STT validation |

### Summary

- **Gate 3c Round 2 — implemented and validated at `76bc3c0`, 0 paid app-model calls.** Restored typecheck by populating `currentPageKey`. The runner now holds its claim through exact-run finalization (including Retry); close drains it. The manifest write checks ownership inside the commit; unit reads do not update the verdict cache; incomplete coverage cannot produce one-sided IDs or unit drift. Final disposable matrix: 600/600 in both modes, 137/137 focused; typecheck/build and smoke 22/22 passed. Phase 2: 14/17 on first clean build, 17/17 after rebuilding with assets present. Both built-app loopback kill tests resumed the same run and resent zero committed pages; actual preload unsubscribe delivered no events to the removed listener. [Close-out report](handoff/gate-3c-report.md#10-round-2--corrections-and-validation).
- **Gate 3c Round 1 (`2ee5a9c`, historical implementation account; sent back after review). 0 paid calls.** Stopped **before any code** on a genuine contract contradiction, as the prompt requires: §16c let `paired` (equal IDs) and `suspicious` (a mark disagreement) both hold, and defined `unknown` only for a zero-page slot, so **a partial run had no defined outcome**. The owner answered a six-point truth table; those answers are `decisions.md` §29, recorded before the dependent code, with contract §16c/§16c-bis/§16d and spec §4A.26 reconciled in the same commit.
  **Built:** one deterministic, idempotent stitcher (one unit per question id; one box per page fragment in its own frame; roman children grouped under the parent; marks stored **once**, repeats kept as `duplicateMarks`; shared stimuli linked, never enclosed; no continuation flag trusted; order-independent); pairing that implements §29's precedence exactly (a proven comparable disagreement beats equal IDs; incomplete coverage is `unknown` unless something is proven, in which case `suspicious` **plus** a partial-coverage flag); per-unit drift (`scheme_only`, `question_only`, `mark_mismatch` requiring **both** values, `section_mismatch` never moving the verdict); a printed-total comparison with first-class `not_comparable`; `analysis:unit` and the `analysis:progress` push.
  **Two defects my own truth table found, both fixed rather than asserted around:** (1) evidence was built from **all** committed pages, so an out-of-range disagreement entered the comparison — the selection now filters before any comparison; (2) `id_mismatch` was raised on a partial run, which is exactly the inference §29.2 forbids — one-sided IDs now require complete coverage.
  **Measured:** **579/579** unit across **40** files (was 531/37) in both the default and the serial run; typecheck both projects; build; smoke **22/22**; Phase 2 **17/17** (prepared baseline); fixtures generated before the matrix. Real SQLite close/reopen preserves the same units and verdict. **Channel count recounted from code: 9 analysis invokes + 3 pushes = 12** (contract §9.5), not the plan's 13+1 — `estimate`/`rerun` remain unbuilt and `progress` is a second push.
  **NOT done:** no visual drift styling, no UI, no overlay (Gate 4); real whole-paper pairing on the four papers is **unmeasured** (Gate 5); choice-rule detection is a caller-supplied flag, not yet derived from a paper.
- **Gate 3b-ii round 6 (review: the explicit-assignment invariant)**: fixed, **0 paid calls**. The review reproduced **four** forms — `? marks`, `?2 marks`, `� marks` and `[�]` — each **explicitly assigned** as a printed maximum, all four pages committing after one call with **zero** maximum observations. The real defect was never a spelling: `addMarks()` did `if (!mark) continue`, so a **parser miss** on an item the model had explicitly named was treated as permission to skip it. Rounds 4 and 5 had each narrowed the *parser* and each left that line untouched, because recognising every way a printed quantity can be mangled is unbounded. The fix is one **policy** in one place: on the explicit mark/total path a readable value is stored, and anything that yields no value **or no parse at all** is reported in `unreadableMarks` using the item's **own printed text** as the label, so the page retries then fails `null_mark_value` instead of committing without its assigned maximum. Genuine prose or an identifier assigned as a mark is now **rejected visibly** rather than stored or dropped. The **body-text heuristic is untouched**: the invariant applies to assignment, never to scanning, so an unassigned question number still cannot become a criterion. **Pinned by the invariant, not a spelling table:** six assigned forms (including `marks` and `[ ]`, which no review named) run through the **real Durable task** and must fail after 2 calls; eight at the normaliser level. **Negative control:** restoring `if (!mark) continue` fails all six task cases. **Two pre-existing tests were corrected, not weakened** — one used `(i)` in a criterion slot, my own round-4 test asserted assigned prose is "not a mark" (the exact silent-skip path), and both now assert the invariant.
  Round-6 measurements: **531/531** unit across **37** files (was 513), serial and **3 consecutive default-parallel runs**; typecheck both projects; build; smoke **22/22** (one `ENOTEMPTY` cleanup flake on the first attempt, the documented one); Phase 2 **17/17** (prepared baseline); fixtures generated before the matrix. Spec **v4.13 → v4.14** (§4A.25) and contract §16j/§16l amended before relying on the invariant.
  **Model/session of record:** `asai/deepseek-v4.1-flash-1017` (provider `asai`, reasoning `high`), session `01a1fda3-6e06-7571-bd10-6cc02b03b9d2`, starting from verified tip `c49dcb5`.
- **Gate 3b-ii round 5 (review: three remaining assigned-mark forms)**: all three fixed, **0 paid calls**. Every form an **explicitly assigned** printed maximum can take now either reads its one complete number or fails visibly. Reproduced first, and my parser probe agreed with the reviewer's task-level run: `2? marks` **silently vanished** (the shape test called it prose, so the assigned cell disappeared and the page committed with no maximum), `[2� markah]` (missing-character glyph) and `[2 + 2 markah]` each committed a definite **2**. Round 3's fix was a **scan over the label** — reject a literal `?`, collapse digit runs into a `Set` — so a non-literal `?`, two equal-digit tokens, and a label classified as prose all escaped it. The fix is a **grammar**: `parseMarkCell()` matches the **whole label** against exactly three supported forms (bare digits; bracketed `[q]`/`(q)` with an optional single unit word; number + one configured unit) and decides "is a mark" and "what number" in one step. Any mark-*shaped* label outside those forms is unreadable, so it keeps its label and reports `unreadableMarks` instead of vanishing, and the page retries then fails `null_mark_value`. Readable forms, prose/identifier exclusion, and the round-4 PDF-open fix are untouched. **Negative controls:** restoring the round-3 digit scan fails all five ambiguous bracketed cases and the shape table; reclassifying `2? marks` as prose makes it vanish again.
  Round-5 measurements: **513/513** unit across **37** files (was 507), serial and **3 consecutive default-parallel runs**; typecheck both projects; build; smoke **22/22**; Phase 2 **17/17** (prepared baseline); fixtures generated before the matrix. Spec **v4.12 → v4.13** (§4A.24) and contract §16j/§16l amended before relying on the whole-label grammar.
  **Model/session of record for this round:** `asai/deepseek-v4.1-flash-1017` (provider `asai`, reasoning `high`), session `01a1fda3-6e06-7571-bd10-6cc02b03b9d2`, starting from verified tip `379dbc5`. The owner changed the model; the correction is deterministic, and the three cases were reproduced from scratch before any code changed, with the negative control re-run against the new implementation.
- **Gate 3b-ii round 4 (review: two blockers reproduced with negative controls)**: both fixed, **0 paid calls**. **(S1) A partly unreadable mark was committed as a definite value.** `[2? markah]` and `[?2 markah]`, assigned as printed maxima on two real Durable tasks, both committed `maximum: 2` after one call: `readPrintedMark` asked `markShape` whether a label *was* a mark and then ran a separate digit scan, so a cell the file itself marks as uncertain yielded its first digits. The value and the "is it readable" decision are now one function: a quantity is read only when it is **complete** (no `?` anywhere, one distinct run of digits), otherwise the exact label is preserved and the page retries then fails `null_mark_value`. A two-number cell (`[2 / 3 markah]`) is unreadable for the same reason. `[2 markah]`, `2 marks`, `[10 marks]`, `(1)`, `2 markah`, `7` all still read. **Negative control:** restoring the old scan fails all five ambiguous cases *and* the shape table. **(S2) A PDF that would not open was swallowed before the failure handler.** With an injected rejecting opener the open was attempted once and **zero** reports were sent, because the opener was awaited outside the `try` and the queue swallows a rejected handler; main waited out its 120 s timer on a failure the renderer knew about. Opening is now inside the guarded region and a rejection reports the same bound failure (run, page, `phase=inspect`). **The render path had the identical defect and is fixed beside it** — fixing only the path the review named would have been half a fix. Covered on both sides: the bridge sends the report, and the service proves the waiter is gone and the run settles. **Negative controls:** moving the open back outside the `try` fails the bridge test; making `failInspection` never settle fails the service test. **Report reconciled with the independent run:** the failed first between-pages crash attempt (run still `running` at 4/10, cause not established) is recorded beside the passing rerun; the 498/498 figure is stated as requiring `npm run fixtures` first (484 passed, 5 failed, 9 skipped before it); built-app mixed-wire evidence (3 digital text-only calls, 8 vision image calls, not a digital in-flight kill) and the **injected** digital reopen are distinguished from built-app runs.
  Round-4 measurements: **507/507** unit across **37** files (was 498), serial and **5 consecutive default-parallel runs**; typecheck both projects; build; smoke **22/22**; Phase 2 **17/17** (prepared baseline). Spec **v4.11 → v4.12** (§4A.23) and contract §16j/§16l/§9.4 amended **before** relying on the stricter value rule. `npm run fixtures` is a documented precondition, not a footnote.
- **Gate 3b-ii round 3 (review: four blockers + one stale claim)**: all closed, **0 paid calls**. **(R1) Teardown, identity and freshness for the measurement pass.** Closing or deleting used to abort only the bitmap broker, so a page waiting on a measurement sat on the inspection's own **120 s** timer: measured with a withheld reply, neither `close()` nor `closeForDeletion()` settled and both **accepted** the late reply. Measurements now carry a latch and are cancelled before draining; a waiter carries the **run**, page and the **sender window** that was asked, and the IPC handler takes the sender from the frame, so a late or foreign reply cannot settle a newer request. An explicit measurement failure now settles its own request instead of falling through the bitmap-only handler, and the renderer caches the measured document by **run** rather than a constant `"inspect"` key, so a replaced PDF is measured afresh. **(R2) Readable printed marks.** `[2 markah]` and `2 marks` used **3** calls each and failed `null_mark_value` because only bare digits had a value; the value is now read from a bracketed quantity or a configured mark **unit**, with `null` reserved for a cell that prints **no** number. **(R3) Geometry matches the viewer.** The 90°/270° rows of the print→viewer table were **swapped** (viewer draws `(400, 200)`, product stored `(430, 306.944)`), and the view-box origin was ignored; the table is now read off PDF.js's `PageViewport` and compared against `getViewport()` **itself** for all four rotations, including an offset view box. Independently re-measured here on 8 generated pages: **8/8 match**. **(R4) Product re-tag and real reopen.** `setSchemaLoader()` was called **only in tests**; `registerAnalysisIpc` now installs it, and the shipped handler set is what the test drives. A digital run stopped at 1 of 5 pages, **closed** (releasing SQLite), reopened and resumed sends exactly **4** calls. **(R5)** The stale "no channel was added" claim is corrected **and recounted**: **8 analysis invokes + 2 pushes** are implemented, not the planned 13 + 1. **(R6) Two more defects this round's own verification found.** `nativeMarkUnits` was declared in config and passed by **no** production path — the product silently used a hardcoded duplicate list — now projected by one exported function with the duplicate deleted; and the reviewer's mark cases were pinned only at parser level, so they now run through the **real task** at the shipped retry cap. A load-sensitive 500 ms wall-clock assertion was replaced by a state assertion (negative control: deleting the abort fails 3 of 7).
  Round-3 measurements: **498/498** unit across **37** files (was 489/36), serial and **5 consecutive default-parallel runs**; typecheck both projects; build; smoke **22/22**; Phase 2 **17/17** (prepared baseline). Spec **v4.10 → v4.11** (§4A.22) and contract §4.1/§6/§9.4/§13/§16j/§16k/§16l amended **before** relying on the changed inspection wire.
- **Gate 3b-ii round 2 (review: five blocking findings)**: all five fixed, **0 paid calls**, synthetic PDFs and local fake replies only. **(C1) Marks and identity now come from the file.** `totalItemIds` is read (it was ignored, so a printed maximum vanished) and a reply's `number` is only accepted if the block's own body items print it — the reviewer's invented `999(a)` is refused as `contradictory_assignment` instead of committing. Roles follow the slot (`criterion` on a scheme, `question_allocation` on a question paper), a mark-shaped label with no readable value retries and then fails visibly rather than being dropped, and the body fallback cannot read a question number as a criterion. **(C2) Routing no longer depends on a bitmap.** `textRuns` is measured by the renderer's inspection pass (page operators, no canvas), so a digital page reports its real 95 runs instead of 0, never asks for a bitmap at all, and therefore cannot be blocked by `image_too_large`. A furniture-only page commits in one call, and `flags: []` no longer suppresses the zero-anchor guardrail. **(C3) Geometry is measured, not assumed.** Print-space and viewer-space were being compared as if they were one frame — the reviewer's `x=400 pt` "inside" a block ending at 297.6 pt — so a single `page-frame.ts` transform now owns the conversion, rotation 0/90/180/270 is handled and round-trips, and a figure is anchored to the item on its own line instead of "nearest by top edge" (which had picked a block's identifier). Underline evidence now reads the actual paint operator and fill colour: on a generated document with tagged ground truth, one real rule is matched while a wide cell fill and a grey band are both rejected. **(C4) Product paths.** Re-tagging runs through `readPage`, and a committed digital page makes **no** second structure call on reopen — proven at the runner level with a counting caller, including that a *new* run id does analyse again. **(C5) The report and spec claimed "both paths use the structure call", which was false.** Corrected in `master-spec.md` §4A.21, contract §16j and the report: the structure call has one wire shape and **one producer today** (digital); the vision path still makes the §5 transcription call.
  Round-2 measurements: **472/472** unit across **34** files (was 421/30), green in both the serial and the default parallel run; typecheck both projects; build; 17/17 Phase 2. New suites: `source-marks` (17), `native-pdf` (17), `digital-routing` (9), plus a runner-level recovery test in `retag-product` (7). The real-paper underline test now pins **all 13** body underlines across 29 pages and asserts nothing else is marked, so the previously-only-positive evidence can no longer inflate silently. Two genuine defects were found by the new proofs and fixed in the product: `nearestItem` picked an item by top-edge distance (a heading over the diagram's own caption), and it had no tolerance for a diagram printed above its caption.

- **Gate 0**: Pre-flight complete (`d59e624`).
- **Gate 1**: Probe passed (`fea79a5`). Typed marks, J/K geometry, bilingual heading, native structure all pass on tested samples. 1024 null values did not reproduce against final prompt.
- **Gate 2**: Contract fixed twice after audit rounds, **approved by owner** with caveats (fix 2 not independently audited; 60 s timeout unvalidated until Gate 5; image cap unverified against provider). Commit `f0dfd51` consolidated all owner decisions into `handoff/decisions.md`.
- **New owner decisions recorded** (this session): Step 3b split into vision-first then native; two guardrails: (a) scheme page with marks but zero bold/underline anchors → visible non-blocking flag; (b) empty/null HTTP-200 model result → page failure, never success.
- **Step 3 (Build)** blocked only on source implementation; contract and decisions are complete.
- **Doc housekeeping pass** (this session, no `src/`, no model calls): 6 stale items fixed — decisions.md header, spec §4A.14 marked superseded, session-model.md pairing section replaced, pi-durable-recovery.md §4/§7 updated, pdf-initialization.md status line, progress file's staged/unstaged note. Two deferred TODOs added (D1, D2 above). `docs/handoff/reviewer-brief.md` committed for the first time. Report: [`handoff/gate-3-doc-housekeeping-report.md`](handoff/gate-3-doc-housekeeping-report.md).
- **Gate 3b-i round 7 (review: focused shutdown fix)**: one blocking finding fixed. **0 paid calls.** The reviewer reproduced, with a controlled pause over real storage, that **a bitmap can register AFTER shutdown cancelled pending work**: holding the broker's first committed-page snapshot showed `abortAll()` running with **0 pending**, then the request registered on release and the close kept waiting. Cause: `request()` awaits `isCommitted`/`isSelected` **before** adding its pending entry, so clearing the map could never be enough. Fix: shutdown is now a **state** — `abortAll()` latches `#aborted`, and `request()` re-checks it before the awaits, after each await, and once more synchronously at registration. `reset()` clears the latch at a deliberate boundary; the latch is scoped to **teardown**, so an ordinary Stop (which never aborts the broker) still resumes normally.
  Round-7 measurements: **337/337** unit across **24** files (was 331). A **barrier** holds the first `isCommitted` call so the abort always lands at that exact point — no sleeps, no timing luck. Without the latch that test **fails after 5 004 ms**, i.e. exactly the request timer the reviewer identified. Two further tests pin that a request started after shutdown is refused immediately and that no bitmap can be accepted afterwards, so no model call can follow. Service-level test added: after a close with a page genuinely waiting on its image, the broker reports **0 pending / 0 in flight** (no orphaned request). Crash commands unchanged: mid-call 1 committed / 9 new / 11 total; between-pages 3 / 7 / 10; same run id, no re-sends.
  **Reported, not papered over:** with the default parallel file execution `npm test` intermittently fails 1–2 tests under load. The `page-model-seam` deadline test **reproduces the failure on the unmodified parent commit**, so it is pre-existing; the session-log test passes 16/16 in isolation. Both pass with `--fileParallelism=false`, where the baseline (331) and this round (337) are both clean. No test was changed or loosened to make the suite green.
- **Gate 3b-i round 6 (review: atomic admission)**: one blocking finding fixed. **0 paid calls.** The reviewer **reproduced selection corruption with a controlled pause**: two retries both passed the `isRunning` check, the loser was refused only by `runner.start` — *after* it had replaced `session.selected` — so the winner's valid bitmap was rejected `page_out_of_range`. Fix: **`AnalysisRunner.claim()` checks and claims in one synchronous operation**; state mutates only after the claim, and everything from the claim to `begin` is synchronous so no new await can reopen the window. A preflight that fails after claiming calls `abandon()`. `start()` uses the same path, so Start-vs-retry is protected too.
  Also fixed: the retry reservation now **ends at admission** (round 5's report claimed preflight-only but `return await` held it for the whole run), and close/closeForDeletion **abort the pending bitmap before draining** — the old order let a bitmap-blocked page hold a close for up to 120 s.
  Round-6 measurements: **331/331** unit across **24** files (was 326). Three controlled regressions (two overlapping retries; the loser's bitmap still accepted; Start during a retry preflight) — **all three fail when the round-5 order is restored**. The pending-bitmap close test **times out at 30 s under the old order** and completes in ~100 ms under the new one. Both crash commands unchanged: mid-call 1 committed / 9 new / 11 total; between-pages 4 / 6 / 10; same run id, no re-sends.
  Fixture defect found and fixed while proving this: the lifecycle test observed a **separate** `AnalysisRunner` it constructed over the same Harness, whose `isRunning` is always false — so its concurrency assertion was meaningless. It now reads the service's own runner via `runnerForTest`.
- **Gate 3b-i round 5 (review: three remaining corrections)**: three findings fixed. **0 paid calls.** (1) **Narrow → All still ran a stale retry.** `{null,null}` meant both "All" and "never saved", so state said `stale` while retry treated the value as unrecorded and ran the old page. The manifest now has an explicit `selectedRangesSaved`, and ONE comparison serves state and retry, so they cannot disagree. Reproduced the reviewer's exact case (narrow→All, All→narrow, and unchanged-All as the complement) with zero calls on refusal. (2) **Admission is now serialized with teardown.** A retry awaited preflight and only then mutated, so a close starting mid-preflight found nothing to refuse. Admission reserves **synchronously**, re-checks after every await and releases in `finally`; closing sets its flag synchronously then waits (bounded) for admissions. Admission covers the **preflight only** — holding it for the whole run deadlocked close against the run it was draining (found while implementing). (3) **A fallback failure now names its own render.** Identity is **required** (run + phase) and compared against the render main is CURRENTLY awaiting; the bridge renders the fallback inside its own handler and reports `fallback_after_cap`, so a throw no longer escapes the queue.
  Round-5 measurements: **326/326** unit across **24** files (was 314/23; +12, incl. new `analysis-bridge.test.ts` with 6 bridge-level tests using an injected rasteriser). New: the reviewer's retry sequence with a **real close and reopen** (`service.close` → `ensureOpenForRead` → state → repair, exactly 1 call, other pages unchanged), and joined-task tests kept separate from the handled missing-prompt outcome. Regression-checked: reverting the fallback-phase fix makes the bridge test fail.
- **Gate 3b-i round 4 (review: focused corrections)**: four findings fixed. **0 paid calls.** (1) **The between-pages kill was a test-timing defect**, not a product claim: the driver waited on a call *count* and let every page finish, so the resume correctly began a new run. The boundary is now a **durable commit plus remaining work**, the driver **asserts** (not prints) same-run-id, final state, exact call budget and no completed-page resend in **both** modes, and it distinguishes *reply received* from *durably committed*. Deterministic over 3 repeats: mid-call 1 committed / 9 new / 11 total (one in-flight re-pay); between-pages 3 committed / 7 new / 10 total, no re-sends, same run id, 10/10 complete. (2) **Retry after a read-only reopen could not run at all** — the handler called the service without opening for work, so the read-only host's dependencies threw `missing_role_prompt` with zero calls. Retry now opens through the same helper as start. Proving it exposed **two further product defects**: the upgrade replaced `service.deps` but not the **registered page-task host** (so nothing a running page reads changed), and the upgrade always rebuilt the pi-ai caller, discarding a host-supplied one. Retry also now refuses when the **recorded selection** differs, not just the file hashes. (3) **Closing is published before it waits** — a synchronous flag refuses start/retry/range/bitmap work for the whole shutdown while reads keep answering, and both close paths share one published shutdown promise. (4) **A failure report is bound to its request** (run + render phase), and `recordPageFailure` now names only the two facilities it uses, so a fault is recorded instead of throwing into a swallowed catch.
  Round-4 measurements: **314/314** unit (was 313 mid-round; +7 net over 23 files, incl. new `retry-reopen.test.ts`), 22/22 smoke, 17/17 Phase 2, typecheck and build pass. Two new deterministic suites: `retry-reopen.test.ts` (5 tests: repair through the real service after a read-only reopen with exactly 1 call; refusal while busy **without mutating selection**; refusal for a historical page; refusal after a PDF replace with 0 calls; a faulted page recorded `failed`/`missing_role_prompt` with 0 calls) and `session-lifecycle.test.ts` (+2: a late start and late retry during live shutdown are both refused; reads still answer).
  **Deliberately NOT changed:** `pagesDone` still counts pages that reached a terminal state including failures (owner §23.1). A round-4 test initially pushed toward counting commits only; that would silently redefine an approved counter, so the change was reverted and the round-2 assertions restored unchanged.
- **Gate 3b-i round 3 (review: correct the remaining wiring)**: four findings fixed. **0 paid calls.** (1) **The shipped 1024 px fallback could never succeed** — the broker rejected *and removed* the pending request on the first over-cap render, so the renderer's one re-render had nothing to land on; earlier tests passed only because they opened a second request by hand. The request now survives one fallback and names the size main expects, so a third render is impossible; run/page/sender/render-phase are checked before the payload. (2) **Recovered work stays paused** — `resume()` now happens in `start()`/`retryPage()` after the host and selection exist, not inside the open; a read never settles or sends. A **failed task join is no longer a finished page**: it writes a visible, retryable failure. (3) **Retry is confined** to the current run with the run's file fingerprints rechecked. (4) **Page counts come from PDF.js**, not a byte scan: measured, a document whose root says `/Count 99` with 7 real pages was reported as 99 by the scan and 7 by the parser.
  Round-3 measurements: **307/307** unit (was 303; +4 net across 22 files, incl. the rewritten broker suite), 22/22 smoke checks (checks pass; the post-run `ENOTEMPTY` cleanup flake persists), 17/17 Phase 2, typecheck and build pass. **Subject-only model assignment now proven at the real seam**: the resolved subject model is the one in the outgoing request body (`subject-only-vision`, not the global `global-vision`), against a loopback endpoint. The **kill driver is now self-checking**: it asserts the kill condition instead of printing it, segments calls on an explicit kill marker, audits per-page by image+prompt digest, and fails if the call budget or re-send rules are violated. 8 pages, different PDFs per slot: **mid-call** (1 request confirmed in flight) → 5 committed, **3** new calls (8−5), **9** total = 8 + the one in-flight re-pay, **no answered page re-sent**; **between-pages** → 6 committed, **2** new calls, **8** total, no re-sends. Same run id resumed both times, 8/8 complete.
  Driver defect found and fixed while doing this: the fixture's pages differ only in TEXT and the analysis render has no font data, so every page rasterised to **identical bytes** — a per-page audit was impossible against `fixtures/40-text.pdf`. The driver now generates a PDF whose pages differ geometrically, and gives each slot its own document (sharing one made a question page and a scheme page indistinguishable).
- **Gate 3b-i round 2 (review: send back for integration)**: four findings fixed, all on the real wiring rather than helpers. **0 paid calls.** (1) Whole-run counters were corrupt on repair — the reviewer's 3-page/1-failure case returned 4 done / 1 total; counters are now **derived** from the run's recorded page set, and every attempt is stored immutably at `<runId>/<pageKey>#<attempt>`, so a repair preserves evidence instead of erasing it. (2) The IPC handler short-circuited `imageBytesCap`, so the broker's fallback path never ran in the product and the waiting page died on a timer; acceptance now goes through the broker only, and replies (bitmap *and* failure reports) are bound to the asking renderer. Page counts are read from the PDF in main rather than trusted from the renderer. (3) The subject was discarded by the unbound model resolver on open; staleness compared the manifest to itself. Both fixed, with the user's selection persisted so a restart does not report a spurious `stale`. (4) The host is registered before `resume()`; harness faults carry IDs and a paired toast; `stop()` is honoured before the first await. A **reproducible kill driver** (`scripts/gate-3b-i-kill-driver.mjs`) is now committed.
  Round-2 measurements: **303/303** unit (was 290; +13 across three new files), 22/22 smoke (checks; see cleanup note), 17/17 Phase 2, typecheck and build pass. Kill driver, 12 pages across both slots: **mid-call** with a confirmed in-flight request → 6 committed, **6** new calls (12−6), **13** endpoint calls (one in-flight re-pay); **between-pages** → 8 committed, **4** new calls (12−8), **12** endpoint calls (no re-pay). Same run id resumed both times. Three defects found by the driver and fixed: progress was never persisted during a run (state read 0 for 6 committed pages), the user's page selection was not persisted so a restart reported `stale` spuriously, and `stop()` was dropped if it arrived before the run's first await.
  **Smoke cleanup flake, reported not fixed:** in 4 consecutive runs all 22 checks passed every time, but 2 runs then threw `ENOTEMPTY` from the script's own `rm(userData)` after `SIGKILL` (Chromium cache files). The script is the reviewer's tool and is unmodified; the fix is to retry that removal after the process exits.
- **Gate 3b-i correction round (review: send back)**: all five blocking findings fixed, still **0 paid calls**. (1) The bundled prompt and validator had diverged — printed marks could be dropped without an error; the prompt is now the wire contract and a test reads its JSON example to prove the round trip. (2) `timeoutMs` was declared but never started a deadline, and the slow warning only fired after a call finished; both are now connected and tested at the real seam with short thresholds (a stalled call ended at 421 ms against a 400 ms limit; the warning fired ~300 ms into a 2 225 ms call). (3) Pages are stored at run-scoped addresses so a later run cannot erase earlier evidence; a single-page retry preserves the paper's totals. (4) The service now uses the reviewed Gate 3a lifecycle guard — two overlapping opens previously both reported `opened: true`, reproduced and fixed — and attaches/drains the private session log. (5) Staleness and per-subject overrides are wired into the product; IPC requests are runtime-validated and bind a bitmap reply to the requesting renderer.
  Correction-round measurements (real Electron, loopback only): **287/287** unit (was 241; +46 across four new test files), 22/22 smoke, 17/17 Phase 2, typecheck and build pass. Both kill points on the shipped path: mid-call with a **confirmed in-flight** request → 10 committed, **40** new calls (50−10), **51** total for 50 pages (one in-flight re-pay); between pages → 12 committed, **38** new calls (50−12), **50** total (no re-pay). Three real defects were found by those runs and fixed: a renderer bridge that silently dropped concurrent page requests, a `#requireOpen` copy that made every page look out of range, and fractional `pixelWidth` from the rasteriser that the new validation correctly refused.
- **Gate 3b-ii (digital path) — built, 0 paid calls.** The PDF's own text, fonts, geometry and drawing operators are read deterministically for pages whose `showText` count clears **20**; a model is asked for **structure only**, on both paths, and replies with **item IDs and roles** — never a transcript, box, mark value or figure text. Measured: **29/29** pages of the digital Biologi scheme route digital and **66/66** pages of the three scanned papers route vision, so mixed-document routing is measured rather than asserted. The digital scheme yields **1 989** non-empty items (max 106 on one page), **148** bold items on 21 pages, **3** picture placements and **13** ruled-underline candidates out of 682 thin painted paths — each of the 13 visually confirmed as a genuine bilingual body underline (pages 6, 10, 21, 23). **Underline: BUILT for the digital path** (drawing-operator evidence), NOT BUILT for the vision path. Stored boxes now name their frame (`normalised` for vision, `pdf-points` for digital) and `PageAnalysis.pageHeightPt` is new — measured, one document uses two page heights (544.32×849.16 and 595.32×953.92 pt). A structure reply is refused for unknown, duplicate, omitted or contradictory item IDs, and each class settles as a visible, retryable page failure; a digital page can never accept a bitmap (`digital_page` refusal). Re-tagging is one pure function (`retag`) over a committed page: 8 tests, no model call. Suites: **421/421** unit across **30** files (serially and in the default parallel run, 8 consecutive times), 22/22 smoke, 17/17 Phase 2, typecheck and build pass. A real intermittent failure was found and fixed while proving this: the session log file was created lazily by its first queued write, so "log attached" depended on scheduling. **Not done:** real-body recall (Gate 5), no paid structure call, no UI/overlay.
- **Gate 3b-i (vision path)**: built and measured. **0 paid model calls** — every call went to a loopback OpenAI-compatible endpoint or a local synthetic Task (owner §21.1). New: 11 implementation modules in `src/app/main/analysis/`, 3 in the renderer, 5 new test files. **241/241** unit (was 136: +105 across the new files), 22/22 smoke, 17/17 Phase 2, typecheck PASS, build PASS. Real-Electron end-to-end runs are recorded with numbers in the report: a 42-page loopback run committed **42/42** pages with **42** model calls; a SIGKILL at 17 committed pages resumed with exactly **29** new calls (46−17) and a second at 20 with **26** (46−20) — **zero** finished pages re-sent. Two product defects were found and fixed by those runs: a rate limiter that throttled honest submissions (removed, with the reason in the contract), and `analysis:state` reporting `not_started` for a crashed run whose committed pages were on disk. **Not built:** digital/native producer, cross-page stitching, pairing/drift, `analysis:progress`, session screen, explorer icon, overlay. **Not validated:** the 60 s cap, provider image behaviour, real-paper accuracy — the paid Sejarah diagnostic is **deferred**.
- **Gate 3a (foundations)**: built, then **corrected after independent review** (`dd41073` first round). Twelve new files in `src/app/main/analysis/`: **6 implementation + 6 test**. Owner approved the agent-log design before any code (decisions §20). One config module, generic schema parser with line-wise bilingual matching and user shadowing, role prompt loader with user shadowing and per-read hash, `roleOverrides` type/store/resolution, one-Harness-per-session with double-open guard and close-before-delete, redacted per-session `agent-log.jsonl`. All seven contract §19.2 assertions tested individually against real Durable. `yaml@2.8.1` exact-pinned. Suites after round-2 corrections: **136/136** unit (30 prior + 106 new across three rounds), 22/22 smoke, 17/17 Phase 2, typecheck PASS, build PASS. **No model calls, no page pipeline, no IPC, no UI.**
  Round-2 corrections: close operations are now a **single shared shutdown promise** published before awaiting (one invocation, no early settlement, shared success/failure, drain-before-success); the log routes on **subjectId AND sessionId** and validates approved field **values by shape** (nested markers and newline injection proven dropped), with `close()` draining queued writes; the contradictory SIGKILL claim in decisions §20.5 is corrected to match §20.7.
  Round 1 fixed three blocking findings: (1) the Harness guard now registers the entry **before** any await and keeps a `failed` entry so a repeat delete check refuses again, proven with forced interleavings and real SQLite; (2) the session log is now **session-scoped and projected onto an approved field allowlist** with the redactor unchanged, proven with sentinel forbidden fields in two concurrent logs; (3) `roleOverrides` now follows contract §14 — "Use global" **clears** the key and thinking/temperature/output-limit **inherit field by field**. Measured: Durable's peak concurrency was **5 of 5**, so `concurrency: 1` must be host-enforced. Report: [`handoff/gate-3a-report.md`](handoff/gate-3a-report.md).

---

## Archive

All historical step detail, probe logs, and superseded status lines are preserved below for traceability.

### Step 0 — what was found and fixed

**Found missing / wrong (all fixed):**

1. **There is no memory target in the spec at all** — the Phase 2 results existed only in `docs/phase2-report.md`. Added spec §4A.11: measurements only, 500 MiB dropped by owner, cleaned (324.9→328.0 MiB) and real-use (378.8…646.6 MiB) side by side, pass-10 646.6 MiB spike recorded as deferred/open.
2. **"Released" was undefined in the spec** and only implied in code. Added §4A.10: leaving the prefetch zone (700 px) **plus** 180 px hysteresis (release margin 880 px).
3. **Frame time was one blended number.** Added the GPU (19.1 ms) vs software (45.8 / 47.7 ms) split, with software p95 explicitly **open**.
4. **The app-language contract did not exist.** Found two defects:
   - there were **two** string systems (`PDF_VIEWER_STRINGS` + hardcoded English in `WindowChrome.tsx`, `App.tsx`), not one module;
   - `pdf-viewer-strings.ts` claimed "English remains the fallback for old Phase 1 profiles" but `en`/`ms` was a total record — no fallback path existed.
   Added spec §4A.12 and built `src/app/renderer/i18n.ts`: typed `AppStrings` (a missing `ms` key is a compile error), English fallback, app language kept explicitly separate from the BM/DLP answer medium. Viewer copy now re-exported from it, so all Phase 2 call sites are unchanged.
5. **`docs/phase2-viewer-measurements.md`** — the throttling note was broken prose ("passed to Electron as `--renderer-process-limit=...` not directly; the script uses CDP emulation? (see script)"). Replaced with the measured fact: CDP `Emulation.setCPUThrottlingRate`. Restored the cleaned 10-pass table, the GPU run table and the 20-cycle leak test.
6. **`docs/architecture.md`** — removed "pairing heuristic" (2 places); the Phase 2 v3.5 change had already deleted the heuristic. Also fixed a contradiction: the doc said viewer controls live in the viewer toolbar while v3.7 moved them into the window chrome.
7. **`docs/model-providers.md`** — added the per-subject-override-else-global rule with a truth table, plus "Use global (default)" semantics (clears the override, never copies the value) and image-input capability handling.
8. **localStorage keys were split across 3 files in 2 naming conventions** (`spm-harness-*` and `spm.schemePaneWidth`). Unified in `src/app/renderer/storage.ts` with one legacy-key migration.

### Owner decisions — previous blocking questions resolved

1. **Variable or absent sections.** Owner confirms no Bahagian C for this Sejarah paper. Section names/counts are never hardcoded; this remains a general past-paper application. Papers without headings use `unspecified`. Editable schema patterns do not constrain the headings a paper may contain.
2. **Intended Sejarah pair confirmed.** Muar K2 question + PG-labelled K1/K2 scheme is intentional. K1 multiple-choice answers in the combined scheme must be excluded from K2 alignment and mark totals, including overlapping question numbers. This is not Paper 1 feature scope.
3. These decisions are recorded in master-spec.md v4.1 before implementation. No application feature code has been changed; Step 1 is still not passed.

#### Previous blockers resolved

- `settings.json` now assigns the vision role to `asai/freemodel-5-kimi`; discovery reports text and image input. No model was chosen by the agent.
- Sejarah question and scheme PDFs are now present (12 and 25 pages, respectively); both are scanned. The Biologi scheme remains digital.

### Latest owner decisions — v4.3

- Owner chose **option 2**: one box per page fragment encloses question text and its own diagram, not answer lines; distant marks labels stay outside. Marks remain question metadata stored once across fragments. Shared stimuli remain linked outside individual sub-part boxes.
- **Bold in answer-scheme content is the priority.** Cover/header underlines do not matter for grading-anchor acceptance. Genuine body underlines in the answer scheme remain in scope; the owner did not remove that requirement.
- Owner plans to share source and accepts Learn's copyleft reuse direction. Preserve provenance, notices and applicable source/license obligations.
- Recorded in master-spec.md v4.3 before application changes. Historical probe reports retain their measured outcomes; missing distant labels and cover underlines are no longer blockers under the revised contract.
- Gate 1 is not automatically passed: roman grouping, full own-diagram/text coverage and exclusion of answer lines still need revised validation. No new model calls or app changes made for this clarification; Gate 2 untouched.

### Current design clarification — PDF initialization and marks alignment

Written explanation and remaining Gate 1 checklist: [`pdf-initialization.md`](pdf-initialization.md). Documentation requested by the owner; no new model calls or application changes. This does not approve the pending answer-entry geometry clarification or constitute a Gate 1 pass.

- Owner asked how both PDFs initialize, whether question/subpart marks can be communicated to scheme analysis, and whether scheme totals already provide maximum marks. This is a design explanation, not implemented behavior or a new accepted contract. Gate 2 remains untouched.
- Proposed explanation: extract question identities/printed marks and scheme criterion marks/explicit caps separately; align by paper/question/subpart, then compare declared caps. Question metadata can be provided as read-only context to scheme structure analysis. Do not overwrite a printed scheme cap with a question cap or sum alternatives/criterion marks into an invented cap.
- A printed scheme maximum is useful evidence and should be preserved. The closure failure is an untyped output list mixing those totals with component marks, not an assertion that the supplied scheme lacks maximum marks.

### Step 1 — final closure probe (typed marks + J/K geometry)

Probe prompt: `tmp/probe/final-vision.md` (variant of [`phase3-closure-prompt.md`](phase3-closure-prompt.md) with typed mark roles). Interrupted mid-way (owner asked for context-gathering subagents); not yet reported as a gate result and **not committed**. Raw output is local only.

Passes measured so far:
- Typed marks: criterion vs maximum vs selection instruction separated at both resolutions. Biologi scheme maxima 2/2/1 correct (no 4/4/2 double count); Sejarah 1(a) gives 1+1 criteria, `[Mana-mana 2 x 1]` selection and `[2 markah]` maximum separately; 1(b) 15 criteria with **null** maximum (not invented).
- Native and scanned/image typed evidence agree on roles/scope/values when native is normalised from original PDF item IDs.
- Bold: Biologi `dua`/`two` both resolutions; Sejarah audited spans preserved.
- J/K geometry: `2(a)` box now ends above the repeated `J :`/`K :` response labels, diagram labels still inside the box; no `geometryConflicts`.
- Parent stitching throwaway check: page 2 `1(c)(i)` + page 3 `1(c)(ii)` merge to one `1(c)` unit with 1+1 = 2; idempotent, order-independent, continuation-flag independent. Marks never stored per fragment.
- Out-of-bounds/duplicate-observation validation passed on accepted outputs.

Remaining blocker: `final-bioq-diagram-lo-02` (1024) and `final-bioq-subparts-lo-03` (1024) returned printed labels with `value: null`. A retry was issued for the latter (passes) and for the former (aborted by the owner's redirect). The null case must be **rejected as a page error, not accepted or guessed**, per the brief's structured-output rule. No marker or box unusability was found; this is a validation/retry-policy question, not a new-model question.

### Step 2 — Gate 2 FIX 2 after round-2 audit (formerly awaiting approval, now approved)

Contract: [`phase3-contract.md`](phase3-contract.md). Evidence: [`handoff/gate-2-report.md`](handoff/gate-2-report.md) §5b. Audits: [`handoff/audit-gate-2.md`](handoff/audit-gate-2.md) (round 1), [`handoff/audit-gate-2-round2.md`](handoff/audit-gate-2-round2.md) (round 2). Decisions: [`handoff/decisions.md`](handoff/decisions.md) §15b.1–§15b.7.

**Documentation only**; `src/` untouched; no dependency installed; **no model call made**; **`master-spec.md` bumped v4.5 → v4.6** for the confirm dialog.

#### Round 2 — the contradictions, not just the numbers

Round 2's finding was that fix 1 corrected arithmetic while leaving two definitions of the same thing. Three were substantive:

- **The 60 s premise was contradicted by this gate's own timing run.** `tmp/spike2/time-med-bios-p2.metrics.json` is a **medium** call at **40.943 s**, above the 40 s warning, while the contract said no medium call came close. Now stated everywhere: medium/low evidence is **3 calls**; one exceeded the warning; the 60 s limit is **assumed, not demonstrated**, and is a **Gate 5 validation item**.
- **39.694 s was the wrong number on the wrong model** (`asai/freemodel-5-kimi`, not in the n=31 set). Corrected to **36.974 s**.
- **`imageBytesCap` was justified (3.3×, 453.6 KiB) and known-wrong (875 208 B) in the same document.** Now one value, one justification: **3 000 000 B** = **3.43×** the largest real render and **1.72×** the largest synthetic scan page.

Also collapsed: **YAML** to one statement (decided, `yaml@2.8.1`, §15b.5; "Owner has not chosen" removed; decisions §16 rewritten) and **staleness** to one definition (§15b.7; schema edit = local host normaliser re-run, no model call; prompt edit = per-page `promptHash` + re-run banner).

Fixed references and counts: §19.3→§19.2, §19.2→§19.1, §12→§18, and the channel total is now **13 invoke + 1 push = 14** (both §16b channels listed in §9's table). Memory claim corrected to what was measured: **2 of 4 real papers return RSS, 2 stay at peak**. The "15 of 31" error is attributed to **my round-1 report**, not the audit.

#### New owner decisions (Gate 2 fix round)

- **§15b.6** `imageBytesCap` = **3 000 000 B**, one re-render at a lower long edge (**1024 px**, justified in §6), then the visible error **`image_too_large`**. Provider per-image limit **checked: none reported**.
- **§15b.7** Staleness has **one** definition: PDF replaced/removed or page range changed. Schema edit → re-run the host normaliser locally on committed pages, **no model call**. Prompt edit → not stale; per-page `promptHash` + a re-run banner.

#### Gate 5 plan additions

Measure **analysis and the open viewer together in one renderer**, and a **real 30+ page scanned paper** end to end (contract §7.1, items 3 and 4).

#### Five earlier owner decisions (§15b.1–§15b.5)

1. **Timeout** 60 s hard, 40 s warning. Measured **9/31** calls >60 s and **18/31** >40 s, **all at high**; presumes medium or lower. Gate 5 must measure the timeout share and marks/bold recall medium vs high.
2. **Estimate** p50–p95 before start, replaced by live pace after the first pages.
3. **K1 unsupported/skipped**; per-slot page ranges (default all, `5-12, 14`), stored in the manifest, validated in-range, empty rejected; out-of-range pages never rasterised or sent; changing it makes analysis stale; pairing/totals use selected pages only; no K1 detection in code.
4. **One confirm dialog** before the first analysis: selected page counts, time range, model name, cost line ("cost unknown" when unreported), [Start analysis] / [Not now]; red icon and Analyze remain on [Not now]; English + BM via the shared module.
5. **`yaml@2.8.1`** exact-pinned; registry confirms `2.8.1` exists, licence **ISC**, no dependencies; ISC is compatible with AGPLv3 distribution.

#### Fixed (in Gate 2 fix round)

- **A. Memory measured** (§20): real papers peak **346.7 MiB** (29 scanned pages), within 5.8% of Phase 2's 324.9–328.0 MiB band; `40-text` **158.2 MiB**; the 73.9 MiB synthetic `40-scan` peaks **1150.4 MiB** and is reported as such. A same-page control proved the earlier 832 MiB growth was software-compositing per-render allocation, not retained page data.
- **B. `AnalysisManifest` compiles** (§2.3, §19.1). Corrected version compiles (exit 0); the original reproduces the audit's `TS2769`.
- **C. Added** Harness lifecycle/close-before-delete/double-open/EBUSY/byte-identical (§16b), pairing verification (§16c), drift flagging (§16d), full `PageAnalysis` field list with `promptHash`/`modelId`/`renderSettings` (§2.1), prompt loading and user-copy shadowing (§16e), page ranges (§16f), confirm dialog (§16g).
- **D. Numbers corrected:** 9 not 15 >60 s; **13 invoke + 1 push** (fix 1 said 11+1, round 2 found §16b had added two channels and corrected the total); "3 unfinished / 1 re-paid" not "4 re-sent"; confidence 0.92–0.99 page / 0.90–1.00 block; 1.48× same-page; token median 1410 over n=31; `#measure()` not `#applyScale`; `OffscreenCanvas.convertToBlob`/`HTMLCanvasElement.toBlob`; "34–42 s" sourced to the owner's Gate 2 start message, not `docs/phase3-prompt.md`.
- **E.** `decisions.md` status line now "Gate 2 contract awaiting approval" + §15b.
- **F.** Suites: **30/30** unit · **22/22** smoke · **17/17** Phase 2; typecheck PASS; build PASS.

#### Decided

`imageBytesCap` = **3 000 000 B** (owner §15b.6): 3.43× real max, 1.72× synthetic scan, one re-render at 1024 px then `image_too_large`. Provider per-image limit checked: none reported. No open item.

#### Not done

No feature code; no `src/` change; `roleOverrides` still specified only; schemas still 0 bytes; `resources/agents/` still absent; `yaml` not installed; analysis i18n keys not added; memory not measured inside the real pipeline; EBUSY test specified, not run; no model call made. Full list: contract §21.

### Next — Step 3 (BUILD), blocked on Gate 2 approval.

Only after the owner answers the two questions and approves the contract: schema parser; role prompt loading; one Harness per session over the session's SQLite file; page analysis producing transcript/bold/underline, question blocks, numbers, marks, section tag, stimulus refs, figure placeholders; scheme keyed by question number; immutable committed pages; close on switch and before deletion (EBUSY); double-open guard; every Task transition to `agent-log.jsonl`; pairing verification with mark totals.

Residual Gate 1 risks to keep visible: `<u>` recall in scheme bodies is unmeasured; whole-paper accuracy is unproven (2 pages per paper); Sejarah question paper OCR not yet exercised; model-delivery reliability is not established.

### Gate 1 — PASSED

Full report: [`phase3-gate1-report.md`](phase3-gate1-report.md). Owner decisions: [`handoff/decisions.md`](handoff/decisions.md). Spec §4A.18 records the result.

- Typed marks, parent grouping, J/K geometry, bilingual heading, figures and native structure all pass on the tested samples.
- The 1024 `value: null` failure did **not** reproduce against the current typed prompt (2 and 1 returned). Correction recorded: the earlier `-retry1` call was **not** aborted; it completed and still returned null, so the failure was real but prompt-version dependent.
- Re-run timings, one page, one call each: 1024 → 36.608 s, 1600 → 34.051 s, 2048 → 41.938 s. Single samples; no cost reported by the endpoint.
- One mis-rendered XL sample (wrong physical page) was deleted, not reinterpreted.
- Decisions recorded for Step 2: shared host normalisation for both paths; line-wise `heading_pattern`; null marks = page error with re-runnable failed pages; renderer-side separate rasteriser, one page at a time, memory measured; `agent-log.jsonl` stays in Phase 3; rename colliding fields rather than weaken redaction; build `roleOverrides` as documented.
- Recorded, not built: `pi-ai@1.5.2` ships `classify()` (the "Judge API" equivalent) — spec §4A.3 corrected; `pi-listen@1.0.3` exists on the registry with its API still unverified — §4A.3b. Nothing built on either.
- Code touched: `src/app/main/logger.ts` comments only (Phase 5 → Phase 3 scope; redaction note). No behaviour change, no dependencies, no CSP change.
- `npm test` 30/30 PASS · `npm run typecheck` PASS · `npm run build` PASS.
- **Step 2 not started.** Awaiting owner go-ahead.

### Step 1 — option-2 closure probe (NO-GO)

Report: [`phase3-closure-probe.md`](phase3-closure-probe.md). Probe Markdown: [`phase3-closure-prompt.md`](phase3-closure-prompt.md).

- 10/10 HTTP-200 nonempty JSON calls: nine images plus one text-only native structure association, configured GPT vision high captured in payload.
- Scheme bold: 2/2 Biologi and 3/3 real scanned Sejarah exact body spans at both resolutions, 0 invented in audited scope. Body underlines unmeasured; cover/header underline styling intentionally not scored.
- Grouped roman/F/H/P parent units: no standalone children or furniture blocks in nine image outputs. Both question-heading resolutions preserve raw `Bahagian A\nSection A`; generic bilingual heading matching not built.
- Native scheme: 71/71 nonempty items accounted once, 0 missing/duplicate/unknown IDs; native transcript/boxes reconstructed, criterion marks 1+1, 1+1, 1 separate from totals 2,2,1; both bold terms preserved.
- Remaining fail: scheme image mark lists mix component and total values, double-countable (4/4/2 instead of 2/2/1 if blindly summed). No unsafe sum accepted/committed. Need typed observations and nullable total provenance.
- p3 2(a) box crosses a writing line because it includes response-entry labels J/K. Output reports conflict. Proposed clarification: entry labels retained in transcript but outside question geometry; not owner-approved or tested.
- Continuation flag disagrees across 1024/1600 despite next-page roman (ii). Context was manually supplied; no stitching/recovery system implemented.
- Local evidence `tmp/probe/raw/closure-*`, 10 annotated PNGs under `tmp/probe/annotated/closure-*`, `tmp/probe/closure-metrics.json`.
- Image mean 53.566 s; 40-image-page arithmetic 35.71 min sequential excluding schemes/retries/commits. Costs unavailable. Native association 12.356 s.
- npm test PASS (30/30), typecheck PASS, build PASS. No app/dependency/CSP changes. Spec §4A.16 records limitations before any implementation.
- Stop before Gate 2. Owner decision on entry-label geometry and focused typed-marks re-probe needed; no new model search recommended.

### Step 1 — current-model GPT/high retest (historical criteria)

Report: [`phase3-gpt-high-retest.md`](phase3-gpt-high-retest.md). Learn reference/provenance: [`learnharness-reference.md`](learnharness-reference.md).

- Saved roles: vision GPT-6.1 Sol, checker Opus 5.5, grader DeepSeek v4.1 Flash, formatter Kimi K2.7, all high.
- Pinned pi-ai custom-provider path tested with host-held key and saved base URL; no custom HTTP adapter needed in these calls. No Learn code copied.
- Captured payload confirms `reasoning_effort: high`; temporary model must set `reasoning: true` or pi-ai can clamp high off. Persisted capability not changed.
- DeepSeek observed 334 reasoning tokens high vs 0 omitted; Kimi reasoned in both, Opus returned no thinking/reasoning breakdown, GPT returned small thinking fields. Upstream internal effort budget is not proven by HTTP 200.
- Vision GPT high: 9/9 nonempty image calls; exact audited bold anchors 2/2 Biologi both resolutions and 3/3 scanned Sejarah both resolutions, 0 invented in audited body scopes. Omitted-effort Biologi control also 2/2.
- Remaining NO-GO: cover underlines missed at both resolutions; mark labels outside both question text boxes; ungrouped document/furniture/caption blocks; geometry contract unresolved; native underline/question-heading checks open.
- Owner amendment v4.2: initialize both PDFs at session creation; visible blocked state if prerequisites missing; not yet implemented. Learn is AGPLv3.
- Validation: npm test PASS (30), typecheck PASS, build PASS. Gate 2 untouched.

### Step 1 — DeepSeek re-test (still NO-GO)

Report: [`phase3-deepseek-retest.md`](phase3-deepseek-retest.md).

- Owner changed vision assignment to `asai/deepseek-v4.1-flash-1017`.
- Same prompt, three real pages at 1024/1600 long-edge, six streaming calls: 6/6 nonempty HTTP-200 JSON, latency 2.295–6.223 s (mean 4.140 s).
- Both resolutions lost 2/2 Biologi scheme bold terms and 3/3 audited scanned Sejarah scheme bold spans. No invented scheme markers, but no retained ones.
- Question 1600: marks clipped, answer lines included, figure sides/caption omitted; no literal figure placeholder, roman grouping unresolved. Initial positive visual statement was corrected; this is not a box pass.
- High thinking remains untested: stored role has high, controlled requests did not send explicit reasoning effort; endpoint mapping still to verify.
- Cost unavailable for all six calls; 40-image-page sample time ~2.76 min, excluding scheme/retries/processing, not a completion guarantee.
- Evidence: `tmp/probe/raw/deepseek-*`, six annotations in `tmp/probe/annotated/deepseek-*.png`. No app/dependency changes.
- Validation rerun: npm test PASS (30/30), typecheck PASS, build PASS.
- Gate 2 not started. Next: owner choice on geometry, verify thinking mapping and/or revise editable prompt or select another document-vision model.

### Step 1 — initial NO-GO report

Full report: [`phase3-probe-report.md`](phase3-probe-report.md).

- 18 streaming image calls: 10 empty HTTP-200 outputs (confidence 0) with returned traces saying no image was supplied. Four earlier non-streaming image calls returned 502 after about 120 seconds.
- Digital scheme answer-body ground truth: 2 bold terms. Native extraction caught 2/2 without invented markers; vision 1024 caught 0/2 exact bold spans, invented 3 bold instruction spans and 2 underlines. All 3 vision 1600 attempts for this content page were empty.
- Real scanned Sejarah scheme bold anchors: 0/3 in one nonempty 1600 response, 3/3 in another; initial attempts at both resolutions empty. No simulation.
- Question-page annotations demonstrate 0/2 mark-label coverage at 1600, clipped English text, ungrouped romans; literal figure placeholders absent from transcript despite figure-array entries. Model boxes are not usable.
- Separate contract conflict: one rectangle cannot enclose question text and a mark label below answer lines while excluding those intervening lines. Multiple disjoint regions or a mark-label exception need owner approval.
- Local attachments: `tmp/probe/raw/` (all raw outputs, metrics and native data), `tmp/probe/annotated/` (19 PNGs), `tmp/probe/metrics.json`.
- PDF-native underline and complete structural validation remain unperformed; full role-thinking fidelity was not tested (high was not explicitly sent). Remaining limitations are listed rather than called a pass.
- Validation: npm test PASS (30/30), typecheck PASS, build PASS. No app code or dependency changes; smoke/Phase 2 integration/leak tests not rerun.
- Spec §4A.14 records measured API/geometry limitations before implementation. Steps 2–7 remain untouched. Owner decision needed; no automatic continuation.

### Earlier partial findings (historical)

- Local throwaway scripts and images are under gitignored `tmp/probe/`; no real papers or raw responses committed, no dependencies added, no Harness or application feature code built.
- Visually inspected the Sejarah cover and Biologi question/scheme samples. Confirmed a real scanned Sejarah scheme is available; no simulation needed.
- Four non-streaming image calls (1024/1600 px long edge, Biologi pages 2/3) each returned HTTP 502 after approximately 120 seconds. Raw failures remain in `tmp/probe/raw/`. These are failures, not completed analysis pages.
- A tiny text request succeeded. One subsequent streaming image call succeeded on Biologi question page 3 at 1024 px: HTTP 200, 59,405 ms total, first byte 5,384 ms; 964 input / 5,276 output tokens (4,953 reasoning tokens). Provider-reported cost: USD 0.00301035. This is one sample, not a cost model or quality pass. It returned JSON with blocks and a figure placeholder; accuracy, marker recall and box quality have not been scored.
- Successful raw stream and content: `tmp/probe/raw/bioq-subparts-lo-03.sse.txt` and `tmp/probe/raw/bioq-subparts-lo-03.content.txt`.
- Still outstanding: PDF.js-native extraction, scored marker/number/mark comparison, successful two-resolution comparison, annotated box PNGs, representative latency/cost projection, and final routing recommendation.
- The stop instruction was initially misread as not blocking the probe; one streaming call was made before correcting that interpretation. Work is now paused at that point. Owner has since resolved both questions above; remaining probe measurements may proceed. Steps 2–7 remain untouched.
- At the earlier partial pause no gate validation had run; the completed NO-GO report above now records all three passing validation commands.

### Measurements taken at Step 0 (no dependencies added)

`pdfinfo` / `pdftotext` from poppler-utils, used as a **developer tool only** — not a dependency, not shipped, no app code path calls it (spec §4A.13).

| File | Producer | Pages | Page size | Extractable chars |
|---|---|---:|---|---|
| `2026 Selangor Biologi K2 Set 1.pdf` (question) | CamScanner / intsig | 29 | 1271 × 1912 pt | **84** total; 0 on 27 pages |
| `2026 Selangor Biologi K2 Skema.pdf` (scheme) | Microsoft Word 2019 | 29 | 544 × 849 pt | **25,471** total; 249–1,424 per page |

The Biologi scheme prints **`BAHAGIAN A`**, **`BAHAGIAN B`**, **`BAHAGIAN C`** (verified in extracted text). Sejarah was subsequently inspected and confirmed by the owner to use A/B only; no universal section inventory is assumed.

**Consequence for the hybrid design:** on the owner's actual Biologi set, the digital path applies to the **scheme (29 digital pages)** and the vision path to the **question paper (29 scanned pages)**. The "one PDF may mix both" case is not represented in the supplied files. At Step 0 there was no scanned scheme; subsequently supplied Sejarah files provide a real scanned-scheme sample, so that part of Step 1 no longer requires simulation.

### Assumptions carried in

1. **Step 0 fixes are pre-flight hygiene, not Phase 1/2 redesign.** No Phase 1 or Phase 2 decision was reopened; the localStorage and string-module changes are behaviour-preserving refactors (legacy scheme-width key migrates on read).
2. The spec's `heading_pattern` examples are single strings; the Phase 3 brief requires string-or-list. I will implement string-or-list and record it in 4A at Step 6 rather than changing §16 now.

### Known items to report at the end

- shared-stimulus handling
- in-progress icon
- staleness behaviour
- cost estimate availability
- where pages are rasterised
- question-to-scheme drift flagging
- which YAML dependency