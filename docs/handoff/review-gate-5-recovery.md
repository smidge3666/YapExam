# Gate 5 recovered-run correction — independent read-only review

## Review

**Correction disposition: ordinary recovered-run behavior is supported by the code and saved UI evidence, but the correction is not ready to accept. One P1 completion/read race remains.**

This reviews the named recovery continuation, not whole Gate 5 acceptance or permission to spend.

### Correct

- **The idle-recovery projection is narrow and read-only.**
  `src/app/main/analysis/session-analysis.ts:2230–2250` requires a run ID, raw `running`/`stopping`, no current runner claim, and zero admissions before presenting `stopped`. Staleness takes precedence. The added block does not write documents, reset counters, change selection, mint a run, or schedule work. This matches spec v4.26 §4A.31, decisions §40, and contract §10.1 in the stable recovered-idle case.

- **Raw `stopping` retains same-input run identity.**
  `src/app/main/analysis/analysis-ipc.ts:359–385` now includes `stopping` alongside `running` and `stopped`, while retaining PDF-hash and page-range matching. It uses the raw manifest rather than the projected UI status. Normal prerequisite checks still precede admission.

- **The four regression cases have useful assertions.**
  `src/app/main/analysis/gate-4-integration.test.ts:267–353` covers:
  1. Reopened raw `running` projected as `stopped`.
  2. Reopened raw `stopping` projected as `stopped`.
  3. Start retaining a recovered `stopping` run’s ID.
  4. A held live runner remaining in progress.

  The reopened cases verify repeated reads, preserved raw execution status, counters, unchanged committed page evidence, zero observed endpoint calls, and PDF-change staleness precedence. The saved negative control fails both projection cases with the old statuses and records exit **1**. These tests are meaningful, but the held-run test does not exercise completion *during* a state read.

- **The recovery driver now requires the actual Continue control.**
  `scripts/gate-5-recovery.mjs:59–93` checks no sends after reopen, unchanged committed physical keys, the projected `stopped` state, successful activation of **Continue analysis**, no new-analysis dialog, same-run completion, the exact unfinished-page sequence, and the crash-send ceiling. There is no diagnostic Start fallback in this recovery path. The click helper activates an enabled DOM button (`scripts/gate-5-app-support.mjs:70`), so this is UI-handler evidence, not a manual pointer/keyboard usability test.

### Saved recovery evidence

All three files under `tmp/gate-5/recovery-fix/ui-recovery/*/recovery.json` record `resumeMethod: "ui-continue"`:

| Case | Committed before/reopened | First unfinished | Sends before / after / total | Result |
|---|---|---|---:|---|
| Mid-vision | `q:02` | `q:03` | 2 / 4 / 6 | Same run, 5/5 complete |
| Between pages | `q:02` | `q:03` | 1 / 4 / 5 | Same run, 5/5 complete |
| Mid-native | `q:02,q:03,q:04` | `s:02` | 4 / 2 / 6 | Same run, 5/5 complete |

Each records an enabled Continue control and unchanged endpoint count over the **2,000 ms** reopening interval. The mid-call request digests match the first resumed request; no committed key appears in the resumed send list. The between-pages trace ends at the `q:03` inspection barrier before raster/model admission (`ui-recovery/between-pages/before/main-trace.jsonl:18–19`).

`recovery.log:1–3` reports all three cases passing. This supports closing the **previously demonstrated stable-reopen UI failure**, but does not cover the race below or establish exactly-once provider billing.

### Finding — P1: a run completing during `state()` can be falsely presented as recoverable

**Location:** `src/app/main/analysis/session-analysis.ts:2200–2241`, particularly the new `recoveredIdle` calculation.

**Evidence and reachable interleaving:**

1. `state()` snapshots the manifest and run at `:2201–2202`, while the run is genuinely active and its manifest says `running`.
2. It then awaits staleness and page-document reads at `:2207–2229`.
3. During those awaits, the independent runner can finish. Its final commit sets the raw manifest to `complete` or `complete_with_failures` (`src/app/main/analysis/analysis-runner.ts:595–624`); its claim is subsequently released (`:170–179`).
4. `state()` resumes with the **older manifest snapshot**, but observes the **new inactive runner** and zero admissions. The new expression therefore returns `stopped`, although the durable run has completed.

The snapshots are not live objects that automatically acquire later committed fields: the installed Durable implementation returns the current tracker value, and transaction adoption replaces it by pointer swap (`node_modules/@earendil-works/pi-durable/dist/session/session.js:415–433`; `dist/session/transaction.js:610–625`).

The IPC lifecycle queue does not prevent this interleaving: Start launches the runner without holding that queue for its duration (`analysis-ipc.ts:389–415`).

**Impact:** the UI can expose **Continue** for a completed run. Continue invokes Start directly without the new-analysis confirmation (`src/app/renderer/ui/SessionAnalysisPanel.tsx:181–202,240–245`). Start then reads the *current* raw terminal manifest, fails `sameInputs`’ resumable-status condition, and mints a new run (`analysis-ipc.ts:359–385`). Activating that transient Continue can therefore initiate a new analysis—and resend previously completed work—rather than continue the original purchase.

A terminal-progress refresh may correct the display afterward, but it does not make the returned state or action safe in the intervening window. This is introduced by the new projection; previously the older `running` snapshot did not expose Continue.

**Smallest correction:** validate the durable execution label and activity as a coherent observation. If activity changes during the asynchronous read, refresh/retry the relevant state before projecting recovery. Do not combine an earlier active-run manifest with a later inactive claim. A small activity-generation check or equivalent stable-observation guard is sufficient; no durable rewrite or automatic resume is needed.

**Required regression:** hold a state read after it obtains raw `running`, allow the real runner to finish and release its claim, then release the read. Assert that the result is not falsely `stopped` and cannot offer an unconfirmed new-run Continue path. Retain the existing recovered-running/stopping and held-live cases; include admission protection in the race coverage.

This finding is supported by the source interleaving. I did **not** execute a runtime reproduction.

### Fixed

None by this review. No files were edited.

## Validation record and limits

- Saved `focused-final.log` reports **14/14** tests passing.
- Saved `typecheck-final.log` contains the completed TypeScript command with no diagnostics.
- The earlier `commands.txt` records a typecheck failure; `typecheck.log` identifies a test-only invalid `pageKey` access. The final test source constructs the key from slot/page, and the later focused/typecheck logs supersede that failure for those checks.
- Saved `unit.log` reports **693/693**, but predates the final additional regression case. It is not final full-suite validation of the complete current candidate.
- Final candidate validation and pilot-preflight results remain pending parent delivery.

I read the startup authority documents, spec v4.26, decisions §§39–40, contract §10.1, the active Gate 5 plan, prior pre-pilot report/audit, named source seams, and cited saved evidence.

**No tests, app/resource workloads, provider/network requests, credential/profile/key reads, edits, or subagents were performed.**

`watchdog_diff` exposes the aggregate working-tree delta against reviewer-launch HEAD, including preexisting work. The saved checkpoint-tip artifact names `5f00ab368637012d4780b54c72839148ea01a7f6`, but no continuation-specific committed-range diff was available. Accordingly, this review evaluates the named correction in the current source; it does **not** independently certify an exact `5f00ab3`-to-final-candidate tree comparison, preservation history of the owner’s dirty work/lockfile, or final build identity. The retired disposable worktree’s absence is **not a discrepancy**.

## Scope and acceptance boundaries

- Decisions §39’s existing authorization remains: four named **physical page-2** inputs, medium/high, `asai/gpt-6.1-sol` at `https://serveras.click/v1`, **24 upstream attempts maximum including retries**. The reviewed record remains **0/24 used**.
- This review neither grants new authority nor requests any paid audit calls.
- Source-ledger freeze, integrated send-boundary meter/destination/settings binding, distinct effort mapping, and normal main-owned credential preflight remain prerequisites. None is waived by passing recovery examples.
- The pilot is diagnostic evidence collection, **not whole Gate 5 acceptance**. The full run remains unapproved.
- Controlled renderer heap growth of **+44,280 B across 20 cycles versus flat idle remains OPEN**. Existing zero-handle results are not a heap pass or proof of a handle leak.
- The prior premature-Start finding remains separate and outside this correction’s authorization.

### Merge verdict: BLOCK

Block acceptance of this correction and progression to paid pilot execution until the completion/read race is addressed and final offline validation is supplied. The three saved UI recovery cases are credible positive evidence, not a substitute for that correction or the remaining pilot safeguards.