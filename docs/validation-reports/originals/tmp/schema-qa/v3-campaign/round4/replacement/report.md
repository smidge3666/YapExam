# Round 4 — real paired-paper scheme replacement

**PASS 13/13, exit 0, bounded second run.** Actual built Electron with disposable v3 workspace, headless Ozone 1920×1080, loopback-only Linux network namespace, deterministic source-backed Vision and Grader. No live provider, existing profile/credential access, or tracked/runtime edits. The source files were not modified.

## Contract and fixture

Master spec lines 1546–1556, architecture line 65 and Phase 3 contract §10.2 (lines 444–448) specify explicit single-slot mutation, stale analysis when bytes/ranges differ, hiding overlays while retaining old evidence, and no automatic analysis. Phase 3 decision §33.3 specifies distinct new run identity and retained old evidence. `session-store.ts:189–228` implements atomic slot replacement; `session-analysis.ts:1764–1796` compares actual source hashes/ranges. Answer addresses are run/unit scoped (`answer-docs.ts`); active reads reject stale source/run (`session-analysis.ts:1114–1120`); grading reads/starts reject stale (`grade-task.ts:306–308,402–404`), and identity includes run, answer revision and source digest. Hence restoring exactly the original hashes/ranges before any new run should expose the same answer/grade; fresh analysis must not silently carry either forward. This is a validity check, not a deletion of the answer.

Real MRSM 2026 Chemistry pair: original Q42 and S28. `pdfunite` reserialized the authentic scheme into `mrsm-scheme-rewritten.pdf` (still 28 pages, different bytes), keeping the question file unchanged. Selected physical S6 renders at 90 dpi are byte-identical (SHA-256 `e74653515438c5ba5d057f4a42d64010c2e9bd8de9f7d605746e2a1379f50bf0`). This is a same-content legitimate replacement, not a different-paper mismatch or a substantive scheme correction. Other 27 scheme pages were not pixel-compared. Actual picker IPC, original source copies and UI second-slot Replace file exercised. Deterministic fixture Q5–7/S6 and MRSM Q3(b) grade from previous source-backed Practice harness reused solely to establish required precondition.

| Source | SHA-256 |
|---|---|
| `paper-pdfs/SPMRSM_2026_Kimia_K2_Soalan.pdf` | `a14f0a89f53475535616cb83c86e02da2a06b5b96a925fc2607a3352b1b7423d` |
| `paper-pdfs/SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf` | `e8f50e1f61bfa245a6eaad6d23634e35c1529bf99465f6f22d94db9621b222e9` |
| Scratch rewritten scheme | `b50e9d702543b9d78127afa9dcbc39deec685bb08c527e93841298d2d9f422e1` |

## Actual checks

1. Imported original full question and scheme through picker tokens; source/copy hashes exact.
2. Four selected actual PDF pages commit through deterministic local Vision, zero failures.
3. Cross-page Q3(b) stem, exact v3 Markdown and resolved 2-mark maximum projected.
4. UI typed answer commits; explicit mock grade 2/2.
5. Actual scheme-slot Replace file copies new bytes and updates slot metadata only, retains question hash; current run becomes stale (`pdf_replaced_or_removed`, pageStates empty); overlay and composer hidden.
6. Previous committed S6 evidence remains deep-equal through normal `analysis:page` IPC.
7. Stale `answer:get`, `answer:listAnswered` refuse `E_ANSWER_STALE`; `grading:state`, `grading:startUnit` refuse `E_GRADE_STALE`. No inference dispatch.
8. Full process stop/relaunch while changed scheme is present retains stale state and hidden overlay/composer; no calls.
9. UI Replace file restores exact original scheme bytes, analysis becomes complete. Exact entire saved answer object and grade row deep-equal original; no inference. Initial same-visit read briefly refused stale; see below.
10. Replace scheme again; explicitly start fresh analysis: distinct run id, four selected pages committed, zero failures, identical fixture Markdown and cap.
11. New run has no saved answer/grade; answered list and grading rows empty; old-run answer and grade addresses refuse typed stale codes. No extra grade call.
12. Full process stop/relaunch preserves replacement hashes, new complete run and empty new answer/grade state.
13. Exact eight local Vision requests and one local Grader request total, no fixture errors, no additional inference from replacing/restoring/reopening; empty external-network denial witness, picker queue consumed exactly.

## Readiness caveat and scope

Attempt 1 passed checks 1–8, but immediate `answer:get` after exact restoration returned E_ANSWER_STALE. Second bounded diagnostic run preserved those assertions, waited for the restored composer, then probed both answer and grade state. Read 0: both stale, analysis already complete. Read 1 after 250 ms sleep and intervening IPC work: both successful, exact original answer and grade. No restart was needed to recover the same-visit read on attempt 2; the fallback diagnostic branch was not executed. This establishes a transient status/readiness discrepancy, not data loss or a persistent guard failure; exact duration/root cause unproven. No runtime changes made. Initial attempt logs retained. The test does not prove physical retention of old AnswerDoc after explicit fresh run because the public IPC intentionally cannot read old-run answers; preservation before the fresh run is directly witnessed by exact restore after restart. No genuine model accuracy, native display/input, arbitrary crash timing, changed-content replacement, reverse question-slot replacement, or Practice recapture claim.

Artifacts: `replacement.mjs`, `run.log`, `requests.json`, `attempt1.log`, `attempt1-requests.json`, source rewrite and matching S6 renders, four actual UI screenshots. Reproduction: Node v26.13.0, `node --check`, then `unshare -Urn` with loopback enabled and mapped UID/GID 1000, DISPLAY/WAYLAND_DISPLAY unset, `YAPEXAM_TEST_HEADLESS=1 timeout 150s node tmp/schema-qa/v3-campaign/round4/replacement/replacement.mjs`. No full unrelated campaign repeated.
