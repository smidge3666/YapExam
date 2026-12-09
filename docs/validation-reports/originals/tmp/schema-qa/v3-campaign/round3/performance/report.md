# Round 3 narrow viewer performance diagnosis
Read AGENTS.MD, doc-map, relevant master-spec §4A.10–11 and §23, architecture, git log/status. Existing controller overlay changes preserved. Baseline built renderer timestamp 16:12; concurrent integrated changes mean subsequent before/after comparison cannot isolate attribution.

Pahang 24/15 pages, fresh isolated headless profile, 1280×860, default filter, 75% question zoom, 4× CDP throttle. Same rAF-driven 0.8 viewport step down/up, 109 question intervals and 13 scheme intervals. Baseline question p95 33.4ms, 1 render/42 cancellations, 194 metric events of which 18 identical consecutive per-document snapshots; scheme p95 16.7ms, 1 render/7 cancellations, 45 events of which 25 identical. Peak sampled RSS 559MiB, after close212MiB, initial182MiB; close passed, blocked log empty. No reproduced teardown defect. Rapid scroll outruns rendering; no proven internal scan decoding root cause. Earlier dwell confirms actual page readiness with slower pace.

Narrow changes in controller: cancellationRequested reset at render start; first cancellation invalidates epoch and calls PDF.js, subsequent callbacks for same task no-op. Existing generation, active window, canvas caps, and disposal checks unchanged. Deduplicate identical metric snapshots before React callback/event dispatch, retaining every changed snapshot and independent toolbar setting. Helper viewer-counters.ts and regression test. Focused PDF unit suite 30/30 pass. No geometry caching, no admission change, no cap change. Integrated build requested from prime; after comparison pending new build. No external calls.

## Integrated post-fix comparison
Build renderer index-K6vVF4Rj.js timestamp 16:39:38. Same rapid.mjs, fresh profile and isolated loopback namespace, same source, viewport, throttle, default filter and 109/13 frame intervals. Exit 0, blocked log empty.

| Metric | Before | After |
|---|---:|---:|
| Question p95 ms | 33.4 | 16.7 |
| Scheme p95 ms | 16.7 | 16.8 |
| Question metric events (duplicates) | 194 (18) | 176 (0) |
| Scheme metric events (duplicates) | 45 (25) | 19 (0) |
| Question renders/cancellations | 1/42 | 1/42 |
| Scheme renders/cancellations | 1/7 | 1/7 |
| Question peak sampled RSS MiB | 399 | 426 |
| Scheme peak sampled RSS MiB | 559 | 635 |
| RSS after close MiB | 212 | 234 |
| Initial RSS MiB | 182 | 182 |

Both runs had zero stale paints/page errors, max three canvases per viewer, question max 3,459,393 pixels, scheme max 122,400 pixels. Both close checks passed; no reproduced teardown timeout. Duplicate events eliminated, but rapid-scroll render starvation unchanged; frame p95 improvement does not establish smooth visible paint. Memory higher on this single run, not a leak finding. Concurrent changes and single-run variability prevent attribution of frame/RSS differences to this patch. No runtime changes in after run. Raw after.log retained.

## Rapid scroll stop-to-visible diagnostic
New scratch regression `rapid-settle.mjs` uses same 4× throttle and 0.8 viewport rAF steps down only, then measures time until every final visible page has a nonblank attached canvas (80×100 sample, >10 dark pixels). Eight-second bounded assertion is a diagnostic liveness bound, not a product latency target. Before cooldown, Q24 4181.7ms after stop (54 frame intervals, 21 cancellations, one render at stop, three at readiness); S13/14/15 903/1118.3/1264.1ms (6 intervals, four cancellations). All visible pages eventually paint; zero stale/errors, caps preserved, close RSS205MiB baseline183, exit0, blocked empty. No permanent starvation, but post-scroll delay substantial compared with earlier isolated dwell Q24 754ms. PDF.js pinned source `build/pdf.mjs:16197,16983–17026` confirms 100ms delayed stream abort after display task cancellation; this establishes potential overlap, not exact worker decode backlog. Implemented narrow non-extending 100ms admission cooldown after actual off-window RenderTask cancellation, with disposal cleanup and latest queue retained. Unit fake timer regression plus existing PDF tests 31/31. Integrated build requested; controlled identical after run pending.

### Cooldown controlled after run — FAIL
Confirmed build index-DNA4J-ec.js 16:54:00. Identical rapid-settle.mjs, loopback namespace, fresh profile. Q24 did not paint within 8000ms vs baseline 4181.7ms; 54 frame intervals both, p95 33.4→66.7ms. Cancellations 21→21, completed renders at settle 3→1, queued jobs 0→3, sampled RSS 339→402MiB (baseline initial183→182). Max Q canvases3 and pixels3459393 unchanged, zero stale paints/errors. Assertion aborted before scheme and close checks; blocked-log read not reached, namespace still prevents external connectivity. No evidence of improved admission; exact root cause remains unproven and single-run concurrent load may confound timing. Recommend revert cooldown only; retain prior dedup and cancellation idempotence. No further runtime edits. Raw rapid-settle-after.log.

### Experimental cooldown reverted
Removed only the ScrollAdmission import/instance, off-window cancellation flags and admission trigger, pump gate and disposal call from controller.ts; removed experimental scroll-admission.ts and scroll-admission.test.ts. Preserved cancellationRequested epoch dedup, sameCounters/lastMetrics suppression, concurrent overlay changes and all desktop diagnostic scripts/logs. Rationale: identical after workload failed Q24 readiness at 8s (before 4181.7ms), no cancellation reduction (21 both), p95 33.4→66.7ms; insufficient evidence to retain the experiment. PDF unit gate `npx --no-install vitest run src/app/renderer/pdf` exit0, 30/30 tests, 5 files, raw cooldown-revert-unit.log. Integrated build pending prime. No further speculative changes or live calls.
