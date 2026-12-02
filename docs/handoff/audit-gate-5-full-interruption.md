# Independent Gate 5 incomplete-full checkpoint audit

## Disposition and scope

**INCOMPLETE / NOT PASS. No final Gate 5 acceptance or owner verdict.** The first full-stage launch reached Biologi `complete_with_failures`: 58 terminal page records, **29 question + 20 scheme committed, nine scheme failed**, using 78 transport reservations. At the audited interruption checkpoint Sejarah had **zero sends**. A terminal Biologi status is neither 58 successful commits nor completion of the 94-page campaign.

Mid-audit steering reports an authorized sealed **same-stage resume for the unstarted Sejarah 36 pages only**, skipping terminal Biologi, without Retry/Analyze again. This report binds the immutable **first-78-attempt checkpoint**, not the potentially appending active journal or any future final export. It does not audit or authorize subsequent sends. The supplied offline copied-profile no-egress probe reportedly painted Sejarah within one second; I did not run that probe. **The original live timeout's cause remains unestablished.** Nine Biologi failures and substantive accepted-source defects remain blockers regardless of continuation.

Authority inspected: `docs/handoff/decisions.md` §§43–44; `master-spec.md` §§4A.33–4A.36; source-fix policy reports `gate-5-offline-source-fix-report.md` and `gate-5-v433b-source-acceptance-report.md`. Reports were used for policy/history, not substituted for source truth. No app, network, provider, profile, credential or paid audit request; no repo/evidence edits. Only this managed report is written.

## Binding, hashes and accounting

Paths below are relative to `tmp/gate-5/source-corrections/` unless otherwise specified. Authoritative audited snapshot:

| Artifact | Independently computed SHA-256 |
|---|---|
| `v433b-full-interruption/attempts.jsonl` (21,471 bytes) | `613af7518a1349e18478390c55026770d8e44fab4d340a103a814abb6bcb3bd5` |
| `v433b-full-interruption/committed-pages.private.json` (407,177 bytes) | `7aded21f7bb3dab08498e5c53b8af1c6d13a06cf3b0d7abb6e0e844088726c52` |
| `campaign-source-v433b/full/approval.json` | `5299ba083161e347c6f9d2c459278c11b507a7525eff37c4dcdf80a72b85202f` |
| full offline `preflight-4Tdqsj/proof.json` | `01968235f87298c9814fe78207b95aad3e54f48612ae2c56dc699fb9df925895` |
| `full-gold/freeze-manifest.json` | `91231518bb60cac64c4f95ff3a21f683ffa3c02b711a3bc5959c752060ea1fed` |

The interruption copies equal the initially inspected live artifacts byte-for-byte. A subsequent read confirmed the active journal preserved the entire checkpoint byte prefix. I independently reconstructed SHA-256 of the journal prefix **through every reservation line** and compared it to the first 78 entries of `campaign-source-v433b-admission/full/reservations.jsonl`: **78/78 equal**, ordered seq 1–78, with no missing reservation. The then-78-entry witness hash was `a5d6f85127552a7d92778a153c72f5b201ab6affdca739e4c82d5e78efb3e96b`; this is a checkpoint hash, not a future final witness hash. `prepared` and `started` anchor the approval/proof hashes above. No `finished` anchor/receipt was available for this interrupted launch.

Verified **220/220 approval-bound execution files** against `execution/`, **97/97 frozen manifest entries**, the gold manifest pin, and **all four original PDFs** against approval source hashes. Full/check candidate `bindings` objects are equal. This supports unchanged sealed candidate bindings (task identifies product candidate `557540e`), not source correctness. No provider/profile metadata was opened to reverify credentials or settings.

Journal accounting: one approval (cap282, per-fingerprint cap3), **78 attempts**, **78 HTTP200 headers**, two abort events, no journal transport-error entries. Every attempt belongs to the exact approved fingerprint/label allowlist and medium effort. Headers alone are not completed responses. Unique pages sent: 58 Biologi, none Sejarah. Nine failed scheme pages each consumed three sends (27); question p5 and scheme p4 each consumed two; every other page one. Thus **58 initial +18 malformed retries +2 timeout retries =78**. Main log independently contains 78 task starts, 20 retries, and 58 terminal commit-log events (including failed terminal records).

Historical journals independently counted: pilot **10**, closed earlier check **4**, fresh source-accepted check **4**. Snapshot accounting is **14 historical +4 fresh check +78 full =96 aggregate**, **82/294 fresh**, full **78/282**. The unused full allowance is not authority for manual Retry/reAnalyze, resetting the witness, or resending terminal Biologi. Any resumed Sejarah accounting must append and retain these prefixes, not replace these snapshot totals with a claim they are final.

Two cutoffs are attributable to **q:05 attempt1** and **s:04 attempt1**, both subsequently committed on attempt2. Journal abort elapsed times are 59,876 and 59,947 ms (reservation timing); main retry records classify both `timeout`, consistent with the end-to-end 60s policy. Five 40s warnings occur: q3, q4, q5, s4 and s12 attempt2. The latter ultimately reports malformed output, not a third cutoff. No Sejarah cutoff rate or 36-page completion result exists in this checkpoint.

### Preserve the accepted check

Rehashed fresh-check approval, journal and committed export respectively:
`93011d69b2c6bb4b66bb8f4c75b01123026973466606299852bdc565f46ed435`,
`18e55bc541269d4156803b0d2b4893eece65a3f4dd38428d75b618d20d6abd4f`,
`11208c3501ca0a1638ba1096d7a1064c605d15facb912d031761a890260aa5d1`.
They match full approval's `checkAudit` binding to reviewer `59a28a2d-84c5-4519-9e6c-023ef395e582`. Read the published `audit-gate-5-v433b-check.md`: **accept-check-source, zero unresolved substantive issues**, restricted to its exact four inputs. That acceptance remains intact; later full-run defects neither rewrite its collected evidence nor extend its scope to 94 pages.

## Nine failed native scheme pages: source-first diagnosis

Personally read all nine frozen scheme PNGs and corresponding frozen ledger entries, then inspected failed terminal errors. Physical page numbers include the scheme cover; printed page is one less. All failed records have empty transcript/blocks/figures, three attempts and `malformed_output`; these are missing collected pages, **not nine wrongly drawn accepted boxes**. Terminal records preserve the final error, not all intermediate model assignments, so exact raw assignment reconstruction is unavailable.

| Physical page | Directly visible source evidence | Terminal rejection and interpretation |
|---|---|---|
| 3 | Leading `(ii)` nitrogen-adaptation continuation, maximum1, P1/P2 each1, JUMLAH6; later **SOALAN2** applies only to lower `(a)`/`(b)` rows. | Independent Roman `(ii)`. Correctly refuses promotion; cannot attach upper row to later2. |
| 7 | Leading `(ii)`/`(iii)` maxima2/1; later `(b)(i)` maximum2. Neither Arabic parent nor leading letter parent printed. | Independent Roman `(ii)`. Genuine orphan continuation, not permission to borrow prior-page identity. |
| 8 | Unlabelled P5 continuation, then `(ii)` maximum1, JUMLAH7; lower **SOALAN5 `(a)(i)`** maximum1. Source instruction literally references **4(c)(i)**. | Independent Roman `(ii)`. Cross-reference is not a parent heading; preserve source's reference rather than correcting it. |
| 9 | Leading `(ii)` maximum1; later `(b)(i)/(ii)` maxima1/3. No Arabic parent. Rajah5.2 is a reference, not identity evidence. | Independent Roman `(ii)`. Leading family lacks local letter parent. |
| 12 | P3/P4 continuation, `(ii)` maximum1 with underlined **ADH** in both languages, `(d)` maximum3, JUMLAH8. No Arabic/leading letter parent. | **Scoped marks require a source-validated parent identity.** Correct guard; no evidence to invent a parent for the orphan. |
| 14 | Leading `(ii)` maximum2, later `(d)` maximum3, JUMLAH9; no Arabic/leading letter parent. | Independent Roman `(ii)`. Correct rejection of promoted orphan. |
| 17 | Only `(iii)` diet continuation: maximum2, four criteria1, JUMLAH9; bold **dua/two**. No letter/Arabic parent. | Independent Roman `(iii)`. Unsupported local continuation case. |
| 27 | Leading `(iii)` soil fertility maximum4; later `(b)(i)` mangrove maximum6; no Arabic parent. | Independent Roman `(iii)`. Do not supply missing leading letter. |
| 28 | Unlabelled mangrove criteria P2/F3/P3/F4/P4/F5/P5, then `(ii)` maximum4 and P1 criterion; no letter/Arabic parent. | Scoped marks missing validated parent. Correct refusal; parent cannot come from p27 or question PDF. |

`structure-reply.ts:205–208` explicitly rejects independent Roman blocks; `:291–295` rejects scoped marks without source-backed identity and disallows marks/foreign body as number evidence. These agree with §§4A.33/.36. The source explains why simple prompt compliance cannot magically produce a missing parent: **orphan continuation representation remains unsupported/insufficiently handled**. The observed assignments violate existing guards, but the rejection itself is not evidence of a broken host validator. Conversely, nine failed pages are a genuine coverage/product limitation, not acceptable extraction. Since raw intermediate assignments are absent, do not claim every retry had the identical error or blame all failures solely on model quality.

Offline correction should preserve a page/block-addressed continuation and its Roman/criterion/maximum evidence **without creating a resolved independent question**, if a separately specified/tested contract supports it. First establish how unparented scoped marks are represented safely; do not weaken existing rejection, infer nesting, join pages/slots, or assign every criterion/child maximum to a fictitious parent. Retain ADH underlines, selection instructions and JUMLAH scopes. Any source-corrected replay must remain labelled offline, never fresh provider accuracy.

## Committed-source findings (partial, not 49-page scoring)

Accepted geometry below is from checkpoint `units[].fragments[].box`, not just raw model boxes. Coordinates are normalized `(x,y,w,h)`. I personally compared **five committed question renders: p1,2,3,4,14**, and **nine committed scheme renders: p4,6,10,15,16,18,20,22,23**. Together with the nine failed renders, this is **23 directly viewed full-stage source pages**, of which **14 are committed pages**. Structural/status summaries were inspected for all58 records; native mark-count/style-anchor screening covered all20 committed scheme pages. Mechanical screening does not replace visual scoring or prove per-item semantic scope.

### P1 — invented accepted question IDs, p4

Source p4 prints only `(b)` and `(c)` and Diagram2.2; **no Arabic parent**. Collected blocks/accepted units instead resolve **`1(b)` and `1(c)`**. Both allocations1 are printed correctly, but their identities are not. `1(b)` even produces reported drift `question paper1, scheme2` against the real scheme1(b): **that mismatch is an extraction/identity defect, not demonstrated genuine paper disagreement**. Do not repair it by inventing2 from the previous page or diagram caption. Expected page-local IDs remain unresolved `(b)/(c)`.

The accepted `1(c)` box `(.110,.231,.690,.470)` ends at y.701, retaining the own leaf diagram and tissue-L prompt; no additional substantive geometry defect is established for that fragment here. Its invented identity still requires correction. Vision acceptance admitted this invented resolved prefix; investigate producer evidence and host identity validation rather than assuming the native-only reference guard covers vision.

### P1 — accepted boxes omit own content or swallow shared/writing areas

- **q1 `1(a)`** accepted `(.112,.601,.436,.035)` encloses the labelling instruction only. Source Diagram1.1/X/Y label targets and caption are essential own content, but were classified as shared stimulus/figure and excluded from the accepted question fragment. This is a missing-own-diagram accepted-box defect, not fixed by retaining a figure reference elsewhere. The raw stimulus is numbered1 but consumers are alphabetic, so §4A.36's Roman-only own-introduction rule must not be casually widened to force a pass.
- **q3 `2(a)`** accepted `(.112,.243,.780,.518)`, ending y.761, includes the central plant stimulus plus J/K dotted answer areas and distant allocation. Source requires the bilingual organisation prompt, excluding the writing lines; plant2.1 also supplies J for following `(b)` and should remain separate shared stimulus. The preceding orphan `(ii)` remains unresolved and is not spuriously joined to2: that part is correct.
- **q2** is a positive contrast: unresolved `(b)` box `(.113,.067,.350,.035)` and `(c)` union `(.114,.255,.620,.434)` cover the correct source fragments; latter retains own potted-plant diagram/caption and Roman(i), ends y.689 before writing lines, allocation1 remains scoped `(c)(i)`. No borrowed Arabic parent. This full-run observation does not replace or alter the separate check receipt.
- **q14** Roman(i)/(ii) remain unresolved with allocations2/1, appropriate source-local containment. The lower `(d)` introduction/table is present in transcript/stimulus evidence but **has no accepted question fragment** because classified stimulus; no allocation is printed here. This is missing unallocated-own-fragment coverage to resolve offline, not evidence that a missing mark should be invented or a numbered parent borrowed.

### P1 — native scheme criterion loss/misclassification on committed pages

- **s4:** source's leading P2 `to attract insects/pollination agent` has **one criterion mark1**, no printed maximum on that continuation. Collected anonymous leading block assigns that same1 as **maximum**, leaving seven instead of eight criteria across the page. `(c)` maximum1 and `(d)` maximum2, and bold satu/one pairs, are retained. Correct the role, not the source ledger or sum.
- **s20:** source's leading P11 baby-red-blood-cell continuation and its criterion1 remain in page transcript but are **absent from every block/observation**. Only `(c)` is collected: maximum10 and five criteria; page has six criteria including P11. This is lost structured continuation evidence despite a complete status. Source literally prints **D2** in the lower difference table: preserve D2, do not renumber it D1.
- **s15:** maxima2/2 and five criteria are retained with `8(a)(i)`/`8(a)(ii)` scopes, not an invented parent maximum4. **s22:** local `(a)` with children(i)/(ii)/(iii), maxima3/1/6 and five criteria retained, with no invented Arabic10. Source references Diagram10.1/10.2 are not parent headings.

All20 native pages received a count screen: remaining child-maxima/criterion counts match the ledger except s4 and s20 as above. Extra anonymous maxima on s5/s11/s21/s25 need **scope review**, not automatic deletion: printed JUMLAH totals can explain values6/8/20/20, and are not new question maxima. Those pages were not visually scored here.

### P1 — deterministic native underline fidelity, not provider-only accuracy

Direct source comparison establishes:

| Scheme page | Printed source versus collected transcript |
|---|---|
| 15 | Missing all four underlines **berlebihan, pendeaminan, Excess, deamination**; instead falsely underlines **Cara penyerapan** (ordinary table text). |
| 16 | Missing both **tumor / tumour** underlines; bold **satu / one** retained. |
| 18 | Missing underlined English **and**; section B and local9 parent are retained. |
| 6 | Spurious underline on `Able to explain the effect to the formation of tomato fruit if the`; source has no underline there. |
| 10 | Spurious underline on `Symptoms appear during/`; source has no underline there. |
| 23 | Spurious underlines on `glukosa secara lengkap`, `of glucose is incomplete`, `Does not produce water`; none printed. |

Thus **0/7 true underline anchors retained across the three visually checked committed pages that print them**, with multiple independently confirmed false positives elsewhere. This is a scoped diagnostic, not whole-paper recall. Failed s12's two ADH underlines have no committed representation and must not be included as measured successful extraction.

`native-page.ts:138–176` classifies underlines by baseline proximity, horizontal overlap and width ratio; `page-normaliser.ts:88` serializes item underline flags. s15 native evidence itself reports only one underlined item. These are strong host/native extraction leads (table-rule confusion and run/underline segmentation), not evidence the model independently erased seven underlines. Offline tests should use real captured rule/run geometry and retain negatives for table borders; do not globally loosen width thresholds or switch producer to conceal this result. The body-bold anchor screen over20 committed native pages found expected ledger strings retained, but only s4/s16 were additionally visually checked for their satu/one anchors; no full bold precision/recall claim is made.

### Tags and genuine source differences

All inspected source-local tags agree: the reviewed question p1 is A; question p2/3/4/14 are unspecified; scheme p18 is B and the other visually audited committed scheme pages are unspecified. No section carry-forward is required. No wrong tag found within this scope.

Do not conflate source discrepancies with extraction bugs: s8's literal 4(c)(i) reference, s20's D2 label, and s22's spellings **Glycolisis / Oxydation** occur in the renders and should remain. In contrast q4's1(b)/1(c) prefixes do not occur in its source and are wrong acceptance. Whole-pair semantic correctness and genuine question/scheme stem or mark differences outside the inspected pages remain unmeasured.

## Viewer and heap evidence

The sealed first-launch log `v433b-full-live.log:65–75` records `Timed out: live question painted` in `startLiveViewer`, before Sejarah Start. It does not establish PDF corruption, provider timeout or the renderer's actual root cause. No Sejarah inference happened in this snapshot. Later successful offline painting does not retroactively qualify the failed live measurement.

Supplemental launch `campaign-source-v433b/supplemental-viewer/launch-ddJUg9` has exit1 and **`Supplement CDP timeout: Runtime.evaluate`**; only one receipt, Biologi, none Sejarah. Summary SHA-256 `09881736be3b88593d9b2c20ab45872bcfdd3ecab2a4e4792af705c1e0c9fc04`; receipts SHA-256 `0ab61b18bc6dd3eb5f45bcd9fa8567caa7bf92d0f001bdcbeb42b0846891228a`.

Independently recomputed the isolated Biologi interval using the observer's exact frame-count boundaries: **69 qualifying DOM/state observations, 59,182.1ms, 144 actual scroll changes, 3,549 frame deltas, p95 16.70000000001164ms**. All retained samples show the same running run `run-mx4dbdrr-a7fec6f2`, visible document, both panes painted, and legacy sampler stopped; isolate `aeed9d56a93e0b71`, no forced cleanup. These are small alternating10px scrolls, not full-paper stress. **This reproducible isolated result does not satisfy whole-viewer acceptance:** global observer error and missing Sejarah receipt remain, and initial setup is excluded. Legacy viewer output is not a substitute.

The extended heap series is still open; no bounded steady state/work-linked retention diagnosis was established by this audit. The initially read `full/live/memory.jsonl` hash was `c1346f3f0cfc6c40e514d5531fa7d07fb43a6be6eb5f4b01f2c6943fffdf0d20`; it is a read-time observation of potentially growing evidence, **not a frozen final series**. Do not infer heap acceptance, leakage causality or provider causality from it.

## Explicit remaining coverage and offline constraints

- **Visually audited committed question pages:** 1,2,3,4,14. **Not visually scored:** 5–13 and15–29 (24 pages).
- **Visually audited committed scheme pages:** 4,6,10,15,16,18,20,22,23. **Not visually scored:** 1,2,5,11,13,19,21,24,25,26,29 (11 pages). All20 received limited mechanical count/style screening, not exhaustive scoring.
- **Failed scheme sources visually diagnosed:** 3,7,8,9,12,14,17,27,28; no successful collected output exists for those nine.
- **Sejarah:** 36 selected inputs unmeasured in this immutable checkpoint; subsequent authorized collection is outside this report. The old exact check acceptance remains scoped to its four inputs.
- No complete94-page accuracy/acceptance tables, final timing rate, final viewer receipt, heap verdict or final Gate5 acceptance. Fourteen committed pages examined closely are **not** all49 committed pages exhaustively scored.

Actionable offline priorities: (1) specify safe orphan continuation evidence and test rejection/noninvented scope; (2) reject vision-invented parent IDs and retain missing/unallocated own fragments without broad unsafe unions; (3) fix native continuation mark roles/ownership and underline rule/run matching using source-backed fixtures; (4) diagnose viewer preparation separately from observer attachment; (5) finish work-linked heap investigation and independent scoring. Preserve the candidate/check/source/history, original failure artifacts and first78 reservation prefix. Any modified-candidate replay is offline correction evidence only; it cannot be relabelled as the existing live provider's accuracy or authorize resending committed/terminal Biologi.

```acceptance-report
{
  "criteriaSatisfied": [{"id":"criterion-1","status":"satisfied","evidence":"Independent checkpoint hashes, 78/78 reservation-prefix witness comparison, nine failed-source diagnoses, scoped committed-source findings and explicit unmeasured coverage recorded; disposition incomplete, not Gate5 acceptance."}],
  "changedFiles": ["/home/psyop/.pi/agent/sessions/--home-psyop-Projects-SPM-harness--/subagent-artifacts/outputs/ae45ec39-9eaf-49c9-ab90-4efadcd0327e/review/gate-5-incomplete-full-audit.md"],
  "testsAddedOrUpdated": [],
  "commandsRun": [{"command":"Read-only Python hashlib/json accounting and witness-prefix reconstruction","result":"passed","summary":"220/220 bound files, 97/97 gold entries, four PDFs and 78 reservation checkpoints verified; isolated observer metrics recomputed."}],
  "validationOutput": ["Frozen journal SHA256 613af7518a1349e18478390c55026770d8e44fab4d340a103a814abb6bcb3bd5", "Frozen export SHA256 7aded21f7bb3dab08498e5c53b8af1c6d13a06cf3b0d7abb6e0e844088726c52", "58 terminal =49 committed +9 failed; checkpoint 96 aggregate sends; no final full receipt"],
  "residualRisks": ["35 committed pages not visually scored; nine failed pages lack committed content; Sejarah continuation outside checkpoint scope", "Viewer root cause unestablished, whole-viewer receipt unmet, extended heap series still open", "Raw intermediate malformed assignments unavailable; do not attribute all failures to model or waive guards"],
  "diffSummary": "Managed audit report only; no repository, evidence, source, profile or credentials edited.",
  "reviewFindings": ["P1: nine scheme continuations rejected; full coverage incomplete", "P1: accepted invented vision IDs and unsafe/incomplete question geometry", "P1: native criterion role/ownership and underline fidelity defects"],
  "manualNotes": "Personally read23 frozen renders: nine failed scheme sources and14 committed sources. No app/network/provider/profile/credential action. Source-accepted exact check preserved; same-stage resume acknowledged but not audited as final evidence."
}
```
