# Gate 5 — bounded pilot preflight review

## Review

**Preflight disposition: the inspected offline evidence supports the named pilot’s source/settings binding and integrated attempt ceiling. No issues found.**

This is a technical preflight assessment only. It does **not** authorize spending, approve the full run, or constitute Gate 5 acceptance. Existing owner decisions §§39–40 remain the authority.

### Correct — final recovery-correction validation

The supplied final records close the validation gap noted in round 2:

| Check | Retained result |
|---|---|
| Unit suite | **696/696**, 51 files |
| Typecheck | No diagnostics |
| Build | Completed |
| Strict UI recovery | **All three cases PASS** |
| Smoke | **22/22** |
| Phase 2 | **18/18** |
| Gate 4 app checks | **40/40** |
| Attempt-meter component tests | **8/8** |

`tmp/gate-5/recovery-fix/commands-race-final.txt` records exit **0** for all listed commands. `ui-race-final.log` records actual Continue recovery, the same run, and no committed-page resend for mid-vision, between-pages and mid-native cases. These are parent-produced execution results inspected read-only, not tests run by this reviewer.

### Correct — bounded inputs and actual wire settings

`scripts/gate-5-pilot.mjs:21–28,70–94,108–122` creates exactly four paired sessions: Biologi and Sejarah, each at medium and high. The shared session-seeding helper defaults both slots to physical page **2** (`scripts/gate-5-app-support.mjs:94–103`). Starts use the existing UI confirmation helper, not direct Start IPC.

The eight entries in `pilot-preflight/learn/learned.jsonl` support:

- The exact named model, **`asai/gpt-6.1-sol`**.
- Distinct actual `medium` and `high` wire effort values.
- Medium subject overrides taking effect despite the global high assignment.
- **Six image requests and two text-only requests**: only the Biologi scheme uses native structure.
- Matching image hashes between the two effort levels for each image input.
- Native Biologi scheme metadata identifying slot `scheme`, physical page **2**.
- No temperature field.
- `max_tokens: 8192`, the shipped caller fallback—not an added pilot override (`src/app/main/analysis/page-model-caller.ts:170,248`).

The inspected meter-check trace contains only page-2 inspections/rasters. The preparation code also asserts that restriction before accepting its evidence.

### Correct — integrated budget and destination enforcement

The safeguards are connected to the production caller’s fetch seam, not merely a separate counter:

- `scripts/gate-5-attempt-meter.mjs:6–11` fingerprints the complete canonical JSON request body.
- `:57–74` checks exact destination, method, model, effort and approved fingerprint, then reserves the attempt synchronously.
- The reservation is flushed with `fsyncSync` **before transport** (`:25–33`). HTTP errors, transport failures and deadline aborts do not refund it.
- The meter enforces **24 aggregate attempts**, **three per approved fingerprint**, ledger replay on reopening, and an exclusive writer lock.
- Redirects are refused.
- The shipped caller disables transport-level retries and routes its requests through `globalThis.fetch` (`page-model-caller.ts:248–260`).

The retained integrated ledger has attempts **1–24**, three for each of the eight approved fingerprints, all returning local **503** responses. `meter-check/main-trace.jsonl` records:

> `extra_attempt_probe`, `refused: true`, `attempts: 24`

`pilot-preflight.log` reports four successful learning sessions, then the production caller’s automatic retry sequence consuming all **24 local attempts**. Preparation exits **0**.

The extra probe is restricted to offline mode: `scripts/gate-5-main-instrument.mjs:18–21` rejects an extra probe without loopback and requires the meter-control destination to be loopback. The live configuration does not enable it.

### Correct — frozen binding and one-shot live orchestration

`pilot-approval.json` contains eight distinct semantic fingerprints, destination/model, cap, per-request cap, and recorded source/build/prompt/schema/tooling/gold hashes.

`scripts/gate-5-pilot.mjs:38–56,156–163` checks those frozen hashes before live execution. The live phase uses one meter and persistent aggregate ledger across all four sessions. An exclusive `live-started` sentinel refuses ordinary relaunch. There is no manual Retry, Analyze again, full-paper expansion or live crash-replay branch.

Request fingerprints provide a second fail-closed boundary: a changed wire payload cannot silently proceed merely because its session label still looks approved.

### Correct — credential handling design

The reviewed live path (`gate-5-pilot.mjs:76–89`) copies only the selected provider’s opaque encrypted `.bin` into the private disposable profile, with restricted directory/file permissions. It contains no script-level decryption or plaintext key export.

Normal product-main `ProviderStore.readKey()` performs safeStorage resolution (`src/app/main/provider-store.ts:111–125`). Live does not invoke `provider:save` or enable the offline discovery rewrite. The instrumentation records request hashes and metadata, not authorization headers or request/response bodies.

**Actual credential staging and usability remain untested by this review.** I did not inspect the owner’s metadata/profile/key files. The source review supports the proposed mechanism; it does not certify that a particular ciphertext can be resolved successfully. Any setup/authentication failure must remain a stop or an accounted attempt—not permission for an unapproved retry.

## Source-ledger review and scoring constraints

I visually compared all four retained local PNGs with `gold/pilot-ledger.json`. The listed allocations, explicit maxima, criterion counts, section headings and audited bold spans agree with those images. The recorded ledger SHA sidecar matches the gold hash recorded in the approval.

Two important source constraints are already correctly frozen and must remain explicit when scoring:

1. **Biologi question page 2 lacks the Arabic parent question number and section heading.**
   It prints `(b)` and `(c)(i)`. Preserve unresolved parent context and the page-local `unspecified` tag; do not borrow question identity or section from the scheme. The selected `(c)(i)` allocation is a fragment observation, not proof of a full parent maximum.

2. **The selected Sejarah question and scheme genuinely disagree in their question stems.**
   The question asks for nation-state characteristics and evidence of administrative excellence; the scheme asks about written laws and their contents. The ledger explicitly records this. Do not “repair” either extraction to match the other or score faithful transcription as an extraction failure. The selected scheme’s `(b)` has **15 visible one-mark criteria but no printed maximum**; neither 15 nor the question’s allocation may be substituted as its maximum.

The ledger also correctly treats response-entry `i)/ii)` labels as answer fields, excludes shared stimulus from sub-part boxes, marks whole-section totals non-comparable for this selection, and leaves body-underline recall **unexercised**, not 100%.

These constraints limit interpretation; they do not require changing the already authorized pilot inputs.

## Findings and limits

### Fixed

None by this review. No files were edited.

### Findings

None within the bounded preflight target.

### Audit limits

I inspected tooling source, frozen approval/ledger records, learning and integrated-meter evidence, final validation summaries, and the four local source PNGs. I performed **no tests, application/resource runs, network/provider requests, profile/key reads, credential staging, or paid audit calls**.

I compared recorded hash receipts but did not independently recompute file hashes or certify the exact execution tree. Preparation’s synthetic successful responses are routing/enforcement evidence, **not extraction-accuracy results**. No live transport, credential usability, provider latency, billing behavior or real-provider quality is established here.

## Remaining boundaries

- The reviewed record remains **0/24 remote attempts used**.
- Existing permission is limited to the named four physical page-2 inputs at medium/high and **24 total attempts including retries**.
- Preserve the frozen inputs, tooling and ledger; changed hashes require renewed offline verification before sending.
- Stop after collecting and reporting the diagnostic pilot. Full-run permission is still absent.
- Controlled heap growth **+44,280 B over 20 cycles versus flat idle remains OPEN**; zero handles do not resolve it.
- Whole-paper accuracy, the 36-page timeout criterion, final evidence audit and owner Gate 5 verdict remain outstanding.

### Merge verdict: OK with notes

The inspected preflight tooling and offline evidence satisfy the reviewed **source/settings-binding and integrated budget-enforcement prerequisites**. Credential setup remains a separate normal-main step. This assessment grants no new authority to spend or accept Gate 5.