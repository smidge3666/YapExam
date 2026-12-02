# Gate 5 v433b — independent supplemental-containment follow-up

## Scoped verdict

**OK with notes to collect only the unchanged, one-shot full stage (282 attempts maximum), using the corrected supplemental small-scroll workload, conditional on the sealed controller's unchanged launch-time checks passing.** The previous review's P1 runaway-renderer-workload finding is closed by the inspected correction. No unresolved collection-blocking finding was identified in this follow-up.

This permits collection, not acceptance of future metrics or results. It does not accept whole-paper source quality, provider timeout performance, heap retention, owner checklist, or Gate 5. It does not authorize fast full-paper scrolling, retries outside the sealed policy, a reset of an already-started stage, or a new inference owner. The original blocked report is preserved; this separate artifact records the later correction and evidence.

## P1 correction: independent containment

Reviewed `scripts/gate-5-viewer-observer.mjs`, especially lines 43–71, 89–92 and 209–215. Observer SHA-256 independently matches the fresh rehearsal binding:

`51d0b874ed77b77ef016fe559236de7e8198b3cebce5adf29a64a45a2cc50e2b`.

- `beginScroll()` now establishes a renderer-local deadline and a separate `setTimeout(stop, 60000)`. Every scroll also checks the deadline; expiry does not require another successful CDP command.
- A 1.5-second heartbeat lease is checked by an independent 100 ms watchdog. Heartbeats are sent only after the external observer completes a retained same-run running bracket. Lost external progress therefore stops local timers, RAF and the scroll listener even while the paid controller continues. Heartbeats do not revive a stopped observer.
- Every attempted movement checks liveness before starting an asynchronous call to the existing `analysis:state` API and again after it resolves. It requires the expected run ID and `running` state. `busy` prevents overlapping per-tick state queries. A failed read stops the observer; a non-resolving read permits no subsequent movement, while the independent watchdog/deadline remains runnable. If that read eventually resolves after expiry or stop, the second liveness check prevents a late scroll. No late promise resolution can resurrect the timer.
- Completion/replacement is detected before the next guarded movement. Pane disconnection and hidden-document state also stop scrolling. These are discrete state checks, not an atomic guarantee against a run transitioning immediately after a successful state response; retained metric observations still require the separate before/after running bracket.
- The external catch attempts `stop()` before closing CDP, but safety no longer depends on that best effort. It records `observerError` and waits for the sealed controller; it does not kill or restart the paid stage.

The bounds are JavaScript timer/liveness bounds, not real-time scheduling guarantees: an event-loop stall can delay a callback, but performs no timer-driven movement during the stall; the next movement path rechecks liveness. This closes the previously identified multi-hour unattended scroll path.

### Test evidence and its limits

Reviewed the test implementation and retained `tmp/gate-5/source-corrections/v433b-observer-unit-round2.log`: **15/15 pass**. New fake-clock controls exercise lost observer progress, continued-heartbeat 60-second expiry, run completion, run replacement and pane departure. Existing negatives still cover unpainted question/scheme, scheme-only/offscreen canvases, no actual motion, hidden document, changed run/inactive status, missing frames and late-invalid null-p95/zero-frame qualification.

The private negative script differs from the reviewed script **only** by replacing the heartbeat-expiry predicate with `true`. Its retained `v433b-observer-negative.log` records **14 pass / 1 fail**, specifically the lost-observer-progress control (continued movements: 40 versus expected 6). This is a useful mutation control, not a production failure.

The 15 tests do **not** directly simulate an unresolved state promise followed by late resolution or a real CDP disconnect/10-second command timeout. Hung-read containment above is established by source inspection, not a claimed executed test. Adding those targeted tests remains useful non-blocking hardening. I ran no tests, application or network connection.

## Fresh rehearsal verification

Evidence root: `tmp/gate-5/source-corrections/campaign-source-v433b-rehearsal-7/`.

`supplemental-viewer/launch-b8nxaw/{observer-binding,receipts,summary}.json` retains the corrected binding, raw RAF timestamps and qualified observations. Summary records controller exit **0**, `observerError:null`, both receipts observed, and recovered initial attachment errors. I independently recomputed the following from the raw frames using the qualification boundaries:

| Pair | Qualified interval | Actual position changes | Frame deltas | Recomputed p95 |
|---|---:|---:|---:|---:|
| Biologi | 3.6254 s | 9 | 216 | 16.8 ms |
| Sejarah | 3.5652 s | 11 | 213 | 16.7 ms |

All raw timestamps are finite and strictly increasing; frame counts advance at every retained observation. All retained observations have visible painted canvases in both panes and matching running run brackets. Setup observations are excluded (three Biologi, four Sejarah). Both receipts use isolate `2eac21032d72fe7c`; run IDs `run-mx4d1io1-109c1fa9` and `run-mx4d1pyf-d0f302bb` match the corresponding external admission `.run` receipts. No forced cleanup is reported.

`check/live/launch-koaTfH/instrument.json` routes model discovery and completions to loopback `127.0.0.1:35201`, while retaining the meter and reservation witness. The controller log records **four local commits**, four local reservations and a loopback-only stop. Its finished receipt preserves historical aggregate accounting rather than claiming upstream sends. Both sealed legacy viewer receipts are unmeasured with zero accepted frames and null p95; they are not acceptance evidence. Earlier unsuccessful rehearsals and the original blocked report are not replaced by this successful run.

## Unchanged seals, full anchors and budget

Read-only SHA-256 inspection independently reconfirmed:

- **220/220** approval-bound execution files match, including sealed measurement/controller scripts and built output. Check/full bindings remain identical. The corrected observer remains outside the sealed execution checkout.
- `campaign-source-v433b-admission/full/prepared` still names `preflight-4Tdqsj`, approval hash **`5299ba083161e347c6f9d2c459278c11b507a7525eff37c4dcdf80a72b85202f`**, proof hash **`01968235f87298c9814fe78207b95aad3e54f48612ae2c56dc699fb9df925895`**. Both hashes and proof bindings match.
- The full approval's managed source-audit reference still matches run `59a28a2d-84c5-4519-9e6c-023ef395e582`; its managed report hash and all three check artifact hashes match the serialized accepted verdict. This verifies the reference, not a new source audit.
- The unchanged full preparation log records **94/94** offline learn/replay and zero new paid sends. Replay export remains Biologi **58/58** and Sejarah **36/36**, both complete with zero failed pages. No upstream accuracy inference follows from synthetic replay.
- Inspected full directories still contain approval/preflight and admission prepared/writer lease, with no started/live/reservation/finished full artifacts. Check finished accounting remains **4 fresh + 14 historical = 18 actual aggregate**. Full cap **282**, per-input cap **3**, fresh campaign ceiling **294**, aggregate ceiling **308** remain unchanged.

The sealed controller still owns Start/Continue admission, leases, immutable approval/proof validation, started/run receipts, send meter and high-water witness. The additive observer only reads state, stops the explicitly excluded legacy sampler, and scrolls the renderer. The added `analysis:state` calls do not admit analysis or inference. Reuse/reset of a spent stage is not permitted; resume must retain the original profile, run and journal/witness under the sealed controller's checks.

## Notes for eventual evidence acceptance

1. This remains alternating **10 px question scrolls every 300 ms**, with at most a locally bounded 60-second workload per observed run. Both panes are checked as painted/visible at retained observations; the scheme pane is not actively swept. This is not full-paper/fast-scroll stress or continuous pixel-level visibility proof. Additional state polling is part of this instrumentation and should be disclosed in performance interpretation.
2. Do not accept shell exit 0 alone. Require the bound observer version, null observer error, expected receipts, matching anchored runs/isolate, successful qualification, actual movement, and raw-frame recomputation. Treat failed attachment, missing receipts and retained old failures as non-evidence; do not spend new attempts merely to improve a viewer receipt.
3. **Non-blocking evidence-observability limitation:** renderer self-stop status/reason is not included in `read()`. If a lease expires after earlier movement and external polling later recovers before its command timeout, qualification can retain earlier frames without explicitly labeling that local stop. The new raw timestamps/frame counters make a frozen tail auditable. Do not describe such a receipt as uninterrupted scrolling for its entire reported duration; reject/truncate an unsupported interval during the evidence audit. Serializing the local stop reason and explicitly ending qualification at that point would improve this. Fresh `-7` has advancing frame counts throughout and does not exhibit the issue.
4. Natural-GC/isolate evidence is not heap diagnosis or bounded-steady-state acceptance. No extended heap finding is adjudicated in this follow-up. Full source scoring, all selected Sejarah completion/cutoff checks, final regressions/evidence audit and owner acceptance remain outstanding. No Gate 5 PASS or Steps 6–7 authorization is issued.

## Review conduct

Only file reads, read-only hashing/binding inspection and arithmetic recomputation of retained data were performed. No app/test launch, network/provider request, credential/profile access, subdelegation or staging operation occurred. Only this new managed report was written. The original blocked report remains at `gate-5-full-readiness.md`, observed SHA-256 `35c5182778cd3997ad4fd6dd31bb3e12e2571eb65ff5fbcbd79c7c312702c89a`.

```acceptance-report
{
  "criteriaSatisfied": [{"id":"criterion-1","status":"satisfied","evidence":"Follow-up independently closes the original containment P1, gives conditional collection-only readiness, and documents test limits and residual metric-evidence risks."}],
  "changedFiles": ["/home/psyop/.pi/agent/sessions/--home-psyop-Projects-SPM-harness--/subagent-artifacts/outputs/2fa453e2-3a08-4edb-ad51-9727f44cb739/review/gate-5-full-readiness.c872a145.md"],
  "testsAddedOrUpdated": [],
  "commandsRun": [{"command":"Read-only Python SHA-256/JSON binding inspection","result":"passed","summary":"220/220 sealed files, identical check/full bindings, full approval/proof and managed source receipt hashes match."},{"command":"Retained raw-frame arithmetic recomputation","result":"passed","summary":"Both rehearsal-7 frame counts and p95 values independently match retained receipts."},{"command":"Tests/application/full collection","result":"not-run","summary":"Reviewed retained 15/15 and negative 14/15 receipts; no launches."}],
  "validationOutput": ["Rehearsal-7 exit 0, observerError null, both bounded small-scroll receipts observed.","Heartbeat mutation is the only negative-copy change; lost-progress test specifically fails.","Full remains unstarted with maximum 282 attempts and unchanged one-shot controls."],
  "residualRisks": ["Hung/late state-read containment is source-reviewed but not directly exercised by the retained 15 tests.","Local self-stop reason is not serialized; later evidence audit must inspect raw frame/movement progress and not overstate frozen-tail intervals.","Small-scroll loopback evidence is not fullstress, provider-causal, full-source, heap, owner or Gate 5 acceptance."],
  "diffSummary": "New managed follow-up report only; original blocked report, sealed candidate and approvals unchanged.",
  "reviewFindings": ["No collection blockers remain for the corrected bound observer under unchanged controller launch checks.","Non-blocking: serialize renderer local stop reason and add unresolved/late state-read failure tests."],
  "manualNotes": "Conditional permission is for collecting the unchanged full stage, not accepting its future metrics or results. No app/network/credentials or source re-audit."
}
```
