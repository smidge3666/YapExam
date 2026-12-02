# Phase 3 · Gate 5 — offline checkpoint (blocked)

**Status:** the offline run found a product failure; Gate 5 is **blocked, not passed or closed**. No live-provider requests and **0 paid attempts**. No application code or dependencies changed. The owner granted permission to continue with offline work, not to change the product or start the live pilot. Independent Gate 5 audit and owner verdict are still pending.

**Code under test:** clean detached checkout of `83093b6e0eda3ae98643915073d84773777863b8` (Gate 4 implementation `4c79222`), with a private copy of the installed dependency tree. Linux, Node 22.23.4, npm 10.9.9, Electron 45.3.2, display `:0`. No provider credentials or owner profile used. The working checkout's pre-existing `package-lock.json` edit was not used to build or altered by this work.

## Blocking finding: slot Remove unlinks before viewer teardown

[The Gate 5 brief](../phase3-prompt.md) requires the current slot viewer to close **before** deleting the copied PDF. Removing either slot in the production build violated that ordering, even though Linux allowed the unlink.

Reproduction: run `npm run fixtures`, `npm run build` (prepare the renderer assets as below), then `node scripts/gate-5-remove-order.mjs scheme` and `node scripts/gate-5-remove-order.mjs question`. The driver uses a fresh profile, two synthetic slots and no provider. It waits for the selected viewer to paint, clicks the real Remove button, pauses the renderer immediately after click dispatch, and uses a separate process to check the session file and enumerate the same PDF.js worker targets. The app main process is not paused. This boundary distinguishes “the viewer eventually goes away” from “the file was not unlinked until the viewer went away.”

| Slot | Copy gone while renderer still paused | Workers before click / same targets at observation | Canvas at pause boundary / after refresh | Untouched other slot and original fixture | Exit |
|---|---|---:|---|---|---:|
| Scheme | yes, observed 20 ms after pause (a separate first run also reproduced it) | 3 / 3 | yes / no | SHA-256 unchanged | 1 |
| Question | yes, observed 23 ms after pause | 1 / 1 | yes / no | SHA-256 unchanged | 1 |

The recorded times are when the probe **observed** absence, not unlink latency. Worker totals can include the bounded estimate worker; **every** pre-click worker identity was still present, including the viewer's. Linux reported no `EBUSY`; Windows was not exercised. The four owner-source PDF hashes likewise matched before and after the offline run. This probe is not the stale-state or analysed-session deletion test: the seeded reproduction specifically isolates ordering.

The shipped path accounts for the result: [`SessionAnalysisPanel.tsx`](../../src/app/renderer/ui/SessionAnalysisPanel.tsx) awaits `session:removePdf` **before** refreshing session state; [`ipc-handlers.ts`](../../src/app/main/ipc-handlers.ts) invokes the unlink path without first waiting for viewer teardown. The comment in the panel describes an ordering that the implementation does not perform. Spec v4.20 §4A.28 corrects the separate historical claim that `session:removePdf` never shipped; it does not relax the close-before-unlink requirement.

**Recommendation:** authorize a narrow correction that waits for the targeted viewer/document (and any active analysis reads of that slot) to release the copy before main unlinks it. Preserve immediate, unconfirmed removal; a real teardown failure should prevent unlink and be surfaced, not hidden behind a fixed sleep. Rerun this probe on both slots and then the remaining offline checks before considering any live work. This checkpoint does not authorize or implement that change.

## Baseline and local recovery

The matrix below was queued before the finding. Commands ran in the detached checkout; output files are local and gitignored under `tmp/gate-5/offline/`.

| Command / check | Exit | Observed |
|---|---:|---|
| `npm run fixtures` | 0 | 40-text and 40-scan generated locally |
| `npm test` | 0 | **683/683**, 50 files; 24.59 s |
| `npm run typecheck` | 0 | Both projects passed |
| First clean `npm run build` | 0 | Build command returned success; `test -d out/renderer/pdf-assets/cmaps` exited **1**. Known asset-order gap reproduced. |
| Prepared `npm run build` | 0 | Same `cmaps` existence check exited **0**. All built-app tests below used this prepared build. |
| `node scripts/smoke.mjs` | 1 | **22 assertions passed**, then the documented `ENOTEMPTY` temp-profile cleanup failure. Not a clean command pass. |
| `npm run test:phase2` | 0 | **18/18** |
| `timeout --kill-after=8s 160s node scripts/gate-4-app.mjs` | 124 | **30 checks printed PASS**, including 20/20 cycles mounting and removing viewer layers, then the tool did not finish its estimate-drain stage within the imposed limit. The prior Gate 4 report is not overturned by this bounded run; this is not a fresh 40/40. No analysed-session heap or handle claim follows. |
| `node scripts/gate-3b-i-kill-driver.mjs mid-call --pages 1-5 --check-units` | 0 | Built app, 10 synthetic pages selected across two slots. **2** durable commits; **3** received at kill including one held in flight; **8** new, **11** total. Same run ID, 10/10 complete with 0 failure; no answered/committed page observed resent. |
| `node scripts/gate-3b-i-kill-driver.mjs between-pages --pages 1-5 --check-units` | 0 | **3** received and **3** durably committed at kill; **7** new, **10** total. Same run ID, 10/10 complete with 0 failure; no answered/committed page observed resent. |
| `node --check scripts/gate-5-remove-order.mjs` | 0 | Driver syntax checked; both built-app probes reproduce failure above. |

The crash runs use a loopback endpoint, distinct synthetic page digests and persistent storage, not provider billing or live model quality. Both verify current/missing/invalid unit reads and progress unsubscribe (17 and 15 scoped progress events respectively; **0** after unsubscribe). The existing driver explicitly invoked resume through preload IPC, not by a manual UI click. An independent audit should distinguish a passing loopback replay test from the stronger untested claims about provider billing or exhaustively sampled crash windows.

## Not done and cleanup

- **Not run as dedicated Gate 5 tests:** UI Stop/Resume, no-provider CRUD/import and custom-schema workflows (existing unit suite did run), full combined viewer/analysis timing, complete analysed-session 20-cycle heap/SQLite/worker matrix, stale/hidden-overlay/remove and analysed-session deletion checks, shipped-deadline wall-clock run, and send-boundary attempt cap. No live pilot or full-paper accuracy/anchor/timeout result. The source ledgers are not complete or frozen. Windows, modest-hardware validation, and package shipping were not tested.
- Nothing proceeded to Steps 6–7. Do not use this report as a final pass or a basis for booking provider spend.
- Removed the detached worktree and the smoke/Gate 4 profiles left by the failed/timeout commands. **0** `/tmp/spm-*` paths at the cleanup check. Kept only the offline command logs, input digests and command exit summaries in the gitignored evidence directory; no paper copies, model payloads or credentials added to Git. `scripts/gate-5-remove-order.mjs` is a test-only reproduction, not product code.
