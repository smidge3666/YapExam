# Phase 2 PDF viewer

## Gate 1 spike and contract

`pdfjs-dist` is pinned exactly to **6.5.438**. `npm ls` verifies one React 19.3.0 tree and one Chord 1.5.2 tree. PDF.js 6.5 uses `getDocument`, `PDFPageProxy.getViewport`, `PDFPageProxy.render({ canvas, canvasContext, viewport })`, and `RenderTask.cancel()`; this differs from older signatures and the installed package wins.

The viewer uses PDF.js core, not the bundled PDFViewer. It is instance-scoped: every `PdfViewer` owns its loading task, document proxy, observer, render state, counters, and generation token. A second mount does not share state.

Bytes use the `question://` privileged protocol, whose allowlist currently contains exactly `question`. The URL is `question://<subjectId>/<sessionId>`. IDs are validated with the same 32-hex path-traversal guard used by Phase 1. The handler serves `question.pdf` only and supports HTTP Range with `206`, `Content-Range`, `Accept-Ranges`, and `Content-Length`; range requests are logged as `pdf.range`. IPC ArrayBuffer was not selected because Phase 1 permits 200 MB PDFs and whole-file transfer would duplicate memory across the main/renderer/worker boundary. The protocol keeps bytes streamed and lets PDF.js issue ranges.

PDF.js worker is bundled as the Vite worker asset. `cmaps`, `standard_fonts`, and `wasm` are copied into the production renderer bundle by `scripts/copy-pdf-assets.mjs`; they are local and offline-capable. The renderer sets `useWorkerFetch: true`, `enableXfa: false`, and never enables scripting/evaluation. In PDF.js 6.5 there is no `isEvalSupported` or scripting option in `DocumentInitParameters`; the installed API's safe defaults are retained. CSP adds `worker-src 'self' blob:` because PDF.js worker loading requires it, and production `connect-src` adds `question:` for the local protocol. `script-src` does not gain `unsafe-eval`. Dev retains the existing Vite `unsafe-inline` requirement only; this is unchanged Phase 1 dev tooling, not a production relaxation. No `wasm-unsafe-eval` was required in the installed build.

Gate 1 was measured with `paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf` in both Electron modes. The production and dev probes each rendered page 1 (`canvas: true`, `828×1245`, 10,628 painted alpha samples) with no console errors. First-page timing was **1,096 ms production** and **2,005 ms dev**. `Target.getTargets` measured **0 worker targets before** opening the document and **1 worker target after** (`newWorkers: 1`) in both modes; this is direct Chromium evidence of a real PDF.js worker, rather than the fake-worker fallback. The production worker and renderer assets are bundled: local cMap fetch returned HTTP 200 / 25,439 bytes, standard font fetch HTTP 200 / 19,469 bytes, and wasm fetch HTTP 200 / 220,817 bytes; WebAssembly compilation succeeded. Dev served the same three assets from `http://localhost:5173/pdf-assets/...` with the same byte counts. No remote requests or console errors were observed. Each direct Range probe returned `206`, `Content-Range: bytes 0-65535/8242432`, `Accept-Ranges: bytes`; each main JSONL log contained one `pdf.range` entry. The viewer path also issued a protocol request. The development probe required the dev CSP to include `question:` alongside the existing Vite localhost sources. Windows file-handle behavior is not tested here.

## Contract

Shared types: `src/shared/pdf-viewer.ts`, `PdfRendererLog` in `src/shared/types.ts`, and `renderer:log` in `src/shared/ipc.ts`. Main logs renderer failures through that minimal channel. The viewer public API is:

```ts
<PdfViewer subjectId: string session: SessionSummary onError?: (message: string) => void />
```

The coordinate convention is PDF.js page coordinates: origin at the top-left of the unrotated page, units are CSS points (1/72 inch), clockwise page rotation is supplied by the PDF page but Phase 2 renders the page's default rotation, and CSS coordinates equal the viewport at the selected scale. A future overlay can use page-relative coordinates without changing the viewer.

## Tunables and rationale

All tunables are in `src/app/renderer/pdf-viewer-config.ts`: prefetch margin 700px; 180px hysteresis; hard cap 8 live canvases; 32,000,000 total live canvas pixels; 8,000,000 pixels per canvas; DPR cap 2; render concurrency 2; zoom steps 75/100/125/150/200%; retry cap 2; resize debounce 120ms (resize wiring remains to be completed in the measurement gate). At the per-canvas cap, maximum zoom is clamped to the available pixel budget and therefore becomes mildly blurred rather than refusing to display the page.

Pages are sized from real PDF viewports in batches of four, with page proxies cleaned after dimensions are read. IntersectionObserver activates the prefetch zone. Eviction is counter-enforced and farthest-first; release cancels the task, zeros canvas dimensions, removes the canvas, and calls `page.cleanup()`. Generation tokens prevent stale paints after teardown or document changes.

## Error taxonomy

Missing file, invalid/corrupt PDF, unsupported password-protected PDF, worker failure, and single-page render failure are distinct intended causes. Page failures show an inline retry and are capped. Cancellation is control flow and must not toast. The current shell callback is a temporary visible error hook; final toast routing and per-document distinct-cause dedupe belong to the shell integration gate.

## Ambiguities resolved

- “Leaves viewport” is interpreted as leaving the active prefetch zone, with hysteresis, because rendering outside the zone has no user value and the spec explicitly requires an IntersectionObserver margin.
- Zoom is in scope as minimal discrete zoom because the viewer must preserve page geometry and anchor while resizing; no remembered zoom is persisted.
- PDF bytes use the privileged Range protocol rather than whole-file IPC, for the 200 MB memory bound.
