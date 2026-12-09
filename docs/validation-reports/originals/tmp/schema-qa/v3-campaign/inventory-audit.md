# v3 campaign: source inventory audit

2026-12-08. PASS inventory; PARTIAL source breadth; BLOCKED v3 live semantic comparison. Recursive enumeration of paper-pdfs, fresh SHA-256, byte count and pdfinfo per-file page count and per-page rotation. No rendering or extraction repeated; historical source-only observations reused because hashes match. No provider calls or profile access.

| Source path | Pages | Bytes | SHA-256 (fresh, matches manifest) | Rotation |
|---|---:|---:|---|---|
| KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf | 28 | 1186911 | `97eabdef35841a2deb0ddeb47d732e688710003d23fa56b5ae83105c358e390a` | 0/28 |
| PERATURAN PERMARKAHAN K2 2026 put.pdf | 19 | 551280 | `bc7f61670fa5b5965e745655b84d9b8df21fa781bf553674a299f734dce097b5` | 0/19 |
| SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf | 28 | 6069256 | `e8f50e1f61bfa245a6eaad6d23634e35c1529bf99465f6f22d94db9621b222e9` | 0/28 |
| SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf | 15 | 3287518 | `28aac018121bee0de8e0a5d685d3d89f9efb5cac766619eac1577b6c3056608d` | 0/15 |
| SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf | 18 | 3872679 | `76110c1119a6008d8015670d2e8107e320d4c98075910a2cd053b70b8729bd9d` | 0/18 |
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf | 51 | 4660028 | `cfb9e218849f39efff8d21ac6d348dcbce64907b59578aa227dd97a584ad3a41` | 0/51 |
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf | 51 | 4660028 | `cfb9e218849f39efff8d21ac6d348dcbce64907b59578aa227dd97a584ad3a41` | 0/51 |
| SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf | 24 | 6531452 | `1e8e9a711a5f57342628cf00152b753654ab4ca7b4cc9aa3a33fb878369e069e` | 0/24 |
| SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf | 23 | 5133305 | `4a8796fec8636755f6e86b379edfe40e5c0a2c3d1ae798481b8b5f4bc10072a3` | 0/23 |
| SPMRSM_2026_Kimia_K2_Soalan.pdf | 42 | 3570672 | `a14f0a89f53475535616cb83c86e02da2a06b5b96a925fc2607a3352b1b7423d` | 0/42 |
| TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf | 13 | 303824 | `0273cb23ef9b40ae8361e88c7c6d2de328f31813d671a6016c6ff41706497315` | 0/13 |
| joh SKEMA P2.pdf | 17 | 1050441 | `fa742d099924e73ccb8945bd3e11d14c4f2eb6d51a28cdfb12731548d7336923` | 0/17 |
| k2 joh.pdf | 23 | 1583083 | `140eb799ddb560f030acc56f8663baa4f0aeff9a3e8cafa77f1dfd928c061792` | 0/23 |

13/13 paths, hashes, byte counts and page counts match; zero extra/missing paths. 352 physical path pages, 12 unique hashes and 301 unique pages. 352/352 rotation entries checked, all zero.

| Complete pair | Q/S pages | Historical live physical sample | v3 live pages |
|---|---:|---|---:|
| Putrajaya Chemistry | 28/19 | q2; s1 (2) | 0/47 |
| MRSM Chemistry | 42/28 | q6–7; s6 (3) | 0/70 |
| Pahang Chemistry | 24/15 | q1–2; s2 (3) | 0/39 |
| Selangor Set 2 Chemistry | 23/18 | q7; s5–7 (4) | 0/41 |
| Johor Physics | 23/17 | q5; s3 (2) | 0/40 |

Five complete pairs, 10 files, 237 pages (140 question, 97 scheme). Four Chemistry, one Physics. Historical live sample 14/237, 223 unprocessed, 0/5 full live pairs; 20 assembled units, 22 leaf prompts, 24/29 retained criterion slots and 14/20 materially complete units. Three uncertain historical grades stopped the campaign. v3 has no initialized profile or new live semantic measurements: 0/237, 0/5 full pairs; no v3 grade accuracy denominator. Existing v3 offline validation covers mocked representative source-backed cases and host invariants, not a fresh full-corpus extraction.

## Unmatched

| File | Pages | Status |
|---|---:|---|
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf | 51 | missing marking scheme |
| SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf | 51 | duplicate of unmatched question paper |
| TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf | 13 | missing question paper |

115 path pages, 64 unique unmatched pages; no authentic scheme for Pahang Physics and no question for Perlis Chemistry. No Mathematics/Biology pair or authentic rotated grade-bearing source in this corpus.

## Historical source-only evidence retained

Earlier dataset audit checked 91/91 manifest fields, rendered 301/301 unique pages (352 path-equivalent), found 141 text-layer and 211 no-text path pages (210 raster, one blank), 7 image-only paths (5 paired). Paired text-layer 128/237; no-text 109/237. Putrajaya Q p14 recoverable stream damage, content completeness unverified; S p13 blank. Four sideways appendices (Putrajaya Q27–28 and MRSM Q41–42) despite zero rotation metadata. Bilingual sampled evidence on all five pairs. Root source-only reference audit 55/55 ranges, 54/55 question sums, 54/55 scheme footers, 53/55 three-way agreement, 55/55 scheme-supported maxima after Johor footer correction. None is v3 extraction evidence.

References: `test-manifest.json`; `e2e-schema-validation-report.md` §§1, 8, 10; `tmp/schema-qa/continuation/dataset.md`, `reference-audit.md`, `source-audit.md`; `docs/marking-scheme-redesign-validation.md` source-backed guardrail assessment. Fresh checks used Python pathlib/hashlib and Poppler pdfinfo -f 1 -l <manifest pages>. No tracked edits.
