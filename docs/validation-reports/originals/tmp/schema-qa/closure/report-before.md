# YapExam — simplified schema pre-release QA and debugging report

**Date:** 2026-12-08 (Malaysia). **Baseline:** `8d373ba` plus the owner's existing dirty schema/UI integration. **Verdict: NO-GO.** This report consolidates both campaign passes; the first-pass report is retained as `tmp/schema-qa/continuation/report-initial.md`. Application and tracked test code were left unchanged; all new diagnostic test variants are under `tmp/schema-qa/continuation/`. The first pass exercised headless tests, the complete corpus viewer and live source-backed samples from all five complete pairs; the continuation completes independent offline and source-audit work with zero additional live calls. Full-paper live extraction and grading remain **BLOCKED** by the three-uncertain-grade guard. Three live grading responses were rejected, two grades refused before dispatch, and no invalid mark was committed in the sampled cases. Five explicitly named E2E subjects retain the original paid-call evidence. Existing routes and user settings were not changed.

## 1. Dataset and source selection — PASS inventory / PARTIAL requested coverage

Persistent manifest: [`test-manifest.json`](test-manifest.json). 13 PDFs, 12 unique SHA-256 hashes, 352 physical pages (301 deduplicated), 5 complete pairs (10 PDFs, 237 physical pages), 3 unmatched files (2 unique). Seven image-only files, no nonzero PDF rotation metadata (0/352), one damaged but readable PDF. Poppler sample rendering 24/24; additional 12 targeted source renders passed. Languages: Malay/English on sampled source pages. No complete Mathematics or Biology pair or authentically rotated grade-bearing source; synthetic rotation fixture now tested separately. Do not count absent coverage as passing.

| Golden pair | Q / scheme physical pages | Live sample (physical pages) | Coverage |
|---|---:|---|---|
| Putrajaya Chemistry | 28 / 19 | q2; s1 | Shared diagram, simple terms, correct/incorrect |
| MRSM Chemistry | 42 / 28 | q6–7; s6 | Roman children, shared polymer diagram, alternatives |
| Pahang Chemistry | 24 / 15 | q1–2; s2 | Scanned bilingual graph, watermark, semantic/partial credit |
| Selangor Set 2 Chemistry | 23 / 18 | q7; s5–7 | Multiple worked solutions across pages, conflicting maxima |
| Johor Physics | 23 / 17 | q5; s3 | Explicit bold/required terms, conditional calculation marks |

Unmatched: both `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES*.pdf` copies are byte-identical; no scheme. `TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf` is a scheme without the question. Putrajaya question p14 has corrupt compressed streams, renders legibly; scheme p13 is visually blank. These are source issues.

## 2. Results matrix

| Area | Status | Fresh evidence and limits |
|---|---|---|
| Schema validation / headless | PASS | 1,028/1,029 tests passed, zero failed, one skipped (opt-in historical Pi migration rehearsal); 88 files passed, one skipped. Parser 32/32, service 16/16, bundled files 10/10, workspace version 10/10, rubric options 4/4, grading 60/60, manual scheme 9/9, Practice store 14/14, capture 6/6, retry-reopen 26/26, staleness 8/8, lifecycle 19/19. |
| Typecheck + production build | PASS | Both exit 0 on the initial campaign; unchanged build reused on continuation. |
| Actual import / persistence | PASS | 5/5 pairs, 10/10 source/destination hashes; picker-token replay refused, 2/2 unique unmatched imports refused, 5/5 pairs persisted across restart. |
| Corpus viewer | PASS (paint criterion) | 8/8 sessions, 352/352 canvases including 237/237 paired pages; zero recorded paint failures. Worst observed wait 835 ms; overlay opening preserved geometry. Canvas presence is not pixel-level fidelity or memory verification. |
| Extended viewer / performance | PASS (bounded viewer) | Continuation passes corrected agent-count assertion, 8 live canvases / 8,071,917 pixels (limits 8 / 32m), 0 stale paints, loading feedback, 0 unexpected network attempts. 4/4 actual synthetic rotation orientations with correct quadrant pixels. See long-viewer stress separately. |
| Motion / overlays | PASS | Three grouped assertions: startup/settings animation, 50%/10% timing/persistence, 75% zoom, overlay geometry/scroll, reduced motion, zero network attempts. |
| General desktop smoke | PASS | 147/147: core 10, providers 19, voice 27, settings 28, editors 27, UX 36. |
| Drawing/handwriting | PASS (offline fixtures) | Prior 25/25, plus 12/12 new multi-page ink persistence, selective erase/undo, zoom/scroll, cancel departure, discard isolation, exact committed text/grade across process restart. Live handwritten recognition/diagram grades BLOCKED by guard. |
| Practice | PARTIAL (real-paper display defect) | Prior 21/21 workflow and 9/9 grade/Normalize checks. MRSM Q3(b) real-paper fixture, 15/15 scripted assertions plus failed visual maximum check (15/16 overall): original 0/2 vs independent Practice 2/2, crop and shared context, idempotency, restart, reanalysis, deletion isolation. Deterministic loopback Vision/Grader, not live accuracy. |
| Failure recovery | PASS (bounded) | Prior 44/44 voice/Formatter, 5/5 retry, 14/14 connected provider. New 10/10 actual crash recovery assertions, 7/7 failure logging/export, 9/9 repair departures, 4/4 raster departure cuts. 92/92 substitute raster pages settled, 68 loopback calls + 24 local blanks; exact historical missing fixtures remain BLOCKED. |
| Rebrand / workspace | PASS | 39/39; older workspace preserved/refused. Disconnected plan 31/31 logged PASS assertions. |
| Manual scheme repair desktop | PASS (current test setup) | 28/28 grouped assertions and 9/9 departure scenarios (10/10 grouped including cleanup). Original test had impossible scroll threshold at 75% and later toast-hit obstruction; new 200% zoom for multi-page fixture and dismissal of prior toast resolves, app unchanged. |
| Extended grading desktop | PASS | 40/40 grouped assertions using scoped Settings selector; 6/6 explicit regrade assertions: revised answer invalidates prior score only, Continue gives 0/1, sibling unchanged, restart preserves grade. |
| UI bug regression suite | PASS (updated fixture) | 25 logged PASS assertions including fresh settings/persistence, filename prefill, rename, press-drag-release, custom provider catalog isolation, typed model ID restart. Corrected obsolete empty-state copy assertion only; original script unchanged. |
| Live extraction | FAIL (sampled); full corpus BLOCKED | 14/14 selected pages eventually committed, independent 20/20 unit audit: 22/22 leaf prompts represented, 20/20 printed question marks, 18/20 printed scheme maxima, 19/20 effective maxima vs scheme (18/20 vs question), 24/29 criterion mark slots, 14/20 materially complete criterion/rule text. Full live papers 0/5; 14/237 physical pages selected, remaining 223 not processed live. |
| Live grading | FAIL | 13 attempted grading cases (11 actual calls + 2 predispatch refusals), 8 matching committed award values, only 7/13 matching both award and denominator, 3 uncertain, 2 predispatch refusals. Johor 2(a) fixture uses abbreviated radiation wording; strict source eligibility ambiguous. |
| Reverse grading | FAIL — feature absent | No renderer action, preload IPC or service operation to clear committed grades alone. Explicit regrading and revision-based invalidation pass but are different. |
| Live Practice / blank answer / full-source comparisons | BLOCKED / NOT TESTED | Real-paper mock Practice isolation passed; maximum display failed; no additional paid dispatch allowed by guard. Actual blank Send live untested; independent source audit covers all retained live output only. |

Headless: `unshare -Urn sh -c 'ip link set lo up && npm test'`; Node v26.13.0; 7.52s. Desktop: `unshare -Un --map-current-user --keep-caps` with loopback and nested Xephyr :94/:95, sandbox intact. Initial root-mapped namespace caused all Electron starts to fail before CDP; this infrastructure fault was corrected, logs preserved under `tmp/schema-qa/attempt1/`. No application behavior was inferred from that failed attempt.

### Desktop commands and exit codes

Run from repository root after setting NVM Node on PATH and starting a dedicated non-root loopback-only Xephyr display as above. All logs are `tmp/schema-qa/<name>.log`.

| Log name | Command | Exit | Interpretation |
|---|---|---:|---|
| corpus-import | `node scripts/paper-corpus-import-offline.mjs test-manifest.json` | 0 | Actual import/restart |
| corpus-viewer | `node scripts/paper-corpus-e2e.mjs` | 0 | All pages |
| pdf-viewer | `node scripts/pdf-viewer-offline.mjs --synthetic --all` | 1 | Obsolete agent count; incomplete final checks |
| paper-motion | `node scripts/paper-motion-offline.mjs` | 0 | PASS |
| smoke | `node scripts/smoke.mjs` | 0 | 147/147 |
| handwriting | `node scripts/handwriting-offline.mjs` | 0 | 25/25 |
| practice | `node scripts/practice-offline.mjs` | 0 | 21/21 |
| practice-grade | `node scripts/practice-grade-offline.mjs` | 0 | 9/9 |
| retry-first | `node scripts/retry-first-offline.mjs` | 1 | Stale schema mock; diagnosed below |
| retry-current-schema2 | `node tmp/schema-qa/retry-current-schema.mjs` | 0 | 5/5 grouped checks with corrected mock only |
| chatgpt-connected | `node scripts/chatgpt-connected-offline.mjs` | 0 | 14/14 logged PASS assertions |
| manual-scheme | `node scripts/manual-scheme-repair.mjs` | 1 | Held-edge drag timeout |
| phase5 | `node scripts/phase5-offline.mjs` | 1 | Appearance palette timeout |
| rasterizer | `node scripts/rasterizer-offline.mjs` | 1 | Missing historical source fixture; BLOCKED |
| phase4 | `node scripts/phase4-offline.mjs` | 0 | 44/44 |
| chatgpt-plan | `node scripts/chatgpt-plan-offline.mjs` | 0 | 31 logged PASS assertions |
| ui-bugs | `node scripts/ui-bugs-offline.mjs` | 1 | Stale empty-state text |
| rebrand | `node scripts/yapexam-rebrand-offline.mjs` | 0 | 39/39 |

## 3. Live source-backed results

Used the existing configured API-compatible Asai route: Vision `asai/gpt-6.1-terra`; Grader and Formatter `asai/minimax-m3.1-flash`. Existing corpus script only admits ChatGPT Plan, so the QA-only copies `tmp/schema-qa/live-qa.mjs --live --smoke` and `tmp/schema-qa/live-targeted.mjs --live --targeted` pinned the actual configured route, checked catalog/hasKey via typed IPC, and captured source evidence and sanitized usage. No credential copy, route change, automatic fallback or production patch. Targeted scope was chosen to detect failures before full dispatch; original full live run was not launched once cumulative three-uncertain threshold was reached. Do not replay uncertain receipts automatically. Guard threshold was 2 new uncertain responses in targeted run because the initial smoke already had one; guard wording reports cumulative three.

| Pair | Selected pages committed | Units observed | Question printed marks | Effective maxima | Source-backed grade outcomes |
|---|---:|---:|---:|---:|---|
| Putrajaya | 2/2 | 3 | 3/3 | 3/3 | 1/2; Q1(a) 1/1, Q1(b) uncertain instead of 0 |
| MRSM | 3/3 | 2 (3 Roman children within 3(a)) | 2/2 | 1/2 | 1/2 score match; Q3(a) 0 with null max, Q3(b) uncertain instead of 2 |
| Pahang | 3/3 after repair | 7 | 7/7 | 7/7 | 5/5 incl. Q1(d) 2→1→0 revisions |
| Selangor | 4/4 | 4 | 4/4 | 4/4 scheme/fallback, one source conflict | 1/2; Q4(a) 1/1, Q4(c) predispatch E_GRADE_GROUP |
| Johor | 2/2 | 4 | 4/4 | 4/4 | 0/2; Q2(a) E_GRADE_RUBRIC, Q2(d) uncertain; guard stopped run |
| **Total** | **14/14** | **20** | **20/20** | **19/20 vs scheme; 18/20 vs question** | **8/13 matching committed scores**, 3 uncertain, 2 predispatch refusals |

The denominator counts displayed units, not individual Roman children or all 55 historical reference roots. Checked unit identity, marks and selected scheme/context evidence against the original sampled pages, not every character or every box. Four complete question roots were sampled (MRSM Q3, Pahang Q1, Selangor Q4, Johor Q2), Putrajaya Q1 and Pahang Q2 partially sampled. MRSM Q3 effective total unresolved; Selangor and Johor sources themselves disagree with printed subtotals. Full root-level 55-root comparison remains unexecuted. Pahang's selected pages contain Q1(a–d), Q2(a–c); no missing Q2(d) claim because its question falls outside the sample. No question IDs hallucinated on sampled pages. Independent continuation audit reviewed all 14 selected original pages and 20 assembled units, including exact source mark/criterion counts, mandatory rules and shared links. Full character-by-character and crop-pixel fidelity cannot be certified from the JSON summaries. See `tmp/schema-qa/continuation/source-audit.md`.

### Individual grade cases

| Case | Expected | Actual | Status |
|---|---:|---:|---|
| Putrajaya 1(a), correct process | 1 | 1 | PASS |
| Putrajaya 1(b), deliberately wrong/unknown | 0 | — | FAIL — uncertain JSON syntax |
| MRSM 3(a), unknown answer | 0 | 0, max unknown | PARTIAL — score correct, maximum missing |
| MRSM 3(b), reuse + reduced waste/production | 2 | — | FAIL — uncertain keyword_count |
| Pahang 1(a), molecule | 1 | 1 | PASS |
| Pahang 1(c), melting temperature from graph | 1 | 1 | PASS |
| Pahang 1(d), full equivalent explanation | 2 | 2 | PASS |
| Pahang 1(d), partial explanation | 1 | 1 | PASS |
| Pahang 1(d), wrong explanation | 0 | 0 | PASS |
| Selangor 4(a), correct definition | 1 | 1 | PASS |
| Selangor 4(c), complete working yielding 51 | 3 | — | FAIL — group_unresolved / E_GRADE_GROUP before dispatch |
| Johor 2(a), definition with “radiation” | 1 harness expectation; strict source credit ambiguous | — | FAIL — E_GRADE_RUBRIC before dispatch |
| Johor 2(d), correct three-half-life calculation | 2 | — | FAIL — uncertain criterion_option |

11 distinct initial answers saved, 2 additional revisions; 4/5 pairs reopened and verified persisted answers/grades. Johor reopen NOT TESTED after guard. Four of five planned case families had a primary source-backed answer, but only Pahang completed additional partial/incorrect variants; MRSM/Selangor variant admission blocked and Johor variants not reached. 11 actual grading calls, 8 committed (all matching expected score); 2 predispatch failures did not consume grader calls. No invalid grade committed. Score/max both established for 7/13 cases. Actual blank/empty Send not covered by live negative text.

## 4. Bug log — release blockers first

The following are reproducible from saved QA test sessions/evidence; do not edit production until a separate fix pass. See raw reports/logs below. Severities refer to release impact, not root-cause certainty.

| ID / severity | Reproduction, observation | Root cause hypothesis / debugging target |
|---|---|---|
| LIVE-001 / High | Putrajaya q2/s1, Q1(b), submit intentionally unknown answer, grade. Expected 0; uncertain `E_GRADE_RESPONSE`. At 04:35:41.168Z `grading.validation=json_syntax`. | Grader returned non-JSON or incomplete JSON; host JSON parser correctly refused. Raw response not retained, do not invent content. Investigate structured output contract on Asai/MiniMax. |
| LIVE-002 / High | MRSM q6–7/s6, Q3(b), submit correct reuse and reduced production/waste explanation. Expected 2; uncertain `E_GRADE_RESPONSE`, `keyword_count` at 04:38:20.894Z. | No mandatory anchors in the two extracted criteria, yet response keyword array count rejected. Inspect Grader prompt and schema response construction; retain host evidence validation. |
| LIVE-003 / High | Johor q5/s3, Q2(d), 72/24 = 3; 80×(1/2)^3 = 10 g. Expected 2; uncertain `criterion_option` at 04:42:25.586Z. | `validateGrade` requires literal option match for multiple anchorless alternatives; a semantically/equationally equivalent response can fail formatting normalization or evidence matching. Verify actual response privately before changing validator; preserve mandatory anchor integrity and printed M2 dependency. |
| LIVE-004 / High | Selangor q7/s5–7, Q4(c). Correct working yields 51, 3 marks; zero flat criteria, `group_unresolved`; E_GRADE_GROUP predispatch. | Vision/host grouping across two scheme pages and multiple alternative worked examples did not resolve. Audit P1/P2/P3 grouping and continuation stitching, no cumulative credit. |
| LIVE-005 / High | Johor q5/s3, Q2(a), abbreviated definition (strict source credit ambiguous). Criterion options empty, E_GRADE_RUBRIC predispatch. Q2(c) also has empty options (not graded). | Repeated bilingual aliases/overlapping bold phrases may be rejected by whole-phrase uniqueness checks. Inspect `verifiedOptions`, source-specific alternatives, anchor extraction. Do not bypass ambiguity. |
| EXTR-001 / High | MRSM q6–7/s6, Q3(a). Source 1+1+2=4, `questionMarks=4`, children correct, but `schemeMaxMarks=null`, effective `maximum=null`; zero grade committed with unknown max. Scheme P1/P2 text lacks the actual printed polymerisation equation example. Q3(b) preserves page-6 stimulus. | Parent maximum inference did not use printed child maxima and question maximum, and equation evidence may be incomplete. Inspect rubric capacity and mark reconciliation; do not sum mutually exclusive options. |
| EXTR-002 / High | Johor scheme p3, Q2(a–c): source explicitly includes reject clauses; Q2(b) requires nucleus wording. Extracted rows omit reject text for a/b/c and b anchors empty. No actual wrong grade demonstrated; b/c not submitted. | Vision did not preserve negative evidence/mandatory wording, potentially making an otherwise admissible rubric too permissive. Add source-specific extraction and independent negative tests. |
| EXTR-003 / Medium | Pahang s2 malformed `criterion.translation` twice then terminal first-pass failure; explicit retry recovered, 6 calls for 3 selected pages. | Translation required to be verbatim suffix; model violated this contract. `boundedValidationFeedback` whitelist does not include `criterion.translation` or `translation` path; investigate whether the exact rejection is lost on retry. |
| EXTR-004 / Medium | Selangor q7/s5–7, Q4(b) prints 1 in both; scheme max null, question fallback resolves 1. Q4(d) question 1, scheme 2, retained `mark_mismatch`, group unresolved. | Q4(b) missing explicit scheme maximum; Q4(d) source conflict genuinely present, review behavior remains untested, not a fabricated mismatch. |
| UI-001 / Low (harness; superseded by §7) | `node scripts/manual-scheme-repair.mjs` in isolated display. After opening unmatched scheme, held-edge drag never reaches p2; `drag` at script line 305, `read` at 321. | Existing reproducible scroll/selection issue or test timing; no model dispatch; capture screen coordinates/scroll state and compare input event handling. |
| UI-002 / Low (harness; superseded by §7) | `node scripts/phase5-offline.mjs`, after nine passing grading assertions, settings Appearance palette selector timeout (line 422, 477, 620). | `OverlayAppearance` still rendered by current source. Could be navigation focus/animation race; inspect actual selected tab and overlay mount, no confirmed palette logic defect. |
| QA-001 / Medium (harness) | Original `retry-first-offline.mjs` first meta parser attempts JSON.parse on separate `<exam_schema_context>` part; mock returns HTTP 500 for all requests. Diagnostic: 15 parse errors, 5/7 failed at watchdog, 0 mock logical calls. | Mock predates schema context. Temporary `retry-current-schema.mjs` selects only JSON text parts and emits options; rerun passed 5/5 retry, Stop, preserved commits, neighbor hashes and fresh-run checks. Original test still fails until fixture updated. |
| QA-002 / Low (harness) | `pdf-viewer-offline.mjs --synthetic --all` expects exactly 3 `.schema-list-item` agents at line 216; current resources contain formatter, grader, handwriting, vision (4). | Obsolete count; preceding viewer checks passed. Budget checks after this assertion not reached. |
| QA-003 / Low (harness) | `ui-bugs-offline.mjs` line 116 expects sentence about subjects holding sessions. Current `App.tsx` intentionally shows just No subjects and Create subject. | Old text assertion, not proof of regression. Remaining UI bug checks not reached. |
| QA-004 / Medium (fixture) | Rasterizer script ENOENT `paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf`; Johor Sejarah scan fixture also absent. | Historical local corpus missing. Restore original fixture or deliberately use a new source with recalibrated expectations. |
| DATA-001 / Medium (source) | Putrajaya q14 reports bad flate stream block headers in Poppler; viewer canvas paints but source completeness unverified. | Corrupt compressed source objects. App should not invent missing content. |
| DATA-002 / Low (source) | Putrajaya scheme p13 blank, Pahang duplicate/missing scheme, Perlis missing question. Johor Q2 scheme footer 4 despite parts summing 5; Selangor Q4(d) printed mismatch. | Dataset issues; maintain independent reference and safe conflict handling. |
| ENV-001 / Low (infrastructure) | Initial root-mapped `unshare -Urn` made Electron exit before CDP with root/sandbox error. | Use `--map-current-user --keep-caps` and loopback; reruns retained sandbox and passed startup. |

## 5. Provider usage and latency

All usage below is measured from the two live reports, not an estimate of unseen requests. 17 Vision starts for 14 selected pages, 5 Formatter requests, 11 Grader dispatches = **33 observed live calls**. Vision completed/failed attempt usage recorded 15/17; two retries lack usage. 5/5 Formatter and 11/11 Grader have reported usage. No external network in offline runs. Mock call counts are script-specific, not included in live cost.

| Role/model | Observed calls | Usage records | Mean reported latency | Input tokens | Output tokens | Reasoning tokens |
|---|---:|---:|---:|---:|---:|---:|
| Vision / Terra | 17 | 15 | 20.912 s (15 records) | 81,567 | 15,519 | 0 |
| Formatter / MiniMax | 5 | 5 | 0.887 s | 10,947 | 248 | 195 |
| Grader / MiniMax | 11 | 11 | 2.079 s | 47,667 | 970 | 129 |
| Total | **33** | **31** | — | **140,181** | **16,737** | **324** |

Cost: **UNKNOWN**; all 31 provider usage records reported `cost:null` and no verified account-specific tariff was available. Do not report $0 for paid calls. Token totals are lower bounds if failed Vision attempts were billed. No uncertain grade was retried. No full-corpus spend was incurred beyond these samples. Reported latency means exclude missing records and are not overall app elapsed time.

## 6. Evidence and debugging handoff

- Manifest: [`test-manifest.json`](test-manifest.json).
- Live JSON (includes actual selected page IDs, extracted question/criteria evidence, grade outcomes, test subject/session IDs and usage events): `tmp/schema-qa/2026-12-08T04-34-53-225Z-live.json` and `tmp/schema-qa/2026-12-08T04-37-48-105Z-live.json`.
- Original safe validation event for LIVE-001 (no raw provider response): `grading.validation`, `json_syntax`, 2026-12-08T04:35:41.168Z; app `yapexam-v2/logs/main.log`. Other validation events included in targeted report.
- Full viewer report: `tmp/overnight-e2e/2026-12-08T04-32-38-587Z-viewer.json` (352/352 canvases).
- Offline logs: `tmp/schema-qa/desktop-a.tsv`, `desktop-b.tsv`, `desktop-extra.tsv`; `headless.log`, `typecheck.log`, `build.log`, individual named script logs, `retry-diagnostic.log`, `retry-current-schema2.log`. Initial root-mapped failed runs retained in `attempt1/`.
- Source images: `tmp/schema-qa/contact.png`, `additional.png`, and `source-{MRSM,Pahang,Selangor,Johor}-*.png`. These are source renders rather than app failure screenshots. First-pass UI failure screenshots were not captured. Continuation captures screenshots and geometry/log diagnostics for failed manual drag, departure and stale Settings assumptions; see §7.
- Test-only harness copies in `tmp/schema-qa` are local diagnostic evidence; tracked application and test code unchanged. Original scripts still require the QA fixture fixes noted above. No build or source patch was committed.

First-pass handoff superseded by the continuation evidence below. The original live stop condition remains in force; no further live calls were made. The original UI failure labels are reclassified below where diagnostic reruns establish a harness issue.


## 7. Continuation — new offline evidence and corrected classifications

All new work uses the unchanged built app, Node v26.13.0, isolated disposable profiles and loopback-only network namespaces. Original scripts and prior logs remain unchanged. Scratch copies update fixture geometry, selectors or provider mock schema only; changes are listed here and in linked supplemental reports. Application/test source and resource diff SHA-256 at continuation start: `92a1220352f373f17910b017b518bfd4136655ba309bacd02c320d7d343f7196`. Final verification below.

| Area | Fresh result | Evidence / exact reproducibility |
|---|---|---|
| Viewer tail and budgets | PASS | `viewer-current.mjs --synthetic`, exit 0; `viewer-current.log` and [viewer report](tmp/schema-qa/continuation/viewer.md). Four filename-only agents, 8 canvases / 8,071,917 pixels, 0 stale, loading seen, independent q49/s31 events. Original 80-page sweep not unnecessarily repeated. |
| Actual synthetic rotation | PASS 4/4 | `viewer-rotated.mjs`, exit 0; `viewer-rotated.pdf` with 0/90/180/270 metadata, correct dominant quadrants TL/TR/BR/BL and portrait/landscape dimensions, 0 blocked requests. Not a real rotated exam pair. |
| Raster / compression / recovery | PASS bounded substitute | `raster-current.mjs`, `raster-mixed.mjs --close-only`, `raster-minimized.mjs --terengganu`; 92/92 successful normal pages, 68 loopback calls, 24 blank pages local, four departure cuts pass. Pahang real scans q/s2–4 substitute absent original fixtures, 2 repeats/profile (rather than 4); six-page minimize IPC case completed, native minimized state not verified. See viewer report for exact MIME, bytes, timing and logs. |
| Extended grading / overlay | PASS 40/40 | `phase5-worker2.mjs`; `grading-phase5.log`. Old global selected-tab query returned underlying Grading tab; scope to `.settings-nav`. All appearance color/opacity/reset/restart and independent disclosure assertions retained. |
| Crash recovery | PASS 10/10 | `phase5-worker2.mjs --gate-8a`; `grading-gate-8a.log`. SIGKILL held second dispatch and SIGKILL after native COMMIT before ACK; exact retained grade, resume only missing tasks, no duplicate grade/dispatch. |
| Failure logging/export | PASS 7/7 | `phase5-worker2.mjs --gate-8b`; `grading-gate-8b.log`. Two loopback 503 failures, one counted toast, safe session-scoped export, cancellation/file failure, no private markers/keys. |
| Regrade | PASS 6/6 | `regrade-worker2.mjs --regrade-worker2`; `grading-regrade.log`. Initial 1/2 and 1/1; revise second answer to incorrect, no dispatch on Send, explicit Continue gives 0/1 on both fragments, first grade unchanged, reopen retains new revision/grade. |
| Manual scheme repair | PASS 28/28 | `manual-adjusted.mjs`, `manual-adjusted-full.log`, exit 0. All 28 grouped assertions reached including multi-page repair, cancel, failed Read, manual edit invalidates stale options, explicit targeted regrading, Restore, scoped fallback 2/2, fresh analysis isolation. 6 local manual Reads, 4 local Grader calls, 3 ordinary Vision pages, 1 discovery. |
| Repair departure | PASS 9/9 scenarios + cleanup | `manual-adjusted.mjs --departure`, `manual-adjusted-departure.log`, exit 0. Close/Switch/Delete × read/open/render. Held endpoint abort, worker termination, descriptor release, no late preview/write; 3 local held Reads, no grader. |
| Handwriting persistence | PASS 12/12 | `ink-persistence.mjs`, `ink-persistence.log`, exit 0. Synthetic 40-page PDF and deterministic two-page continuation, two units, two sessions: actual pen/mouse canvas pixels, eraser and undo per unit, same normalized ink before/after zoom and distant p35 scroll, cancel departure, one scan plus one grader call commits 1/1; clears only selected ink. Confirmed departure discards unsaved strokes by design; other session remains clear; full process restart preserves exact answer and grade, no extra requests. Screens `ink-persistence.png`, `ink-restart.png`. |
| UI regression | PASS 25 logged assertions | `ui-bugs-current.mjs`, `ui-bugs-current.log`, exit 0. Corrected empty-state copy expectation to current minimal copy; original real pointer and provider tests kept. |
| Real-paper Practice | PARTIAL 15/16 | `practice-real.mjs`, `practice-real.log`, real MRSM import, deterministic loopback Vision/Grader. See worker evidence and detailed reconciliation below. |

### Manual repair failure reproduction and diagnosis (supersedes UI-001)

`manual-diagnostic.mjs` preserves original behavior and records hit target, pointer capture, page bounds, scroll extent and screenshot. At default 75% the scheme viewport is 527.53 px high; page heights are 241 px each; `scrollHeight=538`, `clientHeight=528`, maximum `scrollTop=10`. Test insists page 2 top <337.23 px but lowest reachable is 385.47 px. Actual scroll moved 0→10, pointer capture worked and two region marks appeared. This is a geometrically impossible test assertion, not failure of application edge scrolling. See `manual-full.log`, `manual-drag-failure.png`. Separate departure attempt passed Close/read, then hit `toast warning` at start of Close/open; screenshot `manual-departure-failure.png`, log `manual-departure.log`. User-facing toast can cover selection start until dismissed; no confirmed repair defect after dismissal. Test-only adaptation selects normal 200% zoom for multi-page cases (642 px page height and real scroll range), dismisses prior toasts with UI buttons, preserves existing drag and read/apply assertions. Full 28/28 and departure 9/9 pass. Original scripts remain stale; no app fix.

### Other corrected harness failures

- **UI-002 / QA-005 (Low, test)**: old global `[role=tab][aria-selected=true]` picked the paper's Grading tab instead of the floating Settings tab; scoped selector proves actual palette and persistence 40/40.
- **QA-002 (Low, test)**: four bundled agents now include handwriting; fixed count only in diagnostic copy, final viewer budgets passed.
- **QA-003 (Low, test)**: obsolete empty-subject sentence removed in current product; test now asserts actual minimal text and retains icon/action checks. Remaining model-picker/provider/rename checks passed.
- **QA-004 (Medium, fixture)**: original historical biology/history and Terengganu source PDFs absent; substituted Pahang scanned pages with source-specific counts, schema-aware mock and actual raster payload checks. Old mixed raster test expected Settings to leave paper; modern floating Settings keeps call active. Screenshot `raster-webp-failure.png` and main log. Current flow (Stay, Settings, close settings, Close paper, consent) cancels held socket and isolates next session.
- **QA-001 (Medium, test)**: original retry mock parsed schema XML reference text as JSON; corrected local mock passed all five groups in first pass. Remains original script failure until fixed.
- **FEATURE-001 (High, missing requirement)**: reverse grading standalone clear/reset is absent from GradingControls, shared IPC and grade service. See `grading.md` and source lines. Do not conflate with successful regrade or historical-grade invalidation; no endpoint to execute.

### Independent live source audit (no provider replay)

[Per-unit source audit](tmp/schema-qa/continuation/source-audit.md) verified 10/10 source file hashes against historical live inventory and inspected 14/14 admitted source pages (7 question and 7 scheme); 12 old renders match new byte-for-byte. All 20/20 assembled units compared, 22/22 leaf prompts represented (MRSM Roman children). 20/20 question-side marks match (28 total), 18/20 explicit scheme maxima match (29 source marks due Selangor conflict), 19/20 effective maxima vs scheme and 18/20 vs question. Only 24/29 source criterion mark slots retained, 14/20 materially complete positive criterion and explicit rule text; 6 deficient units. 13/13 expected shared figure references and 3/3 cross-page figure links, all stem-source links present; crop pixels and provider payload not available in live JSON. 6/10 explicit alternative-route units fully represented; 1/4 printed reject-rule units retained rules; 0/4 live reject variants tested. 11 scheme-only metadata units outside the chosen Q pages examined, not counted as missing questions or full criteria passes. This audit confirms extraction shortcomings even where page status was `complete`.

| Source area | Actual / expected | Status |
|---|---|---|
| Question leaves/hierarchy | 22/22 visible, all 20 unit IDs | PASS sampled |
| Question print marks | 20/20; 28 marks | PASS sampled |
| Explicit scheme maximum | 18/20; MRSM 3(a) and Selangor 4(b) null | FAIL |
| Effective maximum | 19/20 vs scheme; 18/20 vs question | FAIL; known source conflict |
| Criterion mark slots | 24/29 | FAIL |
| Material criterion/rule text | 14/20 | FAIL |
| Distinct explicit alternative route/form units | 6/10 | FAIL |
| Printed reject-rule text | 1/4 | FAIL |
| Shared figure links | 13/13; 3/3 cross-page | PASS metadata only |
| Source-stem page links | 20/20 | PASS metadata only |
| Live figure crop fidelity | 0/13 independently verified | NOT TESTED (no retained crop bytes) |
| Live reject-rule enforcement | 0/4 independent reject fixtures | BLOCKED |

Reproduction details for LIVE-001–005 and EXTR-001–004 remain in §4. MRSM Q3(a) missing printed equation exemplars is separate from null overall maximum; Johor 2(a) input omitted explicit radioactive modifier, so expected strict credit is ambiguous. Johor grade row identities are inferred from fixture dispatch order plus safe usage events because the guard prevented final rows/reopen; no invented scores. Live grade denominator: 7/13 complete award+max matches; 1/13 award-only with null max; 3/13 uncertain; 2/13 predispatch refused.


## 8. Real-paper Practice, stress and remaining product issues

### Practice isolation — PARTIAL (15/16 distinct checks)

[Detailed Practice evidence](tmp/schema-qa/continuation/practice.md). Actual MRSM pair (42 question and 28 scheme pages) imported byte-identically; deterministic Vision ran two four-page analyses of q5–7/s6, using source-backed Q3(b) criteria. Boundary fixtures are not full-source transcriptions. Source Q3(b) is 2 marks: recycle/reuse plus one printed explanation. Original wrong answer expected/actual 0/2; independent correct Practice attempt expected/actual 2/2, each with one shared diagram. Card count 1 after duplicate save; repeated grading attempt no dispatch. All original answer and grade state unchanged after Practice; saved card/crop/grade unchanged across process restart and fresh source analysis. Source deletion retains Practice data with null source link. Actual PNG crop checked visually against source and by hash. Total 8 loopback Vision + 2 loopback Grader calls, zero other calls/errors. All 15 scripted checks passed, but independent visual review exposed the following defect; combined 15/16, not a full pass.

**PRACTICE-001 / Medium — wrong maximum label.** Reproduce via real MRSM Q3(b), save card and open Practice. UI says `? marks` despite questionMarks=2, schemeMaxMarks=2, original grade max=2 and Practice grade 2/2. `Practice.tsx:297,346` reads only optional `marks.maximum`; update preview at 116/118 likely shares issue. Capture/store already support fallback when `marks` is absent (`practice-capture.ts:135`, `practice-store.ts:357`). Preserve explicitly unresolved maxima rather than indiscriminately overriding them. Evidence: `practice-card.png`, `practice-real-crop.png`, `practice-real.log`, `practice-real-requests.json`. No fix made.

**READY-001 / Medium — investigation, not confirmed user-facing defect.** Attempts 4–5 issued direct answer review immediately after analysis/selection; `E_ANSWER_BUSY` even once with editable textarea. Bounded pre-dispatch retry passed; no premature grade dispatch. Possible renderer readiness vs main admission race. Normal human typing path not independently failed. Evidence `practice-attempt4.log`, `practice-attempt5.log` and associated screenshots. Prior fixture/selectors corrected in test copies only.

### Gate 8c — PARTIAL, functional 10/10 on instrumented rerun, performance FAIL

[Detailed grading/stress evidence](tmp/schema-qa/continuation/grading.md). First 3/10 cycles passed, fourth timed out on initial visible 1/2 score. Instrument-only rerun kept original single click, completed 10/10 cycles (3/3 grouped assertions), one setup grade, no repeated calls, 0 stale paints/errors, max 8 live canvases, released workers/descriptors. Initial closed renderer RSS 188 MiB, maximum live 898 MiB, closed range 230–295 MiB, final closed 248 MiB; no monotonic growth demonstrated. CPU throttled 4x, GPU disabled, nested Linux display: **p95 66.8 ms / 1,820 frame intervals exceeds 33 ms historical target**. Prior historical 66.6 ms does not establish a new regression; native GPU performance untested. No general memory threshold inferred.

**PERF-001 / Medium — software frame budget exceeded.** Run `phase5-worker2-diag.mjs --gate-8c` under the documented environment; inspect `grading-gate-8c-diag.log`. Optimize/profile separately.

**UI-003 / Medium — intermittent score disclosure timeout.** Original `phase5-worker2.mjs --gate-8c` failed cycle 4 (`grading-gate-8c.log`); instrumented rerun did not reproduce, not fixed. Investigate overlay redraw invalidating disclosure or off-pane anchor positioning (`PdfViewer.tsx`, `pdf/controller.ts:#drawOverlay`, `#positionFeedback`). No original screenshot, and diagnostic screenshot hook not triggered. Do not assert root cause or score loss.

### Dataset and all-root source reference audit

[Inventory reconciliation](tmp/schema-qa/continuation/dataset.md), [55-root independent source audit](tmp/schema-qa/continuation/reference-audit.md). All 13 manifest rows match all seven checked fields (91/91), 12 unique hashes, 301/301 unique physical pages freshly rendered (352/352 path-equivalent including duplicate). 141 text-layer pages / 211 without text across paths (210 raster, one blank); 128/237 text-layer paired pages, 109/237 without. Five paired files image-only. Four sideways periodic-table appendices (Putrajaya q27–28, MRSM q41–42), but 0/352 nonzero rotation metadata and no rotated grade-bearing source identified. Synthetic rotation 4/4 supplements viewer coverage only. All 5/5 original complete pairs retained: 4 Chemistry and 1 Physics; bilingual sampled evidence on all 5. No authentic Mathematics/Biology complete pairs or additional complete original pair in accessible roots. One other approved native project root unavailable/changed; no assumption about its contents. No unrelated downloads or synthetic pairs counted toward Golden Set. Existing five satisfy size minimum, not requested subject breadth.

All 55/55 root IDs and original Q/S page ranges independently corroborated. Question mark sums agree with reference 54/55, scheme footer 54/55, unqualified three-way agreement 53/55; scheme-supported reference maxima 55/55 after using Johor row allocations instead of erroneous footer. All 108 image-only paired pages inspected via rendered margins/mark columns; text-layer ranges and root totals checked separately. This is a **source-only root-reference audit**, not per-leaf exhaustive transcription and not actual app extraction of 55 roots. Actual live retained extraction comparison remains 20/20 assembled units on 14/237 physical pages.

**DATA-003 / Medium — printed hierarchy anomalies.** Pahang S5 duplicates Q6(c)(i), S9–10 duplicates Q9(b)(ii); Selangor Q2(b) versus scheme b(i), Q3(b)(i)/(ii) versus scheme a(iii)/b, duplicate Q6(b)(ii) vs scheme b(ii)/b(iii), and Q9(a)(ii) split 3+2 vs aggregate 5. Putrajaya section A header 20 vs sum 60. Johor Q2 footer 4 vs rows 5 and Selangor Q4 question sum 6 vs scheme 7. Reproduce against original pages using ranges and source renders in `reference-audit.md`. Preserve printed ambiguity and fail closed; not automatically application defects. The damaged Putrajaya question p14 reproduced four flate errors despite render exit 0; scheme p13 truly blank. Content completeness of corrupt page unproven.


## 9. Requirement coverage and release gate

| Original requirement | Final status | Scope and remaining limitation |
|---|---|---|
| Manifest and 5–8 authentic Golden Set pairs | PARTIAL | 13/13 inventory entries verified; 5/5 complete pairs retained; missing Mathematics, Biology and authentic rotated grade-bearing sources. |
| All-source independent root references | PASS (root scope) | 55/55 identities/ranges and scheme-supported maxima; 53/55 unqualified printed agreement, conflicts documented. |
| Full corpus import, scroll and paint | PASS (paint scope) | 5/5 pairs, 10/10 hashes, 352/352 canvases; not semantic/crop validation. |
| Schema and integration | PASS (offline scope) | 1,028/1,029 headless (one skipped); build/typecheck pass; 147/147 desktop smoke. |
| Viewer budgets, rotation and raster | PARTIAL | Bounded budgets and synthetic rotation pass; 92/92 substitute raster pages, historical missing fixtures and native minimize state unverified; stress performance fails. |
| Grading, regrade, manual repair and recovery | PASS (offline scope) | 40/40 extended, 6/6 regrade, 28/28 repair, 9/9 departures, 10/10 crash, 7/7 export; no equivalent full live coverage. |
| Reverse grading | FAIL / not executable | FEATURE-001 absent in current app; no grade-only reset control or IPC. |
| Handwriting and drawing | PASS (offline scope) | 25/25 existing plus 12/12 persistence checks; exact answer/grade restart; live recognition and visual-only diagram grading not established. |
| Practice with authentic sources | PARTIAL | 15/16 checks, independent mock grades 0/2 and 2/2 as expected, source isolation preserved; maximum label defect. |
| Full live extraction and source comparison | BLOCKED / sampled FAIL | 14/237 selected pages, 223 not processed; 20/20 retained assembled units audited, 24/29 criterion slots and 14/20 materially complete rule/criterion text. 0/5 full live pairs; no fabricated denominator for unavailable unsampled extraction. |
| Live answers and grading | FAIL / further work BLOCKED | 7/13 complete grade and max matches, 1/13 award-only, 3/13 uncertain, 2/13 refused before dispatch. Three-uncertain guard remains active; blank Send, reject-rule enforcement, further variants and full live Practice not tested. |
| Provider usage and debugging handoff | PASS accounting / cost unavailable | 33 observed initial live calls, 31 usage records, zero additional live calls on continuation; actual costs unavailable. Detailed logs, source comparisons and scratch reproduction scripts preserved. |

### Severity-ranked action list (no fixes applied)

| Priority | Issue IDs | Evidence-based next action |
|---|---|---|
| High | LIVE-001, LIVE-002, LIVE-003 | Diagnose provider output JSON, keyword cardinality and equivalent alternative matching. Preserve safe rejection and no automatic replay. |
| High | LIVE-004, LIVE-005, EXTR-001, EXTR-002 | Resolve group/option ambiguity and printed maxima, preserve mandatory and rejection wording plus equation exemplars. Add source-backed negative and alternative cases. |
| High | FEATURE-001 | Implement standalone grade-only reverse/reset in a separate authorized change; then verify saved answers unchanged. |
| Medium | PRACTICE-001 | Correct effective maximum display without masking explicit unknown/conflicted maxima. |
| Medium | PERF-001, UI-003 | Profile throttled scrolling and capture intermittent disclosure lifecycle; distinguish timing issue from actual grade loss. |
| Medium | READY-001 | Investigate review IPC readiness; not yet confirmed as normal-user failure. |
| Medium | EXTR-003, EXTR-004 | Audit translation retry feedback and explicit scheme maxima/group handling. |
| Medium | DATA-001, DATA-003, QA-001, QA-004 | Preserve damaged/ambiguous source evidence, update reference flags, repair stale mock and restore historical fixtures or document substitutions. |
| Low | DATA-002, QA-002, QA-003, QA-005, UI-001, UI-002, ENV-001 | Maintain source conflict metadata and update stale test setup/selectors/geometry separately. Existing diagnostic passes do not mean original tracked harnesses fixed. |

### Final verdict: NO-GO

Offline independence, import, rendering, persistence, recovery and targeted revision flows have been exercised to the available bounded acceptance scope. Live extraction/grade correctness is not release-ready based on actual source comparisons, reverse grading is absent, Practice label and frame budget fail, and corpus coverage is incomplete. The earlier three-uncertain-grade stop is retained; further live calls are not a permissible way to resolve it. Finish the identified fixes in a separate pass, rerun failing/affected tests, obtain missing authentic source pairs and resume full live validation only after explicit clearance of the stop condition and budget. No claim that the remaining 223 paired pages were semantically processed or that all required tests passed. All new evidence is retained under `tmp/schema-qa/continuation/` alongside original logs. No application code or tracked tests were edited.
