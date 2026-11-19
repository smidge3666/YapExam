# Audit — Gate 2, round 2 (re-check after the fix)

**Auditor role: read-only. Nothing here approves anything.** This is a fresh pass
over the fixed state, not a re-statement of round 1. Every number below was
re-derived from the repository, the installed packages, and the recorded artefacts.

**Why this file and not `audit-gate-2.md`:**
`docs/handoff/gate-2-report.md` now cites `audit-gate-2.md` as "the audit answered".
Overwriting that file would silently change what the gate report's citation points
at, and would erase the findings that were answered. Round 1 is kept intact and
this round is a separate file.

**HEAD at this audit:** `5001acc` — *docs: note gate 2 hash-bookkeeping commit in
progress*. **Spec version in repo:** v4.5, unchanged since `fea79a5`.
**Round-1 head was:** `8a7dda7`.

---

## 0. Commands I ran, and what came back

Working tree was clean before I started and is clean after (`git status --porcelain`
returned nothing both times).

| Command | Report claims | I measured | Match |
|---|---|---|---|
| `npm test` | 30 passed / 30, 3 files | **30 passed / 30, 3 files** | yes |
| `npm run typecheck` | exit 0, no output | **exit 0, no output** | yes |
| `npm run build` | `index-7gYvNxGT.js` 1,619.44 kB | **identical hash and size** | yes |
| `node scripts/smoke.mjs` | 22/22 | **22/22** | yes |
| `node scripts/test-phase2.mjs` | 17/17 | **17/17** | yes |

### The compile proof — I ran it myself, both halves

```
$ npx tsc -p tmp/spike2/compile/tsconfig.json        → exit 0, no errors
$ npx tsc -p tmp/spike2/compile/bad/tsconfig.json    → exit 2
    manifest-bad.ts(7,3): error TS2769: No overload matches this call.
      Type '"session"' is not assignable to type '"task"'.
```

The "bad" file really is the original §2.3 declaration, verbatim, and it really
does reproduce the failure I reported in round 1. The "good" file really does
declare all four documents and compile. **Audit finding B is genuinely fixed.**

### Commits

Every hash in the report, the progress file and the decisions file resolves:
`fdac9b1`, `3990f03`, `0f22823`, `8a7dda7`, `c035058`, `a956281`, `5001acc`,
`fea79a5`, `6788499`, `d59e624`, plus the version-history hashes. Four new commits
since round 1.

### Files touched since round 1

```
A  docs/handoff/audit-gate-2.md
M  docs/handoff/decisions.md
M  docs/handoff/gate-2-report.md
M  docs/phase3-contract.md
M  docs/phase3-progress.md
```

**Nothing else.** `git diff 8a7dda7 HEAD -- src package.json package-lock.json
resources master-spec.md` returns empty. No dependency, no CSP, no spec change.
`git diff --diff-filter=D --name-only d59e624~1 HEAD` returns **nothing** — no file
was deleted anywhere in Phase 3.

### Things I checked by opening the artefacts, not by trusting the prose

- **The memory probe exists and reproduces every number.** 11 result JSONs under
  `tmp/spike2/mem/out/`. Baseline / peak / final / peak-JS-heap for all four real
  papers, both 40-page fixtures, the GPU-disabled runs and the 832.3 MiB run all
  match the report to the decimal. The `same-page-3` control really does show
  **+237.9 MiB** from rendering one page 25 times.
- **The method is the Phase 2 method.** `scripts/measure-viewer.mjs` also reads
  `/proc/<pid>/status` `VmRSS` and attributes by `--user-data-dir`. The claim is
  accurate, not aspirational.
- **Sandbox intact**: `tmp/spike2/mem/main.cjs` and `ipc/main.cjs` both use
  `sandbox: true, contextIsolation: true, nodeIntegration: false`.
- **The 40 s / 60 s counts**: from the 31 raw `*.metrics.json` files,
  `> 40 s` = **18 of 31**, `> 60 s` = **9 of 31**, and every one of the 18 is a
  `high`-thinking call.
- **Confidence band**: page **0.92–0.99**, block **0.90–1.00** — matches.
- **Token medians**: input **6898**, output **1410**, both over the same n=31.
  The old 1357.5 was the 32-call median, as the report now says.
- **Size ratio**: 670.7 / 453.6 = **1.478** — matches "1.48× same page".
- **Encoded sizes**: real Biologi question max **875 208 B**, Muar K2 scheme
  **446 110 B**, PG scheme **392 396 B**, `40-text` **32 603 B**, `40-scan` max
  **1 742 334 B** with **all 20 sampled pages over 1.5 MB**. Matches §20.5.
- **Text runs**: I re-ran the 29-page scheme — minimum **72**, maximum **290**.
  The report's "72–290 over 95 pages" is right; the old "≥ 27" is gone.
- **YAML registry claim**: `npm view yaml@2.8.1` → version **2.8.1**, licence
  **ISC**, no dependencies, unpackedSize **683012 B**. All four claims check out.
  Still not installed, as stated.
- **No new model spending**: nothing under `tmp/probe/raw/` has a timestamp after
  the round-1 commit. The "no model call in this gate" claim holds.
- **`src/` has no hardcoded model ids, prompts or section-name logic.** Still none.

---

## 1. CONFIRMED

Things the fixed report asserts that I could independently verify.

1. **All three required commands pass, with the exact counts claimed.** 30 unit,
   typecheck clean, build byte-identical to what was claimed.
2. **Smoke 22/22 and Phase 2 17/17.**
3. **The tree is clean**, and it was clean at every commit.
4. **Every commit hash exists** (14 referenced, all resolve).
5. **Nothing outside `docs/` changed.** `src/`, `package.json`, `package-lock.json`,
   `resources/`, `master-spec.md` are untouched since round 1.
6. **No file was deleted** at any point in Phase 3.
7. **`AnalysisManifest` now compiles**, and the original failing declaration is
   preserved and still fails. Proven by running both tsconfigs. This was the most
   serious round-1 finding and it is properly closed.
8. **Memory is now measured, with a method I can trace.** The numbers are real
   files with real samples, the method matches Phase 2's, the GPU/software split is
   genuine (`MEM_NO_GPU`), and the 832.3 MiB diagnostic run is on disk rather than
   asserted. My round-1 finding "memory is entirely missing" is closed.
9. **The `same-page-3` control is a real, useful measurement**: 25 renders of one
   page → +237.9 MiB, which genuinely distinguishes per-render allocation from
   retained page data. That is the right experiment.
10. **The 9-of-31 / 18-of-31 latency numbers are right**, and the "every call above
    40 s was `high`" claim is right.
11. **Confidence band, token medians, 1.48× ratio, 72–290 text runs** are all
    corrected to values I can reproduce.
12. **`#applyScale` and `canvas.convertToBlob`** are now written correctly in the
    body of the contract (`#measure()`, `OffscreenCanvas.convertToBlob` /
    `HTMLCanvasElement.toBlob`).
13. **i18n tense fixed**: §16 now says the error keys "do not exist yet", and §10.1
    withdraws the invented `analysis.icon.*` family. I confirmed those keys are
    still absent from `src/app/renderer/i18n.ts`, which is now consistent with the
    document.
14. **`decisions.md` header updated** to "Gate 2 contract awaiting approval", with
    Gate 2 hashes of record. Round-1 finding 14 closed.
15. **The seven Durable facts are now §19.2, seven rows**, not "six" and not "in §6".
    Round-1 finding 13 closed.
16. **§16b–§16g are real additions** covering the items round 1 listed as missing:
    Harness close-before-delete ordering with an explicit await, double-open guard,
    an error path that refuses to half-delete, an EBUSY test spec including
    "original PDF byte-identical", pairing verification, drift flagging, role-prompt
    shadowing with per-page `promptHash`, per-slot page ranges, and the confirm
    dialog. All five owner decisions in §15b are reflected there.
17. **`PageAnalysis` now has a complete field list with no `/* … */`,** including
    `promptHash`, `promptSource`, `modelId`, `renderSettings`, `requestSettings`.
    Round-1 missing item 2 is closed on paper.
18. **The five "per owner decision" claims in §15b match `decisions.md`** — 15b.1
    through 15b.5 all say what the contract says they say.
19. **The YAML decision is real and registry-verified**, and I reproduced the
    registry check.
20. **`1 / 2. attribution` is now honestly framed**: the contract says the
    "34–42 s" figure came from the owner's Gate 2 start message and that it appears
    **0 times** in `docs/phase3-prompt.md`. I verified that count is 0 in both the
    working tree and the committed blob. The misattribution to a repo document is
    withdrawn.
21. **The overlay wording correction is right**: the prompt says "inside the
    existing page wrapper", not "sibling of `canvasHost`". Verified.

---

## 2. NOT CONFIRMED

Claims that are still wrong, newly wrong, or contradicted by the repo's own data.

1. **The 60 s cap's central premise is contradicted by this gate's own measurement.**
   Contract §6 says *"the slowest sub-40 s call measured was 39.694 s, so no
   `medium`/`low`/`off` call came close"*, and §7 says *"At `medium` or lower, **none**
   of the measured calls exceeded even the 40 s warning"*, and `decisions.md` §15b.1
   repeats it. But `tmp/spike2/time-med-bios-p2.metrics.json` — produced by this same
   gate — is a **`medium`** call at **40.943 s**. That is **above the 40 s warning
   threshold**. The document's own §17 Q2 quotes that exact 40.943 s figure. So the
   sentence "no medium call came close" and the table eleven pages later disagree.
   This matters because the whole justification for accepting a 60 s cap is "the
   vision role will run at medium, and medium is safe".

2. **39.694 s is the wrong number and the wrong model.** It is
   `tmp/probe/raw/bioq-diagram-lo-02.metrics.json`, model **`asai/freemodel-5-kimi`**
   — not `asai/gpt-6.1-sol`, and it is **not in the n=31 set** (I checked: no value
   in that set is within 0.01 s of 39.694). The actual slowest sub-40 s call **inside
   the n=31 gpt-6.1-sol set** is **36.974 s**. The report prints "slowest call ≤ 40 s:
   39.694 s" directly underneath a block that describes the n=31 gpt filter, which
   reads as if it came from that filter. It did not.

3. **`imageBytesCap` is now self-contradictory inside one document.**
   §6 still says: *"Largest measured render at the chosen resolution: **453.6 KiB**
   … the cap is **3.3×** the largest observed"*. But §20.5, added in this same
   round, measures a **real Biologi question page at 875 208 B (854.7 KiB)**. The
   cap is therefore **1.71×** the largest real render, not 3.3×. §8 compounds it:
   "question pages encode **201–454 KiB**", which §20.5's own table contradicts.
   The report's §0 headline correctly quotes 875 208 B; §6 was never updated. A Step-3
   implementer reading §6 gets the withdrawn justification.

4. **The YAML dependency is simultaneously "decided" and "not chosen".**
   §15 still reads: *"**Owner has not chosen** (decisions.md §16 lists it open) — this
   is a proposal, listed in §18."* §18's table says *"Owner decision §15b.5 —
   `yaml@2.8.1`, ISC, registry-verified"*. `decisions.md` §16 still lists "Which YAML
   dependency" under "What this handoff does **not** decide". Three places, two
   answers, in the round that claimed to fix contradictions.

5. **Staleness is defined two ways in the same section.** §10.1's state diagram says
   `stale` follows *"PDF removed/replaced **or schema/role change**"*. §10.2 says
   *"A role/schema edit does **not** make analysis stale"*, and §18 assumption 2
   repeats that. The diagram and the prose directly disagree about the same state.

6. **The channel count is still wrong — in a new way.** §9's table is now correctly
   11 invoke + 1 push, and the report's correction row is right about that table.
   But §16b adds **two more invokable channels** (`analysis:harnessState`,
   `analysis:closeHarness`). The contract as a whole now defines **13 invokable + 1
   push = 14 channels**, while §9 and the progress file still say "11 invokable + 1
   push". Fixing the arithmetic of one table left the document total wrong.

7. **Three cross-references point at sections that are not there.**
   - §1 says *"§19.3 collects them as required Step-3 assertions"* — **there is no
     §19.3**; the assertions are §19.2.
   - §2.3 says *"The compile proof is in §19.2"* — the compile proof is **§19.1**;
     §19.2 is the assertions table.
   - §10.2 says *"(Listed as an assumption in §12.)"* — the assumption is **§18**;
     §12 is the overlay.
   These were introduced or left by the round that was supposed to correct
   references.

8. **"RSS comes back down, so the rasteriser is bounded on real material" is not what
   the table says.** In §20.2's own four rows, final equals peak for **two of the four
   real papers** — Sejarah question (246.1 → 246.1) and Sejarah K1/K2 scheme
   (316.3 → 316.3), i.e. **nothing returned**. I confirmed this in the raw JSON:
   `finalMb == peakMb` for both. The sentence generalises from the one paper whose
   samples are quoted (Biologi question: 341.7 → 346.7 → 268.5). The honest
   statement is "two of four real papers return memory; two stay flat".

9. **The 15-of-31 attribution is backwards.** The report says *"The audit's '15 of
   31' was the >45 s count"*. Round 1 did not assert 15-of-31; it **found** it and
   reported that the true 60 s number was 9. The erroneous claim was in the gate-2
   report and contract (round 1, item 6), not in the audit.

10. **The commit list is still incomplete, and two of this gate's own commits are
    cited nowhere.** Report §6 lists `fdac9b1`, `3990f03`, `0f22823`, `8a7dda7`,
    `c035058`. It omits **`a956281`** (the commit whose entire purpose was to record
    the fix hash) and **`5001acc`** (the git HEAD). `a956281` is cited once, in a
    parenthetical in the progress table; `5001acc` is cited **nowhere** in any
    document. A gate that commits a note about hash bookkeeping and then does not
    record that commit repeats the exact pattern round 1 flagged.

11. **`decisions.md` §16 is stale.** It still lists timeout, staleness detection,
    harness-open timing and the YAML dependency as "what this handoff does not
    decide", while §15b decides all of them. §16 now contradicts §15b in the same
    file.

12. **Rule 19 is not satisfied for the confirm-dialog decision.**
    `decisions.md` §15b.4 says it *"amends v4.2 / §10's 'both PDFs initialise at
    session creation'"*. `master-spec.md` line 620 still says the opposite: *"A
    separate initial Start/Analyze click is no longer required."* The spec is
    unchanged since `fea79a5` (v4.5) and is the stated authority. Housekeeping is
    Step 6, so this may be legitimate sequencing — but the contract is now written
    against a superseded spec clause without a recorded §4A conflict entry, which is
    what rule 19 asks for.

13. **`imageBytesCap` known-wrong is disclosed in five places but not in the place it
    matters.** §6 (the config table) presents it as a justified value; the "too low"
    finding lives in §20.5, the report §8, and §18 assumption 7. The config table
    itself — the thing Step 3 implements from — carries no warning and a ratio
    (3.3×) that the gate's own new measurement invalidates.

14. **The memory deliverable is one run per configuration.** The brief asked for a
    memory bound "for a budget laptop"; §20 reports single runs (the report discloses
    "No 10-pass leak test"). That is defensible and disclosed, but it is weaker than
    the Phase 2 evidence it is compared against, and the comparison to Phase 2's
    *cleaned 10-pass* band is therefore not like-for-like.

15. **"no target invented" is true, but §20.3 still invites a target reading.** It
    frames 346.7 MiB as "within 18.7 MiB (5.8%) of that band", which reads as a
    pass against a threshold the spec says was dropped. The disclosure is correct;
    the framing is not.

---

## 3. MISSING

Requirements from `docs/phase3-prompt.md` for step 2 with no content, or with
content only promised for a later step.

1. **The `imageBytesCap` decision itself is still open.** The gate discovered the cap
   is wrong and asked the owner (report §8, two options). That is honest, but it
   means the one-config-module deliverable ships a value the gate knows is unusable
   for true scans. Still missing: a value, or an explicit "deferred to Step 3 with
   this number" line inside §6.

2. **The non-SPM "Part I / Part II" proof does not exist.** Still a promise for Step
   3. Consistent with "contract only", but the parser interface remains entirely
   unexercised.

3. **`src/shared` payload types are still Markdown.** The brief's step 2 asks for
   "IPC channels and payload types in `src/shared`". `src/shared/ipc.ts` has no
   `analysis:*` channel. Disclosed in report §7.2.

4. **`resources/agents/vision.md` does not exist**, so §16e's shadowing contract has
   no file to load. Disclosed (report §7.4).

5. **`resources/schemas/*.md` are still 0 bytes.** Disclosed.

6. **`roleOverrides` still absent from code.** Disclosed as specified-only.

7. **The EBUSY deletion test, the double-open guard and the pairing check are
   specified but unrun.** They need a Harness that does not exist. Disclosed in
   report §7.11–7.12.

8. **No kill test inside a real Harness.** Still the spike with a simulated call.
   Disclosed.

9. **The i18n keys the contract now correctly calls "required" do not exist** —
   `analysis.confirm.*`, `analysis.model.slow`, and the fourteen error-taxonomy keys.
   Now honestly labelled as Step 3/4 work rather than claimed as present, so this is
   a correctly-declared gap rather than a false claim.

10. **Memory for the real product pipeline is unmeasured** — the probe measures the
    contracted rasteriser shape, which is all that exists. Disclosed (report §7.7).

---

## 4. Cross-cutting checks the brief asked for

| Check | Result |
|---|---|
| Working tree clean | **yes**, before and after |
| Every commit hash exists | **yes** — all 14 resolve |
| Any file deleted | **no** — none in Phase 3 |
| Anything outside the task changed | **no** — 5 `docs/` files; `src/`, `package.json`, `resources/`, `master-spec.md` untouched |
| Hardcoded model names in TS | **none** |
| Hardcoded section names / schema rules in TS | **none** |
| Hardcoded role prompts in TS | **none** |
| Magic numbers outside a config module | **no new numbers — because there is still no new code.** Rule not yet testable. |
| "Per owner decision" claims vs `decisions.md` | **5 of 5** §15b claims match; but `decisions.md` §16 contradicts §15b, and §15 contradicts §18 on YAML |
| Dependencies added | **none** (yaml decided, not installed — as stated) |
| CSP / sandbox weakened | **no** |
| Secrets in docs or logs | **none found** |
| Model calls spent during the fix | **none** — no new artefacts under `tmp/probe/raw/` |

---

## 5. What I could not check

- The "owner's Gate 2 start message" as the source of "34–42 s per second". No such
  message exists in the repo. The document now says it is not a repo document, which
  is the honest position, but I cannot verify it either way.
- Whether the memory probe's `1005.3 MiB` baseline for `40-scan.pdf` is a fair
  baseline. It is reported, not hidden, and the peak-to-final drop is real; whether
  a 73.9 MiB scan PDF should ever baseline near 1 GiB is a question for Step 5, not
  something I can settle from one run.
- Whether the 31-call latency sample represents a whole paper. Unchanged from round 1.

---

## 6. Bottom line, stated plainly

**The fix round did real work, and most of round 1 is genuinely closed.** The
compile failure is fixed and proven by running the compiler. Memory — the largest
missing deliverable — is now measured with a method I could trace to Phase 2's, and
its numbers reproduce exactly from the raw files. The five owner decisions are
recorded, the six missing contract sections (§16b–16g) exist and say the right
things, and the arithmetic corrections (9 not 15, 0.92–0.99, 6898/1410, 1.48×,
72–290, 11+1) all check out against the artefacts.

**But the round fixed the numbers and left the contradictions.** Four are
substantive rather than cosmetic:

1. **The 60 s cap's premise is contradicted by this gate's own measurement** — a
   `medium` call at 40.943 s sits in `tmp/spike2/`, above the 40 s warning, while the
   contract says no medium call came close. The whole trade-off argument rests on
   this sentence.
2. **The number offered as evidence for it (39.694 s) belongs to a different model
   and is not in the 31-call set**; the true figure is 36.974 s.
3. **`imageBytesCap` is now internally contradictory** — §6 claims 3.3× the largest
   render, §20.5 measures a render that makes the real ratio 1.71×. The config table
   a Step-3 implementer will copy still carries the withdrawn justification.
4. **YAML is decided and not decided in the same document**, and **staleness is
   defined two ways in the same section** — the same class of defect the audit
   raised, reintroduced by the round meant to remove it.

Plus three broken cross-references (§19.3, §19.2-vs-§19.1, §12-vs-§18), a channel
count that is now wrong at document level, an overstated memory conclusion ("comes
back down" when 2 of 4 papers stay flat), a stale `decisions.md` §16, and a
rule-19 gap where the contract contradicts a live spec clause.

**I am not approving this gate, and I am not rejecting it. That is your call.**
