# Gate 5 v5.0 Verification Suite — OWNER-APPROVED

The [owner sign-off](#owner-sign-off) closes the gate on the v5.3 verification record. The original v5.2 result remains blocked at that build.

2026-12-02 · Linux/X11 · v5.2 working tree based on `83093b6`, not the historical v4.x candidate. Built `out/main/index.mjs` SHA-256: `3ff537a70def999f45f0f554ee5b265d8a30f685b54ad3408d5fa2cb06665886`. No product changes or new commit in this verification pass.

## Automated suite

| Command | Result |
|---|---|
| `npm run fixtures` | Pass; both 40-page fixtures generated |
| `npm test` | 403/403, 35 files |
| `npm run typecheck` | Pass; zero TypeScript errors in node and web projects |
| `node scripts/copy-pdf-assets.mjs` | Pass |
| `npm run build` | Pass |
| `node scripts/smoke.mjs` | 22/22 |
| `node scripts/test-phase2.mjs` | 18/18 |

All seven exited 0. No test-created `spm-*` directories remained after each of those seven commands in an isolated `TMPDIR`. **Automatic temp cleanup did not fully pass:** independent reruns of smoke and Phase 2 each left one Chromium `scoped_dir*` containing a singleton socket and cookie symlink. The crash/teardown rehearsals also left Chromium temp directories and a residual profile cache. All verification workspaces, source renders, disposable profiles and opaque key copies were removed; zero verification temp directories remained **after manual cleanup**.

## Live source comparison — FAIL

Used the bundled Vision prompt, the owner's configured `asai/gpt-6.1-terra` at `medium`, and the built app's Start UI with normal main-process credential handling in disposable profiles. Compared the committed page evidence and the `analysis:units` projection with the PDF pages. The owner profile and original PDFs were not modified.

- **Selangor Biologi K2:** question physical pp.1–3; scheme printed pp.1–2 are physical pp.2–3 (cover before p.1). The initial physical scheme pp.1–2 pass committed the cover and all question pages, failed on `s:02`, and recorded 7 model attempts. The corrected printed-page selection committed **4/5** on 9 attempts; `s:02` failed `malformed_output` after all 3 attempts in both runs. `s:03` committed on attempt 3.
- **Johor Muar Sejarah K2 / Johor PG combined scheme:** question physical pp.1–2 as requested; scheme printed p.14 is physical p.15 (physical p.14 is the preceding question's `(c)`). **3/3** pages committed on 3 attempts. Question pp.1–2 cover the cover and start of Q1, not Q6. The source shows Q6 on question p.9 (4 and 8 marks); p.9 was not sent. The run tested the Q6 scheme extraction, not a Q6 end-to-end join. There were 19 app-recorded model attempts across both pairs, including the initial Biologi page-indexing run.

Values below are the **observed projection**, not backfilled from the source. `null` means no value in that projection. Anchor counts are literal tag pairs in committed scheme criteria.

| Paper | `unitId` | `questionMarks` | `schemeMaxMarks` | `scoringRule` | `criteria.length` | `<b>` / `<u>` |
|---|---|---:|---:|---|---:|---|
| Biologi | `1(a)` | 2 | null | `unknown` | 0 | No scheme evidence |
| Biologi | `1(b)` | 2 | null | `unknown` | 0 | No scheme evidence |
| Biologi | `1(c)` | 1 (source: 1 + 1) | null | `unknown` | 0 | No scheme evidence on this unit |
| Biologi | `1` (wrong attachment from `1(c)(ii)`) | null | 1 | `any_k_of_n` | 2 | 0 / 0 |
| Sejarah | `6(a)` | null (p.9 outside slice) | 4 | `any_k_of_n` | 9 | 0 / 0 |
| Sejarah | `6(b)` | null (p.9 outside slice) | 8 | `any_k_of_n` | 13 | 0 / 0 |

- **Biologi:** `1(c)` contained `(i)` and `(ii)` with fragments at `q:02` and `q:03`, but retained only one question mark instead of two. The scheme page with `(ii)` had the right one-mark cap and two alternatives, and recorded `trailingParentTotal: 6` separately from the cap. With no successful adjacent scheme commit, it attached the rubric to `1`, not `1(c)`; this is not a correct joined total or continuation. Printed bold `dua`/`two` on scheme p.1 could not be checked against a committed reply. Printed bold `satu`/`one` on scheme p.2 was not represented in the output. The sampled body did not supply a clear underlined keyword, so underline recall is untested, not a pass.
- **Sejarah:** `6(a)` returned `F1`–`F9`; `6(b)` returned `F1`–`F7`, `H4a`–`H4c`, `H5a`–`H5b`, and `H7a`, in printed order, one mark per criterion. Both preserved the printed “Mana-mana” caps. The printed stems and point labels are bold; IDs survived as structured IDs but no literal `<b>` was emitted. The scheme commit flagged `zero_anchor_scheme`. No positive bold-anchor evidence on this slice.

## Crash recovery and lifecycle — PASS on Linux

**Actual SIGKILL:** on a four-page loopback run, `q:01` had committed and the endpoint held `q:02` without returning a response. After restart, the same `run-mx5rs69l-d80d79d3` reopened as `stopped`, the `q:01` page record matched the pre-kill SQLite-backed read, and `q:02` had no record. Clicking **Continue analysis** completed all four pages with zero failures. The counting endpoint keyed calls by the request's slot and physical page number:

| Page | Before SIGKILL | After Continue | Total |
|---|---:|---:|---:|
| `q:01` (already committed) | 1 | 0 | 1 |
| `q:02` (in flight, uncommitted) | 1 | 1 | 2 |
| `q:03` | 0 | 1 | 1 |
| `s:01` | 0 | 1 | 1 |

Zero committed-page resends. Each final page record showed one completed attempt; the interrupted request is the extra **wire** call, not exactly-once delivery. The first driver run stopped before SIGKILL because its assertion used `succeeded` instead of the actual page status `committed`; the corrected driver produced the measurement above.

**Close and Delete:** `fixtures/40-scan.pdf` in the question pane and `fixtures/40-text.pdf` in the scheme pane both painted after scrolling to pages 20 and 40. At page 40, scroll offsets were 32,231 and 6,132 CSS px respectively. Close after analysis drained **4→0** CDP workers and **3→0** SQLite file descriptors. A probe requiring only one worker immediately after analysis timed out; that is not the measured post-Close or post-Delete state. On reopen, opening the scheme added one viewer worker (**1→2**); Delete reduced both to zero (**2→0**, one per pane). Delete also drained **3→0** SQLite descriptors, removed the session folder, and preserved the fixture hashes. **0 `EBUSY`/`EPERM`** in main logs and Electron stderr; Windows not tested.

**Disposition:** Acceptance is blocked by live extraction accuracy and incomplete automatic temp cleanup. No Phase 4, Phase 5, or Steps 6–7 work. Await owner disposition; a full Sejarah Q6 join would require authorizing question p.9 instead of the requested slice.

---

## Follow-up — v5.3 working tree (owner-requested rerun)

2026-12-02 · Linux/X11 · base `83093b6`. The v5.2 record above is unchanged. Built main SHA-256 `129c7184a4f04c810943ef85e0a081508c9ce4d5171c93561aa5533173785a9c`; bundled Vision prompt SHA-256 `298b03d4817a53d297f125b912b9740f046bd454bb70b64da15b993ca229011a` on all seven commits. No new commit; the candidate includes the pre-existing unified Vision working tree.

### Diagnosis and changes

- The original three attempts at `s:02` were classified `malformed_output`. The historical record has no raw rejected replies or field-level failure, so the exact rejected value or check cannot be recovered. The former prompt showed `questionMarks: 2` in its only example and told scheme output to null `box` and `questionText`, but not `questionMarks`. It also left unlabeled bilingual point IDs and a complete Roman row at a page boundary ambiguous. Made those requirements explicit; did not relax the validator. The app now logs the failing schema check on retries and terminal failure without logging reply content, values, parser messages, or keys. The fresh `s:02` validated on attempt 1, which establishes recovery on this run, not which check rejected the historical replies.
- The old projection kept only the first non-null question allocation. It now adds newly printed page-local allocations from continuation fragments, with regression coverage for `1(c)(i)` + `(ii)` and an unmarked fragment. Scheme caps still require printed unit-level evidence, not child sums. Context still comes only from the adjacent committed same-slot page.
- Traced `criteria[].text` through validation, durable storage and projection: nothing strips `<b>` or `<u>`. A regression sends both literal tags through validation and checks preservation in stitched criteria. The prompt now shows a mixed bold/underline micro-example and distinguishes styled answer words from plain/italic text, labels and repeated stems.
- Both E2E scripts now own the Electron profile **and** Chromium's process temp directory under one disposable root. The shared `finally` closes the child process before removing the root with busy-file retries. No app security setting, retry cap, dependency or extraction path changed.

### Automated suite and temp audit — PASS

| Command | Result | Leftover paths in isolated `TMPDIR` |
|---|---|---:|
| `npm run fixtures` | Pass; two 40-page fixtures | 0 |
| `npm test` | **405/405**, 35 files | 0 |
| `npm run typecheck` | Pass | 0 |
| `node scripts/copy-pdf-assets.mjs` | Pass | 0 |
| `npm run build` | Pass | 0 |
| `node scripts/smoke.mjs` | **22/22** | 0 |
| `node scripts/test-phase2.mjs` | **18/18** | 0 |

Each required command ran with a fresh isolated `TMPDIR`, `TMP` and `TEMP` and `NODE_DISABLE_COMPILE_CACHE=1` so the Node compile cache did not count as test output. An earlier fixture-only run with the compile cache enabled left `node-compile-cache` (no Electron was launched); the isolated fixture rerun left nothing. Both E2E scripts were also rerun in fresh isolated directories. A Phase 2 run with a nonexistent source intentionally failed before launch and cleaned the root. No new `spm-*` or `scoped_dir*` orphans remained; the unrelated `scoped_dirtr03KJ` in global `/tmp` predates this run and was not removed.

### Live source comparison — marks and joins PASS; anchor acceptance open

Started through the built app UI using the owner's configured **`asai/gpt-6.1-terra` / `medium`** and normal main-process credential handling in a disposable profile. Original PDFs verified byte-identical; the owner profile was not changed. Biologi question physical pp.1–3 and scheme printed pp.1–2 (physical pp.2–3): **5/5 committed, 5 attempts**. Sejarah question physical/printed p.9 and scheme printed p.14 (physical p.15): **2/2 committed, 2 attempts**. No validation retries or deadline cutoffs. `q:09` emitted one slow warning and committed at 47.061 s.

Values in this table come only from committed `analysis:units` data; no value is backfilled from the source. Counts are literal tag pairs in `criteria[].text`. Includes adjacent units extracted from the selected pages so slice-boundary drift is visible.

| Paper | `unitId` | `questionMarks` | `schemeMaxMarks` | `scoringRule` | `criteria.length` | `<b>` / `<u>` |
|---|---|---:|---:|---|---:|---:|
| Biologi | `1(a)` | 2 | 2 | `sum_all` | 2 | 0 / 0 |
| Biologi | `1(b)` | 2 | 2 | `sum_all` | 2 | 0 / 0 |
| Biologi | `1(c)` | 2 | null | `any_k_of_n` | 3 | 0 / 0 |
| Biologi | `2(a)` | 2 | 2 | `sum_all` | 2 | 0 / 0 |
| Biologi | `2(b)` | null | 1 | `unknown` | 1 | 0 / 0 |
| Sejarah | `6(a)` | 4 | 4 | `any_k_of_n` | 9 | 0 / 0 |
| Sejarah | `6(b)` | 8 | 8 | `any_k_of_n` | 13 | 0 / 0 |
| Sejarah | `6(c)` | 8 | null | `unknown` | 0 | 0 / 0 |

- **Biologi:** `q:02` had `1(c)` at 1 mark and `q:03` had its continuation at 1 mark; both boxes were retained and the projected allocation is 2. `s:02` committed `1(a)`, `1(b)` and `1(c)` with `openUnitAtPageEnd: "1(c)"`. `s:03` committed `(ii)` under `1(c)` with `isContinuation: true`. SQLite recorded `parentTotalMarks: {"1": 6}` and no root `1` gradable unit was emitted. `1(c).schemeMaxMarks` stayed null: the scheme prints a one-mark cap for each Roman child, no cap for the alphabetic unit, and the `Mana-mana 1P\nAny 1P` selection applies only to `(ii)`. The flat projection retains that instruction and rule; it is not evidence of an any-one cap for all three criteria. `2(b)` was `scheme_only` at the slice boundary.
- **Sejarah:** `6(a)` joined 4/4 with `F1`–`F9`, and `6(b)` joined 8/8 with `F1`–`F7`, `H4a`–`H4c`, `H5a`–`H5b`, and `H7a`, in source order and all one mark apiece. The app returned `Mana-mana 4 x 1` and `Mana-mana 8 x 1`. `6(c)` was `question_only` because its scheme page was outside the selection.
- **Anchors:** all three marking-scheme pages carried `zero_anchor_scheme`. On sampled Biologi pages, bold `dua`/`two` and `satu`/`one` are in scoring descriptors above the answer points; the descriptors were not output in criteria. On Sejarah p.14 the stems, point labels and some mark labels are bold, but the answer phrases are plain. A bold point ID is not an answer keyword. No clear underlined answer keyword was present in either slice. The offline round trip proves tag preservation given tags; the live run did **not** establish positive anchor recall. No tags were added after extraction to make the count pass.

### Fresh crash recovery and viewer lifecycle — PASS on Linux

On a four-page loopback run (`run-mx5stphw-cd6f8eda`), the built app was SIGKILLed after `q:01` committed while `q:02` was held by the endpoint. The reopened UI offered **Continue analysis** on the same run. `q:01` matched its pre-kill page read, `q:02` was uncommitted, and the endpoint saw `[q:01, q:02]` before kill and `[q:02, q:03, s:01]` after Continue. Final **4/4 committed**, zero failures, no committed-page resend.

Before both Close and Delete, `fixtures/40-scan.pdf` and `fixtures/40-text.pdf` both painted at pages 20 and 40. Close drained CDP workers **4→0** and SQLite descriptors **3→0**. Delete on the reopened analysed session drained workers **2→0** and SQLite descriptors **3→0**, removed only the session folder, and left both fixture hashes unchanged. **0 `EBUSY`/`EPERM`**; Windows untested. The disposable live and offline verification profiles and their temp directories were removed.

**Disposition at the time of the rerun:** Biologi scheme validation/continuation, both question mark joins, automatic isolated temp cleanup, UI recovery and teardown were verified. The slices did not demonstrate positive live `<b>`/`<u>` recall, and the exact historical rejected field was unknown. No whole-paper verdict; verification stopped for owner sign-off.

## Owner sign-off

2026-12-02 · The owner explicitly approved Gate 5: “Approved—I am signing off on Gate 5 now.” The accepted implementation is `210a5dc`. This closes the gate without changing the raw live table or recasting the anchor limitation as a pass. No Phase 4 work or Phase 3 Steps 6–7 were started in this sign-off.

**Pre-commit cleanup correction:** The first isolated Phase 2 audit checked `TMPDIR` but missed a fixture written relative to the repository by the subject-delete re-seed. Removed the orphan and gave the session- and subject-delete checks separate fixtures seeded under the disposable profile. Both checks now verify that the viewer was open before teardown. With the main build and prompt digests unchanged, re-ran all six required commands: **405/405** unit, typecheck, asset copy, build, **22/22** smoke and **18/18** Phase 2 passed. Each isolated temp directory was empty, and no repo-local fixture was re-created. No further live calls.
