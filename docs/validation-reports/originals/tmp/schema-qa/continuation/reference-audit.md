# Independent root reference audit — 2026-12-08

Scope: the five complete pairs in `test-manifest.json`, original physical PDF page numbering, all 55 roots of `scripts/paper-corpus-source-map.mjs`. This is a **source-only** independent recheck; no current application extraction was performed or inferred by this worker. No providers, network, application changes, or tracked test changes.

## Results

- Root IDs 1–11 in each paper: 55/55 observed in questions and schemes. All 55 historical question and scheme page ranges match the source root content inspected. Root page range means pages containing prompts or needed context, not answer-only pages; shared boundary pages belong to both roots.
- Printed question submark sums match historical maximum on 54/55 roots. Selangor Q4 prints 6 in its subparts versus 7 on the cover and in the scheme. All 55 questions were checked; none have an unknown root sum.
- Printed scheme root totals/footers match historical maximum on 54/55 roots. Johor Q2 footer says 4, while its individual allocations and question sum are 5. Scheme-supported historical maximum (using row allocation for Johor Q2) matches 55/55; ordinary printed totals were used for other roots, not a second independent criterion-by-criterion sum for every text-layer scheme.
- Unqualified agreement of question sum, scheme footer and historical reference: 53/55; explicit source conflicts: 2/55. If the Johor erroneous footer is disregarded in favor of its printed row allocations, question and scheme maxima agree on 54/55. These are root-level results, not proof of every leaf's identity, content, criterion, required anchor or alternative. Additional hierarchy anomalies are recorded below.
- No changes recommended to the historical numerical ranges/maxima themselves; preserve the Selangor Q4 conflict flag. Add explicit source-conflict metadata for Johor Q2 footer and the newly observed numbering ambiguities when future acceptance fixtures need leaf-level comparisons. Do not silently repair printed labels or treat a root-total match as permission to grade ambiguous leaves.

## Method and evidence

`pdftotext -layout` on original question PDFs for Putrajaya, MRSM and Johor and original schemes for Putrajaya and Johor. Count bilingual mark labels once; omit section maxima, repeated English translation, and answer-only pages. Inspect root boundaries, numbered parts and scheme footers. Johor question uses combined bilingual mark labels; its Q2 individual allocation is 1+1+1+2, corroborated by question p5 and scheme p3. For the image-only source files, `pdftoppm -r 115 -png` rendered every page (108 physical pages across MRSM scheme 28, Pahang Q24/S15, Selangor Q23/S18). Margin contact sheets retain root IDs, subpart labels, mark columns and totals; they were visually inspected, with full-page renders for selected ambiguous/context pages. No OCR; no model inference. The strips omit center content, so they are not exhaustive semantic reviews. Retained evidence: `reference-renders/*-sheet*.jpg` and targeted full-page PNGs in the same directory; physical page numbers in filenames. Putrajaya Q14 rendered despite four flate stream diagnostics, and S13 rendered blank. MRSM Q17/Q26/Q28 rendered to confirm context-only pages. Text-layer scheme root totals were inspected but detailed row text was not exhaustively audited.

Each row below records independent physical ranges and the printed question submarks counted once; scheme column is the printed root footer. Historical reference is the source-map maximum; differences are deliberately preserved. `Q`/`S` denote question/scheme. A dagger indicates a source conflict.

### Putrajaya Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 2-3 | 1 | 1+1+1+2 | 5 | 5 | 5 |
| 2 | 3-4 | 1-2 | 1+1+1+1+1 | 5 | 5 | 5 |
| 3 | 5-6 | 2 | 1+1+2+2 | 6 | 6 | 6 |
| 4 | 7-8 | 3 | 1+1+1+2+2 | 7 | 7 | 7 |
| 5 | 9-10 | 4-5 | 1+1+2+2+2 | 8 | 8 | 8 |
| 6 | 11-12 | 5-6 | 1+2+2+1+3 | 9 | 9 | 9 |
| 7 | 13-15 | 7-8 | 1+1+3+3+2 | 10 | 10 | 10 |
| 8 | 16-18 | 9-10 | 1+1+3+3+2 | 10 | 10 | 10 |
| 9 | 19-20 | 11-12,14 | 3+6+5+4+2 | 20 | 20 | 20 |
| 10 | 21-23 | 15-17 | 2+2+8+6+2 | 20 | 20 | 20 |
| 11 | 24-26 | 18-19 | 3+4+5+8 | 20 | 20 | 20 |

### MRSM Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 2-3 | 4 | 1+1+1+1+1 | 5 | 5 | 5 |
| 2 | 4-5 | 5 | 1+1+1+2 | 5 | 5 | 5 |
| 3 | 6-7 | 6 | 1+1+2+2 | 6 | 6 | 6 |
| 4 | 8-9 | 7-8 | 1+1+1+2+2 | 7 | 7 | 7 |
| 5 | 10-12 | 9-10 | 1+1+1+3+2 | 8 | 8 | 8 |
| 6 | 13-14 | 11-12 | 1+1+4+3 | 9 | 9 | 9 |
| 7 | 15-18 | 13-14 | 1+1+3+3+2 | 10 | 10 | 10 |
| 8 | 19-21 | 15-16 | 1+1+3+3+2 | 10 | 10 | 10 |
| 9 | 22-24 | 17-19 | 4+3+4+6+3 | 20 | 20 | 20 |
| 10 | 25-29 | 20-23 | 1+5+2+2+1+6+3 | 20 | 20 | 20 |
| 11 | 34-36 | 24-28 | 1+2+4+5+8 | 20 | 20 | 20 |

### Pahang Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 1-2 | 2 | 1+1+1+2 | 5 | 5 | 5 |
| 2 | 2-3 | 2 | 1+1+1+2 | 5 | 5 | 5 |
| 3 | 3-4 | 3 | 2+1+1+1+1 | 6 | 6 | 6 |
| 4 | 4-6 | 3 | 1+1+1+1+1+2 | 7 | 7 | 7 |
| 5 | 7-9 | 4 | 1+1+2+1+3 | 8 | 8 | 8 |
| 6 | 9-11 | 5 | 1+1+3+3+1 | 9 | 9 | 9 |
| 7 | 12-14 | 6 | 1+1+1+2+1+1+1+2 | 10 | 10 | 10 |
| 8 | 14-16 | 7-8 | 1+1+2+3+3 | 10 | 10 | 10 |
| 9 | 17-18 | 9-10 | 2+2+6+10 | 20 | 20 | 20 |
| 10 | 19-21 | 11-13 | 2+2+3+3+2+8 | 20 | 20 | 20 |
| 11 | 22-24 | 14-15 | 3+4+5+8 | 20 | 20 | 20 |

### Selangor Set 2 Chemistry

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 2-3 | 4 | 1+1+1+1+1 | 5 | 5 | 5 |
| 2 | 3-4 | 4 | 1+1+1+2 | 5 | 5 | 5 |
| 3 | 5-6 | 5 | 1+1+1+3 | 6 | 6 | 6 |
| 4 | 7 | 5-7 | 1+1+3+1 | 6 | 7 | 7 † |
| 5 | 8-9 | 7-8 | 1+1+1+3+2 | 8 | 8 | 8 |
| 6 | 10-11 | 9 | 1+1+2+2+3 | 9 | 9 | 9 |
| 7 | 12-13 | 10 | 1+1+3+3+2 | 10 | 10 | 10 |
| 8 | 14-15 | 11 | 1+3+4+2 | 10 | 10 | 10 |
| 9 | 16-18 | 12-13 | 3+3+2+4+6+2 | 20 | 20 | 20 |
| 10 | 19-21 | 13-16 | 1+1+2+10+4+2 | 20 | 20 | 20 |
| 11 | 22-23 | 17-18 | 1+2+4+5+8 | 20 | 20 | 20 |

### Johor Physics

| Root | Q pp | S pp | Q mark expression | Q total | S footer | Historical max |
|---|---|---|---|---:|---:|---:|
| 1 | 4 | 2 | 1+1+1+1 | 4 | 4 | 4 |
| 2 | 5 | 3 | 1+1+1+2 | 5 | 4 | 5 † |
| 3 | 6 | 4 | 1+2+3 | 6 | 6 | 6 |
| 4 | 7-8 | 5 | 1+3+2+1+1+1 | 9 | 9 | 9 |
| 5 | 8-10 | 6-7 | 1+1+1+1+1+1+2+1 | 9 | 9 | 9 |
| 6 | 10-12 | 7-8 | 1+1+1+1+1+1+2+1 | 9 | 9 | 9 |
| 7 | 13-15 | 8-9 | 1+3+2+2+1 | 9 | 9 | 9 |
| 8 | 15-16 | 9-10 | 1+2+2+2+2 | 9 | 9 | 9 |
| 9 | 17-19 | 11-13 | 1+4+2+1+2+10 | 20 | 20 | 20 |
| 10 | 20-21 | 13-14 | 1+4+1+2+2+10 | 20 | 20 | 20 |
| 11 | 22-23 | 15-17 | 1+5+4+10 | 20 | 20 | 20 |

## Conflicts and hierarchy cautions

- Putrajaya Q p2 Section A heading prints 20 twice bilingually; Q1–8 individually total 60. Q14 belongs to Q7 and includes a visible red correction in Q7(d); text layer alone does not reliably convey a strikeout/insert. S13 is visually blank and intentionally excluded from Q9's range (S11–12,14). Four damaged flate streams reported on Q14 render despite legible text and marks; content completeness outside inspected regions is not certified.
- MRSM S1–2 are Paper 1 and S3 is Paper 2 cover; Q17 is shared table context for Q7(b) on p18; Q26 and Q28 contain diagrams/tables for Q10(b)/(c) on pp27/29, respectively. Q30–33 and Q37–40 are answer sheets (text layer); Q41–42 lack question text. Do not omit a context page merely because no mark label occurs there. S18–19 Q9(b) has a continuation without a new root; S22 Q10(c)(ii) has more candidate points than its cap of six. S27–28 Q11(d) continues across the page boundary with eight marks in total.
- Pahang S5 Q6(c)(i) label occurs twice; Question physical p11 instead has c(i) (3) and c(ii) (1). The second scheme row is consistent in marks with c(ii), but the printed identity conflicts. Pahang S9–10 Q9(b)(ii) occurs twice (3 then 4 marks), while Q p18 has three Roman prompts with one aggregate 10-mark allocation; the 3+3+4 scheme totals fit, but the third label differs. Q8(b) uses table p15 and the marked response p16; Q10(b) diagram p20 serves p21. S1 is Paper 1. Scans show bleed-through/watermarks, so marks/root IDs read from foreground rather than reverse-page ghosting.
- Selangor Q4(d) p7 prints 1, S7 awards 2 and root footer 7, cover maximum 7. Q4(c) scheme runs across S6–7 with alternative calculation methods for the same three marks. Q2(b) Q4 printed inputs produce non-integral nucleon number: `(10.81 - 11*0.8)/0.2 = 10.05`; cannot silently treat exact 10 as mathematically identical. Q2(b) versus S4 Q2(b)(i) has a single extra Roman label. Q3(b)(i) (question p6, one mark) appears as S5 Q3(a)(iii); Q3(b)(ii) three marks appears as scheme Q3(b). Q6(b)(ii) printed twice, question pp10–11, for different two-mark prompts; S9 labels them b(ii) and b(iii). Q9(a)(ii) on Q16–17 is marked 3 and 2 separately; scheme S12 aggregates 5 under same Roman label. Q10(a)(iv) scheme spans S14–16, repeating criterion labels in alternative rows; do not add variants or bilingual equivalents as extra marks. Q11(c) Q22 groups Roman prompts under one 4-mark maximum, likewise S17. S1–3 are Paper 1 cover/answers and Paper 2 cover, excluded from root ranges.
- Johor Q2 p5 sum 5, S3 printed individual 1+1+1+2=5 yet footer 4. Source scheme includes explicit required wording and dependency for Q2; footer must not override item allocation. Q5 starts question p8 with prior root ending there; Q6 starts question p10 and Q8 starts question p15, after preceding root's marks. Q9(c) Q18 is diagram context before aggregate 10-mark prompt on Q19; Q10/Q11 contain 10-mark aggregates on Q21/Q23. Scheme p10 has generic marking instructions after Q8; do not treat them as an extra question.

## Coverage limits and disposition

5/5 complete pairs, 55/55 root source identities/ranges and question/scheme maximum references checked. 0/55 actual current live-extraction roots independently compared by this worker; this report cannot turn historical evidence or successful rendering into current extraction accuracy. No exhaustive per-leaf semantic denominator, option/anchor matching, image-bounds inspection or actual grader comparison claimed. Unmatched Pahang Physics and Perlis Chemistry are outside the 55-root paired denominator. No Mathematics or Biology complete pair here. No provider calls. No source or tracked-code modifications. Source conflicts require separate adjudication before affected leaf grading is treated as correct.
