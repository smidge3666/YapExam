# Five-paper benchmark: offline failure audit and corrections (v5.50)

No live request or benchmark rerun. This is a follow-up to the saved benchmark, not a revision of its results. The inputs under `tmp/` are local, Git-ignored evidence: `e2e-paper-benchmark.md`, the five final `benchmark-<paper>.json` snapshots, `benchmark-validation-events.jsonl`, the source maps/audits, saved Selangor page images, and the separate Kelantan q:05 diagnostic.

## Which question failures followed a failed page?

For each durable failed page, join the terminal attempt's `validationCheck` on **paper and physical page key**, then look up N−1 in the same paper and slot (not the preceding event or most recent commit). Exclude interim snapshots. The table lists every parent/ID/continuation terminal page. Every listed predecessor was selected and **failed**; none committed and none was outside the selection. The task therefore supplied null predecessor context; non-adjacent commits could still bound question order but could not supply a parent.

| Paper | Sibling without parent | Invalid unit ID | Continuation identity | Continuation without parent | After failure / independent¹ |
|---|---|---|---|---|---:|
| Kelantan Physics | Q06,08,11,16,28,29 | Q17 | Q10 | — | 8 / 0 |
| Selangor Chemistry | Q07,13,15,22,23 | Q03,04,11 | — | — | 8 / 0 |
| Terengganu Physics | Q13,16,18,21 | Q07,09,11,19,22,31,32 | — | Q14 | 12 / 0 |
| SBP Chemistry | Q03,11,14 | Q13 | Q18 | — | 5 / 0 |
| N9 Biology | Q07,16,17 | — | — | — | 3 / 0 |
| **Total** | **21** | **12** | **2** | **1** | **36 / 0** |

¹ Independent by predecessor status: after a commit or on the first selected page. These are **cascade candidates**, not 36 proven counterfactual passes. The PDFs show bare siblings, Roman children and unnumbered continuations at these boundaries. For example, Selangor Q03 starts with the tail of 1(b) *before* printed root 2; Terengganu Q14 needs 6(d) from failed Q13. A later root cannot identify the earlier row. N9 Q16 also has a duplicated source label. Sanitized attempts do not retain rejected JSON, so one cannot prove that null context was the sole cause or rule out further validation failures. No evidence here supports accepting Roman child IDs, guessing a family, or carrying an open ID across failures.

## Three independent singleton checks

| Terminal page | Evidence | Correction / limit |
|---|---|---|
| N9 Q03, `question slot fields` | Q02 committed 1(a), with no open unit. Q03 prints new siblings 1(b), 1(c) and the 6-mark family total. All three attempts hit one compound check. | The old label cannot distinguish null question text from scheme max/total/criteria/rule/instruction leaking into a question unit. The family total is a plausible trigger, not a recovered rejected value. Spell out all question-only shapes and total placement; report the individual offending field on future attempts. Do not accept scheme fields on question pages. |
| N9 Q28, `repeated or reversed question unit` | Q27 committed 11(b), closed. Q28 prints **(b) again** for a distinct six-mark task. Only the *independent scheme audit* establishes intended 11(c). | Keep the order rejection: neither rewriting (b) to (c) nor treating it as another fragment of 11(b) is justified by the question evidence. Clarify this in the prompt. A faithful transcription may still fail here. |
| Selangor S07, `null_mark_value / criterion.marks` | S06 committed with open 5(c), last criterion `iii_P2`. S07 begins mid-answer with the remainder/English translations of P2 alternatives and no new mark; `Total 8` closes the family. Q6 then has grouped allocations including 6(c)'s 3-mark row cut by the page break. All three attempts failed. | The code establishes **null or unreadable criterion score**, not which row or which of the two values. Represent a clear continuation of the last scored row as text **without a new score**. Keep actual new scoring rows numeric; never change a null into 0 or 1. A genuinely unassignable row still fails. |

## Scheme accuracy versus warning counts

- `zero_anchor_scheme` was **27/33 committed scheme pages for the first three papers** (Kelantan 7/7, Selangor 10/13, Terengganu 10/13). Including SBP 16/18 and N9 13/19 gives **56/70**. This is not a count of proven missing keywords: plain answer text, table borders, emphasized headers and selection instructions need not supply any answer anchor. Keep the warning non-blocking; never manufacture emphasis to clear it.
- Kelantan S08 9(b) has **five aspect/reason pairs**, one mark in each credit-bearing column. The saved five criteria total 5 rather than 10. Ten separately credited responses are not five translations; conversely a *jointly* printed two-mark award should appear once with `marks: 2`. No standalone cap of 10 is printed. Do not demand that raw criteria sums equal caps on choice/alternative rubrics. Kelantan 7(d)'s conflicting source cap is unrelated and remains evidence, not a correction target.
- Selangor S07/S08: the Q6 table continues at the **top of S08 before Q7**. Its comparative “stronger” is visibly underlined; the neighboring Reject heading and table rule are not keywords. S07 failed; S08 committed starting at 7(a), losing both the 6(c) fragment and the underline. The new prompt requires inspection above the first root and at the bottom cut, keeping open units and source emphasis. If S07 is missing and S08's parent cannot be grounded from the page, fail S08 rather than silently skipping that text.
- `continuedCriterionText` is optional and scheme-only. It handles **one physically split scoring row**: only the first fragment, a matching adjacent open unit and a prior final numeric criterion. Selected committed local blanks remain transparent. The page retains verbatim text; projection extends the previous criterion without adding a score, moving a family total into a cap, or modifying either page. This is not an automatic repair for arbitrary translations of multiple earlier points; if attachment is ambiguous, do not use it.

## Offline acceptance and limits

- Saved q:05 reply replayed unchanged with physical Q04's recorded IDs 2(b), 2(c) and null open ID. Validation → projection → committed diagram-link resolution returned **3(a): fig_1; 3(b): none; 3(c): fig_1**, both links to q:05's printed box. No placeholder inserted into 3(c). This used the diagnostic reply (not the unavailable original benchmark rejection). No provider or bitmap acquisition was needed for this replay.
- Separate durable grading tests use a broker bitmap and a loopback stub to test a shared-only unit through dispatch. Mixed shared/private links and repeated page-local IDs on different pages use ordered `(pageKey, figureId)` identities. Missing/invalid bytes, unresolved links, non-shared omissions, stale broker replies and text-only routes cannot trigger a fallback text-only grade.
- `npm test`: **53 files, 674 tests passed** (the saved-payload replay was a separate disposable test). `npm run typecheck` and `npm run build`: **passed**. No original benchmark artifact overwritten and no paid calls.
- Ready for a separately authorized, single-paper **Terengganu Physics** live smoke. Confirm the active Vision prompt is the revised bundled version (or an intentionally updated override). Compare physical page coverage, terminal checks, diagram linkage, parent IDs, marks, and source-positive anchors, not just the warning count. This offline result does not establish live extraction recall, recovered marks or a five-paper pass rate.
