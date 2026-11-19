# Audit — Gate 2 (Step 2, contract)

**Auditor role: read-only. Nothing here approves anything.** Every line below was
re-derived from the repository, the installed packages, and the recorded
artefacts. Where I could not verify something, it says so instead of guessing.

**Subject of audit:** `docs/handoff/gate-2-report.md` (last commit `8a7dda7`) and the
contract of record `docs/phase3-contract.md` (commit `fdac9b1`).
**HEAD at audit:** `8a7dda7` — *docs: record gate 2 commit hashes in the report*.
**Spec version in repo:** v4.5 (`master-spec.md` line 7).

---

## 0. What I ran, and what came back

Working tree was clean before I started and is clean after. `git status --porcelain`
returned nothing both times.

### Required commands (AGENTS.MD)

| Command | Report claims | I measured | Match |
|---|---|---|---|
| `npm test` | 30 passed / 30, 3 files | **30 passed / 30, 3 files** (477 ms) | yes |
| `npm run typecheck` | pass, no output | **exit 0, no output** | yes |
| `npm run build` | 42 modules, `index-7gYvNxGT.js` 1,619.44 kB | **42 modules, same hash, 1,619.44 kB**, `out/main/index.mjs` 42.66 kB, css 21.78 kB | yes |

### The two extra suites the report quotes

| Command | Report | I measured | Match |
|---|---|---|---|
| `node scripts/smoke.mjs` | 22 / 22 | **22 / 22** | yes |
| `node scripts/test-phase2.mjs` | 17 / 17 | **17 / 17** | yes |

`fixtures/` was already present (40-text.pdf 136,285 B, 40-scan.pdf 77,460,110 B =
73.87 MiB, matching the report's "133 KiB / 73.9 MiB"), so I did not need
`npm run fixtures`. `fixtures/` is gitignored and nothing in it is committed.

### Commits

Every hash named in the report, the progress file and the decisions file resolves to
a real commit: `fdac9b1`, `3990f03`, `0f22823`, `8a7dda7`, `fea79a5`, `6788499`,
`d59e624`, plus the version-history hashes `a0fd94e`, `34bd9d4`, `e0d2fc2`,
`3d32470`, `6328a6a`, `9ae0415`, `f0dfd51`. None missing.

### Files touched by the gate

`git diff --name-only fdac9b1~1 HEAD` returns exactly four files, all documentation:

```
docs/handoff/decisions.md
docs/handoff/gate-2-report.md
docs/phase3-contract.md
docs/phase3-progress.md
```

`git diff --diff-filter=D --name-only d59e624~1 HEAD` (the whole of Phase 3)
returns **nothing** — no file was deleted anywhere in this phase. No `src/`, no
`package.json`, no `package-lock.json`, no `resources/`, no CSP file was touched by
the gate.

### Things I re-ran to check the numbers rather than trust them

- `tmp/spike2/digitest.mjs` — reproduces the report's 16-row table **exactly**
  (Biologi Skema pages: 72/201/217/179/132 text runs; scanned pages: 0 or 2;
  42 chars of watermark on scanned pages).
- `tmp/spike2/task.mjs` write+resume, kill at page 3 of 8 — **8 pages, 8 model
  calls, every page `calls: 1`**.
- `tmp/spike2/task.mjs` write+resume, `SPIKE_KILL_IN_CALL=p4`, 6 pages —
  **7 model calls for 6 pages**, p4 re-paid, `maxCallsForAnyOnePage: 1`. Reproduced
  twice.
- Recomputed the latency distribution from `tmp/probe/raw/*.metrics.json`
  (filtered to `asai/gpt-6.1-sol` with `payload.imageCount === 1`): **n = 31,
  min 18.089 s, p50 43.754 s, p90 74.578 s, p95 83.630 s, max 88.771 s**. Exact.
- Recounted render sizes from `tmp/probe/out/`: 681×1024 = **212.9 KiB**,
  1064×1600 = **453.6 KiB**, 1362×2048 = **670.7 KiB**, and
  `bioq-subparts-hi-03.png` = **432.6 KiB**.
- Checked `src/` for hardcoded model ids, section names and prompts.

### Disclosure

I wrote throwaway spike databases under `tmp/audit*/` while reproducing the kill
test, and deleted them. `tmp/` is gitignored; the working tree is unchanged. I
created and removed one scratch file outside the repo (`/tmp`) for a TypeScript
type probe. I did not modify any tracked file.

---

## 1. CONFIRMED

Things the report asserts that the repository and my own runs support.

1. **The working tree is clean**, and it was clean at the commits the report names.
2. **All three required commands pass, with the exact counts claimed**: 30 unit,
   typecheck clean, build producing the identical bundle hash and size.
3. **Smoke 22/22 and Phase 2 17/17**, as claimed.
4. **Every commit hash quoted exists.**
5. **The gate touched documentation only** — four files, all under `docs/`.
6. **Nothing outside the task was deleted or modified** at any point in Phase 3.
7. **No dependency was added.** `package.json` is unchanged; `yaml` is not installed.
8. **One checkpointed Task per page does not re-pay for finished pages.** Between-page
   SIGKILL: 8 pages, 8 calls, `calls: 1` everywhere. In-call SIGKILL: 6 pages,
   7 calls, one page re-paid. This is the rule-17 ceiling, measured, and the report
   states it as "at most one page", not as exactly-once.
9. **The latency distribution is real and exactly as quoted** (n = 31; p50 43.754 s,
   p95 83.630 s, max 88.771 s). "6 of 31 calls fall in 34–42 s" is correct.
10. **The digital/scanned discriminator is real and reproducible.** Text-run count
    separates the classes cleanly; character count does not (the 42-character
    watermark). Threshold 20 sits in an empty band.
11. **Render-resolution numbers are real**: 34.051 s at 1600, 41.938 s at 2048,
    36.608 s at 1024, and 1600 → 2048 is **+23.2%** time.
12. **Bold came from embedded font names, not from a model.** `bios-p2.native-marked.md`
    contains `<b>dua</b>` and `<b>two</b>`; the font name
    `BCDFEE+TimesNewRomanPS-BoldMT` is present in `bios-p2.native.json`; `<u>` count
    is **0**. The report's claim that underline detection is unbuilt is honest.
13. **The native structure call really had `imageCount: 0`,** 12.356 s, 7625 in /
    340 out (verified in `closure-native-bios-p2.metrics.json`).
14. **Thinking-level timings are real** (median 22.062 s, low 25.903 s, scheme
    40.943 s, all HTTP 200, `costReported: false`), and the marks were returned
    correctly in all three files I read. The claim that medium omitted bold on
    `SOALAN 1` while keeping `dua`/`two` is **true** (I diffed the transcripts).
15. **The overlay hazard is real and correctly described.** `controller.ts:395`
    (`#render`) and `controller.ts:508` (`#release`) both call
    `record.canvasHost.replaceChildren()`, and `#release` zeroes
    `canvas.width/height` before removing. The DOM is `div.pdf-page-inner` inside
    `div.pdf-page`. Hazard 8 in `decisions.md` §17 is accurate.
16. **The sandbox was not weakened.** `tmp/spike2/ipc/main.cjs` uses
    `sandbox: true, contextIsolation: true, nodeIntegration: false`, the same as
    `src/app/main/index.ts`. IPC transfer numbers (6.4 ms at 700 KiB) are present in
    `tmp/spike2/ipc/ipc-results.json`.
17. **The config module is specified with eleven keys, each carrying a measured
    justification**, and none of the numbers come from nowhere. The eight keys the
    brief lists are all present, plus `backoffMaxMs`, `digitalTextRunMin` and
    `restartsBeforePageError`.
18. **The error taxonomy has 14 codes, each with a toast severity and a log scope**,
    which is what the brief asks for.
19. **Staleness is bound to the sha256 of both PDFs**, and removing either makes the
    analysis stale with old data retained — matching the brief.
20. **`roleOverrides` is genuinely still absent from code** (`grep` over `src/`
    returns nothing), so the report's "specified only, not implemented" is true.
21. **`resources/schemas/*.md` are all 0 bytes and `resources/agents/` does not
    exist** — the report's hazard 4 and "no parser input yet" are true.
22. **No feature code exists**: no `src/app/main/analysis/`, no `src/shared/analysis.ts`,
    no analysis channels in `src/shared/ipc.ts`. The report's central "no code was
    written" claim holds.
23. **No hardcoded model names, role prompts, or section-name logic in `src/`.**
    The only `Bahagian` string is `"Bahagian tidak dinyatakan"` in `i18n.ts`, which is
    a Bahasa Melayu UI translation of "unspecified section", not a schema rule.
24. **The "per owner decision" citations mostly check out**: decisions.md §1 (shared
    normaliser), §2 (line-wise headings), §4 (renderer rasterising, one page at a
    time), §6 (rename fields rather than weaken redaction), §7 (`roleOverrides`),
    §8 (Analyze blocked, import/remove still work), §10 (v4.2 creation-time
    initialisation), §11 (option-2 boxes and the J/K exclusion) all say what the
    contract says they say.
25. **Redaction field names**: `SECRET_KEYS` in `logger.ts` does contain `key` and
    `token`, so the rename list (`boxId`, `unitId`, `pageToken`…) is a real
    requirement, not invented.
26. **The maths that can be checked is right**: 46.626 / 22.062 = 2.11× ("2.1×"),
    54.546 / 40.943 = 1.33× ("1.33×"), 6.4 ms / 43,754 ms = 0.015%, 58 × 43.754 s =
    42.3 min, 58 × 83.630 s = 80.8 min.

---

## 2. NOT CONFIRMED

Claims in the report that the repo contradicts, or that I could not reproduce.

1. **The "34-42 s per page" quote attributed to the brief does not exist in the
   prompt of record.** The report and the contract build their headline finding
   ("two numbers in the brief are contradicted by the data") on a quoted brief
   sentence: *"model timeout set above the measured 34-42 s per page and justified
   from the Gate 1 numbers"*. `docs/phase3-prompt.md` contains the string `34-42`
   **zero times**, and the committed version (`d59e624:docs/phase3-prompt.md`) is
   byte-identical to the current one. Whatever brief said that, it is not in the
   repo. The *finding* (34–42 s is 6 of 31, not the distribution) is true; the
   *attribution* is unverifiable from anything committed.

2. **The same applies to the overlay quote.** The contract says *"the brief says the
   overlay is 'a sibling of canvasHost'"*. The prompt of record says the overlay is
   "a separate instance-scoped layer **inside the existing page wrapper**". There is
   no "sibling of canvasHost" wording in the prompt. The contract's *conclusion* is
   correct and better than the prompt; the *quotation* is not from this repo.

3. **`AnalysisManifest` as declared in contract §2.3 does not compile.** It is
   declared `scope: "session"` with `history: "latest"` and `fork: "current"`. The
   installed `DocumentSemantics` types those two as `never` for session scope, and
   `CommonDocDefinition` requires `initial()`, which §2.3 omits. I compiled the exact
   snippet: `error TS2769: Type '"session"' is not assignable to type '"task"`. The
   contract's own §1 states the rule this block breaks, and the gate report repeats
   it: *"A session-scoped doc **cannot** declare `history`/`fork` — they are typed
   `never`"*. Three of the four Document declarations are fine; this one is
   internally contradictory and would fail `npm run typecheck` on the day it is
   written.

4. **The brief's rule "every Document declares scope, history, fork,
   checkpointWhen explicitly" is not met, and cannot be met as written.** Two of the
   four documents are session-scoped and legally have no `history`/`fork`. The
   contract documents the reasons honestly; what is not satisfied is the literal
   instruction in the prompt. This is a brief/package conflict that was not recorded
   as a rule-19 conflict entry in §4A.

5. **"12 invokable IPC channels + 1 new push" is wrong by one.** The table lists
   **11** invokable channels (`analysis:state`, `analysis:estimate`, `analysis:start`,
   `analysis:stop`, `analysis:rerun`, `analysis:retryPage`, `analysis:page`,
   `analysis:unit`, `analysis:submitBitmap`, `session:removePdf`, `session:sha256`)
   plus one push (`analysis:progress`) = 12 rows total. The push appears to have been
   counted twice. Both `gate-2-report.md` line 233 and `phase3-progress.md` line 174
   carry the wrong number.

6. **"A 60 s timeout would have failed 15 of 31 measured calls" is false.** I
   recomputed it: a 60 s timeout would have failed **9 of 31**. **15 of 31** is the
   count above **45 s** — there is a separate line in the report that says exactly
   that ("calls > 45 s : 15 of 31"). The 600 s conclusion still stands (max 88.771 s),
   but the number used to justify it is wrong in three files: `phase3-contract.md`
   §7 line 342, `gate-2-report.md` §5, `phase3-progress.md` line 209.

7. **"4 pages re-sent" contradicts its own list.** Contract §0 says *"3 committed + 1
   in-flight lost → 4 pages re-sent on resume (p4, p5, p6; p4's call re-paid)"* — the
   parenthetical lists **three** pages, and the measured file
   (`case-in-call.json`) lists three. The body of §3.2 is correct (6 pages, 7 calls,
   one re-paid). The headline number is wrong.

8. **Downgrading "page confidence 0.93–0.99 / blocks 0.95–0.99" is not what the data
   says.** Across the 31 GPT image calls I measured: **page confidence 0.92–0.99**,
   **block confidence 0.90–1.00**. Two accepted pages have blocks at 0.90
   (`closure-bios-p2-lo-02` 1(b)=0.90, 1(c)=0.91; `closure-bioq-diagram-lo-02`
   1(c)=0.90). And the last paragraph of `gate-2-report.md` §3 says the 0.80 threshold
   is "below every accepted page (0.93–0.99)" — every accepted page is not 0.93+.
   The threshold choice itself is still safe; the stated band is not accurate.

9. **"Digital ≥ 27 runs" is not reproducible.** The report's own table and my
   full-paper re-run both show the lowest digital page at **72** runs (31 pages of a
   29-page scheme re-measured: minimum **101**, maximum **290**). Where 27 comes from
   is not shown. The threshold of 20 still sits in an empty band, so the conclusion
   survives; the number is unsourced.

10. **"1.55× bytes (670.7 KiB vs 432.6)" compares two different page images.**
    670.7 KiB is `bioq-diagram-xl-02.png`; 432.6 KiB is `bioq-subparts-hi-03.png`.
    The same page at 2048 vs 1600 is **670.7 / 453.6 = 1.48×**. The 1.55× ratio is
    real but it is a cross-page comparison presented as a resolution comparison.

11. **The estimated token figure mixes two different samples.** Contract §11 says
    `modelCalls × {6898 in, 1357 out} (medians)`. The 31-call input median is indeed
    6898. The **output** median over those same 31 calls is **1410**; 1357.5 is the
    median of all **32** GPT calls including the text-only native call (340 out
    tokens). So the pair is not "the medians" of one set.

12. **Overlay re-position on zoom is attributed to a method that does not exist.**
    Contract §12 says positions are "recomputed in `#applyScale`". There is no
    `#applyScale` in `controller.ts`. Scale-dependent sizing happens in `#measure()`
    (line 280), called from `setZoom()` and the resize observer. The design is right;
    the code reference is wrong.

13. **"§6 pins each one as a required assertion in Step 3" is not true.** Contract §6
    is the config module. None of the seven Durable facts in §1 appears there as an
    assertion, and §1 itself says "every one of those **six**" while listing **seven**
    rows. So the report's claim that six spike failures are "pinned as Step-3
    assertions in contract §1" has no corresponding content in the contract.

14. **`decisions.md` was not updated for the gate it is supposed to describe.** Its
    header still reads *"**Gate 2 (step 2):** not started."* and its "Commit hashes of
    record" line lists only Gate 0 and Gate 1. `phase3-progress.md` is correct. Two
    documents disagree about whether this gate happened.

15. **The report's own commit list is incomplete.** `gate-2-report.md` §6 lists three
    commits (`fdac9b1`, `3990f03`, `0f22823`) and omits `8a7dda7`, which is the commit
    that edited that very section. Also, `3990f03` recorded a hash (`ece6742`) that
    was then wrong, and `0f22823` corrected it — so the gate's history contains a
    self-correction that the report does not mention. The rule was "commit at each
    gate"; this gate took four commits, two of which exist only to fix hashes.

16. **"Header styling is out of scope by owner decision (v4.3)" overstates the
    decision.** `decisions.md` §12 says missing **underlines on covers/headers** are
    not a grading-anchor failure and that **body bold** is the priority. It does not
    say bold on an in-body section header (`SOALAN 1`) is out of scope. The medium
    run's omission is a real difference; calling it "out of scope by owner decision"
    goes further than the decision of record.

17. **`canvas.convertToBlob` is not an `HTMLCanvasElement` API.** Contract §8 names
    `canvas.convertToBlob`; `convertToBlob` is `OffscreenCanvas`. If the renderer uses
    a normal canvas element it is `toBlob`/`toDataURL`. Small, but it is a code
    reference that would not run.

18. **"0 pages re-sent" and a table row "Pages re-sent: p4…p8" sit in the same
    document.** §0 and §3.2 label the same measurement with incompatible words. The
    underlying measurement (every page paid once) is correct; the labelling is not.

19. **The `analysis.icon.*` i18n keys the contract calls "New keys" do not exist.**
    `i18n.ts` has `analysis.status.*` (notAnalysed/inProgress/complete/stale/failed)
    and `analysis.openSessionScreen`, but nothing named `analysis.icon.complete`,
    `analysis.icon.incomplete`, `analysis.icon.failed`, `analysis.icon.stale` or
    `analysis.icon.running`. Likewise none of the fourteen error-taxonomy i18n keys
    (`analysis.model.unauthorized`, …) exist, although §16 states "Every one carries
    an i18n key for the toast (`i18n.ts`, en + ms)" in the present tense. Since no
    code was claimed, this is a tense problem rather than a lie — but the document
    reads as if the keys are already there.

---

## 3. MISSING

Gate-2 requirements from `docs/phase3-prompt.md` that have no corresponding content
anywhere in the contract or the report.

1. **Memory numbers for the analysis rasteriser. Nothing at all.**
   The brief's step 2 asks for *"the render resolution, **memory-bounded for a budget
   laptop**"*. `decisions.md` §4 is explicit: *"Memory must be measured"*, and
   *"Memory measurement is a Gate 2 deliverable with numbers, reported like the Phase 2
   memory results (measurements; no invented target)."* I searched the contract and
   the report for RSS / heap / MiB / memory figures: the only memory number in either
   document is "73.9 MiB", the size of a **fixture PDF**, not a measurement. There is
   no renderer RSS, no peak, no page-at-a-time footprint, no comparison to Phase 2's
   324.9–328.0 MiB cleaned band. This is the single largest unmet Gate-2 item.

2. **Prompt hash, model id and render settings are not shown as committed per-page
   data.** The brief requires: *"Record prompt hash, model id and render settings with
   each committed page so a mid-run edit is visible."* Contract §2.1 defines
   `PageAnalysis` with `/* … */` eliding the field list, and the string "prompt hash"
   / "promptHash" appears **nowhere** in the contract or report. It is possible the
   elided fields cover it; nothing in the repo lets a reader confirm that.

3. **Role prompt loading is not specified.** The brief requires a bundled default at
   `resources/agents/vision.md`, an optional shadow at `<userData>/agents/vision.md`
   that takes priority, read fresh at every Task invocation. The contract mentions
   `agents/` once (in the hazard about the directory not existing) and `vision.md`
   once, and never defines the loading order, the shadowing rule, or the fallback.
   Step 3's build list mentions "role prompt loading", but Gate 2's "contract" does
   not contain the contract for it.

4. **No Harness lifecycle contract.** Hazard 1 and 2 in `decisions.md` §17 require
   (a) closing the Harness before session/subject deletion for the same EBUSY class
   as Phase 2, and (b) a double-open guard under §4A.7. The contract handles
   double-open in one sentence (§18 assumption 7) and says the Harness closes on
   session switch and before deletion — but there is **no IPC channel, no startup
   ordering, no error path, and no test** specified for it. The words "EBUSY" and
   "byte-identical" do not appear in the contract at all. Phase 2 lost time to
   exactly this hazard; it is named in the prompt's step 3 and step 5 and is not
   contracted here.

5. **Pairing verification is not contracted.** The brief's step 3 requires pairing
   verification to resolve Phase 2's "unknown" — comparing question numbers and mark
   totals, setting a manifest pairing field, and raising a non-blocking notification
   on mismatch. The word "pairing" appears **zero times** in the contract.

6. **Question-to-scheme drift flagging is not contracted.** The prompt lists it under
   "Known items to report". It is not in the contract, and the gate-2 report does not
   discuss it. (The contract does say a schema edit "is flagged separately at grading
   time", which is a different thing.)

7. **The non-SPM "Part I / Part II" proof does not exist as a fixture.** The brief
   and the contract both promise it "in Step 3"; nothing in `tests/` or `fixtures/`
   contains it, so the parser interface remains entirely unexercised. This is
   consistent with "contract only", but it means the claim "the parser interface is
   proven" is not made and cannot be checked.

8. **`src/shared` was not touched, so "payload types in src/shared" is a design
   sketch, not a deliverable.** The brief's step 2 literally asks for "IPC channels
   and payload types in `src/shared`". The types live in a Markdown table and a code
   block in `docs/phase3-contract.md`. `src/shared/ipc.ts` has 45 channels, none
   named `analysis:*`. Defensible for a contract gate; recorded so the wording is not
   mistaken for done work.

9. **The YAML dependency is still open, not decided.** `decisions.md` §16 lists
   "which YAML dependency" as undecided; the contract proposes `yaml@2.8.1` and flags
   it as an assumption. `yaml` is not installed. The brief lists this under "Known
   items to report", so reporting is satisfied, but the gate asked to "decide" the
   one config/dependency question it names and did not decide it.

10. **No `docs/handoff/decisions.md` entry for the two questions this gate says it is
    blocked on.** The 600 s timeout and the p50-vs-p50–p95 estimate display are the
    gate's own blocking questions; they live only in the report and progress file, so
    the decisions handoff (the file that claims to consolidate every owner decision)
    does not carry them.

---

## 4. Cross-cutting checks the brief asked for

| Check | Result |
|---|---|
| Working tree clean | **yes** (before and after my runs) |
| Every commit hash exists | **yes** — 14/14 |
| Any file deleted | **no** — none in the whole of Phase 3 |
| Any file outside the task changed | **no** — four `docs/` files only |
| Hardcoded model names in TS | **none** |
| Hardcoded role prompts in TS | **none** |
| Hardcoded section names / schema rules in TS | **none** (one BM UI string for "unspecified", which is a translation) |
| Hardcoded magic numbers outside a config module | **no new numbers, because there is no new code**. Pre-existing numbers stay in their Phase 2 config modules (`pdf-viewer-config.ts`, `MAX_PDF_BYTES` in `session-store.ts`). The rule is not yet testable. |
| "Per owner decision" claims vs `decisions.md` | 8 of 9 match; the "header styling is out of scope" claim goes beyond §12 |
| Dependencies added | **none** |
| CSP changed | **no** |
| Sandbox weakened | **no** — verified in both the app and the spike |
| Secrets in docs/logs | **none found** |

---

## 5. What I could not check, and am not asserting either way

- Whether a separate chat brief (as opposed to `docs/phase3-prompt.md`) really
  contained the "34-42 s" and "sibling of canvasHost" sentences. Nothing in the repo
  does.
- Whether `tmp/probe/` and `tmp/spike2/` contain the *entire* evidence trail. They are
  gitignored, local, and reproducible only against the owner's saved providers and
  papers. The spike scripts themselves are present and re-ran correctly; the raw
  model outputs cannot be re-derived without spending money.
- Whether the 31-call latency sample is representative of a whole 29-page paper. It
  is 31 calls across a handful of pages, at assorted thinking levels and both
  resolutions, which the contract partly acknowledges and partly does not.
- Whether the "n=31 image calls" filter is the one the author intended. I used
  `payload.imageCount === 1`; that filter reproduces every quoted statistic exactly,
  so it is almost certainly the intended one.

---

## 6. Bottom line, stated plainly

**The measurements in this gate are real.** I re-ran the crash test, the
digital/scanned probe, the latency statistics and the render sizes, and they came
back the same. The three required commands pass with the exact counts claimed, the
tree is clean, no hash is invented, no file was deleted, and no code or dependency
was smuggled in.

**The document is not clean enough to be a contract of record.** Three findings are
substantive rather than cosmetic:

1. `AnalysisManifest` is declared in a way that **does not compile** and that
   contradicts the contract's own first table (§2.3 vs §1).
2. **Memory, a named Gate-2 deliverable with numbers**, is entirely absent, while
   `decisions.md` §4 says it must be measured.
3. The gate's headline justification rests on **two brief quotations that do not
   exist in the prompt of record**, and one of the numbers used to defend the
   timeout (15 of 31 at 60 s) is **wrong by a factor of 1.7** (the true figure is 9).

The rest of the "not confirmed" list is fixable arithmetic and citation drift, but a
contract that will be built on for three more steps should not carry them.

**I am not approving this gate, and I am not rejecting it. That is your call.**
