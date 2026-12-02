# Gate 5 recovery correction — round 2 review

This is a separate follow-up to the first finding record; it does not replace that record.

## Review

**Resolution verdict: the prior P1 completion/read race is resolved by the current generation guard. No issues found.**

### Fixed — prior P1: obsolete execution snapshots could expose false Continue

The parent’s correction addresses both the originally reported completion race and a complete idle→active→idle cycle during a read:

- **Runner generations cover actual ownership transitions.**
  `src/app/main/analysis/analysis-runner.ts:94–140` increments `activityRevision` on successful claim and matching release. A refused claim does not change ownership. `_runClaimed()` now releases through `_release(active)` in its `finally` (`:185–190`), covering success and failure without an unconditional clear of another claim.

- **Admission generations cover entry and release.**
  `src/app/main/analysis/session-analysis.ts:1306–1321` increments `admissionRevision` when reserving and releasing admission. Release remains idempotent, so repeated cleanup cannot decrement the count or advance the revision twice.

- **State retries the whole observation when activity changed.**
  `session-analysis.ts:2205–2242` captures both revisions before awaiting the manifest/run snapshots, staleness and page reads. A changed revision restarts `state()` rather than projecting the obsolete evidence. This detects a complete execution cycle even when the final active/admission counts equal their initial values.

- **The stable check and projection are synchronous.**
  There is no await between the revision comparison and returned status (`:2240–2263`). The earlier combination—old raw `running` plus a later released claim—cannot pass the new guard.

The coherence rule is now recorded in `master-spec.md:1013–1023` and `docs/phase3-contract.md:925–932`, consistent with §40.

### Correct — ownership, cancellation and scope

- `RunClaim.begin()` consumes its local claim before execution; `abandon()` releases only an unconsumed claim (`analysis-runner.ts:678–692`). Routing normal completion through the same identity-checked release preserves that ownership discipline.
- Start and Retry retain their existing admission cleanup in `finally` (`session-analysis.ts:1210–1221,1433–1462`). The revision additions do not extend admission across the full run or interfere with Stop/drain.
- Re-reading takes no claim, reserves no admission, writes no execution evidence, and schedules no work. It preserves the supplied context on recursion; no new catch suppresses snapshot/read rejection or cancellation. These are source-review conclusions, not independently executed cancellation tests.
- Staleness still takes precedence over recovered-idle presentation. Raw `stopping` same-input identity and explicit UI continuation remain as reviewed in round 1.
- The changes remain a focused §40 correction: no new channel/status, automatic resume, model policy, dependency, or unrelated premature-Start fix.

### Correct — deterministic regression evidence

`src/app/main/analysis/gate-4-integration.test.ts:334–396` now holds the state read at a staleness barrier **after** its initial execution snapshots:

1. **Initially active:** the actual runner finishes and releases before the read continues.
2. **Initially idle:** a complete new run starts and finishes while the old-run read is held.

Both await real runner settlement, assert the terminal manifest, then require the read to return the terminal status, current run ID and completed counter rather than false `stopped`. The injected native-extraction failure deliberately settles a real Durable task as `complete_with_failures` without a model call. The second case specifically catches leakage of the old run ID.

Retained results corroborate those assertions:

| Evidence | Result |
|---|---|
| `race-negative-control-final.log` | **2 assertion failures / 14 passes**: false `stopped`, stale counters, and—in the idle case—old run ID |
| `race-negative-control-final.exit` | **exit 1** |
| `race-focused.log` | **16/16 passed** |
| `race-typecheck.log` | TypeScript command completed without diagnostics |

The final negative control is substantive, not a timeout-only failure. The earlier failed barrier-fixture attempt is not used as proof.

### Residual findings

None within this correction.

## Validation and evidence limits

I performed **no edits, tests, app/resource runs, network/provider requests, profile/key reads, or delegation**. Results above are inspected parent-produced evidence.

The latest recovery records must remain distinguished:

- `recovery-final.log` records a timeout waiting for the held model request. Its endpoint observation is empty, and its trace stops after requesting the `q:02` raster. This run did **not** complete the three-case recovery matrix; the record does not establish the underlying raster-stall cause.
- `recovery-retry.log` and `.exit` record the **GPU mid-vision retry passing**, exit **0**. Its saved `recovery.json` supports explicit UI Continue, unchanged committed `q:02`, the same run, and **2 before / 4 after / 6 total** sends.
- That single-case retry and the earlier three-case successes are not a substitute for final all-case validation tied to the generation-guard candidate. Final full validation remains pending parent delivery.

As in round 1, the available working-tree diff is aggregate, not an independently verified committed-range comparison from `5f00ab3` to the final execution tree. I do not certify final build identity or owner dirty-tree/lockfile preservation history.

## Remaining prerequisites and authority

This review closes the prior **code-race finding**, not Gate 5:

- The reviewed record remains **0/24 paid attempts used**.
- Existing §39 pilot permission remains limited to the four named physical page-2 inputs at medium/high, `asai/gpt-6.1-sol` through `https://serveras.click/v1`, **24 attempts maximum including retries**.
- Final candidate regression/recovery validation, source-ledger freeze, integrated send-boundary cap/destination/settings enforcement, distinct effort mapping, and normal main-owned credential preflight remain required.
- Pilot collection is diagnostic—not whole-paper acceptance. The full run remains unapproved.
- Controlled renderer heap growth **+44,280 B over 20 cycles versus flat idle remains OPEN**. Zero settled handles do not resolve heap acceptance.
- The separate premature-Start finding remains outside this correction.

### Merge verdict: OK with notes

**Accept the race correction and close the prior P1.** Complete the remaining offline validation and pilot prerequisites before any paid execution. This verdict grants no additional spending or Gate 5 acceptance authority.