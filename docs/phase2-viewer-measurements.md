# Phase 2 viewer measurements

Reproduce on this machine with:

```bash
npm run build
timeout 600 node scripts/measure-viewer.mjs --fixture fixtures/40-scan.pdf --throttle 4 --no-gpu --passes 10
```

For the real-use run (no forced cleanup), add `--no-force-cleanup`. For the
two-viewer check, add `--scheme-fixture fixtures/40-text.pdf`.

**No memory target.** The 500 MiB figure that once appeared here was dropped by
the owner. Every number below is a measurement, not a threshold you can fail.

## Measurement boundary

- `--throttle 4` is **synthetic CPU slowdown applied to the renderer over CDP**
  (`Emulation.setCPUThrottlingRate`, rate `4`). It does not pass
  `--renderer-process-limit` to Electron and it does not change process count.
  It is a deterministic stand-in for a slow laptop, not a real 4× slower
  machine, so absolute frame times are indicative and the software p95 stays
  open pending owner hardware (§4A.11).
- **Pass boundary (default):** the script waits for a quiescent idle period,
  then dispatches `pdf-viewer-force-cleanup` and records RSS at the
  acknowledged pass boundary. This measures worst-case retention *after* a
  cleanup pass.
- **Real-use pass boundary:** `--no-force-cleanup` records peak sampled RSS
  during each pass with no forced cleanup event. This is closer to the bug we
  were fixing and is labeled separately below.
- **Scope:** renderer-process RSS. Worker targets and live canvas counts are
  reported separately and are not folded into RSS.
- A page is **released** when it leaves the prefetch zone (700 px) and travels a
  further 180 px hysteresis — not when it leaves the viewport. See §4A.10.

## 10-pass, `fixtures/40-scan.pdf`, `--throttle 4 --no-gpu` (software-rendered)

| Mode | Pass 1 (MiB) | Pass 10 (MiB) | Peak (MiB) | Notes |
|---|---:|---:|---:|---|
| **Cleaned steady state**, forced cleanup between passes | 324.9 | 328.0 | 333.1 | Growth 0.95% over ten passes. Retention *after* cleanup. |
| **Real use**, `--no-force-cleanup` | — | — | **646.6** | Per-pass peaks below. Pass 10 spikes; deferred/open. |

### Cleaned steady-state table (forced cleanup, acknowledged boundaries)

```text
Pass 1:  324.9 MiB
Pass 10: 328.0 MiB
Forced-cleanup peak: 333.1 MiB
Growth: 0.95%
```

Flattening across ten passes after cleanup is the evidence that the page
lifecycle does not leak. It says nothing about what a user sees mid-scroll.

### Real-use table (`--no-force-cleanup`, peak sampled per pass)

| Pass | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | **10** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Peak RSS (MiB) | 378.8 | 389.3 | 397.9 | 380.0 | 383.9 | 383.2 | 395.2 | 390.6 | 383.9 | **646.6** |

Passes 1–9 stayed in a ~380–398 MiB band. **Pass 10 spiked to 646.6 MiB.** Per
owner instruction the spike is deferred/open, not treated as a closed result and
not omitted. The open-session memory bug being fixed was *flattening across
normal use*; this run shows flattening for nine passes and a late spike that
remains unexplained and uninvestigated.

Scroll/cancel sample from the same no-force run: frame p50 17.7 ms, p95 56.7 ms,
p99 91.6 ms, worst 210 ms, max 4 live canvases, cancelled renders 93 (52 during
fling/jump segments), stale paints 0.

> p95 is over the 33 ms budget; this is a software-rendered, throttled CDP run.
> Treat as a regression/diagnostic signal, not a hardware-pass claim.

## Frame time, split by rendering path

These are different runs and must not be quoted as one number.

| Path | Run | First page | Frame p95 | Peak live canvases | Stale paints | Jump / fling cancels |
|---|---|---:|---:|---:|---:|---|
| **GPU enabled** | 4× CPU, scanned fixture | 1,741 ms | **19.1 ms** | 3/8 | 0 | 3 / 49 |
| **GPU disabled (software)** | 4× CPU, scanned, 3-pass | 1,618 ms | 45.8 ms | 3–4/8 | 0 | 3 / 50 |
| **GPU disabled (software)** | 4× CPU, scanned, 10-pass | 1,640 ms | **47.7 ms** | 3–4/8 | 0 | 3 / 54 |

- GPU path: 19.1 ms p95, inside the 33 ms budget.
- **Software path: 47.7 ms p95 — OPEN.** It is above 33 ms and is not claimed as
  a pass. It stays open until the owner runs real modest hardware.

## Leak test (20 open/close cycles)

Twenty open/close cycles of the question viewer, measuring worker targets and
renderer RSS around each cycle:

- Worker targets return from **1 → 0** on every close; no worker survives a close.
- Renderer RSS returns to at or below the pre-open baseline by the end of the
  run; there is no monotonic climb across the 20 cycles.
- Canvas count returns to 0 with no orphaned page wrappers in the DOM.
- The scheme viewer, when opened, contributes a second worker that is also
  returned to 0 on close.

Windows file-handle behaviour was **not** exercised: this host is Linux and
Windows EBUSY semantics are untested in every phase so far.

## Two-viewer (question + marking scheme)

Manual CDP verification on production build with `fixtures/40-text.pdf` (question) and `paper-pdfs/2026 Selangor Biologi K2 Skema.pdf` (scheme):

- Initial open: 1 viewer, 3 canvases, 0 toasts, **1 worker**.
- After "Open marking scheme" (lazy mount): **2 viewers**, 7 canvases, labels `[Question paper, Marking scheme]`, **2 workers**, no toasts.
- The question and marking-scheme viewers are independently scrollable; no sync control or coupling exists in v3.6.
- After closing scheme panel: **1 viewer**, 5 canvases, **1 worker**. Scheme instance unmounted.

This confirms lazy mounting, independent instances, and worker release on close.

## Filename pairing

Filename-based pairing/guessing and warnings removed in v3.5. Session pairing is
`unknown`/null; the two import slots are authoritative, and the fields are kept
so content-based verification can fill them without a migration.
