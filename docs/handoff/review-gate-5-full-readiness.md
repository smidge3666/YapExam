# Gate 5 v433b — independent full-stage technical readiness review

## Scoped verdict

**BLOCK relying on the supplemental metric or starting the full collection through the present supplemental wrapper, pending P1 below.** The additive approach is legitimate: it does not change the sealed candidate, inference ownership, source acceptance bindings or one-shot cap. Its successful-path qualification corrects the prior aggregate-canvas/attempted-scroll/late-invalid-p95 defects for a **small-scroll concurrent-viewer sample**. However, its failure path does not enforce the advertised bounded workload.

This is a technical collection-readiness review, not a re-audit of the 94-page source, a reversal of the accepted four-input source verdict, or a final Gate 5 verdict. Full source scoring, provider timeout results, heap acceptance and owner acceptance remain open. I launched no app, tests, provider request or network connection and accessed no credentials/profile. Only the requested managed report was written.

## Blocking finding

### P1 — renderer scrolling can outlive the 60-second/active-run boundary after observer failure

**Locations:** `scripts/gate-5-viewer-observer.mjs:44–51,154–170,189–190`.

`beginScroll()` installs a renderer `setInterval` which continues indefinitely until `window.__gate5Supplement.stop()` is called. It has no renderer-local deadline, run-state condition, or expiring observer heartbeat. The 60-second condition exists only in the external polling loop. If a CDP operation fails/times out after scrolling starts, the catch records `observerError` and the finally block closes CDP; neither attempts nor guarantees stopping the installed interval. The code then deliberately waits for the unchanged controller to finish. That controller can remain active far longer than 60 seconds (its per-pair execution window is six hours).

Thus a transient observation failure can leave small scrolls running after measurement has failed, potentially through run/session transitions, with no way for the closed observer connection to perform cleanup. Even on the normal path, the external check is a polling limit, not a strict renderer-side 60-second cutoff. This is not an inference-cap bypass, but it violates the specific bounded, active-run-only instrumentation premise on which full readiness is being requested.

**Required before clearance:** make renderer workload expiry independent of successful future CDP calls (a bounded local deadline and fail-closed liveness/run ownership mechanism), and stop renderer timers/listeners on recoverable observation failures where possible without killing/restarting the paid controller. Add a negative test that starts scrolling, loses observer progress/CDP, and proves scrolling stops within the declared bound; also cover run departure/transition. Rehearse the revised observer under a fresh retained binding; leave sealed execution files/approvals unchanged. No new paid collection is needed to validate this correction.

The existing `qualify(..., failure)` unit control does not cover this failure: main never passes an observer failure to it, and the test does not exercise the installed renderer timer or main catch path. A missing receipt plus non-null `observerError` is properly non-evidence, but does not bound the workload still executing.

## What is independently verified

Paths below are relative to `tmp/gate-5/source-corrections/` unless otherwise stated.

### Candidate, managed source receipt and full preparation

- Read-only SHA-256 inspection found **220/220** entries in `campaign-source-v433b/full/approval.json.bindings.files` matching the persistent `execution/` files; check/full bindings are identical. This includes sealed scripts and built output. The supplemental observer is outside that execution checkout. Execution HEAD is documentation tip `2cb4eea8033cd7b51ca159ad4eb2ccb36e2f8b82`; its reflog records candidate `557540e52c1df7efd566355fb8153ed83e9ef67b` immediately before that documentation commit.
- `campaign-source-v433b-admission/full/prepared` pins `preflight-4Tdqsj`. I independently matched approval hash `5299ba083161e347c6f9d2c459278c11b507a7525eff37c4dcdf80a72b85202f` and proof hash `01968235f87298c9814fe78207b95aad3e54f48612ae2c56dc699fb9df925895`; proof bindings match approval bindings.
- The referenced managed verdict for run `59a28a2d-84c5-4519-9e6c-023ef395e582` is serialized as `accept-check-source`, zero unresolved source issues. Its report hash independently matches `ab80c7bff450a68a68d8c393e0e483ca099c9d515d7fab6733e81cf284ec2eec`. The full approval's `checkAudit` matches that verdict; check approval, journal and committed export hashes match the managed verdict and immutable finished receipt. The campaign-local reference names the same run. This verifies evidence binding, not cryptographic reviewer authentication or a new source judgment.
- Retained full learn journal contains **94** learned payloads; replay journal contains **94** reservations. Replay export records Biologi **58/58**, Sejarah **36/36**, both complete with zero failed pages. `v433b-full-prepare.log` ends `OFFLINE full READY: 94 exact medium payloads, cap282; 0 new paid sends`. These are offline synthetic results, not fresh full source evidence.
- Full stage has approval/preflight and admission `prepared`/writer lease, but no started/reservation/finished/live artifacts in the inspected directories. Check finished receipt records **4 fresh**, **14 historical**, **18 aggregate**. Full cap remains **282**, fresh campaign cap **294**, aggregate maximum **308**; the unused check allowance is not a transferable full allowance.

### Admission and send ownership

The wrapper spawns the unchanged sealed controller with `full` and the canonical root for live/resume. It does not invoke Start, Retry, Analyze again, Continue, or inference endpoints. Its CDP network target is loopback; it reads analysis state and changes renderer scrolling/observer state only. The controller still validates current bindings and managed check receipt, anchored approval/proof, controller and writer leases, one-shot started receipt, and resume journal/witness. The unchanged meter reserves/fsyncs before transport, checks exact approved fingerprint/settings/destination and per-input/stage caps, compares the high-water witness on resume, and refuses redirects. I found no supplemental path around these controls.

### Successful-path measurement correction and negatives

`installObserver()` reads document visibility and each pane's painted-canvas intersection in one DOM evaluation. The product PDF controller mounts a canvas only after `record.task.promise` resolves (`execution/src/app/renderer/pdf/controller.ts:545–585`), so the DOM predicate is meaningful for this candidate. Scrolling counts changed browser positions via scroll events, not assignments. Same-run running reads bracket retained DOM observations; terminal transition observations are excluded rather than credited. Setup is explicitly skipped until a freshly stopped legacy sampler and both painted panes are seen. Qualification invalidates the entire retained interval on a failed retained condition, changed run, no movement, insufficient overlap or missing/non-finite frames, setting p95 null and accepted frames zero.

The test source and retained `v433b-observer-unit.log` show **10/10** tests, including running/unpainted question, scheme-only/offscreen canvas, no real motion, hidden document, changed run, inactive status, missing frames and late-invalid null-p95 controls. I did not rerun tests. These controls address the prior P1's successful-path measurement predicates; they do not cover the new failure-containment finding.

### Retained rehearsals — failures are not acceptance

- `-2/launch-JsPvVS` and `-3/launch-U1NBYg`: no attachment, no receipts, explicit observer error.
- `-4/launch-gVaiQb`: both panes' receipts unmeasured; fast-scroll/paint qualification failure, zero accepted frames and null p95.
- `-5/launch-rIEw8Q`: Biologi observed, Sejarah unmeasured, plus `Supplement CDP timeout: Runtime.evaluate`; not a clean successful rehearsal.
- Final `-6/supplemental-viewer/launch-XdnTHU`: script SHA-256 **`09996ec16ddaf18d018d9a1b7a5dcc7dfb037cc935475487f489999d527cd8f6`** matches the current observer. Controller exit 0, `observerError:null`, both receipts observed. Initial attachment errors are retained and recovered. Biologi: **4.3787 s, 14 actual position changes, 260 frame deltas, p95 16.8 ms**. Sejarah: **4.1222 s, 13 changes, 245 deltas, p95 16.7 ms**. Both retained three skipped setup observations and the same isolate `8aa66c6df0fd861c`; run IDs match external admission `.run` receipts. The sealed legacy receipts are explicitly unmeasured, zero accepted frames/null p95, not substitutes for the supplement.
- The final controller instrument routes discovery and metered completions to `127.0.0.1:37151`; log records four local commits and a loopback-only stage stop. This is useful local concurrent-analysis evidence, **not** four new upstream attempts or provider performance/causal evidence.

## Limits and next decision boundary

After the P1 correction is independently cleared, these anchors support a narrowly scoped permission to collect the unchanged full stage under existing one-shot guards, not acceptance of its outcome. Any future supplemental result must require a matching observer binding, null observer error, complete expected receipts, matching anchored run IDs/isolate and successful qualifications; **shell exit 0 alone is insufficient**, because wrapper exit code intentionally follows the controller even on observer failure.

The workload is alternating **10 px question-pane scrolling every 300 ms**, at most the declared bounded interval, with both panes visible/painted at retained observations. It is not a fast sweep, full-paper stress workload, continuous pixel-level visibility proof, or provider causal claim. Raw rAF timestamps are not retained in these receipt files, limiting independent p95 recomputation. Natural-GC/isolate evidence does not diagnose retained heap or establish bounded steady state. Full source scoring (including all 36 selected Sejarah pages and cutoff policy), heap work, final regressions/evidence audit and owner checklist remain outstanding. No Gate 5 PASS or Steps 6–7 authorization is issued.

```acceptance-report
{
  "criteriaSatisfied": [{"id":"criterion-1","status":"satisfied","evidence":"Independent scoped readiness verdict and P1 failure-containment finding, with verified sealed hashes, managed receipt, full anchors and retained rehearsal evidence."}],
  "changedFiles": ["/home/psyop/.pi/agent/sessions/--home-psyop-Projects-SPM-harness--/subagent-artifacts/outputs/2fa453e2-3a08-4edb-ad51-9727f44cb739/review/gate-5-full-readiness.md"],
  "testsAddedOrUpdated": [],
  "commandsRun": [{"command":"Read-only Python SHA-256/JSON binding inspection","result":"passed","summary":"220/220 sealed files match; check/full bindings, full approval/proof pins, managed report and three check artifact hashes match."},{"command":"Observer tests/application/full collection","result":"not-run","summary":"Reviewed test source and retained 10/10 receipt only; no launches or requests."}],
  "validationOutput": ["Full offline retained learn/replay 94/94; zero failed commits.","Final -6 loopback observer has two observed small-scroll receipts; retained failures -2 through -5 remain non-acceptance."],
  "residualRisks": ["P1: renderer interval lacks independent expiry/run guard; CDP failure can leave scrolling active beyond the declared bound.","No full provider/source, heap, owner or Gate 5 acceptance; small-scroll loopback evidence is not fullstress or provider causal evidence."],
  "diffSummary": "Managed review report only; sealed candidate and repository evidence unchanged.",
  "reviewFindings": ["blocker: scripts/gate-5-viewer-observer.mjs:44-51,189-190 - observer failure closes CDP without bounding/stopping renderer scrolling."],
  "manualNotes": "Read-only technical inspection; no 94-page source re-audit, tests, application, network, credentials/profile access or subdelegation. No staging operations performed."
}
```
