# Phase 3 · Gate 5 — slot removal corrected; SQLite close still blocks the gate

**Verdict: Gate 5 remains blocked.** The owner authorized the focused slot-removal correction and continuation of offline checks. Both Remove probes now pass on Linux. The separate analysed-session **Close** action leaves three SQLite file descriptors open, including on the unmodified baseline. No live provider calls, **0 paid attempts**, no dependency change and no work on Steps 6–7. The independent audit and owner verdict are pending.

## Slot removal correction

Built and tested the working changes on top of `83093b6` in a detached checkout with prepared PDF assets; see master spec v4.21 §4A.29. The renderer blocks new readers for the affected slot and awaits PDF.js loading-task destruction for the visible viewer and renderer analysis reader, including an in-progress open or teardown, before calling `session:removePdf`. A failed teardown prevents unlink and is surfaced. Main validates the fixed slot and excludes new analysis work during unlink without closing SQLite under concurrent status reads. The action still needs no confirmation, and removing one slot does not unmount the other.

| Built-app removal probe | While renderer paused directly after click | After renderer resumed | Integrity |
|---|---|---|---|
| Scheme | Copy present at 1,028 ms, same 3 worker targets and painted canvas | Copy gone, target canvas gone | Other slot and source unchanged |
| Question | Copy present at 1,030 ms, same 2 worker targets and painted canvas | Copy gone, target canvas gone | Other slot and source unchanged |

The pause is a negative control, not an unlink latency measurement. The same probe failed on both slots at `83093b6`; see the [first checkpoint](gate-5-offline-report.md). Unit regressions cover joining an opening analysis reader, excluding new readers, refusing failed teardown, and excluding an analysis admission during mutation while status remains readable. Windows locking was not tested.

## Analysed-session lifecycle (built app, synthetic loopback)

`node scripts/gate-3b-i-kill-driver.mjs --offline-lifecycle` passed these individual checks before failing the final resource assertion:

- Without a provider: subject create/rename/delete, seeded PDF viewing, and refusal to start analysis; zero sends. This does not cover the native file-picker import workflow.
- Real UI Stop during the first request: one committed page, no next send until Continue; same run then completed with two additional distinct sends. Only question pages 2–3 and scheme page 2 were selected.
- Independent custom `Part I` / `Part II` / absent-section tags resolved correctly; a schema write via preload IPC re-tagged the stored page without another call. No claim about the schema editor’s UI or malformed YAML in this run.
- All 20 cycles mounted boxes and two viewers, then left zero viewers and overlay boxes at Close. In the final run one worker target remained at each immediate post-close sample; all worker targets were gone after a 359 ms bounded drain after the last cycle. Renderer JS heap after forced GC: 3,652,764 B baseline and 4,092,232 B final. This is not a complete main/renderer RSS and heap comparison.
- Scheme removal made the analysis stale, retained committed page evidence and hid the overlay. Deleting the analysed session removed the folder and left zero matching SQLite descriptors on Linux. The probe did not independently trace the whole-session deletion teardown order.

**Blocking failure:** the main process retained **3 open descriptors for the analysed session’s SQLite database files after every ordinary Close and after the bounded worker drain**, expected **0** (contract §16b). A separate built run on unchanged `83093b6` also retained 3 at every closed sample and after drain. This is evidence of a retained session handle, not of descriptor growth on repeated opens of the same session. The renderer’s ordinary Close handler clears the selected session but does not invoke the existing `analysis:closeHarness` channel; no production fix for this separate issue was made.

## Validation and outstanding work

| Check | Result |
|---|---|
| `npm test` | **688/688**, exit 0 |
| `npm run typecheck` | **Pass**, exit 0 |
| `npm run build` | **Pass** with prepared PDF assets, exit 0. The first-clean-build asset gap remains as recorded in the first checkpoint. |
| `npm run test:phase2` | **18/18**, exit 0 |
| Built-app SIGKILL, both modes | Both **10/10**, same run IDs, no committed page resent. Mid-call: 1 committed / 2 received at kill, 9 new / 11 total; between pages: 3 committed and received, 7 new / 10 total. Loopback, not provider billing evidence. |
| Gate 4 built-app recheck | **40/40** on the initial correction build, exit 0; not rerun on the final idle-mutation revision. |
| `node scripts/smoke.mjs` | **22 app assertions passed**; final command exited 1 with the intermittent `ENOTEMPTY` profile cleanup error. An earlier correction run exited 0. |

The gate stops before any live preflight. Remaining work includes the ordinary Close and switch lifecycle, full no-provider UI import and malformed-schema checks, source ledgers, shipped deadline/attempt-cap proof, combined viewer measurements, and all real-paper extraction and timeout measurements. No live work is authorized; the timeout criterion must be agreed before a full run, and a fresh independent audit is still required before the owner verdict.

Evidence logs are gitignored under `tmp/gate-5/correction/`. Disposable worktrees and `/tmp/spm-*` test profiles were removed. All four original PDF SHA-256s matched the pre-checkpoint record. The pre-existing `package-lock.json` edit was not used or changed. No commit was made for this checkpoint.
