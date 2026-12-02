# Gate 5 §41 — independent restart preflight review

## Review

**Technical disposition: the inspected code and offline evidence support the prerequisites for the single §41 restart. One report-only validation-count discrepancy remains. No blocking correctness, credential-security, scope or attempt-cap issue was found in the inspected restart mechanism.**

This assessment grants **no spending authority**. That authority remains the owner’s decisions §41, limited to one restart of the original eight-input pilot under the original **24-attempt aggregate ceiling**. It is not full-run approval or Gate 5 acceptance.

### Scope and method

Read-only review of:

- Active documentation: `docs/doc-map.md`, `docs/phase3-prompt.md`, current progress, `master-spec.md` v4.27 §4A.32, and decisions §41.
- All eight named restart scripts, plus relevant product credential, caller and page-error plumbing.
- Retained synthetic identity proof, main-only availability proof, fresh approval, learning records, integrated cap ledger/trace, validation logs, original approval and zero-send journal.
- Earlier frozen pilot and preflight audits for provenance.

Evidence paths below are relative to `/home/psyop/Projects/SPM-harness`. The execution tree’s main instrumentation, pilot and credential-staging source were also cross-checked by inspection.

## Correct

### 1. Normal application identity is restored without selecting the owner’s profile

`gate-5-pilot.mjs:22–23` obtains the application name from `package.json`; that package names the application `spm-harness`.

`gate-5-main-instrument.mjs:14–22` sets the application name and explicitly sets **both `userData` and `sessionData`** to the supplied disposable profile. The generated wrapper awaits instrumentation before importing the built application (`gate-5-app-support.mjs:29`). This precedes product startup and its storage initialization (`src/app/main/index.ts:51–71`).

Retained traces corroborate the intended identity and isolation:

- `credential-restart/pilot/meter-check/main-trace.jsonl:1`: `spm-harness`, `isolatedProfile: true`.
- `credential-restart/synthetic-identity-proof/wrong-application-name/main-trace.jsonl:1`: deliberately different identity, still isolated.

The correction is confined to developer bootstrap. The inspected path adds no password-store downgrade flag, plaintext fallback or credential IPC channel.

### 2. Synthetic proof establishes the measured identity distinction—not a Local State requirement

`gate-5-credential-proof.mjs:29–49` saves and tests a public synthetic credential through the normal product provider interfaces, then tests missing-key, wrong-name, blob-only and context cases.

`tmp/gate-5/credential-restart/synthetic-identity-proof/summary.json:2–35` records:

| Case | Authorized |
|---|---:|
| Missing key | false |
| Wrong application name | false |
| Correct identity, blob only | true |
| Correct identity, blob plus context | true |

These observations support §4A.32’s bounded empirical conclusion. They do **not** establish that `Local State` is required; successful blob-only resolution demonstrates otherwise on this host.

The initial mistaken portability assertion remains visible as a failure in `credential-restart/synthetic-proof.log:1–18`; it has not been presented as a passing control.

### 3. Real-credential availability is checked entirely within normal product main

`gate-5-credential-probe.mjs:27–39` invokes the shipped `provider:test` path. Product `testProvider()` obtains the credential through `ProviderStore.readKey()` (`src/app/main/provider-service.ts:22–28`; `provider-store.ts:111–125`).

The instrumentation intercepts the exact discovery GET **before transport**, checks only authorization-header presence, and returns a synthetic response (`gate-5-main-instrument.mjs:33–39`). It does not export the header value or place it in the trace.

`credential-identity-availability/summary.json:2–29` records:

- Missing-key availability **false**.
- Correct-identity blob-only availability **true**.
- Backend **`gnome_libsecret`**, `weak: false`.
- **0 upstream sends**, `plaintextExported: false`.

The old availability summary preserves the earlier all-false observations, including with context. Together, these support local credential availability under the corrected identity—not provider-side key validity or inference success.

### 4. Live staging is minimal, opaque and restricted

`gate-5-pilot.mjs:103–107` stages only the selected encrypted blob with `includeContext: false`.

`gate-5-credential-context.mjs:9–21`:

- Validates the provider identifier.
- Rejects identical or nested profiles.
- Requires regular source files and a non-symlink keys directory.
- Uses exclusive copies rather than overwriting destinations.
- Restricts the destination directory/file modes.

The helper performs no decryption. Credential resolution remains in product main. The four staging component tests cover minimal copying, permissions, nesting/existing destinations and credential-file symlink refusal.

### 5. Fresh preparation binds the restart to the original inputs and evidence

`gate-5-pilot.mjs:44–85` binds current source, runtime/tooling, override, gold and proof hashes, then requires the original journal to contain exactly one approval record and the original `live-started` sentinel to exist.

Preparation requires the newly learned requests to be deeply equal to the original eight approved request entries (`:151`). Live repeats the fresh-hash, original-receipt, application-name and request-matrix checks (`:187–192`).

The inspected approvals contain the same four source hashes, gold hash and eight fingerprint/effort entries. Fresh learning records show:

- The original model and distinct medium/high wire efforts.
- Six image requests and two native requests.
- Native requests only for the Biologi scheme, physical page 2.
- No temperature field; `max_tokens: 8192`.

`credential-restart/preflight.log:1–10` and `preflight.exit:1` record completed learning, integrated cap proof and exit 0. The earlier missing-source-link failure is retained and occurred during hashing, before an application request was started.

### 6. Aggregate cap and one-restart enforcement are correctly connected

The original `recovery-fix/pilot-preflight/live/attempts.jsonl:1` contains only its approval record: **zero reserved upstream attempts**.

The restart uses one meter across all paired sessions, capped at **24 total**, with **three per approved fingerprint** (`gate-5-pilot.mjs:109`). Thus, with the required original zero-send receipt, the combined ceiling remains **0 + 24**, not a new additional allowance.

The meter:

- Checks exact destination, method, model, effort and complete canonical payload fingerprint.
- Reserves synchronously and flushes the journal **before transport**.
- Does not refund HTTP errors, transport failures or aborts.
- Refuses redirects and concurrent ledger writers.

See `gate-5-attempt-meter.mjs:15–52,57–95`. The production caller disables transport-level retries and uses the instrumented global fetch seam (`src/app/main/analysis/page-model-caller.ts:248–263`).

The integrated ledger contains attempts **1–24**, three per original fingerprint, all with local 503 responses. `pilot/meter-check/main-trace.jsonl:66` records refusal of the extra request before transport.

The exclusive `restart41-started` marker is created under the **original execution root**, followed by the new execution’s exclusive `live-started` marker (`gate-5-pilot.mjs:193–196`). Changing only the new output directory cannot grant another restart. Neither new marker nor a new live directory was present in the inspected listings.

The live driver also stops further paired sessions after an authorization failure (`:130–133`). It contains no manual Retry, full-run or Steps 6–7 branch.

## Fixed

None. This review made no edits.

## Finding

### P2 — latest unit-test coverage is overstated in the supplied review brief

**Evidence:** `tmp/gate-5/credential-restart/unit.log:47–48` records:

> Test Files 51 passed
> Tests **687 passed | 9 skipped (696)**

This is not **696/696 passed** as stated in the task brief. Generating the synthetic fixtures resolved the five failures from the unprepared run, but did not execute the nine skipped tests.

The skipped real-paper suites are explicitly gated on paper availability:

- `src/app/main/analysis/page-routing.test.ts:31,57`
- `src/app/main/analysis/native-page.test.ts:240`

**Smallest correction:** report this retained run as **687 passed, 9 skipped, exit 0**. A claim of 696/696 requires a separate passing receipt with the papers available. Do not silently replace or reinterpret the retained log.

This is a reporting/coverage limitation, not evidence of a failing restart safeguard.

## Validation evidence and limits

| Check | Inspected retained result |
|---|---|
| Latest `npm test` | **687 passed, 9 skipped**, 51 files; exit 0 |
| Typecheck | No diagnostics; exit 0 |
| Build | Completed; exit 0 |
| Meter/staging component tests | **12/12 passed** |
| Smoke | **22/22 passed** |
| Fresh preparation | Eight original fingerprints; 24 local attempts; extra refused; exit 0 |

I performed **no tests, application launches, network/provider requests, owner-profile/key reads, decryption, plaintext inspection, credential staging or paid audit calls**.

Recorded hash receipts were compared, not independently recomputed. Tag ancestry, the stated absence of product-source changes since `c2b854a`, and actual removal of every disposable profile remain supplied provenance rather than independently certified facts. This is not a whole-working-tree or committed-range audit.

## Merge verdict: OK with notes

The inspected code and evidence support the **technical prerequisites for the owner-authorized single §41 restart**, with the validation-count correction above.

Preserve the original failure, journal and sentinel; retain the fresh approval and live-startup checks; permit no further restart if this execution fails. Provider validity, extraction quality, live latency/cost, controlled heap acceptance and the premature-Start finding remain unresolved. Full-run approval and Steps 6–7 remain outside scope.