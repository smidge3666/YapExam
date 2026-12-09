# Round 7 — read-only source projection and section comparison

The active schema simplification plan §Remove section configuration, not section evidence requires printed full headings, no invented aliases or fixed A/B/C vocabulary. The Johor evidence shows identical single-label section identities with a single explicit mark annotation on the scheme. The source-only change uses pairwise compatibility, not a lossy canonical key: preserve the complete normalized tag; accept exactly one positive safe-integer parenthetical mark/marks/markah suffix on an otherwise identical single-label heading with explicit identifier. Compare all known fragment headings before waiving a mismatch; conflicting explicit totals remain a mismatch even when a bare heading appears. No changes to section extent/continuity, marks, raw page evidence or other pairing fixes.

Focused tests PASS 96/96 (retag 55, unified-vision 11, benchmark-p1 16, marks 14). `git diff --check` passed for three changed source/test files. Source-only projection test PASS 1/1, executed through Vitest, no app build.

## Changed counts from retained export to current combined source projection

| Paper | Section mismatches | Structurally exact reference groups | Paired units | Stimulus-linked units | Changed evidence digests |
|---|---:|---:|---:|---:|---:|
| Putrajaya | unchanged | unchanged | unchanged | unchanged | 0 |
| MRSM | unchanged | unchanged | 42→31 | 0→33 | 44 |
| Pahang | unchanged | unchanged | 37→30 | 0→23 | 30 |
| Selangor | 35→0 | 0→21 | 44→35 | 0→30 | 44 |
| Johor | 38→1 | 0→22 | unchanged | unchanged | 37 |

Johor's remaining mismatch is retained: Q8(c), q:16 has A, s:09 has A with mark annotation, and s:10 has B with mark annotation. The unit spans the heading boundary in the actual export. The comparison cannot certify that all headings are compatible; do not suppress this flag merely because the first fragment agrees. No inference about why the model emitted that heading.

Current combined projection changes, not an isolated measurement of this suffix fix. MRSM/Pahang/Selangor paired-count reductions reflect prior stimulus-root fixes; unpaired scheme evidence remains present. No units added or removed (299 total). Evidence digests changed on 155 units, unchanged on 144; do not reuse stale review verdicts. Current projection is not a new extraction, a correction of raw model text, or proof of grade eligibility. Source review remains necessary. Full detailed changed-counts, field-level counts, page counts and pairing reasons are in `changed-counts.json`.

## Immutable evidence

Five pinned terminal captures: Putrajaya attempt2 and MRSM, Pahang, Selangor, Johor attempt3. All 237 raw page files (229 committed/8 failed) and 20 other retained extraction artifacts, 257 files total, had identical SHA-256 before and after. All 299 units belong to the same respective capture run. No manual correction present in exported units. Selected scope reconstructed from terminal summary, no removed IDs supplied (removal history not exported). No provider call, profile/credential read or mutation. No raw extracted question/scheme contents copied into round7 artifacts. No old reviews reused; source hashes of the relevant derivation modules pinned across execution.

`baseline-hashes.json` SHA-256 `a648af278b91420c9b5209f9388a2b1e511e83a60ffd228b794ca0fc917e669a`; `changed-counts.json` SHA-256 `c08ef3fcf190537a3654483a1b123c8bed569e22b6ab09d3bf4e1863869561f0`. Output files are create-only. For another projection, use a new scratch destination rather than replace this evidence.
