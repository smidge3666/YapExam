# Gate 5 — recovered-run correction and offline pilot preflight

**Correction: PASS in the measured Linux cases; independently reviewed. Gate 5 remains
incomplete.** Owner §40 authorized the narrow recovery correction; spec **v4.26** and
contract §10.1 were updated before implementation. Existing §39 pilot permission remains
valid: four named real physical page-2 inputs at medium/high, **24 attempts maximum**.
At this checkpoint **0/24 remote attempts used**; full run and Steps 6–7 are unapproved.

## Product change

- Main's `analysis:state` presents raw `running`/`stopping` with a run ID, no current
  runner claim and no work admission as `stopped`. Existing localized Continue is then
  usable. Staleness still wins. No new status, IPC field/channel, model default, prompt,
  dependency or automatic resume was added.
- Reads preserve raw manifest/status, run ID, selected fingerprints, counters and committed
  page evidence. Explicit Continue uses normal preflight; matching raw `stopping` now also
  reuses the existing run instead of accidentally minting a new one.
- The first independent review found a completion/read race in the initial projection:
  old raw `running` plus a newly released claim could expose Continue for terminal work.
  Runner and admission revisions now cover every entry/release. A state read whose
  revisions changed re-reads before projecting. The stable check and return have no await
  between them. This also catches a complete idle→active→idle cycle during a read.
- Premature Start and the open controlled-heap observation were **not** fixed or waived.

Product files changed relative to `5f00ab3`: `analysis/session-analysis.ts`,
`analysis/analysis-runner.ts`, `analysis/analysis-ipc.ts`; regression coverage is in
`analysis/gate-4-integration.test.ts`. The user's pre-existing source and lockfile changes
were not reset or absorbed into the disposable candidate's lockfile.

## Tests, negative controls and failures retained

| Evidence | Result |
|---|---|
| Final `npm test` | **696/696**, 51 files, exit 0 |
| Final `npm run typecheck` | PASS, exit 0 |
| Final `npm run build` | PASS, exit 0 |
| `node scripts/smoke.mjs` | **22/22**, exit 0 |
| `npm run test:phase2` | **18/18**, exit 0 |
| `node scripts/gate-4-app.mjs` | **40/40**, exit 0 |
| Meter component tests | **8/8**, exit 0 |
| Focused integration file | **16/16**, including six new cases |
| Old projection negative control | Both recovered-running/stopping assertions fail |
| Pre-generation-guard negative control | **2 assertion failures / 14 passes**: false stopped, stale counters and old run ID |

The six cases cover recovered running/stopping, unchanged durable evidence/counters and
zero read-triggered sends, staleness precedence, same-run raw stopping reuse, a held live
claim, completion during a read, and a complete admission/execution cycle during a read.
Both race cases settle a real Durable task via injected native-extraction failure, not
model/provider calls. Initial test-fixture deadlocks and a test-only invalid `pageKey`
type access were corrected; those failed logs remain and are not counted as negative-control
proof. The final race negative control fails by **assertion**, not timeout.

A post-interruption GPU test stalled before supplying q:02's raster and timed out at the
driver's 90 s wait, with **no endpoint request**. Its cause was not established. The
single-case GPU retry passed, then the **final all-case matrix on the generation-guard
build passed**. No timeout setting or security default was changed to obtain that result.

## Real-PDF UI recovery, no diagnostic bypass

Command: `node scripts/gate-5-recovery.mjs <private-evidence-directory>`, using real Biologi
question pages 2–4 and native scheme pages 2–3, with synthetic counting-loopback replies.
The driver requires the enabled **Continue analysis** control; it has no Stop workaround
or direct Start-IPC recovery fallback. It verifies no new-analysis dialog, same run ID,
unchanged durable physical page keys and a 2,000 ms no-send interval on reopen.

| SIGKILL boundary | Durable keys preserved | First unfinished | Calls before / after / total | Final |
|---|---|---|---:|---|
| Mid-vision | q:02 | q:03 | **2 / 4 / 6** | 5/5, same run |
| Before next page inspection | q:02 | q:03 | **1 / 4 / 5** | 5/5, same run |
| Mid-native call | q:02,q:03,q:04 | s:02 | **4 / 2 / 6** | 5/5, same run |

No committed physical key was resent. Exactly the interrupted request was replayed in
each mid-call case. Vision image hashes bind received inputs to actual renderer page
submissions; native payloads identify their slot/page. The between-pages barrier lands
before the next inspection/raster/model send. This is replay/UI evidence, **not real-model
accuracy or exactly-once billing evidence**. Windows remains untested.

## Independent review

The original correction reviewer failed at the subscription usage limit without a verdict.
Runtime cleanup removed that retained run/worktree; attempted resume returned `Async run
not found`. A fresh read-only retry found the completion/read P1. Its [first record](review-gate-5-recovery.md)
is preserved. [Round 2](review-gate-5-recovery-round2.md) closes the P1, finds no residual
issue in this narrow correction, and gives **OK with notes**. It did not run tests or
certify the final build/owner-tree history independently; final matrix/regression results
above are parent-produced evidence after that review. No audit provider calls occurred.

## Offline pilot preparation — not paid execution

Before any live output, four independent local visual page-2 source ledgers were frozen,
including partial-parent context, genuine Sejarah question/scheme wording disagreement,
printed allocation/criterion/maximum distinctions, body bold anchors, no exercised body
underlines, boxes/own figures/answer-area exclusions and non-comparable partial totals.
Private PNGs/ledger are under `tmp/gate-5/recovery-fix/pilot-preflight/gold/`, not Git.

`node scripts/gate-5-pilot.mjs prepare <private-preflight-directory>` exited **0**:

- The normal production Start flow generated **eight unique approved wire fingerprints**:
  four real physical page-2 inputs, once at medium and high. Main recorded actual distinct
  wire efforts matching subject overrides (global was high), no temperature override,
  and the shipped effective 8192-token wire limit without a user output override.
- Biologi scheme uses text-only native structure; all other inputs use vision. All
  analysis/estimate requests stayed on physical page 2. Vision payloads matched actual
  1600 px renderer submission hashes and stayed below 3,000,000 B.
- Requests were redirected **only to loopback**, with synthetic credentials. No owner
  credential file was staged/read and no real discovery or inference request was sent.
- A second integrated production-flow pass returned synthetic HTTP 503 errors. Automatic
  retries consumed **24 local sends** across the eight fingerprints, each capped at three.
  The first extra request was refused before transport. Its ledger reserves/fsyncs before
  send, survives restart, and binds the full semantic payload/destination/settings.
- Source/build/preload/renderer/tooling/prompt/schema/gold hashes are frozen in the private
  approval record. Live mode refuses changed hashes, uses an exclusive no-manual-rerun
  sentinel and the same aggregate 24-attempt ledger across all four paired analyses.

The [bounded preflight review](review-gate-5-pilot-preflight.md) is complete: no issues found
in source/settings binding or integrated budget enforcement; the reviewer independently
compared the four local source images to the frozen ledger. This grants no spending
permission beyond §39 and no Gate 5 acceptance. Actual credential usability is untested.
Normal product-main safeStorage credential resolution may use only an opaque ciphertext
copy in a disposable profile; no plaintext key may enter scripts, renderer, manifests, chat or logs. This pilot
is diagnostic collection only. The whole-paper run still needs approval after the pilot;
heap acceptance (+44,280 B versus flat idle) remains open.

All source hashes and the owner's lockfile are rechecked at checkpoint publication.
Private command/evidence logs are under `tmp/gate-5/recovery-fix/`; retired `/tmp` paths
are historical execution locations, not persistent deliverables. Main stays at `83093b6`
while an isolated commit/tag preserves this candidate and report.
