# Terengganu bitmap timeout — offline verification (v5.51)

**Scope:** Linux Electron, real MPP3 question and scheme PDFs, fresh disposable profiles. No personal credentials, paid provider, or grader used. These checks test acquisition and durable settlement, not extraction accuracy or pairing.

**Subsequent policy change (v5.52):** Empty Vision replies now use the standard two-retry cap. The `q:19` result below records the policy in effect during the smoke test; the live run was not repeated.

## What failed

The retained live evidence (`tmp/terengganu-smoke-{events,renderer-events}.json`) shows `s:13` failing pre-dispatch at 01:06:07.834 UTC and `q:17` at 01:06:13.141. Their late bitmap submissions were refused at 01:06:18.932 and 01:06:19.462 respectively. `q:18` lost the adjacent committed parent (root 8); all three model attempts failed `question sibling without parent`, the last at 01:07:02.232. `q:19` had **one** model dispatch at 01:07:03.007, and an `empty reply` failure at 01:07:05.252. `classifyValidationFailure` and the terminal-code set in `page-errors.ts` deliberately exclude `empty_model_result` from automatic retries. The two-retry cap was not exhausted or skipped accidentally. Explicit page Retry remains available. An empty provider response is not proof of a context error.

Main sends one IPC per admitted page, binding the broker waiter to the sender, run, page, purpose, request ID and render phase. Both slots can wait. Preload registers independent listeners; the bridge serializes render, submit ACK and any fallback on **one FIFO across slots**. Each slot uses its own PDF.js document, not the displayed PDF. A stalled head blocks its sibling, even though the sibling's independent 120 s clock is already running. There was no need to add another queue, worker pool or broker lock.

PDF.js 6.5.438 uses `window.requestAnimationFrame` for incremental display-intent `page.render()` work, including on detached canvases (`InternalRenderTask._scheduleNext`). The production BrowserWindow previously used Electron's default `backgroundThrottling: true`. The retained benchmark launcher uses the production entry point, not a headless rasterizer or a background-render override. A responsive IPC event loop is not evidence of drawing frames.

**Controlled reproduction:** with the old window preference, select just Q17/S13, minimize via the real window IPC, and keep it minimized for 124 seconds. Both requests arrived. Only one of six observed window frame callbacks fired; neither analysis canvas reached readback/encoding. Both broker requests expired at 120 s, with two `page_failed` commits and zero model starts. Bringing the window forward completed the PNG callbacks at +124.60 s and +125.06 s; both late submissions were refused as `unknown_page`. In this run Q was at the FIFO head, not S. This reproduces the mechanism on the actual pages without a damaged PDF, dropped IPC or a model timeout. The live artifacts did not record visibility or frame delivery: they cannot distinguish minimize, occlusion or another interruption of frame delivery on that particular run.

## Change and checks

The production window keeps background frame delivery enabled. This keeps PDF.js display intent (print intent can change page content). The trade-off is that Chromium may continue drawing the window while minimized. The reader cancels a PDF.js task after 20 s **without progress**, joins its rejection before cleanup, and bounds a missing encoder callback. A late callback cannot submit a second result. The existing correlated failure IPC settles the waiter. The broker deadline, one 1024 px fallback, stale-reply checks, and block → abort → drain → close ordering are unchanged.

Rebuild and run `node scripts/rasterizer-offline.mjs --terengganu`. This selects Q4–22, 25–27, 30–32 and S3–15, minimizes the production window, and exercises the real two-slot scheduler, FIFO, PDF.js, PNG encoder, IPC, broker validation and durable tasks. Only the model endpoint is replaced: an isolated loopback server decodes each submitted bitmap and returns a fixture answer. Main's completion log is observed from outside the renderer.

An initial minimized 38/38 pass measured render-plus-encode min/median/p95/max **2.14 / 3.95 / 7.06 / 7.10 s** (context acquisition to PNG callback). Including FIFO wait and open, renderer delivery to PNG callback was **2.14 / 6.65 / 10.74 / 10.81 s**. No fallback was needed.

The final minimized run again committed **38/38**, with 38 distinct 1600 px PNGs decoded (25 Q, 13 S), no fallback and zero failed pages:

| Measured interval (seconds, n=38) | Min | Median | p95 | Max |
|---|---:|---:|---:|---:|
| Detached canvas context to PNG callback | 1.808 | 3.901 | 7.047 | 7.115 |
| Renderer request delivery to PNG callback, including queue and PDF open | 2.036 | 6.668 | 10.790 | 10.912 |
| Delivery to main's model-start log, including digest, broker acceptance and dispatch preparation | 2.074 | 6.701 | 10.864 | 10.940 |

p95 uses nearest rank. The last interval uses wall clocks on the same machine; it is an upper bound on acquisition, not a measurement of model latency. `npm test` passed 677/677 in 53 files; `npm run typecheck`, `npm run build`, and `git diff --check` passed. No Windows or macOS run.

The separate `--close-only` Electron check passed initial encode, exact-white readback, 1024 px fallback encode, mixed provider/bitmap departure, and a fresh session after close. Late blank refused, no stale commit, zero retained PDF workers or session descriptors at the checked departures. Unit tests cover a stalled PDF task, progress renewal, a late encoder callback, and broker expiry followed by a queued sibling and a replacement request for the original page.
