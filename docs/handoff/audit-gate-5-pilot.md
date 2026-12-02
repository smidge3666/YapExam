# Gate 5 pilot — independent blocked-result audit

## Review

**Disposition: the BLOCKED pilot report is supported by the inspected evidence. It is suitable for reporting as an unsuccessful credential-setup execution with zero upstream attempts—not as pilot success or Gate 5 acceptance.**

**No issues found.** This statement applies to the accuracy and bounded disposition of the report, not to the unresolved credential setup or the already-recorded misleading product message.

### Correct — eight logical attempts are not eight upstream requests

`docs/handoff/gate-5-pilot-report.md:17–35` correctly distinguishes task settlement from transport:

| Pair / effort | Failed page tasks | Logical caller attempts | Metered upstream attempts |
|---|---:|---:|---:|
| Biologi / medium | 2 | 2 | 0 |
| Biologi / high | 2 | 2 | 0 |
| Sejarah / medium | 2 | 2 | 0 |
| Sejarah / high | 2 | 2 | 0 |
| **Total** | **8** | **8** | **0** |

Evidence:

- `pilot-preflight/live-result-summary.json` records four `complete_with_failures` states, each with `pagesDone: 2`, `pagesFailed: 2`, and `modelCalls: 2`; aggregate `attempts` is **0**.
- All eight records in `live/committed-pages.private.json` are failed page records with `attempts: 1`, error code `unauthorized`, empty transcripts/blocks/figures, and no stitched units.
- `live/main.private.log` records eight corresponding task settlements at attempt **1**.
- `live/attempts.jsonl` contains **only the approval row**, with no attempt, headers, abort or transport-error event.

The meter reserves and flushes an `attempt` before invoking transport (`scripts/gate-5-attempt-meter.mjs:69–79`). Combined with the reviewed production caller seam, the retained ledger supports **zero upstream inference sends in this execution**. The product’s `modelCalls` counter is not a transport or billing receipt.

### Correct — the credential failure occurred locally; its exact cause is unknown

The report’s cautious explanation at `gate-5-pilot-report.md:37–59` matches the source:

- `src/app/main/provider-store.ts:111–125` returns null when credentials are unavailable or its guarded key-read/decryption/re-encryption path fails. It does not preserve enough information here to establish the underlying cause.
- `src/app/main/analysis/page-model-caller.ts:183–185` rejects an unresolved credential before its fetch hook at `:259–263`.
- `src/app/main/analysis/page-errors.ts:159–162` maps credential-resolution failures to `unauthorized`.
- That code is terminal/non-retryable (`page-errors.ts:58–59,85`), consistent with one attempt per page and no automatic model retries.

This supports **local authentication setup failure before the reviewed fetch boundary**. It does not establish an invalid owner key, an OS-keychain problem, profile binding, or a provider-side rejection.

### Correct — the misleading message is explicitly preserved as a limitation

The failed page exports contain:

> “The provider rejected the credential.”

That text comes from `page-errors.ts:37`, despite the same classification also covering local credential resolution. The report correctly calls it misleading and does not treat it as evidence of HTTP 401/403.

This is an acknowledged existing product-message limitation, not a new discrepancy in the blocked report. No message fix or credential workaround is authorized by this audit.

### Correct — scope and collection status remain bounded

The complete retained `live/main-trace.jsonl` shows:

- **16 inspection requests**: estimate and analysis inspections, all physical page **2**.
- **Six vision raster submissions**, matching the intended image routes.
- No recorded egress event or provider response.
- Four Start operations and corresponding Close operations for the configured paired sessions.

`pilot-live.log` records all four cases failing with zero metered sends. `pilot-live.exit` records exit **0**. The report correctly explains that this means the driver completed collection and its budget assertion—not that extraction succeeded.

The retained `live-started` sentinel is present. The driver creates it exclusively before live execution (`scripts/gate-5-pilot.mjs:156–163`); ordinary relaunch is refused.

### Correct — no quality, provider-latency or billing conclusions are drawn

`gate-5-pilot-report.md:61–77` appropriately withholds:

- Medium/high extraction-quality comparisons.
- Marks, tags, boxes, figures and style-recall scores.
- Provider latency or deadline suitability.
- Provider token usage, pricing or billing conclusions.

The failed page records’ short local `latencyMs` values and zero-filled usage fields are not provider measurements. Missing outputs are not evidence of 0% source-extraction accuracy.

The earlier synthetic learning and 503 retry controls remain offline routing/enforcement evidence only. Their local sends do not consume this pilot’s remote-attempt budget.

## Authority and next-step disposition

The report correctly requests a **narrow setup/restart decision**, rather than renewed approval of the already-settled endpoint, model, files, effort levels and **24-attempt ceiling**.

Decisions §39 authorizes the named pilot but excludes manual Retry/Analyze again. Therefore **unused upstream budget does not itself authorize a restart**. Keep the sentinel and failed-run evidence intact; do not silently relaunch, recreate sessions, substitute credentials, or expand scope.

A permitted future bootstrap change must remain inside the disposable normal-main credential mechanism, with no owner-profile changes or plaintext key exposure. Changed bootstrap/tooling requires fresh offline verification and updated frozen binding before any new execution. This audit grants no such permission.

The active progress record and `master-spec.md:7,1702` correctly retain:

- Gate 5 **incomplete**.
- Pilot blocked at credential setup, **0/24 upstream attempts used**.
- A setup/restart decision still needed.
- Full-run authorization absent.
- Controlled renderer heap growth **+44,280 B versus flat idle still OPEN**.
- Final acceptance audit and owner verdict outstanding.

## Fixed

None by this review. No edits or new requests were made.

## Audit limits

I inspected the blocked report, current status documentation, decisions §§39–40, relevant credential/caller/error/meter/teardown source, and the cited retained evidence.

I performed **no tests, application/resource runs, network/provider requests, owner-profile/key reads, plaintext inspection, credential staging, or filesystem/process cleanup checks**.

The teardown code awaits process exit before removing its disposable profile (`scripts/gate-5-app-support.mjs:78–83`), consistent with the report. Actual profile removal, historical absence of other credential access, original/lockfile hash preservation, and execution at the stated `c2b854a2578e04fa9adf9001dc9abc1a60e45e3d` remain parent-reported provenance rather than independently certified facts. I did not inspect a committed-range artifact or recompute hashes.

### Merge verdict: OK with notes

**Accept publication of this explicitly BLOCKED result. Keep further live execution blocked pending the narrow owner setup/restart decision and applicable offline revalidation.** This is not overall Gate 5 acceptance or additional spending authority.