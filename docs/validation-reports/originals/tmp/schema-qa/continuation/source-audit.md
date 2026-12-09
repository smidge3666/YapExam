# Independent source audit — worker 4

## Scope and method

Audited the two existing reports `tmp/schema-qa/2026-12-08T04-34-53-225Z-live.json` (Putrajaya) and `2026-12-08T04-37-48-105Z-live.json` (remaining four). No new provider calls, application/test code changes or external network. Compared each `extracted-evidence` unit, `analysis.pageEvidence` and `analysis.units` against original physical PDF pages in `paper-pdfs/`, visually inspecting all 14 selected pages; searchable pages also checked with `pdftotext -layout`. All ten source file SHA-256 values matched the live report inventories. Fresh 1400px renders in `continuation/source-audit-pages/`; all 12 previously rendered pages are byte-identical to fresh renders. The two Putrajaya renders are new. All page references below are physical PDF pages, not printed folios. This is a source comparison, not a fresh live or desktop test.

| Paper | Question / scheme file (under paper-pdfs) | Physical pages Q / S | Assembled units / source leaf prompts |
|---|---|---|---:|
| Putrajaya | KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf / PERATURAN PERMARKAHAN K2 2026 put.pdf | 2 / 1 | 3 / 3 |
| MRSM | SPMRSM_2026_Kimia_K2_Soalan.pdf / SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf | 6–7 / 6 | 2 / 4 |
| Pahang | SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf / SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf | 1–2 / 2 | 7 / 7 |
| Selangor | SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf / SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf | 7 / 5–7 | 4 / 4 |
| Johor | k2 joh.pdf / joh SKEMA P2.pdf | 5 / 3 | 4 / 4 |

## Denominators and verdicts

- 5/5 paired reports sampled, 7/7 selected question pages and 7/7 selected scheme pages independently visually reviewed. Not all pages of these papers, nor all corpus subjects.
- 20/20 assembled units reviewed; all 22/22 visible leaf prompts represented with correct IDs/text substance (MRSM 3(a) contains three Roman children). All 20/20 question marks agree with print (28 total); source scheme row marks total 29 because Selangor 4(d) differs. Johor's printed total is also internally inconsistent, see below. Source rows, not printed erroneous aggregate, used for denominator.
- 18/20 assembled `schemeMaxMarks` non-null and agree with actual scheme row marks; missing MRSM 3(a)=4 and Selangor 4(b)=1. 18/20 effective maximum agrees with question print; MRSM 3(a) null, Selangor 4(d) 2 instead of question 1. 19/20 effective maximum agrees with scheme rows (MRSM null). The Selangor discrepancy is genuinely in source, not invented by extraction.
- 24/29 source criterion mark slots present in assembled criteria (all rows carry 1 mark here), 5 missing: Selangor 4(c) three and 4(d) two. Presence does not imply correct content: MRSM 3(a)(iii) loses equation exemplars; Johor 2(a–c) omit rejection rules. 14/20 units have materially complete positive criterion and explicit rule text on source comparison; 6/20 deficient (MRSM 3(a), Selangor 4(c,d), Johor 2(a,b,c)). This text-content metric does not claim exact formatting, host grading correctness, or that alternatives work semantically.
- 13/13 units with a shared question figure have the expected reference and source-page link (Putrajaya 3, MRSM 2, Pahang 4, Johor 4). 3/3 cross-page shared-question figure references preserved (MRSM 3(b), Pahang 1(c,d)). All 20/20 source stem links point to correct source page. Actual extracted figure crop pixels and provider image payload not retained in these JSON summaries; crop fidelity/admission cannot be independently established here. Scheme equation/diagram content absent in MRSM 3(a)(iii) despite question-side figure link.
- Explicit answer-alternative coverage, counting units with distinct printed alternative routes/forms (not bilingual translation or simple within-sentence synonym): 6/10 complete positive alternatives represented in options or preserved criterion text with usable explicit options (MRSM 3(b), Pahang 2(a,b,c), Johor 2(b,d)); deficient MRSM 3(a)(iii), Selangor 4(c), Johor 2(a,c). Pahang 2(a) abbreviated options retain shared acid noun only in surrounding text; literal host enforcement risk. Johor 2(b) positive alternatives retained but rejection rules omitted.
- Four units have explicit rejection instructions (Johor 2(a–d)): 1/4 preserves these instructions in criterion text (2(d)); 0/4 independently live-verified against reject variants. Johor 2(a) bold mandatory phrase groups absent from structured options/anchors; 2(b) explicit nucleus wording condition lost; 2(c) bold alpha form and forbidden notation not represented structurally; 2(d) M2 anchors and M1 dependency in text retained, but condition enforcement not proven. Do not count 2(d) as a successful conditional grade.
- 14/14 pages marked analysis complete, but this is not extraction correctness. Pahang scheme p2 first returned malformed output and was retried. All 20 assembled rows have a report `pass:true` at extracted-evidence stage even with the material failures above.

## Per-unit comparison

Legend: PASS = source criteria/rules materially present and effective max correct; FAIL = material extraction or mark loss; REVIEW = printed source discrepancy, blocked group or unverified host condition. Question text/IDs match for every row; all question-side source marks match. Alternative/anchor notes are separate from grades.

| Unit (Q/S physical page) | Independently expected criterion and max | Actual extraction and verdict |
|---|---|---|
| Putrajaya 1(a) (2/1) | Soap formation by saponification, 1 | Correct bilingual answer, one mark, no mandatory anchors/reject rules; shared soap/detergent formula figure ref. PASS. |
| Putrajaya 1(b) (2/1) | Sodium hydroxide, 1 | Correct one criterion/mark; formula figure ref retained. PASS. |
| Putrajaya 1(c) (2/1) | Hydrophilic part, 1 | Correct one criterion/mark; figure ref retained. PASS. |
| MRSM 3(a) (6/6) | (i) long chain from repeating units 1; (ii) addition polymerisation 1; (iii) monomer/polymer formula 1, balanced equation 1. Both condensed and structural equation examples printed. Total 4. | All three child IDs and 1/1/2 caps, four criteria with proper scopes, but scheme/effective max null; (iii) has generic P1/P2 labels only, omits condensed and structural equation exemplars, no scheme figure. FAIL. A zero grade with null max is insufficient validation. |
| MRSM 3(b) (7/6) | Recycle or reuse 1, one appropriate explanation concerning waste/new polymer/resource reduction 1. Total 2. | All two method and four explanation alternatives (both languages) preserved, max 2. Cross-page monomer figure source q6 linked; extraneous root total 6 appended to question text but not used as unit max. PASS for content/max; grade uncertain. |
| Pahang 1(a) (1/2) | Molecule, 1 | Correct bilingual criterion/mark; graph q1 retained. PASS. |
| Pahang 1(b) (1/2) | Water bath, 1 | Correct bilingual criterion/mark; graph retained. PASS. |
| Pahang 1(c) (2/2) | t2 in degrees Celsius, 1 | Correct subscript/unit and mark, cross-page graph q1 linked. PASS. |
| Pahang 1(d) (2/2) | Heat absorbed by particles/molecules 1; used to overcome attraction between them 1. Total 2. | Both criteria and marks correct, graph q1 linked; Malay spelling anomalies are present in original printed scheme, not hallucinated. Synonym pairs within each criterion preserved. PASS. |
| Pahang 2(a) (2/2) | Hydrochloric or nitric acid, 1 | Both alternatives visible in criterion and split options; shared acid noun omitted from two individual options as in printed shorthand. Max correct. PASS with literal matching risk. |
| Pahang 2(b) (2/2) | Hydrogen ion or H+, 1 | All printed forms present, max 1. PASS. |
| Pahang 2(c) (2/2) | Molecular state or lack of H+ ions, 1 | Both alternative forms retained, max 1. PASS. |
| Selangor 4(a) (7/5) | Simplest atom ratio definition, 1 | Correct bilingual criterion/mark, common compound/mass stem retained. PASS. |
| Selangor 4(b) (7/5) | Oxygen mass 8 g from 18.2−10.2, 1 | All working and correct criterion mark retained, but scheme max null despite printed 1; effective max 1 falls back to question. PASS content/effective max, scheme max extraction defect. |
| Selangor 4(c) (7/6–7) | P1 mole expressions, P2 ratios, P3 relative atomic mass 51; two sample routes across page boundary, total 3. | Correct page association and max, zero assembled criteria, `group_unresolved`; first route has 0.2 mol V then 10.2/0.2; second route ratio expression ends on s7. FAIL, pre-dispatch E_GRADE_GROUP. The saved independent solution matches source route 1. |
| Selangor 4(d) (7/7) | Correct formulae 1 + balanced equation 1; source scheme 2, question print 1. | Question max 1, scheme/effective 2 with `mark_mismatch`, but zero criteria and `group_unresolved`; source explicitly has both criteria. FAIL/REVIEW. Do not silently select a maximum as correct for both sources. |
| Johor 2(a) (5/3) | Unstable nucleus emits radioactive radiation to become stable, 1; two phrasing variants, optional random/spontaneous; reject release of radioactive substance. | Positive text present with Malay bold markup, options empty (no structured anchors), rejection omitted. FAIL; E_GRADE_RUBRIC pre-dispatch recorded. |
| Johor 2(b) (5/3) | Seven positive alternatives (nuclear instability/heaviness, nucleon or mass number, atomic mass, etc.), 1; explicit rejection of bare U-238 instability without nucleus, and of big nucleus. | Positive alternatives present (14 bilingual options), max 1; mandatory nucleus wording and both rejects omitted. FAIL; potentially overcredits explicitly rejected wording. |
| Johor 2(c) (5/3) | Alpha particle/helium/correct nuclide notation/alpha symbol, 1. Explicit rejects include alpha with mass/atomic numbers, reversed helium notation, bare He and He-4. | Positive text present, options empty, reject line wholly absent; max 1. FAIL; cannot differentiate accepted helium wording from explicitly rejected symbol forms using retained rule text. |
| Johor 2(d) (5/3) | M1 1 for three half-lives / exponent / correct repeated halving / correct arrows; M2 1 for 10 g or 0.01 kg only with correct M1. Wrong arrow values rejected. | All routes and M2 alternatives present, explicit rejects and M1 dependency retained as text; M2 two structured anchors. Max 2. PASS source text, REVIEW enforcement: grade uncertain `criterion_option`; no dependency/reject variants tested. |

Johor source scheme footer says total 4 while 1+1+1+2=5 in both question and scheme rows. Selangor scheme Q4 total 7 while question allocations sum to 6. These are source defects; individual row allocations were used for independent expected results. MRSM Q3 total 6 belongs to whole Q3, not 3(b).

## Scheme-only metadata outside selected question range

The selected scheme pages also expose 11 page-evidence units absent from selected question pages, intentionally not assembled in `extracted-evidence`: Putrajaya 1(d) (2), 2(a–d) (1 each); Pahang 2(d) (2); Selangor 3(a) (three Roman children, 1 each), 3(b) (3), 5(a) (1), 5(b) (1), 5(c) (visible child (i), 1). Source row correspondence checked. Selangor 3(a) and 5(c) metadata max null; their printed child marks visible; not infer full criterion fidelity from metadata. No full assembled criteria available for these 11 units; do not count as extraction accuracy passes or missing question units. They are outside the admitted Q ranges.

## Independent grading comparison (historical receipts, no replay)

| Paper/unit | Source expected | Actual / status |
|---|---|---|
| Putrajaya 1(a) | 1/1 | 1/1 committed; known positive fixture from live-qa.mjs. |
| Putrajaya 1(b) | 0/1 for no-answer fixture | E_GRADE_RESPONSE uncertain; smoke JSON does not retain exact submitted text; script synthetic negative is no-answer wording. |
| MRSM 3(a) | 0/4 for no-answer fixture | 0 committed, max null; award only matches, full grade contract does not. |
| MRSM 3(b) | 2/2 for reuse and less waste/new polymer | E_GRADE_RESPONSE uncertain, `keyword_count`; additional variant not admitted. |
| Pahang 1(a), 1(c), 1(d) | 1/1, 1/1, 2/2 | All three committed with correct max and award. |
| Pahang 1(d) partial, wrong | 1/2, 0/2 | Both committed with expected award; alternate wording and incorrect no-energy claim genuinely source-independent. |
| Selangor 4(a) | 1/1 | 1/1 committed. |
| Selangor 4(c) | 3/3 for correct mole ratio and 51 | E_GRADE_GROUP before dispatch; variant not admitted. |
| Johor 2(a) | harness expects 1/1; fixture says radiation without explicit radioactive modifier, strict mandatory-phrase credit ambiguous | E_GRADE_RUBRIC before dispatch inferred from order and empty options; no grading row emitted due guard. Do not count as confirmed correct or incorrect award. |
| Johor 2(d) | 2/2 for three half-lives and 10 g | E_GRADE_RESPONSE uncertain (`criterion_option`), inferred from saved fixture order and usage metrics; no grading row emitted due guard. |

Primary historical fixtures 11, 9 dispatches, 6 committed (5 fully correct award/max, 1 award-only null max), 3 uncertain, 2 pre-dispatch failures. Two additional variants executed and matched; two variant attempts explicitly not admitted. Thus 7 fully correct outcomes across 13 executed/attempted primary+actual variant fixtures, one incomplete committed, three uncertain, two local failures; do not include the two not-admitted variants in executed denominator. Johor primary identities inferred from ordered evidence, not row receipts. No new grades counted as fresh. Explicit reject fixtures for Johor unexecuted; no real evidence that M2 dependency works. Source comparison independently establishes expected examples (correct helium notation vs forbidden bare symbol; correct computation vs correct final number with wrong work), not provider outcomes.

## Debugging evidence / likely causes

- Selangor 4(c): inspect `src/app/main/analysis/pairing.ts:282–300,327–336` and scoped scheme/group resolver. Source contains two multi-row sample solutions with second P3 continuing onto s7; JSON has both pages but empty criteria. Conservative unresolved group is appropriate until the two equivalent routes can be mapped to three marks without double-counting. Exact originating Vision payload is not exported by these report summaries; distinguish extraction vs assembly in follow-up offline replay of retained raw page records if available. 4(d) is independently affected (s7 standalone row), suggesting group handling also fails on single-page P1/P2 examples. No speculative fix.
- MRSM 3(a): separate Roman cap fields and criterion scopes survive; scheme and resolved maximum null despite source caps summing 4. Inspect scoped mark resolution and scheme image/text extraction. Generic equation criteria without example are inadequate for independent formula grading. Q3(b) tail includes layout total despite correct 2 cap.
- Johor 2(a,c): original bold and red reject styles visible, retained positive text has literal bold markup but empty structured options. `src/app/main/grading/grader.ts:114–139` prepares rubric before dispatch; `:155–171` requires exact keyword count and accepted option evidence. Johor 2(d) conditional rule text alone is not proof of enforcement; current validator checks option/anchor matches, and the receipt explicitly reports criterion_option failure. MRSM 3(b) reports keyword_count despite no extracted anchors in JSON: likely provider returned unexpected keyword array or downstream preparation differs; response body not in report, so cannot isolate. Putrajaya response has no validation subcode in report. The `E_GRADE_RESPONSE` uncertain results cannot be interpreted as scored rejections or retried under current guard.
- Pahang s2 malformed-output first failure recovered with retry, not a guarantee of repeatable extraction; no new calls. Pahang 2(a) slash shorthand and Johor 2(b) positive alternatives illustrate risk of treating verbatim fragments as exact response words even when the source permits equivalent phrasing.

Overall source audit: complete for all 20 assembled units and 14 selected pages, material extraction/grading defects remain. No claim of full corpus or full live provider coverage. No tracked modifications made by this worker.
