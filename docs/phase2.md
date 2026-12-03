# Phase 2 — PDF viewer and question/scheme shell

**Status: complete and owner-approved, 2026-12-03.** The owner explicitly closed
the pending manual gate in chat. This is an approval decision, not a new measurement
or a claim that previously unverified hardware/platform checks passed.

## Delivered

PDF.js 6.5.438 virtualized question viewer, lazy independent scheme viewer, fixed-slot
Range transport, local worker/cMaps/fonts/WASM, bounded canvas pool and cancellation,
independent scrolling, persisted scheme width and viewer margins, and session/subject
deletion after PDF reader teardown. See the [current architecture](architecture.md#pdf-viewer)
and [master spec](../master-spec.md) for current contracts.

## Subsequent regression evidence

- Phase 3 fixed the zero-width paper layout and stale measurement selectors
  at `bdf4f7b` / `f9543ca`. The Phase 2 suite gained a shell-reachability check (18 rather than 17).
- Clean-build asset staging was corrected in the build command during Phase 3; the old
  14/17 first-clean-build result below remains historical.
- Phase 4d recorded 18/18 Phase 2 checks and three dual 40-page teardown cycles on Linux Mint
  22.3 x86_64. See [Phase 4 verification](handoff/phase4-verification.md). No new tests
  were run as part of the owner's approval.
- Software-rendering frame p95, the historic real-use RSS spike, modest hardware and
  Windows file locking remain recorded limitations, not open approval gates.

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

**Historical limitations (not approval blockers):** Software frame p95 exceeds the 33 ms target under synthetic throttle; real modest hardware and Windows handle locking are unverified. There is **no memory target**. On real hardware, check first-page load, mixed-size pages, scroll and zoom anchoring, narrow/wide layout, both viewers and independent scrolling, persisted scheme width and margins, repeated teardown, and missing/corrupt/password-protected PDFs. Delete only disposable session copies when checking Windows locking.

## Original evidence in Git

The complete pre-consolidation documentation is preserved at commit `1031994903c5073b8502234bffcc65a1556c7fe6`.
Recover the previous combined validation document with
`git show 1031994903c5073b8502234bffcc65a1556c7fe6:docs/foundation-validation.md`.
Earlier pre-consolidation foundation documents remain at `af1e8b6`.

Original Phase 2 documents at `af1e8b6`: `docs/phase2-report.md`,
`docs/phase2-viewer-measurements.md`, and `docs/pdf-viewer.md`.
Use `git show af1e8b6:<path>` to retrieve an original.
