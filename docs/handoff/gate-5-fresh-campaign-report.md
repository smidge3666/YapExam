# Gate 5 — fresh campaign and resource checkpoint

**Incomplete; no new upstream requests.** Scoped campaign commits are `c65f395` and `557540e`, following offline source-fix checkpoint `18f3064` (product correction `fa65507`). Main remains `83093b6`; the persistent execution checkout is `tmp/gate-5/source-corrections/execution`. No Steps 6–7, new dependencies, acceptance waiver or owner verdict.

## Finite campaign and preserved evidence

Spec v4.33 records a fresh medium-only campaign under owner §43. `campaign-source-v433b` binds all four source PDFs, frozen renders/ledgers, build assets, prompts, schemas and measurement tools. It retains both the ten-attempt pilot and the closed four-attempt check as historical evidence: **14 actual prior attempts**, **0/294** new attempts, maximum **308 aggregate** if all remaining allowed attempts are used. Check cap **12**, conditional full cap **282**, at most three attempts per exact page fingerprint. Unused historical allowances cannot carry over.

The closed check's approval, journal, committed output, finished receipt and anchored preparation/admission/witness have pinned hashes. Its source audit remains BLOCK-FULL. The updated controller refuses the old root, preserves the existing one-shot, lease, journal-prefix witness and same-run Continue controls, and still requires a managed independent source verdict on the exact candidate before full preparation. A failed full command on the new root stops on missing check evidence, not an acceptance substitute.

Fresh anchored offline preparation is `campaign-source-v433b/check/preflight-hFKvnq`; `campaign-source-v433b-admission/check/prepared` identifies its approval and proof. It learned and replayed **4/4 exact medium payloads**, three image inputs and one native/text-only input. Main-only credential availability used a synthetic no-transport result. No key was inspected/exported and no real provider request was made. There is no live stage or started marker for this root.

The preceding `campaign-source-v433` preparation was offline-only. A command timeout interrupted its first no-transport availability probe after local replay; the failure and successful retry are retained. The viewer correction then changed measurement bindings, so `v433b` uses a separate new root rather than rewriting those approvals. Neither root sent paid traffic. Distinct rehearsal roots used loopback exclusively.

## Independent review and interruption

[Independent preflight review](review-gate-5-fresh-campaign-preflight.md), managed run `23a91f90-7672-4a1f-bff8-62d345d8b471`, supports the exact bounded check on its inspected candidate, not full/source acceptance. It found a **P1 full-measurement issue**: frame/scroll counts alone did not require overlap with active analysis.

Commit `557540e` starts sampling only after observing `running`, brackets each sample with another same-run `running` read, and reports metrics only between active observations with sustained visible painted question/scheme panes and actual scrolling. Insufficient overlap is labeled unmeasured. Refreshed loopback rehearsal observed Biologi **256 frames, 16.7 ms p95, 86 scroll changes across 4.316 s**, and Sejarah **269 frames, 16.8 ms p95, 89 changes across 4.491 s**. These are natural-GC, unthrottled local rehearsal measurements, not live-provider results. Main traces bind submitted analysis work to renderer OS PID and record Electron GPU feature status; process metrics allow matching renderer RSS.

Follow-up review run `c5d56cbf-2bc6-4172-b66c-e5e5b4077e18` was launched read-only with managed output `review/gate-5-v433b-preflight.md`. The subsequent status call returned **“The ChatGPT user has reached their Subscription Sharing usage limit”**. No final artifact was available at checkpoint. Do not substitute a self-review for that missing independent verdict or claim that the provider failed. Paid check remains unstarted. After the limit resets, recover the retained run or perform the same bounded managed review; do not switch CLIs or reviewer sessions silently.

## Validation

Private receipts are under `tmp/gate-5/source-corrections/`.

| Check | Result |
|---|---|
| `npm run fixtures`; `npm test` | fixtures generated; **721/721**, 53 files, on both `v433` and final `v433b` runs |
| `npm run typecheck`; `npm run build` | PASS on both runs; final rebuild matched all candidate file hashes in the anchored approval |
| Component guard/meter/credential-context tests | **22/22** on both revisions |
| Smoke; Phase 2; built-app Gate 4 | **22/22**, **18/18**, **44/44** on the unchanged product build |
| Refreshed offline learn/replay | **4/4**, no upstream transport |
| Refreshed loopback viewer rehearsal | **4/4 commits**, observed same-renderer active overlap for both pairs |
| Old campaign root / premature full negative controls | refused locally, expected nonzero exits |
| Linux analysed-session Delete | PASS, Close acknowledgement before Delete admission; originals and second session unchanged |

Final regression logs are `v433b-{unit,typecheck,build,components-final}.log`; GUI logs are `v433-{smoke,phase2,gate4}.log`. Fresh preflight/rehearsal logs are `v433b-{check-prepare,rehearsal-prepare,rehearsal-viewer}.log`. Both unsuccessful original preparation and later successful retry remain retained. Root owner lockfile verifies against `owner-lock-before.sha256`; its digest is `c4c9a299b865af3585460ef6af099e37e107a6b30f5b91753c77ebe2596ad8c2`. No source truth changed.

## Heap follow-up — still open

The unmodified built-product lifecycle driver again used one renderer isolate, six warm-up visits, matched 20-cycle blocks **idle → work → work → idle**, forced-GC settled samples and real analysed PDF viewers/overlay. All sampled closed counts (viewers, boxes, canvases, workers, SQLite descriptors) were zero. Delete passed afterwards. Receipt: `v433-lifecycle/lifecycle.json`, command exit **0**.

| Block | Renderer settled heap delta | Main settled heap delta |
|---|---:|---:|
| Idle 1 | −68 B | −245,916 B |
| Work 1 | +175,996 B | +259,640 B |
| Work 2 | +49,472 B | +64,356 B |
| Idle 2 | 0 B | +1,984 B |

An explicitly separate, private diagnostic copy of measurement scripts enabled V8 live-allocation sampling and code-space statistics; it did **not** change candidate tools/build/bindings. Its exit was **0**, Delete passed, counts drained. Work blocks retained renderer **+194,656 / +60,504 B**, main **+247,636 / +65,080 B**. Main code-and-metadata grew **+173,231 / +46,454 B**, while bytecode and external script source sizes stayed unchanged. This is evidence that generated-code metadata contributes, not proof of the entire residual or a steady state. Allocation sampling itself retained substantial inspector allocations and cannot be treated as an uncontaminated leak measurement. Renderer samples include PDF messaging, composition and application/UI allocations. No heap acceptance or unbounded-leak diagnosis is claimed; a retaining-path or bounded-steady-state explanation remains necessary. Diagnostic scripts/results are private under `heap-diagnostic-execution/` and `v433-heap-diagnostic/`, not shipped or committed.

## Next actions

1. Recover/complete the scoped managed preflight follow-up before starting the unstarted `v433b` check; verify its hashes still match.
2. Collect that exact finite check through the existing driver and independently score source output, including actual accepted Biologi own-family geometry and child mark scope. No prior allowance reuse.
3. Only a source-accepted check on identical bindings can unlock the 94-page offline allowlist and full stage. All 36 selected Sejarah pages must finish, with at most one page hitting the 60 s cutoff on any attempt. Preserve per-slot/route timing denominators and unknown pricing.
4. Complete heap diagnosis, full-source tables, live viewer evidence and final independent audit/manual checklist. Gate 5 is not finished; owner disposition remains separate.
