# Phase 3 — Progress

**Status:** Step 0 complete · Step 1 blocking on owner input
**Branch:** `main`
**Spec version read:** v4.0 (bumped at Step 0 from 3.9)

Prompt of record: [`docs/phase3-prompt.md`](phase3-prompt.md)

## Checklist

| Step | Description | Status | Commit | Open questions |
| ---- | ----------- | ------ | ------ | -------------- |
| 0 | Pre-flight: spec/doc/localStorage hygiene | ✅ done | `956f24b` | — |
| 1 | Probe: hybrid analysis go/no-go | ⛔ **blocked** | — | No vision model configured; no Sejarah papers; 29-page scanned paper |
| 2 | Spike + contract (Durable facts, IPC, config) | ⬜ not started | — | — |
| 3 | Build (harness, analysis, schema parser) | ⬜ not started | — | — |
| 4 | UI (session screen, icon, overlay) | ⬜ not started | — | — |
| 5 | Measure (gate) | ⬜ not started | — | — |
| 6 | Spec housekeeping | ⬜ not started | — | — |
| 7 | Report-only: registry check | ⬜ not started | — | — |

## Step 0 — what was found and fixed

**Found missing / wrong (all fixed):**

1. **There is no memory target in the spec at all** — the Phase 2 results existed
   only in `docs/phase2-report.md`. Added spec §4A.11: measurements only, 500 MiB
   dropped by owner, cleaned (324.9→328.0 MiB) and real-use (378.8…646.6 MiB)
   side by side, pass-10 646.6 MiB spike recorded as deferred/open.
2. **"Released" was undefined in the spec** and only implied in code. Added
   §4A.10: leaving the prefetch zone (700 px) **plus** 180 px hysteresis
   (release margin 880 px).
3. **Frame time was one blended number.** Added the GPU (19.1 ms) vs software
   (45.8 / 47.7 ms) split, with software p95 explicitly **open**.
4. **The app-language contract did not exist.** Found two defects:
   - there were **two** string systems (`PDF_VIEWER_STRINGS` + hardcoded English
     in `WindowChrome.tsx`, `App.tsx`), not one module;
   - `pdf-viewer-strings.ts` claimed "English remains the fallback for old Phase 1
     profiles" but `en`/`ms` was a total record — no fallback path existed.
   Added spec §4A.12 and built `src/app/renderer/i18n.ts`: typed `AppStrings`
   (a missing `ms` key is a compile error), English fallback, app language kept
   explicitly separate from the BM/DLP answer medium. Viewer copy now re-exported
   from it, so all Phase 2 call sites are unchanged.
5. **`docs/phase2-viewer-measurements.md`** — the throttling note was broken
   prose ("passed to Electron as `--renderer-process-limit=...` not directly;
   the script uses CDP emulation? (see script)"). Replaced with the measured
   fact: CDP `Emulation.setCPUThrottlingRate`. Restored the cleaned 10-pass
   table, the GPU run table and the 20-cycle leak test.
6. **`docs/architecture.md`** — removed "pairing heuristic" (2 places); the
   Phase 2 v3.5 change had already deleted the heuristic. Also fixed a
   contradiction: the doc said viewer controls live in the viewer toolbar while
   v3.7 moved them into the window chrome.
7. **`docs/model-providers.md`** — added the per-subject-override-else-global
   rule with a truth table, plus "Use global (default)" semantics (clears the
   override, never copies the value) and image-input capability handling.
8. **localStorage keys were split across 3 files in 2 naming conventions**
   (`spm-harness-*` and `spm.schemePaneWidth`). Unified in
   `src/app/renderer/storage.ts` with one legacy-key migration.</dev/null>

## Open questions (blocking)

1. **No vision model is configured.** `providers.json` has one provider (`asair`,
   `https://serveras.click/v1`) with models and keys, but `settings.json` does not
   exist, so `roleRouting` is empty and **no role has a model**. Step 1 says "use
   the model I configured for the vision role" — that model does not exist yet.
   I will not choose a model for you (no default models, rule 12).
2. **No Sejarah papers.** `paper-pdfs/` contains only
   `2026 Selangor Biologi K2 Set 1.pdf` and `2026 Selangor Biologi K2 Skema.pdf`.
   Step 5 requires "my real Biologi AND Sejarah papers with schemes". I can also
   not verify "If Sejarah differs [Bahagian A/B/C], STOP and ask" without them.
3. **Nothing in the supplied papers is digital except the scheme.** Measured with
   `pdftotext` (see below): the question paper is a **29-page CamScanner scan**
   (0 extractable characters on 27 of 29 pages). Only the scheme is digital.

## Measurements taken at Step 0 (no dependencies added)

`pdfinfo` / `pdftotext` from poppler-utils, used as a **developer tool only** —
not a dependency, not shipped, no app code path calls it (spec §4A.13).

| File | Producer | Pages | Page size | Extractable chars |
|---|---|---:|---|---|
| `2026 Selangor Biologi K2 Set 1.pdf` (question) | CamScanner / intsig | 29 | 1271 × 1912 pt | **84** total; 0 on 27 pages |
| `2026 Selangor Biologi K2 Skema.pdf` (scheme) | Microsoft Word 2019 | 29 | 544 × 849 pt | **25,471** total; 249–1,424 per page |

The scheme prints **`BAHAGIAN A`**, **`BAHAGIAN B`**, **`BAHAGIAN C`** (verified
in extracted text). So the owner's "both use Bahagian A/B/C" holds for Biologi;
Sejarah is unverified.

**Consequence for the hybrid design:** on the owner's actual Biologi set, the
digital path applies to the **scheme (29 digital pages)** and the vision path to
the **question paper (29 scanned pages)**. The "one PDF may mix both" case is not
represented in the supplied files, and there is **no real scanned-scheme page**
for the probe — that part of Step 1 will have to be a declared simulation.

## Assumptions carried in

1. **Step 0 fixes are pre-flight hygiene, not Phase 1/2 redesign.** No Phase 1 or
   Phase 2 decision was reopened; the localStorage and string-module changes are
   behaviour-preserving refactors (legacy scheme-width key migrates on read).
2. The spec's `heading_pattern` examples are single strings; the Phase 3 brief
   requires string-or-list. I will implement string-or-list and record it in 4A
   at Step 6 rather than changing §16 now.

## Known items to report at the end

- shared-stimulus handling
- in-progress icon
- staleness behaviour
- cost estimate availability
- where pages are rasterised
- question-to-scheme drift flagging
- which YAML dependency
