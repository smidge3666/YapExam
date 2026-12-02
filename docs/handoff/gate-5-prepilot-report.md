# Phase 3 · Gate 5 — authorized pilot blocked by recovered-run UI

**Verdict: BLOCKED before live execution. No Gate 5 acceptance.** The owner explicitly
authorized the four real physical page-2 inputs at medium/high, destination
`https://serveras.click/v1`, model `asai/gpt-6.1-sol`, eight initial requests and
**24 attempts maximum including retries** (decisions §39, spec v4.25).
That permission is recorded and is **not being requested again**. **0/24 paid attempts
used.** The full selected run is not authorized. Steps 6–7 did not start.

The strengthened offline recovery test found a user-visible failure on the frozen
product candidate: after SIGKILL/reopen, the saved run remains `running`; its only
analysis action is **Stop**, not **Continue analysis**. Clicking Stop leaves it `running`
and sends nothing. The production `analysis:start` IPC can resume correctly, but the UI
cannot reach that operation. This blocks the promised explicit recovery workflow.
The Gate 5 plan says a blocking product defect is a finding, not permission to fix it,
so **no product fix or live request was made**.

## 1. Candidate and isolation

Product under test: the `7c9f592` checkpoint (product sources identical to `924c341`),
including the blocker fixes and viewer centering/zoom. `main` remains at `83093b6`.
The disposable worktree has measurement-only scripts and authorization documentation;
no application source, resources, package dependencies, lockfile or security defaults
were changed by this continuation. App launches use the normal built main/preload/renderer,
with developer-only Node-fetch metering/IPC tracing and optional process-memory sampling
installed by a wrapper before importing the built main. Nothing is added to the shipped app.

All app profiles are private and disposable. Only **synthetic** credentials were used by
loopback tests. No owner credential file was read or copied, no plaintext key was exported,
and the owner profile was not modified. Real question/scheme pages used in offline checks
went only to a counting server on `127.0.0.1`, never the authorized remote endpoint.
Detailed evidence is gitignored at `tmp/gate-5/pilot/`.

## 2. Blocking finding: recovery is not exposed by the UI

Reproduction on Linux, using **real local Biologi PDFs**:

```sh
npm run fixtures
npm run build
node scripts/gate-5-recovery.mjs tmp/gate-5/pilot/recovery-final
```

The command correctly exits **1**, because all three cases lack direct UI Resume. Inputs
are question pages 2–4 and native scheme pages 2–3. The endpoint returns synthetic responses
for replay/resource testing; these are **not** source-faithful extraction results.

The driver binds vision requests to physical page keys through SHA-256 equality between
the renderer-submitted PNG and the endpoint-received image. Text-only requests carry the
structure payload's own slot/page. It reads committed page documents before killing,
reopens the same profile, verifies the same physical committed keys/run ID, waits a
**2,000 ms** no-send interval, and checks the next unfinished page. The between-pages case
withholds delivery of the next page's inspection request, before raster/model admission;
all preceding requests are answered and durably committed. Mid-call cases confirm the
next request was received and its response withheld.

| Case | Durable keys before/after reopen | First unfinished page | Received at kill | New calls after diagnostic IPC Resume | Total | Direct UI Resume |
|---|---|---|---:|---:|---:|---|
| Mid-vision | `q:02` | `q:03` | 2 (one held) | 4 | 6 | **Missing** |
| Between pages | `q:02` | `q:03` | 1 | 4 | 5 | **Missing** |
| Mid-native | `q:02,q:03,q:04` | `s:02` | 4 (one held) | 2 | 6 | **Missing** |

All three reopened with status `running`, a visible **Stop** action and no Continue action.
After Stop and another 2,000 ms, status/call count remained unchanged. An earlier held-call
reproduction waited **20 seconds** without the Stop workaround settling. Each final case
then invoked the existing production `analysis:start` IPC explicitly to diagnose replay:
same run, 5/5 committed, correct first unfinished physical page, no committed key resent,
exactly one interrupted request replayed in each mid-call case. **IPC recovery passing is
not a UI recovery pass.** No exactly-once provider-billing claim is made.

Evidence: `recovery-final/{mid-vision,between-pages,mid-native}/before-resume.json`,
`stop-observation.json`, `recovery.json`, renderer metadata traces and `recovery-final.log`.
Earlier harness failures are retained, including the first native-case 20 s driver wait
that expired during a slow local raster; the final 90 s admission wait does not alter the
product's 60 s model-call deadline.

**Implementation explanation, not a change:** `SessionAnalysisPanel.tsx` treats persisted
`running` as actively running and renders Stop; Continue is only rendered for `stopped`.
A recovered process has no active runner claim, so Stop does not turn that persistent run
into a resumable UI state. The correction must distinguish recovered idle work from a live
run, expose explicit continuation of the **same** run, and keep reads/opening free of sends.
Do not fix this by automatically resuming on open, changing the deadline, minting a new run,
or overwriting committed pages.

## 3. New offline coverage using the owner's real PDFs

### No-provider native import and malformed-schema UX

`node scripts/gate-5-safeguards.mjs <evidence-directory>` passed in the final
`safeguards7` run:

- Used the real GTK file chooser through `xdotool`, not a picker stub or seeded session,
  to import `2026 Selangor Biologi K2 Set 1.pdf` and `2026 Selangor Biologi K2 Skema.pdf`
  from **`paper-pdfs/`** into their explicit slots.
- With no provider, both copies matched source SHA-256s, originals were unchanged, the
  question viewer painted, and Analyze was visibly disabled with a missing Vision-model
  reason. It did not specifically say “add a provider”; no-provider and unassigned model
  were both true. **Zero model sends.**
- Invalid YAML was written locally, Start was refused, a visible toast and
  `analysis.blocked.invalid_schema` main-log entry were observed, the imported session
  remained intact, and the schema was restored. **Zero sends during the invalid-schema check.**

GTK keyboard automation and departure/estimate readiness waits needed corrections in the
measurement driver; failed attempts remain in the private logs. No app code was changed.
One early Start, before the estimate was ready, reached main with an invalid page count
and was visibly refused; the final driver waits for the ready estimate. This is a separate
preflight UX finding, not a model timeout or paid attempt, and no fix was made.

`xdotool` is a local developer instrument, not a dependency or shipped input automation.

### Actual 3,000,000 B boundary and 1024 px fallback

The real papers do not force this boundary. Two deterministic synthetic noise PDFs were
used **only for this offline safeguard**, not as real-paper acceptance evidence:

| Scenario | Initial PNG at 1600 px | Only fallback PNG at 1024 px | Observed outcome |
|---|---:|---:|---|
| Successful fallback | **3,083,512 B** | **2,668,224 B** | Question committed; one question + one scheme local send |
| Still over cap | **3,582,216 B** | **3,158,962 B** | Question failed `image_too_large`; **no question model send**, one scheme send |

The normal built renderer/broker/task path made exactly two question bitmap submissions,
not a third render or manual second request. The initial 7-bit noise candidate also stayed
over cap; that failed fixture assumption was retained, and a 6-bit fixture exercised the
successful branch. Main/endpoint counters are distinguished: a task's `modelCalls` projection
is not used as an upstream-send ledger. All selected analysis rasters were page 2; page 1
was not admitted for analysis in these checks.

## 4. Matched viewer and lifecycle controls on the real Biologi pair

`node scripts/gate-5-controls.mjs <evidence-directory>` exited **0**. Both PDFs are real;
the response content and accepted box are synthetic loopback scaffolding, **not accuracy
or real-box correctness evidence**. Selected page 2 per slot exercises vision question
and native text-only scheme routes in the same renderer.

| Viewer arm | Request payloads/schedule | Committed | Frame p95 | Frame samples |
|---|---|---:|---:|---:|
| Idle, both viewers open | Same two request digests; response delays 1500/1200 ms | 2/2 | **17.6 ms** | 336 |
| Actively scrolling, both viewers open | Same payloads and delays, same renderer | 2/2 | **22.7 ms** | 259 |

No deadline failures occurred in either arm. This is a matched local comparison at the
stated schedule, **not a near-60-second stress test or causal real-provider measurement**.
GPU enabled, unthrottled developer host, no forced viewer cleanup. Software/hardware
claims remain open. Full per-process observations are retained separately; no memory cap
or a merged “viewer + analysis baseline sum” is invented.

After three warm-up visits, **20 normal-use** open/close cycles and **20 per-cycle
GC-controlled** visits mounted committed boxes and both actual viewers. Each series was
followed by a duration-matched idle series in the same renderer. Every settled close had
**0 SQLite descriptors, workers, viewers, boxes and canvases**. Visits made no new analysis
requests. This is stronger than a single endpoint GC sample, but the control order was
workload-then-idle, not randomized.

| Series | Renderer post-GC baseline → final | Main post-GC baseline → final | Matched idle renderer change | Matched idle main change |
|---|---|---|---:|---:|
| Normal-use 20 cycles, GC only at boundaries | 4,157,028 → 4,367,312 B | 21,089,504 → 21,278,152 B | 0 B | +26,372 B |
| GC-controlled 20 cycles | 4,367,288 → 4,411,568 B | 21,121,316 → 21,198,880 B | 0 B | −544 B |

The controlled renderer series grows **44,280 B** overall while the idle endpoint is flat.
This is not enough to diagnose a leak or justify declaring heap return-to-baseline.
**Heap acceptance remains open** under decision §38; do not convert zero handles into a
heap pass. Main RSS and Electron per-process working sets were sampled every 100 ms;
working-set KiB and Node RSS bytes are not presented as interchangeable heap metrics.

## 5. Attempt meter and remaining live prerequisites

`node --test scripts/gate-5-attempt-meter.test.mjs`: **8/8** synthetic tests passed.
The developer-only meter durably reserves each attempt before transport, binds the exact
destination/model/effort/full semantic request hash, limits each approved input to three
attempts and the aggregate to 24, persists reservations across restart, refuses concurrent
writers and the first unbudgeted send, refuses alternate destination/payload/settings,
counts HTTP failures/aborts/transport errors, and disables redirects. Its ledger contains
hashes, labels, counts and timings, not request bodies, headers, responses or keys.

This is component enforcement evidence, **not final live-egress certification**. The exact
real-pilot wire fingerprints, distinct medium/high mapping, prompt/schema hashes, credential
setup, source-ledger freeze and integrated meter preflight are still not complete. The
blocking recovery finding stopped progress before those steps. No pilot provider call,
`/models` request or credential bootstrap was made to the remote destination.

The approved pilot remains physical page 2 of the four named `paper-pdfs/` files, at
medium and high, at most 24 attempts total. No full-paper score/timeout/recall table can be
reported. The 36-page Sejarah threshold remains **not measured**, and the full run still
requires approval after reviewing pilot evidence.

## 6. Audit, regression validation and disposition

The fresh independent [pre-pilot audit](audit-gate-5-prepilot.md) confirms the three-case
UI blocker, physical-page replay evidence and bounded safeguard/control claims. Its verdict
is **BLOCK progression to the pilot**, not Gate 5 acceptance. It also flags the premature
Start and stale authorization wording; the active spec/plan wording is corrected before
publication. The audit did not run tests or independently verify Git trees/owner-profile
history. Parent-captured Git/source/hash receipts are available privately; do not present
them as independent certification. This remains a blocked checkpoint, not the final audit
of real-paper extraction evidence.

Fresh regression validation in the isolated checkout:

| Command | Result |
|---|---|
| `npm test` | **690/690**, 51 files, exit 0 |
| `npm run typecheck` | PASS, exit 0 |
| `npm run build` | PASS, exit 0 |
| `node scripts/smoke.mjs` | **22/22**, exit 0 |
| `npm run test:phase2` | **18/18**, exit 0 |
| `node scripts/gate-4-app.mjs` | **40/40**, exit 0 |
| `node --test scripts/gate-5-attempt-meter.test.mjs` | **8/8**, exit 0 |
| All new `gate-5-*.mjs` syntax checks | PASS |
| Final safeguards / controls commands | Both exit 0, scope and limitations above |
| Final three-case recovery command | **exit 1**, all three UI recovery cases fail; IPC-only replay passes |

Every original PDF and the owner's pre-existing lockfile hash matched the pre-run record.
No dependency, product-source or security-setting changes were made. Disposable app
profiles/processes are gone; the detached worktree is removed at checkpoint publication.
Reproducible generators/scripts and redacted evidence remain; source papers and raw/private
artifacts are never committed.

**Recommended next owner action:** authorize the narrow recovered-run UI correction, with
spec/contract reconciliation first if needed, then rerun this three-case UI recovery test
without the diagnostic IPC bypass. Preserve the existing pilot authorization and 24-attempt
ceiling; do not treat a blocker correction as approval for full-paper spend. The small
controlled heap growth and premature-Start finding must also remain visible.
