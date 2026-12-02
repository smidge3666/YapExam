# Gate 5 — v4.33b source acceptance and full-stage readiness checkpoint

**Incomplete Gate 5; exact four-input check independently source-accepted. Full not launched.** Product candidate `557540e` (documentation tip `2cb4eea`) is unchanged. Private evidence remains under `tmp/gate-5/source-corrections/`; the original PDFs, source truth, owner lockfile and sealed campaign scripts/build have not been changed.

## Collection and independent source verdict

The managed [preflight redo](review-gate-5-v433b-preflight.md), run `4996ffb4-c2ff-462b-afcc-363fba323e39`, permitted only the exact four-input check. Fresh collection committed **4/4** physical-page-2 inputs in **4/12** attempts. The current campaign has **4/294 fresh attempts**, **14 historical + 4 = 18 actual aggregate**, maximum **308**. No retry, 40 s warning or 60 s cutoff occurred.

| Input | Completion latency | Reported input / output tokens |
| --- | ---: | ---: |
| Biologi question | 20.653 s | 8,157 / 793 |
| Biologi native scheme | 12.544 s | 5,060 / 449 |
| Sejarah question | 20.385 s | 5,605 / 820 |
| Sejarah scheme | 38.751 s | 5,605 / 1,735 |

Reported totals **24,427 input / 3,797 output**; no price reported. This is not the full Sejarah timeout-rate result.

Two managed source-audit attempts (`33637c96-3b96-4dbe-9a38-f5c592f4d60c`, resumed as `40314fa5-da12-474e-bd3b-19689f95f9c6`) failed with HTTP 402 `insufficient_credits` before saving a verdict. Their preliminary findings were not acceptance. The owner explicitly requested the newly configured `viewer` agent/current inherited model. Fresh independent audit `59a28a2d-84c5-4519-9e6c-023ef395e582` then returned **accept-check-source, zero unresolved substantive source issues**. The complete [source audit](audit-gate-5-v433b-check.md) is published unchanged.

That reviewer personally inspected all four source renders and accepted fragment coordinates; independently verified **220/220** bound files, four PDFs, gold manifest and **97/97** manifest entries; and confirmed all three collected artifact hashes. Biologi's own-introduction/diagram enclosure and child-scoped maximum pass. All **4/4 accepted question overlays** are source-appropriate; **5/5** listed scheme body-bold anchors are retained. Underlines are absent and unexercised, not 100% recall. Genuine Sejarah stem differences are preserved, not rewritten. The four-page scope does not establish whole-paper accuracy or semantic pairing.

| Collected artifact | SHA-256 |
| --- | --- |
| approval | `93011d69b2c6bb4b66bb8f4c75b01123026973466606299852bdc565f46ed435` |
| attempt journal | `18e55bc541269d4156803b0d2b4893eece65a3f4dd38428d75b618d20d6abd4f` |
| committed export | `11208c3501ca0a1638ba1096d7a1064c605d15facb912d031761a890260aa5d1` |

The parent rehashed those files against the immutable `finished` receipt, serialized the reviewer's explicit judgment into its managed directory with the actual run ID and finalized report hash, and exclusively created `check/independent-source-audit-ref.json`. The collector's historical `sourcePass:false` was not edited.

## Full-stage offline preflight

The unchanged sealed controller validated the managed source receipt and all bindings, learned **94/94** exact payloads and replayed **94/94** against loopback with zero failed commits. It performed its main-only synthetic no-transport availability check and anchored `full/approval.json` and its proof. Command: `node scripts/gate-5-campaign.mjs prepare ../campaign-source-v433b full` in the persistent execution checkout, exit **0**. Receipt: `v433b-full-prepare.log`. This is **zero new paid sends**, not full collection. Full cap remains **282**, with no manual Retry/Analyze again.

## Remaining viewer measurement finding and supplemental control

The redo closes the former pre-Start timing hole but finds a full-only P1: aggregate canvases do not establish a visible painted canvas in each pane; attempted scroll assignments do not prove movement; a late invalid sample can retain an earlier p95.

Do not edit the sealed measurement scripts or replace check bindings. A separately hashed, local-CDP-only supplemental workload (`scripts/gate-5-viewer-observer.mjs`) runs beside the unchanged sealed controller. It does not admit analysis or inference. It explicitly stops the known-defective legacy viewer sampler (its output is not accepted), waits for that stop and for painted canvases intersecting each pane's visible viewport, then performs **alternating 10 px question scrolls every 300 ms**, sampled for at most 60 s per active run. This is a small-scroll concurrent-viewer sample, **not** a fast full-paper scroll stress test. It is supplemental instrumentation, not a change to application behavior, selection, prompts, settings, limits or source truth. Same-candidate bindings stay byte-identical.

Every retained observation reads document visibility and both panes in one DOM evaluation, bracketed by same-run `running` state reads. The scroll counter uses changed browser positions, not assignments. Failure of any retained visibility/paint/run condition or absence of real movement makes the entire receipt **unmeasured**, with null p95 and zero accepted frames. Setup observations are explicitly excluded. Isolate identity and controller exit are retained. An observer failure cannot silently restart or kill the paid stage. The sealed controller retains its leases, ledger, send witness and one-shot ownership.

Validation: Node observer tests **10/10**. The initial test run was **9/10** and exposed acceptance of missing frame data; corrected range/finite checks close it. Separate loopback roots preserve unsuccessful rehearsals: `-2` and `-3` did not attach, `-4` attached but correctly marked both panes unmeasured while fast scrolling outran paint, `-5` exposed the legacy-start race and final CDP-close race. `-6` closes those setup races and exits **0**, four local commits, no upstream sends:

| Pair | Qualified active interval | Actual scroll changes | Frames / p95 |
| --- | ---: | ---: | ---: |
| Biologi | 4.379 s | 14 | 260 / 16.8 ms |
| Sejarah | 4.122 s | 13 | 245 / 16.7 ms |

Both use one renderer isolate, natural GC; no provider causal attribution. Evidence: `campaign-source-v433b-rehearsal-6/supplemental-viewer/launch-XdnTHU/{observer-binding,receipts,summary}.json` and `v433b-observer-rehearsal6.log`. Tests include running/unpainted-question, scheme-only/offscreen-canvas, no actual movement, changed run, hidden document, insufficient/missing frames, and late-invalid-sample controls. Independent supplemental/full-readiness review is still required before relying on this correction.

## Still open

- Supplemental viewer control review and 94-page collection/source scoring, including all 36 selected Sejarah pages complete and at most one with any cutoff.
- Work-linked heap retention diagnosis/bounded steady state, final regressions and final independent evidence audit.
- Final owner manual checklist and verdict. No Steps 6–7 or Gate 5 PASS.
