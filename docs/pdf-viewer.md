# Phase 2 PDF viewer

## Gate 1 spike and contract

`pdfjs-dist` is pinned exactly to **6.5.438**. `npm ls` verifies one React 19.3.0 tree and one Chord 1.5.2 tree. PDF.js 6.5 uses `getDocument`, `PDFPageProxy.getViewport`, `PDFPageProxy.render({ canvas, canvasContext, viewport })`, and `RenderTask.cancel()`; this differs from older signatures and the installed package wins.

The viewer uses PDF.js core, not the bundled PDFViewer. It is instance-scoped: every `PdfViewer` owns its loading task, document proxy, observer, render state, counters, and generation token. A second mount does not share state. The v3.5 scope amendment adds a second generic instance for the marking scheme, mounted only after the user opens the side panel; closing the panel unmounts and destroys it.

Bytes use the `question://` privileged protocol. Its allowlist is exactly `question` and `scheme`; the URL is `question://id-<subjectId>/<sessionId>?slot=<slot>` (the `id-` host prefix keeps the host parseable for Electron's `standard` scheme and `pdf.js getDocument`). IDs are validated with the same 32-hex path-traversal guard used by Phase 1, and main selects fixed `question.pdf` or `scheme.pdf` filenames. Both documents use HTTP Range with `206`, `Content-Range`, `Accept-Ranges`, and `Content-Length`. IPC ArrayBuffer was not selected because Phase 1 permits 200 MB PDFs and whole-file transfer would duplicate memory across the main/renderer/worker boundary. The protocol keeps bytes streamed and lets PDF.js issue ranges.

PDF.js worker is bundled as the Vite worker asset. `cmaps`, `standard_fonts`, and `wasm` are copied into the production renderer bundle by `scripts/copy-pdf-assets.mjs`; they are local and offline-capable. The renderer sets `useWorkerFetch: true`, `enableXfa: false`, and never enables scripting/evaluation. In PDF.js 6.5 there is no `isEvalSupported` or scripting option in `DocumentInitParameters`; the installed API's safe defaults are retained. CSP adds `worker-src 'self' blob:` because PDF.js worker loading requires it, and `connect-src` adds `question:` for the local protocol. The installed PDF.js build also requires the narrower `wasm-unsafe-eval` token for WebAssembly compilation; `unsafe-eval` was not added to `script-src`. Dev retains the existing Vite `unsafe-inline` requirement only; this is unchanged Phase 1 tooling, not a production relaxation.

Gate 1 was measured with `paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf` in both Electron modes. The production and dev probes each rendered page 1 (`canvas: true`, `828×1245`, 10,628 painted alpha samples) with no console errors. First-page timing was **1,096 ms production** and **2,005 ms dev**. `Target.getTargets` measured **0 worker targets before** opening the document and **1 worker target after** (`newWorkers: 1`) in both modes; this is direct Chromium evidence of a real PDF.js worker, rather than the fake-worker fallback. The production worker and renderer assets are bundled: local cMap fetch returned HTTP 200 / 25,439 bytes, standard font fetch HTTP 200 / 19,469 bytes, and wasm fetch HTTP 200 / 220,817 bytes; WebAssembly compilation succeeded. Dev served the same three assets from `http://localhost:5173/pdf-assets/...` with the same byte counts. No remote requests or console errors were observed. Each direct Range probe returned `206`, `Content-Range: bytes 0-65535/8242432`, `Accept-Ranges: bytes`; each main JSONL log contained one `pdf.range` entry. The viewer path also issued a protocol request. The development probe required the dev CSP to include `question:` alongside the existing Vite localhost sources. Windows file-handle behavior is not tested here.

## Scope amendment: marking scheme panel

The marking-scheme viewer is lazy: no scheme PDF.js document, worker, or canvas exists while the panel is closed. Opening it mounts an independent `PdfViewer` instance. The two viewers scroll independently; proportional scroll synchronization was removed in v3.6. Closing the panel removes the scheme instance. The scheme pane's width can be dragged and is persisted locally.

## Contract

Shared types: `src/shared/pdf-viewer.ts`, `PdfRendererLog` in `src/shared/types.ts`, and `renderer:log` in `src/shared/ipc.ts`. Main logs renderer failures through that minimal channel. The viewer public API is a generic, instance-scoped component:

```tsx
<PdfViewer
  documentKey: string
  url: string
  label: string
  session: SessionSummary
  onError?: (kind, message, pageNumber?) => void
  actions?: React.ReactNode
/>
```

Question and scheme are mounted as separate instances. The question instance
owns its toolbar: the page indicator, zoom control, and the scheme toggle, with
the session's Close action at the right end; the session's Delete action sits in a
footer strip across the bottom-left of the question pane. The toolbar no longer
renders into the window chrome, and the scheme resize handle stays on the pane
edge. There is no scroll-sync
API: both native scroll containers remain independent. The scheme panel is
opened lazily and its width is a local preference controlled by a drag handle.

The coordinate convention is PDF.js page coordinates: origin at the top-left of the unrotated page, units are CSS points (1/72 inch), clockwise page rotation is supplied by the PDF page but Phase 2 renders the page's default rotation, and CSS coordinates equal the viewport at the selected scale. A future overlay can use page-relative coordinates without changing the viewer.

## Tunables and rationale

All tunables are in `src/app/renderer/pdf-viewer-config.ts`: prefetch margin 700px; 180px hysteresis; hard cap 8 live canvases; 32,000,000 total live canvas pixels; 8,000,000 pixels per canvas; DPR cap 2; render concurrency 2; zoom steps 75/100/125/150/200%; retry cap 2; resize debounce 120ms; idle document cleanup 1500ms. Zoom range is 75–200% over fit-to-width; the viewer margin (0–300px, default 48px) is a separate shell preference. At the per-canvas cap, maximum zoom is clamped to the available pixel budget and therefore becomes mildly blurred rather than refusing to display the page.

Pages are sized from real PDF viewports in batches of four, with page proxies cleaned after dimensions are read. Two IntersectionObservers implement the prefetch zone and the hysteresis exit zone; leaving the exit zone releases immediately. Eviction is additionally counter-enforced and farthest-first, so the canvas and pixel caps hold even if observer callbacks arrive late. Release cancels the task, increments the page generation, zeros `canvas.width`/`canvas.height`, removes the element, and calls `page.cleanup()`. Generation tokens prevent stale paints after teardown, zoom, resize, or document destruction.

## Error taxonomy

Missing file, invalid/corrupt PDF, unsupported password-protected PDF, worker failure, and single-page render failure are distinct intended causes. Page failures show an inline retry and are capped. Cancellation is control flow and must not toast. Shell integration routes real errors to a toast and redacted main JSONL entry, with one toast per distinct cause per document. Cancellation is aggregated and is not toasted.

## Ambiguities resolved

- “Leaves viewport” is interpreted as leaving the active prefetch zone, with hysteresis, because rendering outside the zone has no user value and the spec explicitly requires an IntersectionObserver margin.
- Zoom is in scope as minimal discrete zoom because the viewer must preserve page geometry and anchor while resizing; no remembered zoom is persisted.
- PDF bytes use the privileged Range protocol rather than whole-file IPC, for the 200 MB memory bound.

## Phase 2 amendment (v3.5/v3.6): dual-document viewer

- **`question://` serve + URL shape:** The protocol serves two fixed slots, `question` and `scheme`. Renderer URLs are `question://id-<subjectId>/<sessionId>?slot=question|scheme`. The `id-` host prefix and query-slot form are required because Electron's `standard: true` custom-scheme URL parsing and pdf.js `getDocument({ url })` both need a parseable URL whose host is not a 32-hex bare id; the previous path-segment form (`question://<sub>/<sess>/question`) caused `Failed to parse URL` in the renderer.
- **Separate instances:** Question and scheme are separate `PdfViewer` instances and separate pdf.js documents/workers. They never share canvas, render queue, or page-eviction state.
- **Lazy mounting:** Scheme mounts only while the panel is open. Closing the panel unmounts the scheme viewer, which cancels in-flight renders, destroys the pdf.js document, and releases the scheme worker. Question remains mounted.
- **Independent scrolling:** `PdfViewer` instances expose no sync API. Question and scheme scrolling are independent. The scheme pane is resizable via a persisted local width preference.
- **Idle cleanup:** `idleCleanupMs` defaults to 1500 ms (overridable by `PDF_VIEWER_IDLE_CLEANUP_MS`). Every scroll schedules cleanup; `pdf-viewer-force-cleanup` retries (up to 2 s) while renders are still finishing so pass boundaries cannot silently skip.
- **Two-viewer measurements:** See `docs/phase2-viewer-measurements.md` for the real-use 10-pass table and a manual two-viewer worker/canvas verification. The pass-10 RSS spike in the no-force run is documented as open/deferred.
