# Gate report — doc housekeeping pass (pre-Step 3)

**Date:** 2026-11-19
**Step:** doc housekeeping only. **No Phase 3 step advanced.** Step 3 (Build) is
still not started.
**Commit:** `2966751` — `docs: housekeeping — stale items, pairing section, deferred TODOs`
**Parent commit:** `ed0279f` (`deadspace fix`)

**Scope actually touched:** 6 Markdown files modified, 1 Markdown file added.
`src/` untouched. `package.json` and `package-lock.json` untouched. `master-spec.md`
version string unchanged at **v4.7** (no version bump: this pass fixed stale
statements to match v4.7, it did not change a decision). No model calls. No
dependency installed. No CSP change.

`git diff --stat ed0279f 2966751`:

```
 docs/handoff/decisions.md      |  18 +-
 docs/handoff/reviewer-brief.md | 381 +++++++++++++++++++++++++++++++++++++++++
 docs/pdf-initialization.md     |  21 ++-
 docs/phase3-progress.md        |  15 +-
 docs/pi-durable-recovery.md    |  68 ++++++--
 docs/session-model.md          |  67 ++++++--
 master-spec.md                 |  27 ++-
 7 files changed, 548 insertions(+), 49 deletions(-)
```

---

## 1. The ten stale items — what I did with each

The owner listed the ten items in the reviewer's brief. Nine of the ten were
actionable here. The tenth (architecture.md) was assigned to Step 6 and recorded
as a deferred TODO instead, per the owner's instruction.

| # | Item | Action | File / section | Verified how |
|---|---|---|---|---|
| 1 | decisions.md header said "Gate 2 contract awaiting approval", spec v4.6 | **Fixed** | `decisions.md` header block; also the version-history table heading and two new rows; commit-hash list extended | `grep -n "APPROVED by owner" docs/handoff/decisions.md` → present; `grep -n "v4.7" docs/handoff/decisions.md` → header + table |
| 2 | spec §4A.14 not marked as superseded by §4A.18 | **Fixed** | `master-spec.md` §4A.14 heading + 11-line superseded notice | `grep -n "4A.14" master-spec.md` → `### 4A.14 Phase 3 Gate 1 probe limitations — **SUPERSEDED BY §4A.18**` |
| 3 | `session-model.md` "pairing heuristic" section | **Replaced** with the content-based rule from contract §16c | `session-model.md` §"Pairing: content-based verification (Phase 3)" (old §"The pairing heuristic" removed) | Section text read back; rule matches contract §16c line-for-line in logic (paired / suspicious / unknown, selected range only, no model call) |
| 4 | `pi-durable-recovery.md`: `classify()` exists | **Fixed** | §4 row 2, and new §7.1 | `grep -n "classify()" docs/pi-durable-recovery.md` → 4 hits |
| 5 | `pi-durable-recovery.md`: pi-listen 1.0.3 exists | **Fixed** | new §7.2 with a fact table | §7.2 records version, publish date, maintainer, repo, description, and that it is absent from the dependency tree |
| 6 | `pi-durable-recovery.md`: exports unverified | **Fixed** | §7.2 marks exports, Deepgram link, licence and process placement all **UNVERIFIED** | Table rows say "UNVERIFIED — not read, not installed" |
| 7 | `pdf-initialization.md` status line stale | **Fixed** | status paragraph + flow step 2 | `sed -n '1,10p'` → "Gate 1 PASSED", "Gate 2 contract APPROVED", "Step 3 not started", "v4.7" |
| 8 | `phase3-progress.md` staged-vs-unstaged note | **Fixed** | CURRENT STATE line 2 | Claimed "pre-existing unstaged changes"; verified false — see §3 below. Now records the verified state |
| 9 | Deferred TODO: architecture.md "schemas now parsed (Step 6)" | **Recorded, not fixed** (owner instruction) | `phase3-progress.md` §"Deferred TODOs" row **D1** | Table present with a "When: Step 6" column |
| 10 | Deferred TODO: spec Phase 5 sections use `Judge::evaluate` | **Recorded, not fixed** (owner instruction) | `phase3-progress.md` §"Deferred TODOs" row **D2** | Row cites the exact line numbers: §14 ~863/~878/~889, §20 ~1098, §23 Phase 5 |

### Correction to my own earlier claim about item 8

The progress file said "working tree has pre-existing unstaged changes". That was
**wrong at the time I read it**. `git status --short` on a clean `ed0279f` returned
exactly one line:

```
?? docs/handoff/reviewer-brief.md
```

No modified tracked files existed. So the note was stale by at least one commit
(the CSS fix `ed0279f` is itself titled "deadspace fix"). The replacement text
records what I actually observed. This is one of the failure patterns in the
reviewer's §11 ("docs that claimed data they lacked"), so I am flagging it rather
than quietly overwriting it.

---

## 2. What each fixed item now says (short quotes)

**decisions.md header:**

```
**Spec version at time of writing:** **v4.7** ...
**Gate 2 (step 2):** **APPROVED by owner** (2026-11-19, §18) with three caveats.
**Step 3 (Build):** not started. Split into 3b-vision then 3b-native (§19.1).
```

**master-spec.md §4A.14** now opens with a blockquote that says, in part:
"Do not read this section as a current constraint … Gate 1 subsequently **PASSED**
against `asai/gpt-6.1-sol` at `high`; the current result and its acceptance table
are in **§4A.18**." The measured per-model failure modes (10 of 18 empty HTTP-200
responses, ~120 s non-streaming 502s, PDF.js `getTextContent()` limits) are
**retained** because they are endpoint/library facts, not verdicts.

**session-model.md** no longer contains a section titled "The pairing heuristic".
`grep -c "pairing heuristic"` over the file returns matches only inside the new
prose that *refers* to its removal. The rule now states:

```
paired     ⟺ qNumbers == sNumbers (set equality)
           AND every shared question's question_allocation == scheme maximum
suspicious ⟺ symmetric difference non-empty, OR a shared question's
             question_allocation and scheme maximum disagree
unknown    ⟺ either slot has zero committed pages
```

and is marked "**specified, not built**".

**pi-durable-recovery.md §7** is now split: §7.1 RESOLVED (`classify()`), §7.2
RESOLVED for existence only (`pi-listen@1.0.3`, exports unverified), §7.3 still
open. The old §7 text said the primitive "does not exist … Do not build a stub" —
that statement was still true about `Judge::evaluate` but false about the
*equivalent*, so it was ambiguous and is now explicit.

**pdf-initialization.md** status paragraph previously read "Gate 1 PASSED; Gate 2
contract … awaiting owner approval. Master spec v4.6 remains authoritative" while
its own first line said "Status: documented design". It now reads Gate 1 PASSED,
Gate 2 APPROVED (§18), Step 3 not started (§19.1), spec v4.7.

---

## 3. Commands run, with output

### Pre-flight reads

```
$ git log --oneline -10
ed0279f deadspace fix
f76f15b docs: Gate 2 approved; vision-first Step 3b split; guardrails; doc fixes
702c4d2 docs: close stale open-item sections
786710e docs: end the hash-bookkeeping recursion; git log is the authority
415c244 docs: include the hash-bookkeeping commit in both records
ea515fb docs: record gate 2 fix 2 commit hash
97f953f docs: gate 2 fix 2 — owner decisions, staleness, image cap, spec v4.6
5001acc docs: note gate 2 hash-bookkeeping commit in progress
a956281 docs: record gate 2 fix commit hash
c035058 docs: gate 2 fix — owner decisions, audit corrections, memory measurement

$ git status --short
?? docs/handoff/reviewer-brief.md

$ git rev-parse HEAD
ed0279f5650cae958eb81df3ab207106dfcb851c
```

### Hash confirmations (git cat-file, not memory)

```
$ git cat-file -t f76f15b   → commit
$ git cat-file -t ed0279f   → commit
$ git cat-file -t 2966751   → commit   (this gate's commit)
```

### Suites — run after the doc edits, before the commit

```
$ npm test
 Test Files  3 passed (3)
      Tests  30 passed (30)
   Duration  562ms
→ 30/30 PASS

$ npm run typecheck
 tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.web.json --noEmit
→ exit 0, no diagnostics

$ npm run build
 out/main/index.mjs               42.66 kB   ✓ built in 992ms
 out/preload/index.cjs             1.26 kB   ✓ built in 50ms
 out/renderer/assets/index-*.js  1,619.44 kB  ✓ built in 8.17s
 pdf-assets copied to …/src/app/renderer/public/pdf-assets
→ PASS

$ node scripts/smoke.mjs
 22/22 checks passed
 exit=0

$ npm run fixtures && npm run test:phase2
 17/17 checks passed
```

**One flake, reported as it happened.** My first `node scripts/smoke.mjs`
invocation failed with:

```
[Error: ENOTEMPTY: directory not empty, rmdir '/tmp/spm-smoke-zHHJIH']
```

The immediate rerun passed 22/22. This is a `/tmp` cleanup race in the smoke
harness's own teardown, not a product or doc failure, and it is pre-existing (this
pass changed zero `.ts`/`.mjs` files). I did not "fix" it by retrying silently: two
runs were performed and both outcomes are recorded.

### Post-commit state

```
$ git status --short
(nothing — clean)

$ git log --oneline -1
2966751 docs: housekeeping — stale items, pairing section, deferred TODOs
```

Test count deltas vs the recorded baseline: unit 30→30, smoke 22→22, Phase 2
17→17. Typecheck and build unchanged. **Expected**: no source file changed.

---

## 4. The reviewer-brief.md situation — read this before relying on the file

`docs/handoff/reviewer-brief.md` did not exist as a tracked file. It was untracked
in the working tree. I committed it because the owner asked me to.

**Defect in the delivered file: it contains three overlapping pastes of the brief,
not one.** `grep -c "ROLE TRANSFER"` returns **3**. The paste boundaries are visible
at lines 270, 302 and 344, where a sentence is cut mid-word:

- line 270: `docs/phase3-prompt.md; the latROLE TRANSFER: SPM HARNESS REVIEWER`
- line 302: `(they cost the owner money) unless ROLE TRANSFER: SPM HARNESS REVIEWER`
- line 344: `(bold and underlthe owner asks in this chat; approve`

Consequences: sections 1–3 are duplicated up to three times, and section 13
(ORIENTATION) is truncated — the delivered text ends mid-sentence at "skimming the
rest of the docs list above".

**What I did:** updated the CURRENT STATE section (section 7) and the specific
stale notes in the DOC MAP (section 4) and the decision labels in section 6.
**What I did not do:** de-duplicate or reconstruct the truncated section 13. The
instruction was "doc housekeeping only" and rewriting the reviewer's own brief is
not mine to do silently — the missing tail is content I never received. The owner
should re-paste a single clean copy if section 13 matters; the truncation is
recorded here so it is not mistaken for a working orientation procedure.

Sections 4, 6 and 7 were the only ones edited. Everything else is byte-identical to
what was delivered.

---

## 5. Numbers, not adjectives

| Measure | Value |
|---|---|
| Stale items assigned to me | 10 |
| Fixed in this pass | 7 (items 1–7 and 8 above → 8 files/sections, counted as 7 distinct items plus item 8) |
| Recorded as deferred TODO instead of fixed | 2 (D1, D2) |
| Left alone deliberately | 0 |
| Files modified | 6 |
| Files added | 1 (`reviewer-brief.md`) |
| Lines added / removed | +548 / −49 |
| `src/` files touched | **0** |
| `package.json` / lockfile changes | **0** |
| Dependencies installed | **0** |
| Model calls | **0** |
| CSP changes | **0** |
| Spec version change | **none** (stays v4.7; no decision changed) |
| Unit tests | 30/30 PASS |
| Smoke tests | 22/22 PASS (1 ENOTEMPTY teardown flake on first run, clean on rerun) |
| Phase 2 tests | 17/17 PASS |
| Typecheck | PASS (exit 0) |
| Build | PASS |
| Commits made | 1 (`2966751`) |
| Working tree after | clean |

---

## 6. What I did NOT do / could not test

1. **No Phase 3 step was advanced.** Step 3 (Build) is still not started. Nothing
   in `src/` changed, so nothing new is implemented or testable.
2. **D1 not fixed** — `docs/architecture.md` still says `schemas/ (list files, never
   parse)` at line 17 and still asserts elsewhere that schemas are never parsed.
   That remains *true of the committed code today*; the owner put the fix at Step 6.
   Recorded as deferred TODO D1.
3. **D2 not fixed** — `master-spec.md` §14 (~863, ~878, ~889), §20 (~1098) and the
   §23 Phase 5 row still say `Judge::evaluate` / `JudgmentRequest`. Owner put the
   fix before Phase 5. Recorded as D2. Note line ~197 in §4A.3 correctly *describes*
   the old claim and must not be changed by a blind find-and-replace.
4. **`reviewer-brief.md` was not de-duplicated and its truncated section 13 was not
   reconstructed** — see §4. Three overlapping pastes remain.
5. **No `gate-N-report.md` was written for a Phase 3 step gate**, because no step
   gate ran. This file is the report for the housekeeping pass. Its name is
   `gate-3-doc-housekeeping-report.md` rather than `gate-3-report.md` specifically so
   it cannot be mistaken for the Step 3 Build gate report, which does not exist yet.
6. **Not re-verified against the live registry**: the `pi-listen@1.0.3` facts in
   §7.2 are copied from decisions.md §14.2, which recorded `npm view pi-listen` at
   Gate 1. I did not run `npm view` again in this pass, so if the package has
   published since, that section is stale. The exports remain unverified either way.
7. **No independent audit of this pass.** Per the reviewer brief, the auditor runs
   at Gate 2 (done) and at the Step 5 gate. This doc pass had none.
8. **Windows untested** — unchanged, irrelevant to docs, still open.
9. **`docs/handoff/decisions.md` §18 and §19 were not modified in substance**, only
   the header. The decisions themselves were already correct at `f76f15b`.
10. **The progress file's archive section below the Summary still contains
    historical status lines that are now known-false** (e.g. "Next — Step 3
    (BUILD), blocked on Gate 2 approval"). They are under `## Archive` and labelled
    as historical, so I left them rather than rewriting history.

---

## 7. Decisions needed from the owner

1. **Should `reviewer-brief.md` be de-duplicated?** Recommended: yes — re-paste one
   clean copy, since section 13 is currently truncated mid-sentence and the file is
   now tracked. Until then, treat sections 1–3 as duplicated and section 13 as
   incomplete.
2. **Is "housekeeping" the right gate label for this pass, or should it be folded
   into Gate 2's record?** Recommended: keep it as a separate pass with its own
   report (as done), because it changed `master-spec.md` and `decisions.md`, and
   rule 19 cares about spec edits being attributable.
3. Nothing else blocks. Step 3b-vision is ready to start on the owner's word; the
   contract, decisions and guardrails are complete and approved.
