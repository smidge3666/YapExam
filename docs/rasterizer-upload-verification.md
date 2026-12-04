# Rasterizer and upload verification (v5.47)

2026-12-04, Linux built Electron, isolated disposable user-data profiles and loopback-only Vision. See [the implementation plan](../rasterizer-upload-plan.md). No paid calls; PNG remains the production default. The WebP trial is explicit main-only launch configuration (`--analysis-encoding-profile=webp-trial` with a separate `--user-data-dir=...`), pinned at run admission. No same-slot lookahead.

## Local blank evidence

Four runs per encoding profile of a 14-selected-page synthetic question/scheme fixture each committed 14 pages with 8 Vision requests and 6 local blanks. The sparse Malay Roman-part text at three positions (including a margin) and pale-margin ink reached the endpoint in both slots. White pages had no encoded bytes. The AgentLogPanel displayed Images 0 with model, tokens and duration unavailable. Durable records were read via IPC and real image metadata matched the actual endpoint bytes and Chromium-decoded dimensions.

Focused Vitest cases exercise exact-white versus pale/sparse/single-pixel/alpha evidence; initial analysis eligibility only; no encoding/hash for blanks; continuation context through consecutive blanks, excluded/failed/foreign boundaries, retry bounds, re-tagging, conservative pairing, independent attempt and model-call counts, ETA basis, prompt-edit banner and JSONL read/export. Transport cases cover request identity, cap and one fallback, wrong MIME/header/digest/dimensions, invalid blanks and departure.

## Equal-resolution scan benchmark

Actual PDF.js canvas and Chromium encode/decode, four runs per profile (first warm-up excluded). Six selected real scan pages, 18 measured scan renders per profile. Each remained at 1600 px; zero real-scan downsizes. Per-page encoded bytes (identical across repetitions):

| Page | PNG bytes | WebP Q0.90 bytes |
|---|---:|---:|
| Biologi question 13 | 640,031 | 91,210 |
| Biologi question 14 | 767,917 | 122,542 |
| Biologi question 15 | 738,849 | 112,372 |
| Sejarah scheme 12 | 450,120 | 122,256 |
| Sejarah scheme 13 | 378,587 | 103,986 |
| Sejarah scheme 14 | 374,375 | 93,444 |
| Total | 3,349,879 | 645,810 |

Aggregate **5.19× smaller (80.72% fewer bytes)** at equal resolution. These are individually sub-MB PNG pages; not evidence of the target on individual multi-MB real PNGs.

Timing in milliseconds, median / p95, with sample counts:

| Operation | PNG | WebP | n/profile |
|---|---:|---:|---:|
| White readback + full scan | 10.4 / 21.0 | 28.9 / 41.1 | 18 |
| Sparse readback + scan | 11.7 / 20.6 | 13.7 / 27.5 | 24 |
| Sparse encode | 20.5 / 51.9 | 201.35 / 433.3 | 24 |
| Real scan encode | 33.75 / 104.1 | 286.1 / 420.6 | 18 |

The ~5 ms target was missed. White timing includes a small microtask scheduling upper bound. WebP encoding was substantially slower in this environment. No end-to-end live latency improvement is established; retain the exact full scan and do not sacrifice resolution for this trial.

Separate synthetic incompressible cap stress (not included in the ratio): PNG 5,446,341 B at 1600 → 2,224,239 B at 1024; WebP 1,422,484 B at 1600 → 542,832 B at 1024. Each used precisely one fallback; actual endpoint decode 723 × 1024. No real sample needed fallback under the trial cap.

## Departure and release

The integrated offline script passed Close cuts holding the initial encoder, exact-white readback and WebP fallback encoder. A separate strengthened `--close-only` run observed both q:01 and s:01 request delivery before departure and no further admissions. Each of these three cuts observed zero endpoint calls and zero commits, zero retained session file descriptors or PDF workers and released canvas backing stores; the stale blank was explicitly refused (`unknown_run`). A fourth cut held q:01 in loopback Vision and s:01 in the real WebP encoder. Close waited for the already-sent q:01 response; exactly one call and one durable q:01 commit survived, with no s:01 call or q/s:02 request. The next distinct session/run completed 2/2 with two new calls and the old committed set unchanged. Unit cases also assert queued sibling cancellation and stale reply rejection. See `scripts/rasterizer-offline.mjs` for reproducible instrumentation.

Final checks: `npm run typecheck`, `npm test` (659/659, 52 files), `npm run build`, and `git diff --check` passed. The repeated benchmark and strengthened Close run passed on the integrated desktop build; the final rebuild includes the defensive exact-long-edge rounding and empty MIME rejection routing.

## Release limits

No live provider acceptance or anchor recall was measured; do not enable WebP by default. The two-page paid gate requires separate owner approval of positive keyword anchors, provider/model, prompt/settings, and spend ceiling. No Windows test was run. Durable call counts represent recorded attempts; a crash between dispatch and durable checkpoint can remain uncertain under the existing recovery semantics.
