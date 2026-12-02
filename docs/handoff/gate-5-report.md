# Phase 3 · Gate 5 — current candidate measurement checkpoint

**Verdict: INCOMPLETE. Not a Gate 5 pass or closure.** The owner accepted all four
interview recommendations and requested continuation/completion. Those decisions are
recorded in master spec **v4.24**, contract §7.1 and decisions §38. The current candidate
passes the offline regression checkpoint, including the previously untested viewer polish.
Real-paper accuracy, live suitability and the remaining controls are not measured here.
**Zero live/upstream/paid app-model requests. Steps 6–7 did not start.**

## 1. Candidate, isolation and authority

- `main` baseline: **`83093b6e0eda3ae98643915073d84773777863b8`**; Gate 4 implementation
  `4c79222` was already owner-approved.
- Frozen candidate: **`924c34187a03fc3ffe804c0e6d1d5220e5d18174`**, a detached snapshot
  including the existing blocker fixes and v4.23 viewer centering/zoom, plus v4.24
  measurement decisions. Its tree and commands are recorded in the private evidence.
- Snapshot creation used an alternate Git index. The owner's working tree and actual
  index were not reset or staged; the pre-existing `package-lock.json` changes were
  excluded. The owner's lockfile SHA-256 still matches the pre-run value.
- All product tests ran in a clean detached worktree with a private copy of installed
  dependencies, locally generated fixtures, and local copies of the four supplied PDFs.
  Clean build outputs and staged PDF.js assets were absent initially. No dependency was
  installed or upgraded. No product code was changed by this checkpoint.
- The new measurement-only instrument `scripts/gate-5-deadline.mjs` was copied into
  that worktree after freezing the product candidate. It compiles and calls the same
  caller/config modules with the existing development bundler, creates a synthetic
  loopback endpoint and removes its temporary entry. It is not a change to the app's
  timers, retries, model settings or production output.
- Host: Linux; Node **22.23.4**, npm **10.9.9**, pinned Electron **45.3.2**. These are
  developer-host results, not Windows or owner-hardware results.

## 2. Commands and fresh regression results

Every command below exited **0**, with bounded execution. Full command timestamps,
stdout/stderr and asset counts are private and gitignored under `tmp/gate-5/acceptance/`.

| Command | Observed result |
|---|---|
| `npm run fixtures` | Generated the local 40-page fixtures |
| `npm test` | **690/690** tests across **51/51** files; 18.77 s reported by Vitest |
| `npm run typecheck` | Both TypeScript projects passed |
| First `npm run build` | Passed with no pre-existing outputs/assets; output contains **169 cMap files, 16 standard-font files and 15 WASM-directory files** |
| `node scripts/smoke.mjs` | **22/22**, clean command exit |
| `npm run test:phase2` | **18/18**, real worker, local assets, WASM compilation and Range response checked |
| `node scripts/gate-4-app.mjs` | **40/40**, including confirmation/[Not now], no sends, status accessibility, estimate and overlay-layer lifecycle |
| `node scripts/gate-3b-i-kill-driver.mjs --offline-lifecycle` | UI Stop/Continue, non-SPM/re-tag, 20 analysed-session cycles, stale state/removal/deletion, Close/switch/Settings checks passed |
| `node scripts/gate-5-remove-order.mjs question` | Passed on Linux |
| `node scripts/gate-5-remove-order.mjs scheme` | Passed on Linux |
| `node scripts/gate-3b-i-kill-driver.mjs mid-call --pages 1-5 --check-units` | **10/10** final pages, same run ID, zero committed resend |
| `node scripts/gate-3b-i-kill-driver.mjs between-pages --pages 1-5 --check-units` | **10/10** final pages, same run ID, zero committed resend |
| `node --check scripts/gate-5-deadline.mjs` | Syntax passed |
| `node scripts/gate-5-deadline.mjs` | Real-clock warning and abort passed on both caller routes; details below |

The first clean build and Phase 2 asset fetches are both evidence; a successful build exit
alone would not establish that PDF.js assets shipped. Historical gate counts were not
substituted for these runs.

## 3. Local durability and ordinary Stop

The two crash experiments used ten distinct synthetic vision-page inputs across both
slots, not the real provider, a digital-route crash, or billing observations.

| Kill mode | Received at kill | Durably committed at kill | Confirmed held request | New calls after explicit Resume | Total sends | Final |
|---|---:|---:|---|---:|---:|---|
| Mid-call | 3 | 2 | Yes, exactly one | 8 | 11 | 10/10, no failed pages |
| Between pages | 3 | 3 | No held request | 7 | 10 | 10/10, no failed pages |

Both reopen/resume pairs retained the same run ID and reported **no already-committed
request digest resent**. The mid-call request was received while its response was
withheld. The between-pages driver checks its durable boundary and unfinished work;
its absence of a held request is not an exhaustive audit of all transport crash windows.
Recovery is driven through preload IPC, not a manual Resume-button click. The audit
found the driver does not emit committed slot/page keys or assert the first unfinished
physical page; request digests are not mapped back to physical pages. It also lacks a
dedicated quiescent no-send-before-Resume assertion, and its mid-call allowance is broader
than the observed passing result. These are remaining proof gaps, not observed resends.
Do not describe these runs as exhaustive correct-page recovery or exactly-once billing.

The independent UI Stop/Continue test selected **q:02, q:03, s:02**: Stop while the first
reply was held, release that reply, observe one commit and no next send, then press
Continue. The same run finished with **1 + 2 distinct sends** for the three selected pages.
Close during a held request separately waited for that page to commit, saved a stopped
run with one completed page and admitted no next page.

## 4. Lifecycle, removal and local UI evidence

### Analysed session: 20 ordinary Close cycles

All **20/20** cycles actually mounted committed boxes and both viewers. Every settled
Close sample had **0 matching SQLite file descriptors, 0 PDF.js worker targets, 0 viewers
and 0 boxes**. Every opened sample had two viewers, two boxes and three matching SQLite
file descriptors. Switching sessions and leaving for Settings also released the old
session's descriptors and reopened committed boxes without sending work.

Renderer heap observations, in bytes:

| Observation | Used JS heap |
|---|---:|
| Baseline after forced GC | 3,804,104 |
| Normal-use closed samples, minimum / maximum across 20 cycles | 4,548,620 / 7,481,512 |
| Cycle 20 closed sample, no forced GC at that boundary | 6,344,296 |
| Final after forced GC | 4,073,952 |

Final versus initial post-GC difference: **269,848 B**. This is a measured difference,
not a leak diagnosis, memory bound or acceptance result. **The matched idle heap control,
per-cycle forced-GC series and main/renderer RSS/main-heap matrix are not present.** The
new decision §38 therefore leaves heap acceptance **open**, despite passing handle counts.

### Slot Remove order

| Slot | Session copy present while renderer paused after click | Same pre-click worker targets still present | Copy removed after resume | Other slot and original source |
|---|---|---:|---|---|
| Question | Yes; observed at 1,023 ms | 2/2 | Yes | SHA-256 unchanged |
| Scheme | Yes; observed at 1,012 ms | 3/3 | Yes | SHA-256 unchanged |

The pause is an ordering negative control, **not an unlink-latency measurement**. Both
probes saw the painted canvas while paused and its removal afterward. No `EBUSY` occurred
on this Linux host; that does not prove Windows locking behavior or independently trace
every final worker/document destruction acknowledgment.

The analysed lifecycle also verified stale status after scheme removal, red accessible
explorer status, hidden overlay, retained committed evidence and analysed-session deletion
with no retained SQLite descriptors. It did not independently trace the complete
whole-session deletion teardown-before-unlink ordering.

### Other local coverage

- Fresh no-provider subject create/rename/delete, a **seeded** PDF viewer and Start refusal
  passed with zero model sends. This does **not** exercise native file-picker import UI
  or prove every visible blocked-reason state.
- `Part I`, `Part II` and absent-heading pages produced `first`, `second` and
  `unspecified`; a schema write re-tagged stored output without any new call. The schema
  write used preload IPC, not the inline editor. Dedicated malformed-YAML UI notification
  and log evidence is still missing from this checkpoint.
- The selected synthetic ranges excluded q:01 and s:01 from committed reads. This is not
  a renderer-side trace proving every excluded page, specifically the real K1 grid, was
  never rasterised.
- Gate 4's built-app `[Not now]` checks observed zero calls after two dismissals and
  left Analyze available. No request was made by estimates or unit/status reads.
- Existing unit tests cover image-cap/fallback behavior, but this checkpoint did not add
  a built-app run forcing the actual **3,000,000 B** boundary and successful/failed
  single **1024 px** fallback. Do not promote the unit coverage to that stronger claim.

## 5. Shipped deadline, measured on a real clock

The developer instrument calls `createPageModelCaller` with the **unaltered** values from
`ANALYSIS_CONFIG`, waits on a loopback endpoint that never answers, and counts the actual
received requests. Both routes run concurrently; these are timer observations, not a
throughput/renderer-contention comparison. Inputs and credentials are synthetic.

| Route | Warning elapsed | Call elapsed at settlement | Result | Received requests |
|---|---:|---:|---|---:|
| Vision caller with synthetic image | **40,002 ms** | **60,015 ms** | `timedOut: true`, `stopReason: aborted` | 1 |
| Text-only structure caller | **40,000 ms** | **60,015 ms** | `timedOut: true`, `stopReason: aborted` | 1 |

Each warning fired exactly once **before settlement**. No hidden transport retry was
observed in either call. A second run of the final instrument recorded vision warning
**40,003 ms** / settlement **60,020 ms** and structure warning **40,001 ms** / settlement
**60,022 ms**, again one received request per route (`deadline-final.log`). After the audit,
the instrument's literal `upstreamRequests: 0` output was removed in favor of the observed
loopback receipt counts: the earlier label was not an egress monitor or budget proof. The instrument checks the source config is 40,000/60,000 ms;
its scheduling-tolerance assertions do not change those values. This proves the
**caller seam**, not a built-app toast/log interaction, paid-attempt ceiling, complete
page-task retry schedule, or suitability of the cutoff for the live provider.

## 6. Real-paper and authorization boundary

No whole-paper detected-sub-part table or accuracy count can be supplied truthfully:
**0/94 selected real pages have been analysed for Gate 5**, and the independent source
ledgers have not been frozen. Counts found versus expected, marks/tags/boxes, comparable
section totals, scheme-body bold/underline recall and real-provider timeout share are
**NOT MEASURED**, not zero errors or a pass.

The proposed dataset remains the plan's 94 selected pages (65 vision, 29 native structure):
Biologi question 1–29 and scheme 1–29; Sejarah question 1–12 and scheme **2–25 only**.
All four original source hashes matched before and after this checkpoint.

A read-only check of **non-secret configuration metadata only** found the saved global
Vision selection was provider `asai`, destination `https://serveras.click/v1`, model
`asai/gpt-6.1-sol`, preset **high**, temperature/max-output-token overrides **null**.
The provider map is empty and discovered model thinking-map metadata is null. This is
**not** an approval, a confirmed effective subject route, or verified wire-level mapping.
No credential files were read/exported and the owner's profile was not modified.

Still required before any live request:

1. Explicit authorization for the exact destination/model, files/ranges, medium/high
   comparison and maximum attempts including retries. The plan proposes four physical
   page-2 pilot inputs at both levels: **8 initial attempts, 24 maximum**, not approved
   by the four interview answers. No model/effort is assumed from Gate 1 or saved settings.
2. A safe credential setup through the app's normal main-owned mechanism in the
   disposable measurement profile; no credentials in chat, renderer, scripts or logs.
3. Remaining offline controls, source-ledger freeze, verified effective route/settings/
   prompt/schema hashes and an enforced send-boundary attempt meter. **No such meter is
   certified by these results.** No live request may start without it.
4. Review the pilot before authorizing the full selected run (proposed **94 initial /
   282 maximum**). Production effort is still to be chosen. No manual Retry, new dataset,
   Analyze again or live kill is included in those proposed ceilings.

The agreed full-run criterion is at most **1/36 Sejarah K2 pages** with any 60 s cutoff,
including successful retries, and all 36 successful. Neither the local timer proof nor
the pilot can establish that rate. Matched loopback idle-versus-scrolling control is
accepted for viewer interference, but **has not been run**; live causal attribution
remains explicitly unverified.

## 7. Evidence audit and acceptance matrix

The fresh read-only independent [offline audit](audit-gate-5-offline.md) is complete.
The reviewer made no provider requests, profile/credential reads, repository writes or
resource measurements. Its disposition is **OK with notes only for an explicitly blocked
partial-evidence checkpoint**, not a product merge recommendation or Gate 5 acceptance.
It confirms the captured regression/count/timer observations and identifies the open
budget, heap/control, crash-attribution, import/schema UX, full-cap fallback, full removal
trace, source-ledger and viewer-control gaps reflected here. The reviewer had no Git-shell
tool; candidate/history identity was checked against captured receipts, not independently
against Git objects. After-run source/lock hashes and Git receipts were captured separately.
This is not the required final audit of real-paper evidence, which does not yet exist.

| Criterion | Status |
|---|---|
| Current candidate regression commands and first clean assets | PASS on Linux |
| Local synthetic SIGKILL runs and UI Stop/Continue | Recorded checks PASS; stronger crash-boundary/page-attribution requirement remains INCOMPLETE |
| Both slot removal negative controls; stale/hidden/red behavior | PASS in the exercised Linux cases |
| 20-cycle settled SQLite/worker/viewer/box counts | PASS |
| Heap/control and complete process memory matrix | OPEN — missing control/matrix |
| Full no-provider import and malformed-schema UI coverage | INCOMPLETE |
| Full-cap image/fallback and excluded-page raster trace | INCOMPLETE |
| Send-boundary budget enforcement and exact live authorization | MISSING — live execution prohibited |
| Real-paper tables/anchors/totals, live timeout suitability | NOT MEASURED |
| Matched viewer interference control and live combined-workload results | NOT MEASURED |
| Independent partial offline audit | COMPLETE; checkpoint-only disposition, limitations above |
| Independent final evidence audit and owner verdict | PENDING |
| Windows, modest owner hardware, packaging | NOT TESTED |

## 8. Owner checklist and next decision

When the remaining work is authorized and measured:

- Inspect every sub-part table for both pairs, with representative accepted overlay boxes
  checked against question text/own diagrams and answer-line/shared-stimulus exclusions.
- Verify Sejarah scheme page 1 is excluded and section totals use comparable choice rules.
- Verify Stop/Resume preserves saved work; inspect both local crash ledgers.
- Remove a disposable session copy, confirm stale/red/hidden state and original integrity.
- Review timeout counts under the agreed denominator, loopback viewer comparison and the
  idle-versus-lifecycle heap series; do not infer passes from terminal `complete` alone.
- Optional separate checks: Windows locking and actual modest hardware.

**Next owner decision:** authorize or reject the named pilot destination/model/settings/
attempt cap, without supplying a key in chat. Until that is recorded and the offline
prerequisites are satisfied, Gate 5 cannot be finished honestly. Keep this checkpoint
incomplete rather than using the earlier blocker-fix results or local fixtures as real
paper acceptance.
