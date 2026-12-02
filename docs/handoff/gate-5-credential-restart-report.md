# Gate 5 — §41 credential bootstrap correction, before restart

**Offline bootstrap/preflight verified; not Gate 5 acceptance. 0/24 upstream attempts
used at this checkpoint.** Owner §41 permits one restart of the unsent §39 pilot, not a
new budget, full run, unrelated product fix or Steps 6–7. Spec v4.27 was recorded before
the dependent developer-tool changes. Product source remains the c2b854a recovery candidate.

## Measured cause and minimal correction

The external `.mjs` measurement wrapper used Electron's default application name rather
than `package.json`'s normal `spm-harness` identity. On this gnome_libsecret host, a synthetic
credential saved through the shipped product gives these controlled results:

| Target setup | Authenticated against local synthetic service |
|---|---|
| Correct identity, no encrypted key | No |
| Deliberately wrong identity, copied synthetic encrypted key | No |
| Correct identity, copied encrypted key only | Yes |
| Correct identity, copied encrypted key + opaque Local State | Yes |

The initial toy incorrectly assumed blob-only portability would fail; it instead succeeded
and that failed assertion is retained. A later identity-controlled fixture establishes the
reproducing factor without that assumption. Copying Local State is **not needed** here.

An actual-credential availability probe then used normal product ProviderService/ProviderStore
resolution but synthesized the discovery response **inside Electron main**. It checked only
whether authorization was present, never its value; no header/key left main, including to a
loopback server. Old wrapper identity failed with blob-only and with Local State. Correct
identity with only the blob succeeded; missing-key remained negative. Backend was
`gnome_libsecret`, available, weak=false. This proves local availability, not provider key
validity, real API acceptance, latency or quality.

Developer instrumentation now sets the package-derived name before storage initializes and
explicitly retains private userData **and** sessionData paths. Changing identity cannot select
the owner's default profile. Staging copies only the selected opaque `.bin`, rejects nested
profiles/symlinks/clobbering, and restricts key directory/file permissions. The live restart
uses no Local State copy, plaintext export, password-store flag, weak-storage override,
product credential-code change or renderer channel. All probe profiles were removed.

## Scope, freeze and attempt enforcement

Fresh preflight passed against the real four physical page-2 inputs at medium/high:

- **Exactly the original eight canonical request fingerprints**, not merely similar inputs.
- Same source/gold hashes, native Biologi scheme route, six image/two text requests,
  actual distinct efforts, no temperature override and shipped 8192-token wire limit.
- **24 local synthetic 503 sends**, three per fingerprint via production automatic retries;
  extra request refused before transport. No paid attempt was made by these controls.
- Fresh approval binds current build/tooling/proof receipts, original approval hash and
  immutable **zero-send** journal hash. Original failed evidence and `live-started` stay intact.
- The one §41 restart creates an exclusive marker under the **original root** as well as
  its own marker. A different output folder cannot accidentally grant another restart.
- Old attempts must remain zero; one new persistent ledger permits at most 24 across all
  four paired sessions. Combined authorized ceiling remains **0 + 24**, never 24 + 24.
- Normal UI confirmation starts each case. No manual retry/full-paper branch exists; an
  authorization failure stops further paired sessions. A failed restart grants no new restart.

## Validation and independent review

| Final check | Result |
|---|---|
| `npm test`, fixtures and real-paper link present | **696 passed, 0 skipped**, 51 files |
| Typecheck / build | PASS / PASS |
| Meter + staging component tests | **12/12** |
| Smoke / Phase 2 / Gate 4 | **22/22 / 18/18 / 40/40** |
| Strict actual UI Continue crash cases | **3/3**, same run and no committed resend |

Failed/partial results remain separately retained: missing synthetic fixtures (5 failures,
9 skipped), then fixtures-only run (687 passed, 9 skipped), then a full-data default run
(695 passed, one 400 ms deadline test failed on its server-observed flag, `received=false`;
root cause unestablished). That failed run has no separate exit line in `commands.txt`;
the failed test log remains the receipt. No timeout/test code was changed; focused deadline **4/4** and a
fresh default full suite **696/696** subsequently pass. The 687/9 run was initially misstated
as 696/696 in the review brief; the reviewer caught it. Claim 696 only for the later receipt.
A missing paper-directory link also stopped one prepare invocation during hashing, before
requests; the real-paper link was restored and fresh preparation then passed.

The [independent preflight review](review-gate-5-restart-preflight.md) found no blocking
security, scope, correctness or cap issue, with the validation-count P2 above. The
[separate addendum](review-gate-5-restart-preflight-addendum.md) closes that P2 from the
fresh 696/696 receipt, with no remaining finding. Earlier failures/skips and command-accounting
limits remain visible. Neither review grants spending or Gate 5 acceptance authority.

Private evidence: `tmp/gate-5/credential-restart/` — synthetic identity summary, main-only
availability summary, retained failures, final command logs and `pilot/pilot-approval.json`.
Original zero-send evidence remains under `tmp/gate-5/recovery-fix/pilot-preflight/`.
No source paper or plaintext/encrypted credential is added to Git. Original PDFs and the
owner's lockfile are hash-checked; main is not reset or advanced. The disposable execution
checkout is historical and may be removed after publication.

Next is **only the single authorized pilot restart**, followed by source-scored evidence
review. Whole-paper accuracy, the 36-page timeout criterion and full run are not certified;
controlled heap growth +44,280 B versus flat idle remains open and premature Start unchanged.
