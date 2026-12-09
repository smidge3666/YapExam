# YapExam — simplified schema pre-release QA and debugging report

**Date:** 2026-12-08 (Malaysia). **Baseline:** `8d373ba` plus the owner's existing dirty schema/UI integration. **Verdict: NO-GO.** Application source was not modified. The campaign ran the headless suite, real PDF import/rendering, desktop acceptance and live source-backed samples on all five complete pairs. Full-paper live extraction and grading are **BLOCKED** by the campaign's repeated-uncertain-grade guard; do not describe this report as full-paper acceptance. Three live grading responses were rejected, two other grades were refused before dispatch, and no invalid mark was committed. All test commands and nested displays have exited. Existing user settings/routes were not changed; five explicitly named E2E subjects in the v2 profile retain the paid-call evidence for debugging.

## 1. Dataset and source selection — PASS

Persistent manifest: [`test-manifest.json`](test-manifest.json). 13 PDFs, 12 unique SHA-256 hashes, 352 physical pages (301 deduplicated), 5 complete pairs (10 PDFs, 237 physical pages), 3 unmatched files (2 unique). Seven image-only files, no nonzero PDF rotation metadata (0/352), one damaged but readable PDF. Poppler sample rendering 24/24; additional 12 targeted source renders passed. Languages: Malay/English on sampled source pages. No complete Mathematics or Biology pair or rotated-PDF fixture. Do not count absent coverage as passing.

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
| Typecheck + production build | PASS | Both exit 0 on this continuation. |
| Actual import / persistence | PASS | 5/5 pairs, 10/10 source/destination hashes; picker-token replay refused, 2/2 unique unmatched imports refused, 5/5 pairs persisted across restart. |
| Corpus viewer | PASS (paint criterion) | 8/8 sessions, 352/352 canvases including 237/237 paired pages; zero recorded paint failures. Worst observed wait 835 ms; overlay opening preserved geometry. Canvas presence is not pixel-level fidelity or memory verification. |
| Extended viewer / performance | PARTIAL | Synthetic 40+40 page scroll, page map, raw-pixel-safe inversion, toolbar metrics toggles passed; blocked at obsolete 3-agent expectation (now 4). Final canvas/pixel budgets not reached. |
| Motion / overlays | PASS | Three grouped assertions: startup/settings animation, 50%/10% timing/persistence, 75% zoom, overlay geometry/scroll, reduced motion, zero network attempts. |
| General desktop smoke | PASS | 147/147: core 10, providers 19, voice 27, settings 28, editors 27, UX 36. |
| Drawing/handwriting | PASS (offline fixtures) | 25/25 assertions; undo/ink/replacement/scan cancellation and grade workflow. Live real-paper handwritten grades NOT TESTED. |
| Practice | PASS (offline fixtures) | 21/21 workflow, 9/9 independent grade/Normalize checks, stale schema changes discard responses, no mutation of source grade. Real-paper saved cards NOT TESTED. |
| Failure recovery | PASS / PARTIAL | 44/44 voice/Formatter recovery and privacy; 5/5 retry checks after adapting test-only mock, 14/14 mocked connected provider checks. Real Pahang retry recovered scheme. Legacy rasterizer corpus test BLOCKED (missing PDFs). |
| Rebrand / workspace | PASS | 39/39; older workspace preserved/refused. Disconnected plan 31/31 logged PASS assertions. |
| Manual scheme repair desktop | FAIL | 1 assertion passed, timed out while held-edge drag should reach page 2; model not dispatched. |
| Extended grading desktop | PARTIAL | 9 assertions passed (grading, Stop, feedback/review); timed out on Appearance palette. |
| UI bug regression suite | PARTIAL | First welcome assertion passed; second checks obsolete empty-subject copy; remainder NOT TESTED. |
| Live extraction | PARTIAL | 5/5 pairs sampled, 14/14 selected pages ultimately committed, 20 displayed gradable units. Full paper extraction 0/5; 14/237 physical pages selected. |
| Live grading | FAIL | 13 expected grading cases submitted across five pairs incl. revisions; 8 matching committed scores, 3 uncertain, 2 predispatch refusals; one committed score had unknown overall maximum. |
| Live reverse grading / live Practice / blank answer | NOT TESTED | Relevant offline evidence exists; no live real-paper execution before guard. Pahang revised answers were regraded, not reverse grading. |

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
| **Total** | **14/14** | **20** | **20/20** | **19/20** (one conflict retained) | **8/13 matching committed scores**, 3 uncertain, 2 predispatch refusals |

The denominator counts displayed units, not individual Roman children or all 55 historical reference roots. Checked unit identity, marks and selected scheme/context evidence against the original sampled pages, not every character or every box. Four complete roots were sampled (MRSM Q3, Pahang Q1, Selangor Q4, Johor Q2), Putrajaya Q1 and Pahang Q2 partially sampled. MRSM Q3 effective total unresolved; Selangor and Johor sources themselves disagree with printed subtotals. Full root-level 55-root comparison remains unexecuted. Pahang's selected pages contain Q1(a–d), Q2(a–c); no missing Q2(d) claim because its question falls outside the sample. No question IDs hallucinated on sampled pages. Full text accuracy, diagram boundaries, every anchor and every scheme alternative are not exhaustively certified.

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
| Johor 2(a), correct definition | 1 | — | FAIL — E_GRADE_RUBRIC before dispatch |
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
| LIVE-005 / High | Johor q5/s3, Q2(a), correct definition. Criterion options empty, E_GRADE_RUBRIC predispatch. Q2(c) also has empty options (not graded). | Repeated bilingual aliases/overlapping bold phrases may be rejected by whole-phrase uniqueness checks. Inspect `verifiedOptions`, source-specific alternatives, anchor extraction. Do not bypass ambiguity. |
| EXTR-001 / High | MRSM q6–7/s6, Q3(a). Source 1+1+2=4, `questionMarks=4`, children correct, but `schemeMaxMarks=null`, effective `maximum=null`; zero grade committed with unknown max. Scheme P1/P2 text lacks the actual printed polymerisation equation example. Q3(b) preserves page-6 stimulus. | Parent maximum inference did not use printed child maxima and question maximum, and equation evidence may be incomplete. Inspect rubric capacity and mark reconciliation; do not sum mutually exclusive options. |
| EXTR-002 / High | Johor scheme p3, Q2(a–c): source explicitly includes reject clauses; Q2(b) requires nucleus wording. Extracted rows omit reject text for a/b/c and b anchors empty. No actual wrong grade demonstrated; b/c not submitted. | Vision did not preserve negative evidence/mandatory wording, potentially making an otherwise admissible rubric too permissive. Add source-specific extraction and independent negative tests. |
| EXTR-003 / Medium | Pahang s2 malformed `criterion.translation` twice then terminal first-pass failure; explicit retry recovered, 6 calls for 3 selected pages. | Translation required to be verbatim suffix; model violated this contract. `boundedValidationFeedback` whitelist does not include `criterion.translation` or `translation` path; investigate whether the exact rejection is lost on retry. |
| EXTR-004 / Medium | Selangor q7/s5–7, Q4(b) prints 1 in both; scheme max null, question fallback resolves 1. Q4(d) question 1, scheme 2, retained `mark_mismatch`, group unresolved. | Q4(b) missing explicit scheme maximum; Q4(d) source conflict genuinely present, review behavior remains untested, not a fabricated mismatch. |
| UI-001 / High | `node scripts/manual-scheme-repair.mjs` in isolated display. After opening unmatched scheme, held-edge drag never reaches p2; `drag` at script line 305, `read` at 321. | Existing reproducible scroll/selection issue or test timing; no model dispatch; capture screen coordinates/scroll state and compare input event handling. |
| UI-002 / Medium | `node scripts/phase5-offline.mjs`, after nine passing grading assertions, settings Appearance palette selector timeout (line 422, 477, 620). | `OverlayAppearance` still rendered by current source. Could be navigation focus/animation race; inspect actual selected tab and overlay mount, no confirmed palette logic defect. |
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
- Source images: `tmp/schema-qa/contact.png`, `additional.png`, and `source-{MRSM,Pahang,Selangor,Johor}-*.png`. These are source renders rather than app failure screenshots. No UI failure screenshots were captured; stack traces and logs available.
- Test-only harness copies in `tmp/schema-qa` are local diagnostic evidence; tracked application and test code unchanged. Original scripts still require the QA fixture fixes noted above. No build or source patch was committed.

Next: fix LIVE-001–005 and EXTR-001–003 while retaining fail-closed behavior, then rerun the independent positive/partial/negative grading cases; address UI-001 and UI-002 and stale fixtures. Only after repeated-uncertain guard clears should full five-paper extraction (all selected source ranges, 55 reference roots), source audit, real-paper drawing/Practice, reverse grading, full viewer budgets and remaining acceptance execute. The current campaign is concluded at its stop condition, not a full release pass.
