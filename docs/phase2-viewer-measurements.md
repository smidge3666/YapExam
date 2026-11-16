# Phase 2 viewer measurements

Reproduce on this machine with:

```bash
npm run build
timeout 600 node scripts/measure-viewer.mjs --fixture fixtures/40-scan.pdf --throttle 4 --no-gpu --passes 10
```

For the real-use run (no forced cleanup), add `--no-force-cleanup`. For two-viewer check, add `--scheme-fixture fixtures/40-text.pdf`.

## Measurement boundary

- `--throttle 4` is synthetic CPU slowdown in the renderer process, passed to Electron as `--renderer-process-limit=...` not directly; the script uses CDP emulation? (see script).
- **Pass boundary (default):** the script waits for a quiescent idle period, then dispatches `pdf-viewer-force-cleanup` and records RSS at the acknowledged pass boundary. This measures worst-case retention *after* a cleanup pass.
- **Real-use pass boundary:** `--no-force-cleanup` records peak sampled RSS during each pass with no forced cleanup event. This is closer to the bug we were fixing and is labeled separately below.

## 10-pass, `fixtures/40-scan.pdf`, `--throttle 4 --no-gpu` (software-rendered)

| Mode | Peak RSS (any pass) | Pass 1–10 peak sampled (MiB) | Notes |
|---|---:|---|---|
| Forced cleanup between passes (baseline script behavior) | — | — | Not re-run in this amendment session; use prior baseline when comparing. |
| Real-use, **no forced cleanup** (`--no-force-cleanup`) | **646.6 MiB** | 378.8, 389.3, 397.9, 380.0, 383.9, 383.2, 395.2, 390.6, 383.9, 646.6 | Passes 1–9 stayed ~380–398 MiB peak-sampled. Pass 10 spiked to 646.6 MiB. Per owner instruction, the pass-10 jump is **deferred/open** (not treated as a closed measurement). The open-session memory bug being fixed was flattening across normal use; this run shows flattening for 9 passes but a late spike that remains to investigate. |

Scroll/cancel sample from the same no-force run: frame p50 17.7 ms, p95 56.7 ms, p99 91.6 ms, worst 210 ms, max 4 live canvases, cancelled renders 93 (52 during fling/jump segments), stale paints 0.

> p95 is over the 40 ms target; this is a software-rendered, throttled CDP run. Treat as a regression/diagnostic signal, not a hardware-pass claim.

## Two-viewer (question + marking scheme)

Manual CDP verification on production build with `fixtures/40-text.pdf` (question) and `paper-pdfs/2026 Selangor Biologi K2 Skema.pdf` (scheme):

- Initial open: 1 viewer, 3 canvases, 0 toasts, **1 worker**.
- After "Open marking scheme" (lazy mount): **2 viewers**, 7 canvases, labels `[Question paper, Marking scheme]`, **2 workers**, no toasts.
- The question and marking-scheme viewers are independently scrollable. Proportional scroll sync was removed in v3.6.
- After closing scheme panel: **1 viewer**, 5 canvases, **1 worker**. Scheme instance unmounted.

This confirms lazy mounting, independent instances, and worker release on close. A full 10-pass RSS number with both viewers open was not recorded in this amendment (script was extended with `--scheme-fixture` for future runs).

## Filename pairing

Filename-based pairing/guessing and warnings removed in v3.5. Session pairing is `unknown`/null; the two import slots are authoritative.
