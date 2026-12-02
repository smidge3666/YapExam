# Gate 5 §41 restart preflight — independent addendum

## Review

**The original report-count P2 is closed by the fresh validation receipt.** This addendum supplements, and does not replace, the first review. Its finding remains accurate for the evidence available at that checkpoint.

### Correct — latest full-suite claim is now supported

All evidence paths below are under `tmp/gate-5/credential-restart/` unless stated otherwise.

- `unit-without-papers.log:46–49` preserves the earlier result: **687 passed, 9 skipped**, 51 files. It must not be described as 696/696.
- Latest `unit.log:47–51` records **696 passed (696)** across **51 passed files**, starting at **20:27:41**.
- `commands.txt:11` records **exit 0** for that latest `npm test`, with fixtures and real papers present.

The latest log shows the default `vitest run` invocation, not a focused or serial substitute (`unit.log:1–6`). The proposed reporting correction—claiming 696/696 only for this latest receipt while retaining earlier results—is supported.

### Correct — intervening failure remains visible

`unit-deadline-failure.log:50–80` preserves a separate full-suite result of **695 passed, 1 failed**. The failure was:

> `page-deadline.test.ts:77`: expected `received` to be true; received false.

The inspected test uses a **400 ms** call deadline and asserts that the local server observed the request (`src/app/main/analysis/page-deadline.test.ts:54–83`). The log does not establish why that observation failed.

Subsequent evidence records:

- Focused deadline suite: **4/4 passed** (`deadline-focused.log:10–14`).
- Fresh default full suite: **696/696 passed**.

These passes do not erase the intervening failure or establish its root cause. The failed run is **not separately recorded in `commands.txt`**; preserve that command-accounting limitation explicitly. Its failed test result is independently visible in the retained log.

No working-tree delta was reported for either `page-deadline.test.ts` or `page-model-caller.ts` against the tool’s reviewer-launch baseline. This is not an independent committed-range verification.

### Correct — supplementary regression receipts are present

| Receipt | Inspected result |
|---|---|
| `recovery.log:1–3` | All three UI Continue recovery cases pass; same run, no committed resend |
| `smoke.log:24` | **22/22** |
| `phase2.log:24` | **18/18** |
| `gate4.log:48` | **40/40** |

`commands.txt:6–9` records exit 0 for these runs.

### Fixed — original P2 reporting discrepancy

**Closed through fresh evidence and the explicit reporting correction, not by reviewer edits.** Earlier skipped and failed runs remain separate retained evidence.

### Findings

No issues found.

### Limits and unchanged boundaries

This was a read-only receipt review. I ran no tests or applications and made no network/provider requests, owner-profile/key reads, or credential operations.

The recorded approval’s principal build/tooling/proof hashes still match those inspected in the first review; hashes were not independently recomputed. The original live journal still contains only its approval row. Inspected directory listings show the original `live-started` marker but no `restart41-started`, and no new pilot live directory or marker.

## Merge verdict: OK with notes

The report-count P2 is closed. Preserve and disclose the intervening deadline-test failure and missing command exit receipt.

The first review’s technical scope and limitations otherwise stand. This addendum grants **no additional spending or restart authority**, no full-run permission, and no Gate 5 acceptance.