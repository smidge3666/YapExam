# Gate 5 — supplemental viewer failure containment and extended heap checkpoint

**Gate 5 incomplete.** Corrected four-input check remains source-accepted; sealed 94-page full preflight remains ready. No full paid stage launched at this checkpoint; **4/294 fresh, 18 actual aggregate** unchanged. This is an additive correction to the [source-acceptance checkpoint](gate-5-v433b-source-acceptance-report.md), not a rewrite of its rehearsals or review history.

## Independent finding and correction

Managed review `2fa453e2-3a08-4edb-ad51-9727f44cb739` ([report](review-gate-5-full-readiness.md)) independently verifies **220/220 sealed files**, identical check/full bindings, the managed source receipt and full offline **94/94** learn/replay. It accepts the additive supplemental measurement approach and successful-path painted-pane/movement qualification, but **blocks full collection through that wrapper**: CDP failure could leave its renderer scroll interval running beyond the external 60-second limit.

The correction adds independent renderer-local containment:

- A local **60 s deadline** stops scroll/RAF/watchdog/listeners without another CDP call.
- A **1.5 s heartbeat lease**, checked every 100 ms, expires on lost observer progress even if the controller continues.
- Every 300 ms scroll tick first reads the existing same-run `analysis:state` and stops on departure, completion, replacement, failed read, hidden document, disconnected pane, expired lease or deadline. It rechecks liveness after the asynchronous read, before movement; a hung read cannot defeat the independent watchdog/deadline.
- The external catch also attempts cleanup without killing or restarting the paid controller. Failed observation still invalidates the supplemental evidence; controller exit 0 is not a metric pass.
- Raw RAF timestamps are retained for independent recomputation of frame quantiles.

No sealed campaign tool, candidate build, selected page, prompt, credential path, send ledger, cap, admission or source truth changed. The supplemental script remains outside the sealed execution checkout. Its workload is still only alternating 10 px movement, not full-paper stress or provider-causal attribution.

## Validation

Node observer suite **15/15**, including renderer-local lost-observer expiry, continuing-heartbeat 60 s cutoff, run completion/replacement and pane departure, plus previous geometry/movement/qualification negatives. Removing the heartbeat-expiry predicate in a private negative copy yields **14 pass / 1 fail**, specifically lost observer progress; the failure is retained (`v433b-observer-negative.log`). Final suite receipt: `v433b-observer-unit-round2.log`.

Fresh root `campaign-source-v433b-rehearsal-7` learned/replayed four inputs offline, then completed its loopback-only collection **4/4**, controller exit 0, `observerError:null`, both supplemental receipts observed and same renderer isolate. Fresh script binding and raw frame samples are retained under `supplemental-viewer/launch-b8nxaw`.

| Pair | Qualified active interval | Actual movements | Frames / p95 |
| --- | ---: | ---: | ---: |
| Biologi | 3.6254 s | 9 | 216 / 16.8 ms |
| Sejarah | 3.5652 s | 11 | 213 / 16.7 ms |

This is local concurrent-analysis evidence, not upstream requests or full live evidence. Prior failures/rehearsals remain preserved. Follow-up independent readiness review is required; do not assume closure of its P1 merely from these tests.

## Extended heap series — still not acceptance

A private diagnostic checkout `heap-plateau-execution` copies the unchanged built app and original measurement instrumentation, with only the lifecycle driver's block order extended from two to **eight work blocks of 20 cycles**, between matched 20-cycle idle blocks. No allocation sampling, snapshots, app fix, new dependency, external endpoint, owner profile or sealed binding change. Same renderer isolate, same six warmups and settled-GC sampling. All closed resource counts drain, only the initial two local analysis sends occur, and analysed-session Delete passes with originals and sentinel session unchanged. Command exit **0**; `v433b-heap-plateau/{lifecycle.json,memory.jsonl}` and `.log` retained.

| Block | Renderer settled delta B | Main settled delta B |
| --- | ---: | ---: |
| Idle before | −20 | −246,540 |
| Work 1 | +169,392 | +280,876 |
| Work 2 | +67,616 | +61,168 |
| Work 3 | +86,776 | +69,108 |
| Work 4 | +26,616 | +54,976 |
| Work 5 | +13,628 | +52,960 |
| Work 6 | +42,188 | +30,976 |
| Work 7 | +106,868 | +38,124 |
| Work 8 | +9,128 | +26,644 |
| Idle after | 0 | 0 |

Growth diminishes in the last main blocks but remains work-linked and positive. Renderer is non-monotonic. **No bounded plateau, retaining-path explanation, heap PASS or leak diagnosis established.** More cycles alone are not a substitute for explaining retention. Full collection/source scoring, heap resolution, final validation/audit and owner verdict remain outstanding; no Steps 6–7.
