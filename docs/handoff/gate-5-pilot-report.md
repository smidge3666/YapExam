# Gate 5 — authorized pilot blocked before transport

**Status: BLOCKED. Zero real-provider results; not an extraction pass or Gate 5 pass.**

Candidate: recovery/preflight checkpoint **`c2b854a2578e04fa9adf9001dc9abc1a60e45e3d`**,
from `5f00ab3`. Main remains `83093b6`; the owner's dirty tree/lockfile is preserved.
Authority remains decisions §§38–40, spec v4.26 and contract §7.1/§10.1.

## What ran

The [recovery correction](gate-5-recovery-report.md) passed the final 696-test suite,
typecheck, build, smoke 22/22, Phase 2 18/18, Gate 4 40/40, three strict UI crash-recovery
cases and meter component tests 8/8. Round 2 independent review closed the completion/read
P1. The [preflight review](review-gate-5-pilot-preflight.md) found no issue in frozen source
truth, actual medium/high mapping or integrated attempt enforcement.

The one-shot live driver then executed exactly its four configured paired sessions:

| Pair / effort | Selected physical pages | Page tasks settled | Successful pages | Error | Upstream attempts |
|---|---|---:|---:|---|---:|
| Biologi / medium | question 2 + scheme 2 | 2/2 | 0/2 | local `unauthorized` | **0** |
| Biologi / high | question 2 + scheme 2 | 2/2 | 0/2 | local `unauthorized` | **0** |
| Sejarah / medium | question 2 + scheme 2 | 2/2 | 0/2 | local `unauthorized` | **0** |
| Sejarah / high | question 2 + scheme 2 | 2/2 | 0/2 | local `unauthorized` | **0** |

Each task has one logical caller attempt; every session ends `complete_with_failures`.
The product counters total **8 logical model calls**, but **0 transport attempts**.
Authentication failures are non-retryable, so there were no automatic model retries.
The ledger contains only its approval record: **no `attempt`, headers, abort or transport
error event**. There are no recorded provider responses. The six vision rasters and two
native inputs remained within the reviewed page-2 matrix; no out-of-range analysis was sent.

**0/24 authorized upstream attempts used.** No real discovery request, full run,
manual Retry/Analyze again or live crash replay was performed. Driver exit **0** means
its diagnostic collection completed and the <=24 assertion held, not that extraction passed.

## Credential failure and evidence limits

The live branch copied only the approved provider's **opaque encrypted `.bin`** into the
private disposable profile, with restricted directory/file permissions. It did not decrypt
or export a plaintext key, invoke live `provider:save`, send a key to the renderer, alter
the owner's profile, or use an alternate credential source. Normal product-main
`ProviderStore.readKey()` was the credential resolution path.

That setup did not establish usable authentication before the fetch seam. The underlying
reason is **not established**: this report does not diagnose key validity, OS storage,
profile binding, or a provider rejection. No plaintext-key inspection was used to diagnose it.
The product catches key-read/decryption failures as null; caller resolution rejects a missing
credential before fetch. Error classification also maps credential-related errors to the
same `unauthorized` code used for real HTTP 401/403.

Consequently the visible message **“The provider rejected the credential.”** is misleading
for this run: the provider was never contacted. This is recorded, **not fixed without
approval**. The ciphertext-only bootstrap had been source-reviewed, but its actual usability
was explicitly untested; the execution did not close that gap.

The disposable live app/process group was joined and its whole private profile, including
staged ciphertext, was removed by the normal measurement teardown. The retained evidence is
redacted logs, hashes, state and private page-error exports, not a key or raw request body.

No provider latency, deadline suitability, output tokens, reasoning tokens, provider price,
sub-part/mark/tag accuracy, boxes/figures or source-style recall can be scored from these
local failures. Missing outputs are **not** 0% source-extraction accuracy or a medium/high
quality comparison. No provider billing statement is available or inferred from app counters.

## Frozen safeguards remain evidence, not live success

The prior offline learning run produced eight unique approved fingerprints, exact model/
destination, six image and two native requests, actual distinct effort mappings, matching
medium/high image hashes, no temperature override and the shipped 8192-token wire limit
without a user output override. Synthetic 503 production retries consumed 24 **local** sends;
the extra request was refused before transport. Those local sends do not consume the paid
budget and do not establish real-provider quality.

The source ledger and local PNGs were frozen before any live output and independently
visually compared. Source disagreements, missing parent context and unexercised body underline
recall remain explicit. No gold was adjusted in response to model output; none was received.

## Reproduction and retained evidence

Developer invocation, from the disposable built checkout:

```sh
node scripts/gate-5-pilot.mjs live <private-preflight-directory>
```

**Do not rerun it without a setup/restart decision.** Its exclusive `live-started` sentinel
is retained and ordinary relaunch is refused. A changed bootstrap/tool requires fresh offline
verification, not deletion of old evidence or reuse of an obsolete hash approval.

Private files under `tmp/gate-5/recovery-fix/`:

- `pilot-live.log`, `pilot-live.exit`: driver exit 0 and four failed paired states.
- `pilot-preflight/live/attempts.jsonl`: approval only, zero sends.
- `pilot-preflight/live/{main-trace.jsonl,main.private.log,committed-pages.private.json}`:
  local flow and failed page evidence; no credential material or raw request bodies.
- `pilot-preflight/live-result-summary.json`: four failed states, attempts 0.
- `pilot-preflight/live-started`: no-manual-rerun sentinel.
- `pilot-preflight/pilot-approval.json` and `gold/`: frozen source/build/settings binding.
- Earlier negative controls and the unexplained pre-request GPU stall are retained separately.

Four original PDFs and the owner's lockfile hash were rechecked at publication. No product
source changed after the validated recovery checkpoint. The [independent blocked-result audit](audit-gate-5-pilot.md) supports publication with
**no issues found**, limited to this blocked disposition. It independently read the zero-send
ledger and failed page records, not the owner's profile/keys or cleanup state. The owner
verdict on Gate 5 remains outstanding.

Publication is preserved by tag `gate5-pilot-credential-blocked`. Intercom report-pointer
delivery was attempted and retried; the reviewer was disconnected or a busy non-interactive
session, so delivery failed. The separate subagent audit artifacts were nevertheless received
and read; this is not a claim of successful Intercom delivery.

## Decision needed, not renewed endpoint/budget approval

Existing named endpoint/model/files/medium-high/**24-attempt ceiling** permission remains
settled. However §39 explicitly forbids manual Retry/Analyze again. I have **not** interpreted
unused budget as permission to recreate/rerun the pilot after this setup failure.

Request a narrow decision: permit correcting the **disposable normal-main credential
bootstrap** and restarting only the untransmitted pilot, retaining the original 24-attempt
ceiling, full source/settings safeguards, no owner-profile changes and no plaintext key
outside normal product main. Do not paste an API key into chat. This would not authorize
fixing the separate product-message or premature-Start issue, new model/files/settings,
full-paper execution or Steps 6–7.

Gate 5 remains incomplete: real-provider pilot and whole-paper evidence are absent,
controlled renderer heap growth **+44,280 B versus flat idle remains OPEN**, and the full run,
final acceptance audit and owner verdict are still outstanding.
