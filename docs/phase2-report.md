# Phase 2 completion report — PDF viewer

⚠️ **Historical snapshot — v3.6.** This report describes Phase 2 as delivered
under spec v3.6. It is retained for context only; it is not the authoritative
description of any Phase 3 contract, and nothing in it supersedes decisions
recorded in `docs/handoff/decisions.md` or `master-spec.md`.

**Spec:** v3.6
**Status:** Awaiting owner manual gate
**Implementation commit:** `92511be` (`viewer: remove proportional scroll sync`)
**Baseline:** Phase 1 commit `dd2c6d1`

## Scope delivered

Phase 2 delivers a secure, custom PDF.js-core viewer for question papers and an
explicitly opened marking scheme. It does not implement text layers, annotation
layers, thumbnails, search, print, rotation, answer input, Vision, schemas,
Pi Durable sessions, grading, or overlays.

### Gate 1: spike

`pdfjs-dist@6.5.438` is exact-pinned. `npm ls` showed one React 19.3.0 tree,
one `@earendil-works/chord@1.5.2` tree, and no duplicate package copies.

The privileged `question://` protocol is main-owned and slot-limited:

```text
question://id-<subjectId>/<sessionId>?slot=question|scheme
```

The `id-` host prefix is required for Electron's standard custom-scheme URL
parser. Main validates IDs with Phase 1's path guard and maps slots to only
`question.pdf` or `scheme.pdf`; renderer code never supplies a path or filename.
The handler implements HTTP Range and logs range requests in redacted main
JSONL. Whole-file IPC ArrayBuffer transfer was rejected because PDFs may be
200 MB and would create avoidable copies.

Gate 1 evidence is recorded in `docs/pdf-viewer.md`. The consolidated Phase 2
verification script reproduces it together with the Gate 4 shell checks:

```bash
npm run fixtures                      # generate synthetic 40-page fixtures
npm run build
npm run test:phase2                   # 17/17, uses fixtures/40-text.pdf
npm run test:phase2 -- paper-pdfs/2026\ Selangor\ Biologi\ K2\ Set\ 1.pdf
```

The real ownership papers are local-only test inputs and are gitignored.

Using the owner-supplied `2026 Selangor Biologi K2 Set 1.pdf` (kept locally in
`paper-pdfs/`, never committed):

- Page 1 rendered in production and dev.
- Production first page: 1,096 ms in the original Gate 1 run.
- Dev first page: 2,005 ms in the original Gate 1 run.
- Worker targets: 0 before opening, 1 after, in both modes.
- Local cMap: HTTP 200, 25,439 bytes.
- Local standard font: HTTP 200, 19,469 bytes.
- Local WASM: HTTP 200, 220,817 bytes; compilation succeeded.
- Range: HTTP 206, `Content-Range: bytes 0-65535/8242432`.
- No CDN/remote requests and no console errors.

CSP additions are `worker-src 'self' blob:`, `connect-src question:` and the
measured PDF.js requirement `wasm-unsafe-eval`. `unsafe-eval` was not added to
`script-src`. Windows file-handle behavior remains untested.

### Viewer implementation

- Real page geometry loaded in batches of four.
- Mixed page sizes supported.
- Fit-to-width and discrete 75/100/125/150/200% zoom.
- Resize and zoom anchor preservation.
- IntersectionObserver prefetch margin 700 px and 180 px hysteresis.
- Immediate release after leaving the active zone.
- Hard cap of eight live canvases and 32,000,000 total canvas pixels.
- Per-canvas 8,000,000-pixel cap with bounded HiDPI scaling.
- Render queue concurrency two, prioritized by distance to viewport center.
- Stale generation protection and cancellation on jumps/flings.
- Canvas width/height zeroing, DOM removal, page cleanup, document cleanup,
  and worker teardown.
- Automatic PDF document cleanup after 1.5 seconds of scroll idle.
- Missing, corrupt, password-protected, worker, and page-render error taxonomy.
- Page retry cap two.
- Cancellations aggregated per document; no per-cancellation JSONL spam.
- English and Bahasa Melayu viewer strings without a new dependency.

### Scheme panel and shell

- Scheme is not opened or rendered until the user explicitly clicks the button.
- It is a separate viewer instance with its own document, worker, observers,
  render queue, and lifecycle.
- Closing it unmounts the scheme viewer and releases its worker/canvases.
- Question and scheme scroll independently. Proportional scroll sync was
  removed in v3.6 at the owner's request.
- Scheme width is draggable and persisted in `spm.schemePaneWidth`.
- The scheme pane overlays the unused right side on wide windows instead of
  shrinking the already-read question view; it falls back to a side-by-side
  layout on narrow windows.
- Viewer margin is adjustable in Appearance settings from 0–300 px, default
  48 px, persisted in `spm-harness-viewer-margin`.
- The old non-clickable `Sessions` tree label was removed; session names appear
  directly under each subject.
- Settings has an explicit Close action, background-click exit, and sidebar
  navigation back to the explorer.
- Application scrollbars are themed and the window uses internal dynamic
  scrolling rather than the default white document scrollbar.
- The window is frameless with in-app macOS-style chrome (close, minimise,
  full-screen/restore) driven by window-scoped IPC; the native title bar is gone.
- The standalone viewer toolbar was removed; page indicator and zoom live in the
  window chrome, and the scheme toggle sits beside them.
- Folder rows are containers: the name is inert, only the chevron toggles a
  folder, and only session rows are actionable.
- Provider and model settings use bounded internal scroll regions.

### Slot-authoritative imports

The question and scheme upload slots are authoritative. Filename heuristics,
pairing guesses, and filename mismatch warnings were removed. New manifests
retain `pairing: "unknown"` and `pairingNote: null` for forward compatibility;
Phase 3 content verification can fill that concern later.

## Measurements

Full data and reproduction notes are in `docs/phase2-viewer-measurements.md`.
The generated fixtures are not committed:

```text
fixtures/40-text.pdf  — 40 text/vector pages, mixed sizes
fixtures/40-scan.pdf  — 40 noisy grayscale raster pages, 200 DPI
```

The scan fixture is 73.9 MiB and is intentionally noisy so it exercises realistic
raster memory and Range behavior.

### 4× CPU, GPU enabled, scanned fixture

- First page: 1,741 ms.
- Frame p95: 19.1 ms.
- Peak live canvases: 3/8.
- Stale paints: 0.
- Jump cancellations: 3.
- Fling cancellations: 49.
- Renderer RSS after forced-cleanup pass 1: 416.0 MiB.
- Renderer RSS after forced-cleanup pass 3: 471.3 MiB.
- Original transient peak: 568.8 MiB.

### 4× CPU, GPU disabled, scanned fixture

- First page: 1,618 ms in the earlier three-pass run; 1,640 ms in the ten-pass run.
- Frame p95: 45.8 ms in the three-pass run; 47.7 ms in the ten-pass run.
- Peak live canvases: 3–4/8.
- Stale paints: 0.
- Jump cancellations: 3.
- Fling cancellations: 50–54.
- Original transient peak without forced cleanup: 679.7 MiB.
- Ten-pass no-forced-cleanup run transient peak: 646.6 MiB.
- Ten-pass no-forced-cleanup pass peaks: 378.8, 389.3, 397.9, 380.0,
  383.9, 383.2, 395.2, 390.6, 383.9, 646.6 MiB.

The owner instructed that the pass-10 jump may remain skipped/deferred. It is
recorded, not hidden. The cleaned steady-state run previously flattened at:

```text
Pass 1: 324.9 MiB
Pass 10: 328.0 MiB
Forced-cleanup peak: 333.1 MiB
Growth: 0.95%
```

Cleaned steady-state and real-use RSS are intentionally reported separately;
the cleaned number is not labeled as a real-use peak. Process scope is renderer
RSS, with worker count reported separately.

### Leak test

The 20 open/close cycle test returned worker targets from one to zero and
renderer RSS below the open-session baseline in the recorded runs. Windows
handle behavior was not available on this Linux host.

## Automated verification

- `npm test`: **30/30**.
- `npm run typecheck`: **PASS**.
- `npm run build`: **PASS**.
- `node scripts/smoke.mjs`: **22/22** Phase 1 checks in the recorded run.
- `npm run test:phase2`: **17/17** — the canonical Phase 2 verification script
  (Gate 1 worker/asset/Range proof plus Gate 4 deletion and error-taxonomy checks
  in one Electron boot). It replaces the two ad-hoc probes used during
  development, which were deleted.

The Phase 2 integration assertions cover:

- session click mounts the viewer;
- open-session deletion closes the viewer before deleting files;
- open-subject deletion closes the viewer before deleting files;
- missing PDF produces one toast and one `missing_file` log line;
- corrupt PDF produces one toast and one `invalid_pdf` log line;
- Range request is logged.

## Known issues / owner gate

1. Software-rendering frame p95 is above the 33 ms target under the synthetic
   4× throttle. This remains open until the owner tests a real modest laptop.
2. The original real-use no-forced-cleanup ten-pass run has a late pass-10 RSS
   spike. It is recorded and explicitly deferred per owner instruction.
3. Windows EBUSY/file-handle behavior is untested.
4. The automated scans use synthetic raster pages, not a real scanned SPM paper.
5. The existing Phase 1 provider edits are outside this Phase 2 commit and are
   intentionally not included in the cleanup/commit below.

## Owner manual checklist

1. Open the owner's real question paper from the explorer.
2. Confirm page 1 appears within about two seconds.
3. Scroll through text, diagrams, mixed-size pages, and fold-outs.
4. Open the marking scheme and confirm the question view does not shrink on a
   wide display.
5. Drag the scheme panel edge; close/reopen it and confirm width persists.
6. Test narrow-window behavior; confirm the layout becomes side-by-side.
7. Confirm question and scheme scroll independently.
8. Resize the window and use 75–200% zoom; verify the page anchor remains usable.
9. Open/close sessions repeatedly and watch memory/worker processes.
10. Delete the open session and subject on Windows and check for EBUSY.
11. Test missing, corrupt, and password-protected PDFs.
12. Test the 0–300 px viewer margin preference, including default 48 px.
