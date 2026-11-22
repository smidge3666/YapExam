# Phase 1–2 validation and recovery

Use this with the [desktop foundations guide](architecture.md). The results below are historical baselines, not new runs or approval of Gate 4. The [master spec](../master-spec.md) records package and product decisions; the [Gate 4 handoff](handoff/gate-4-handoff.md) adds the overlay checks.

## Pi Durable recovery

`@earendil-works/pi-durable`, `@earendil-works/chord` and `@earendil-works/pi-ai` are exact-pinned at **1.5.2**. Chord must resolve once; two copies can disagree on `Context` identity. The pinned Chord peer constraint also requires React 19.3.0. See spec §§4A.1–7 for verified package findings; future voice/grading work should use §§4A.3–3b rather than assuming an installed voice extension or a `Judge::evaluate` API.

```sh
npm ls @earendil-works/chord
node scripts/spike-gate.mjs
```

The Phase 1 spike committed a marker, killed the writer with `SIGKILL` (no graceful close), and matched the marker after reopening SQLite in a fresh process. The exercise passed both in Node and inside Electron 45.3.2 main. This is **process-crash** evidence, not a power-loss guarantee (WAL, `synchronous=NORMAL`) or an exactly-once guarantee for external calls.

Before upgrading, run the spike and rehearse app reopen on disposable data with a subject, session PDF copies and provider configuration. Verify they survive, then repeat with the candidate pins and check the dependency tree again. Rehearse recovery of actual in-flight tasks and committed documents for the deployed feature; Phase 3's analysis kill/resume evidence is in the [Gate 3c report](handoff/gate-3c-report.md). Keep a backup and migrate forward only: do not run an older build on upgraded `userData`. Update this record and spec §4A when upgrading.

## Automated desktop and viewer checks

Run on a disposable checkout when regenerating fixtures. `npm run fixtures` generates `fixtures/40-text.pdf` (mixed-size vector/text pages) and `fixtures/40-scan.pdf` (40 synthetic noisy 200 DPI raster pages, 73.9 MiB). Neither is a real-paper accuracy test.

```sh
npm run fixtures
npm test
npm run typecheck
node scripts/copy-pdf-assets.mjs  # stage local assets before the build bundles them
npm run build
node scripts/smoke.mjs
npm run test:phase2
```

The historical Phase 2 close-out at `92511be` reported **30/30 unit**, **22/22 smoke**, **17/17 Phase 2**, and passing typecheck/build. Compare new work against the latest accepted gate, not the historical unit count. `test:phase2` exercises the worker and local cMaps/fonts/WASM, Range transport, close-before-delete for session and subject, plus a toast and log for missing and invalid PDFs. The original viewer spike confirmed a real worker target in dev and production, local asset fetches, and HTTP `206` with a valid `Content-Range`.

**Known first-clean-build gap:** Gate 3c reproduced **14/17** when the build ran before the asset copy, then **17/17** after rebuilding with assets staged. Report the clean and prepared runs separately when testing this gap. A prepared bundle is not proof that packaging or clean-build ordering is fixed.

## PDF viewer regression baseline

From the prepared build above, run the same 40-page fixture with and without forced cleanup. The GPU-enabled comparison leaves off `--no-gpu`:

```sh
timeout 600 node scripts/measure-viewer.mjs --fixture fixtures/40-scan.pdf --throttle 4 --no-gpu --passes 10
timeout 600 node scripts/measure-viewer.mjs --fixture fixtures/40-scan.pdf --throttle 4 --no-gpu --passes 10 --no-force-cleanup
timeout 600 node scripts/measure-viewer.mjs --fixture fixtures/40-scan.pdf --throttle 4 --passes 3
```

Add `--scheme-fixture fixtures/40-text.pdf` to exercise two independent viewers. `--throttle 4` is synthetic CDP renderer slowdown, not a real budget laptop. Default mode samples renderer RSS after acknowledged cleanup; `--no-force-cleanup` samples during real use. Do not compare cleaned retention to live peaks as if they measured the same thing. Count worker targets and canvases separately from RSS.

| Recorded run, synthetic 4× CPU | First page | Frame p95 | Peak canvases / cap | Stale paints | Jump / fling cancels |
|---|---:|---:|---:|---:|---:|
| GPU enabled | 1,741 ms | 19.1 ms | 3/8 | 0 | 3 / 49 |
| Software, 3 passes | 1,618 ms | 45.8 ms | 3–4/8 | 0 | 3 / 50 |
| Software, 10 passes | 1,640 ms | 47.7 ms | 3–4/8 | 0 | 3 / 54 |

- **Cleaned ten-pass software RSS:** 324.9 → 328.0 MiB, 333.1 MiB peak (0.95% growth across the endpoints).
- **Real-use ten-pass software RSS:** peaks by pass (MiB): 378.8, 389.3, 397.9, 380.0, 383.9, 383.2, 395.2, 390.6, **646.6**. The pass-10 spike is deferred/open. This separate run had 56.7 ms frame p95 and zero stale paints.
- **Teardown:** The recorded 20-cycle exercise returned worker targets from 1 to 0 on close, with no orphan wrappers/canvases and end-of-run RSS back to baseline. The two-viewer check saw 1 → 2 → 1 workers as the scheme opened and closed. The script includes a 20-cycle loop; for overlay regression, verify real mounts and closes and capture counts per cycle rather than treating loop count alone as proof.

**Still open:** Software frame p95 exceeds the 33 ms target under synthetic throttle; real modest hardware and Windows handle locking are unverified. There is **no memory target**. On real hardware, check first-page load, mixed-size pages, scroll and zoom anchoring, narrow/wide layout, both viewers and independent scrolling, persisted scheme width and margins, repeated teardown, and missing/corrupt/password-protected PDFs. Delete only disposable session copies when checking Windows locking.

## Original evidence in Git

The full pre-consolidation documents remain at `af1e8b6`. For example:

```sh
git show af1e8b6:docs/pi-durable-recovery.md
git show af1e8b6:docs/phase2-report.md
git show af1e8b6:docs/phase2-viewer-measurements.md
```

That snapshot also contains the former `architecture.md`, `session-model.md`, `model-providers.md`, `pdf-viewer.md` and `rubric-schema.md` under `docs/`. References to their old names in historical gate reports and the verbatim Phase 3 brief refer to those versions.
