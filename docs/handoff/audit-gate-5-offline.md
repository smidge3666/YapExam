## Review

**Scope:** Independent read-only audit of the supplied **partial offline evidence**, not a product implementation review or final Gate 5 verdict. No tests, provider requests, credential/profile access, edits or resource measurements performed.

Read the startup documents, master spec **v4.24**, decisions §§34–38, Gate 5 plan and three checkpoint/blocker reports. No `git log` tool or supplied log artifact was available; commit-history verification is therefore excluded. `watchdog_diff` cannot verify a committed snapshot.

### Correct — supported current claims

- **Candidate identity is recorded.** `tmp/gate-5/acceptance/candidate.txt:1–3` identifies baseline `83093b6…`, candidate **`924c34187a03fc3ffe804c0e6d1d5220e5d18174`** and tree `65c8540…`. Unit/build/Gate 4 logs identify `/tmp/spm-g5-acceptance.5okn8z` as the execution checkout. This is stronger than reusing pre-polish results, though not an independent Git verification.
- **Regression commands passed according to the captured logs:** unit **690/690**, typecheck, build, smoke **22/22**, Phase 2 **18/18**, Gate 4 **40/40**; command exits are recorded in `commands.txt:1–24`. See `unit.log:45–48` and the other logs’ final summaries. `assets.txt:1–3` records nonempty asset directories; `phase2.log:7–9` additionally verifies local cMap/font/WASM loading and compilation.
- **Synthetic built-app lifecycle coverage is substantive.** `lifecycle.log:1–8` supports seeded no-provider viewing/Start refusal, UI Stop/Continue with three distinct sends in one run, custom sections and local re-tagging, switching/Settings departure, scheme-removal staleness and analysed-session deletion. Its 20-cycle series records **zero matching SQLite descriptors, workers, viewers and boxes after each settled Close**, with two viewers and committed boxes mounted during use.
- **Observed crash runs completed without detected answered-request digest resends.** `kill-mid.log:3–20`: 2 commits, 3 requests at kill, 8 new/11 total, same run, 10/10 complete. `kill-between.log:3–20`: 3 commits/requests, 7 new/10 total, same run, 10/10 complete. These are synthetic loopback vision workloads, not provider billing evidence.
- **Shipped caller deadline proof is supported.** `deadline.log:1` reports both vision and text-only callers warning at approximately **40,000 ms** and timing out at **60,015 ms**, one received request per route. `scripts/gate-5-deadline.mjs:17–19,49–76` imports the production configuration/caller and asserts these results. It does not substitute shortened timers.

### Findings — evidence gaps and overclaim risks

**P1 — An enforceable live-attempt budget remains unproved; do not begin live execution.**  
Gate 5 plan §1 requires consumption before every actual upstream inference attempt, refusal of the first unbudgeted request, and destination/settings binding. The current scripts provide counting loopback endpoints, not that enforcement proof. `scripts/gate-5-deadline.mjs:79` prints `upstreamRequests: 0` as a literal; it is not an egress monitor or budget assertion. Production `page-model-caller.ts:246–260` disables transport retries and refuses redirects, but that is not a paid-attempt ceiling.

**Smallest disposition:** retain the live authorization block. Before any live run, supply the approved destination/model/settings/cap and offline evidence that the measurement gateway/meter enforces them, including automatic retries and errors. No product budget feature is implied.

**P2 — Heap acceptance is open despite the passing resource-count series.**  
The lifecycle instrument captures only renderer `Runtime.getHeapUsage`, workers, matching SQLite descriptors and viewer/box DOM counts (`scripts/gate-3b-i-kill-driver.mjs:350–363`). It forces GC at the two endpoints, not throughout a separate controlled series (`:439–459`). There is **no matched idle control, main heap/RSS series, renderer RSS series, or separate per-cycle forced-GC series** in the supplied artifacts. The renderer endpoints are **3,804,104 B → 4,073,952 B**; these neither prove a leak nor establish return to baseline.

**Smallest disposition:** claim passing measured resource counts only. Mark the decision §38 heap criterion **unmeasured/open**, pending the matched series.

**P2 — Crash page attribution and the exact between-pages boundary are not fully proven.**  
The endpoint retains truncated image-plus-prompt digests, not a mapping to physical slot/page/route (`scripts/gate-3b-i-kill-driver.mjs:96–131`). Durable evidence is counted, not emitted as committed page keys (`:525–532`). There is no assertion identifying the **first unfinished physical page**. The between-pages “in-flight” check merely counts deliberately `held` entries (`:561–565`); immediate responses can be in transit without that label. Reopen call accounting starts after launch (`:580–582`), without a dedicated quiescent no-send-before-Resume assertion. The retry-budget assertion also permits an extra new call in mid-call mode (`:687–691`), broader than the observed successful result.

**Smallest disposition:** report the actual counts and digest-based no-resend observation, not exhaustive correct-page/boundary proof. A stronger driver should retain redacted slot/page mappings, committed keys, real request lifecycle state and an explicit pre-Resume assertion.

**P2 — No-provider coverage does not exercise actual PDF import or its complete visible blocked state.**  
The lifecycle script creates/renames/deletes subjects through preload calls, opens a **filesystem-seeded** session and invokes Start directly (`scripts/gate-3b-i-kill-driver.mjs:364–381`). Smoke rejects unknown PDF selections (`smoke.log:22`); it does not import a valid pair through the picker/UI.

**Smallest disposition:** say “no-provider subject CRUD, seeded PDF viewing and Start refusal,” not “no-provider import workflow passed.” Actual import, visible disabled-Analyze reason and malformed-YAML notification-plus-log workflow remain dedicated coverage gaps.

**P2 — Full-cap image fallback is not established by the passing unit total.**  
Broker fallback tests use **100-byte** limits (`src/app/main/analysis/bitmap-broker.test.ts:64–125`). Bridge tests inject fake rasters and fake submission responses, including 50/8-byte payloads (`src/app/renderer/analysis-bridge.test.ts:159–212`). They meaningfully test sequence handling, but do not demonstrate an actual raster exceeding **3,000,000 B**, successful real 1024 px fallback, and terminal still-over-cap behavior through the built path with verified model-call counts.

**Smallest disposition:** credit component fallback regressions; leave the plan’s full-cap end-to-end proof open. Do not infer any provider image limit.

**P2 — Removal evidence supports a negative control, not a complete teardown-before-unlink trace.**  
Both removal logs show the copy remained during the approximately one-second renderer pause, then disappeared after resume, with fixture source and other-slot hashes unchanged. The instrument checks worker identities **during the pause**, but does not timestamp document/worker destruction completion relative to unlink (`scripts/gate-5-remove-order.mjs:143–171`). Analysed stale/red-action/hidden-overlay checks cover **scheme removal**, not both slots (`scripts/gate-3b-i-kill-driver.mjs:465–484`).

**Smallest disposition:** report exactly that observed ordering control and successful Linux removal. Do not equate it with independently traced complete teardown ordering or Windows locking proof.

**P2 — Required ground truth and matched viewer evidence are absent from this checkpoint.**  
The supplied acceptance directory contains no frozen per-slot source ledgers or scored real-paper tables. `originals-before.sha256:1–4` records input hashes, not independent ground truth or an after-run integrity comparison. No matched same-payload/same-timing viewer-idle versus scrolling artifact is supplied. Gate 4’s **40/40** regression is not that comparison and does not measure combined-workload frame p95, RSS or added deadline aborts.

**Smallest disposition:** keep whole-paper extraction, anchors, boxes/tags/marks, live timeout suitability and matched viewer-interference acceptance **unmeasured**. The accepted **≤1/36 pages with any cutoff, all successful** criterion cannot be evaluated from synthetic deadline checks. Windows and owner/modest hardware remain untested.

### What a truthful blocked report may claim

> The frozen candidate’s captured regression commands passed. Synthetic loopback tests exercised Stop/Resume, custom section tagging/re-tagging, session departure, scheme staleness/deletion and 20 settled Close cycles with zero measured retained SQLite descriptors, workers, viewers or boxes. Both recorded crash runs resumed the same run, completed 10 selected synthetic pages and detected no resend of previously answered request digests. The production caller seam issued its warning around 40 seconds and aborted around 60 seconds on both call routes. Both slot-removal pause controls passed on Linux, preserving the synthetic source and other slot.
>
> **Gate 5 remains BLOCKED/INCOMPLETE, not PASS.** No live/paid requests were authorized or made, as reported and consistent with the inspected loopback instruments. Heap acceptance, actual no-provider import UI, malformed-schema UX, full-cap raster fallback, source ledgers/scoring, matched viewer control, enforceable live-attempt budget and stronger crash attribution remain incomplete. Windows, single-document 30+ page stress and owner hardware are unverified.

- **Fixed:** None; read-only audit.
- **Merge verdict:** **OK with notes for an explicitly blocked partial-evidence checkpoint only.** No product merge recommendation or whole-Gate acceptance verdict is issued. No draft final report was supplied for wording review. Material evidence limits were communicated to the parent.