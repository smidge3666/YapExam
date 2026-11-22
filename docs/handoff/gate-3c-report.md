# Gate 3c report — cross-page stitching, pairing, totals, `analysis:unit` and `analysis:progress`

**Date:** 2026-11-22
**Gate:** 3c only (**Phase 3 Step 3**, third part). No UI, no overlay, no visual drift styling, no paid
model call.
**Starting tip:** `3a1cb86c0975443560570660d4bd2c28ea21e160` — verified before any work with
`git rev-parse HEAD`, `git cat-file -t` (`commit`) and `git log -10`; the owner-approved Gate 3b-ii
Round 6 tip.
**Ending tip:** read `git log -1`. This report contains no self-referential hash.
**Paid model calls this gate: 0.** Every test is a pure function, a committed page document, or a
local Durable Harness over a temp SQLite file. Nothing opened a socket and no credential was read.
**Prompt of record verified:** `docs/handoff/prompts/gate-3c-implementor.md`, sha256
`626491b82dc9c1e19ecd4dfb8a5e4d914a0920a7d86ac09d928656b242430a40` — matches the pointer.

**Evidence classes:** **[V]** a deterministic test or repeatable command I ran; **[I]** by
inspection only; **[N]** not done.

---

## 0. The blocking stop, before any code

The prompt requires stopping "if both paired/suspicious can be true under unresolved wording". They
could:

```
paired     ⟺ qNumbers == sNumbers
suspicious ⟺ symmetric difference non-empty, OR a shared question's marks disagree
unknown    ⟺ either slot has zero committed pages
```

Equal ID sets with one unequal mark satisfied `paired` **and** `suspicious` simultaneously, and
`unknown` was defined only for a *zero-page* slot, so **a partial run had no defined outcome at
all**. I stopped, produced the eight-row truth table, and sent it to the reviewer for owner
decisions. The owner's six answers are recorded verbatim as [`decisions.md` §29](../handoff/decisions.md),
**before** the dependent code, with contract §16c/§16c-bis/§16d and spec §4A.26 reconciled in this
commit (rule 19).

| # | Row | Owner outcome | Implemented |
|---|---|---|---|
| 1 | full, equal IDs, equal marks | `paired` | `evaluatePairing` |
| 2 | full, equal IDs, unequal comparable marks | **`suspicious`**, ID match preserved | §29.1 |
| 3 | full, one-sided IDs | `suspicious` | §29.7 |
| 4 | partial, nothing proven | **`unknown`** | §29.2 |
| 5 | partial **with** proven mismatch | **`suspicious` + partial flag** | §29.3 |
| 6 | a slot with zero committed pages | `unknown` | §16c |
| 7 | out-of-range pages | **excluded entirely** | §29.5 |
| 8 | `maximum: null` | **absence, not a mismatch** | §29.4 |
| — | section tag differs | **per-unit drift only** | §29.6 |

---

## 1. What was built

| Module | Purpose |
|---|---|
| `src/shared/pairing.ts` | Types only. `PairingStatus`, `PairingReason`, `PairingCoverage`, `PairingResult`, `PairingQuestionMismatch`, `TotalsVerdict`/`TotalsNotComparableReason`, `DriftFlag`. No rule content. |
| `src/shared/question-unit.ts` | The renderer's `QuestionUnitView`. A **separate** type from the main-process one, so a new main field cannot silently reach the sandbox. |
| `src/app/main/analysis/question-unit.ts` | The stitcher. Pure, deterministic, idempotent. Plus `canonicalQuestionId`, `normaliseRoman`, `romanSuffixes`. |
| `src/app/main/analysis/pairing.ts` | `slotEvidenceFrom`, `pairingEvidenceFrom`, `evaluatePairing`, `driftForUnit`, `compareTotals`, `pairingNoteFor`. Pure. |
| `src/app/main/analysis/analysis-docs.ts` | New `QuestionUnitDoc` family (contract §2.4 declarations) + `unitDocKey`; four pairing fields added to `ManifestDoc`. |
| `src/app/main/analysis/session-analysis.ts` | `deriveUnitsAndPairing`, `readUnit`, run-scoped unit persistence, `#publishProgress` (per-run `seq`, stale-run filter), `setProgressSink`, `setPairingMirror`, `#derivePairingAfterRun`. |
| `src/app/main/analysis/analysis-ipc.ts` | `analysis:unit` handler with runtime validation; progress sink → every live window. |
| `src/shared/ipc.ts`, `src/app/preload/index.ts` | `analysis:unit` (invoke) and `analysis:progress` (push) + `onAnalysisProgress` with a real unsubscribe. |
| `src/app/main/session-store.ts`, `src/app/main/ipc-handlers.ts` | `setPairing` mirror and its installation. |

### 1.1 The stitcher's guarantees, each a test

- **One unit per question id.** `1(c)(i)` on page 2 and `1(c)(ii)` on page 3 → one `1(c)` unit.
- **One box per page fragment**, each carrying its own `boxUnit` (`normalised`/`pdf-points`) and
  `pageHeightPt`, so a points box is always resolvable.
- **Marks stored once.** `UnitFragment` has **no marks field** — the schema constraint the brief
  asks for. A repeated `[2 markah]` on a continuation page becomes `duplicateMarks`, not a second
  mark.
- **Roman children grouped under the parent** — read from **both** `children` and the printed
  number's own suffix (`1(c)(ii)`). My first version read only `children` and returned an empty
  grouping for a block that carried the child in its number; the test caught it.
- **Shared stimulus linked, never enclosed.** Both units reference `stim:1`; neither owns it.
- **No continuation flag is consulted.** Identity comes from the printed question number, because
  a model's continuation hint is a claim about what *should* be stitched while the number is
  evidence of what *is*.
- **Deterministic and idempotent**, and **order-independent** (the input is sorted internally), so
  a checkpointed recompute cannot change an answer.
- **A failed page contributes nothing** — no unit, no zero mark.

## 2. Two real defects my own truth table found

Both were caught by writing the tests against the owner's table rather than against my
implementation, and both are recorded because the reviewer should check the fix rather than trust
it.

1. **Out-of-range pages entered the comparison.** `pairingEvidenceFrom` passed **every** committed
   page to `slotEvidenceFrom`, so a disagreement on an unselected page changed the verdict — row 7
   failed. Fixed by filtering to the selection **before** any evidence is built, and the test now
   also asserts the same pages **do** produce the mismatch when selected, so the exclusion is
   proven to be the selection at work.
2. **`id_mismatch` was raised on a partial run.** A question missing only because its scheme page
   failed was reported as a one-sided ID — precisely the inference §29.2 forbids; row 4 failed.
   One-sided IDs now require **complete** coverage. `coverage: none` (a slot with zero committed
   pages) is distinguished from `partial`, which is the contract's own `unknown` case.

A third, smaller one: `pageDoc(...)` fragments with no box frame produced an `undefined` that
Durable rejects as non-JSON for the whole commit. Normalised at the storage boundary and in the
stitcher.

## 3. Truth-table evidence [V]

`src/app/main/analysis/pairing.test.ts` — **21 tests**, one per owner clause plus three negative
controls:

- all eight rows, including equal IDs with unequal marks (asserting `status !== "paired"` as well
  as `=== "suspicious"`), a failed selected page, a partial run with and without a proven
  mismatch, and a null maximum;
- a **set-equality-only** negative control: the row-2 fixture has equal ID sets, so a rule that
  returned `paired` on IDs alone would pass a naive test — it is asserted not to;
- `partial_coverage` is added **only** when a disagreement exists;
- an unreadable allocation is absence, not a mismatch.

`src/app/main/analysis/question-unit.test.ts` — **15 tests**: cross-page merge, per-fragment
frames, idempotence, reordering, marks-once, section tag from the introducing page, shared
stimulus, failed page, slot separation, numeric ordering, furniture excluded.

`src/app/main/analysis/pairing-product.test.ts` — **12 tests** through the **shipped**
`SessionAnalysisService` over a real Durable Harness on a real SQLite file: cross-page unit via
`readUnit`, `null` for an absent question, manifest persistence at a run-scoped address,
idempotence across two derivations, out-of-range exclusion, failed page → `unknown`, progress
monotonicity carrying the verdict, unsubscribe, section drift without a verdict change, a safe note
naming ids only, and no note for a paired run.

**Real SQLite close/reopen** [V]: units and verdict derived before, `service.close()` (releases the
SQLite handle), `ensureOpenForRead()`, derived again — **deep-equal** both times, and `readUnit`
still returns both fragments. This is a genuine close, not a re-read.

## 4. Printed totals (contract §16c-bis) [V]

`compareTotals` returns `not_comparable` with a **reason** for: no printed total, an unstated
printed scope, partial coverage, choice rules, and no detected total; and `verified`/`mismatch`
only for like-for-like scopes. Both sides are preserved in `evidence` even when the comparison is
skipped. No total is ever inferred from criterion sums or a printed grand total (decisions §9).

**Limitation, stated plainly [N]:** `hasChoiceRules` is a **caller-supplied** flag. Nothing in this
gate derives "this paper makes questions optional" from committed pages, so the shipped path passes
`false` unless a future gate supplies it. This is why row 5 of the totals table is
`not_comparable` by default rather than by detection.

## 5. IPC and progress (contract §9.5) [V]

- `analysis:unit` validates `unitId` in the handler (non-empty, ≤64 chars, no control characters)
  before it can become a document key. It deliberately does **not** parse a question identity —
  that is paper wording (spec §22 rules 3–4).
- `analysis:progress` carries `runId` and a **per-run monotone `seq`**, so a duplicated delivery is
  distinguishable from a real advance and a superseded run cannot move the display.
- A push sends to **every live window**; a page request stays bound to the one window asked,
  because only a page request can be answered with bytes.
- `onAnalysisProgress` returns a real unsubscribe; a test proves publication stops.
- Pairing is derived when a run **settles**, never mid-run, because a verdict is a claim about
  committed evidence.

**Channel count, recounted from code, not adjusted to the plan:** **9 analysis invokes + 3 analysis
pushes = 12** (`state`, `start`, `stop`, `retryPage`, `page`, `unit`, `submitBitmap`,
`submitInspection`, `closeHarness`; `requestPage`, `requestInspection`, `progress`). The §9 table's
planned "13 invoke + 1 push" is **not** current: `estimate` and `rerun` are still unbuilt (Step 4)
and `progress` is a second push. Contract §9.5 now records this rather than leaving the plan to be
mistaken for the code.

## 6. Validation

Run in `/home/psyop/Projects/SPM-harness` on `main`, fixtures generated **before** the matrix.

| Command | Result | Count |
|---|---|---|
| `npm run fixtures` | PASS | `40-text.pdf` 133 KiB, `40-scan.pdf` 73.9 MiB |
| `npm test` (default parallel) | **PASS** | **579/579** across **40** files |
| `npx vitest run --fileParallelism=false` | **PASS** | **579/579** across **40** files |
| `npm run typecheck` | **PASS** | both projects, exit 0 |
| `npm run build` | **PASS** | exit 0; `pdf-assets` copied |
| `node scripts/smoke.mjs` | **PASS** | **22/22** |
| `npm run test:phase2` | **PASS** | **17/17** (prepared baseline) |

**Change vs baseline (531/531 across 37 files): +48 tests across +3 files.** No test was skipped,
weakened or deleted. `npm run fixtures` is a documented precondition for the Phase 2 and
real-paper routing tests, not a footnote.

## 7. Scope, security and hygiene

- **Changed:** the 7 new files above plus 10 modified (docs included). `git diff --stat` in the
  commit.
- **No dependency added or changed** (`package.json`/`package-lock.json` untouched).
- **No CSP, allowlist tightening loosened, or sandbox change.** Channels were **added** to the
  allowlist, each named in contract §9.5.
- **No logging of page images, transcripts, full model output, credentials or reasoning** in any new
  module: the new files contain no logging at all, and the one new log line carries ids, counts and
  reason **codes** only.
- **No file created by the owner was deleted or moved.** The reviewer files remain unstaged and
  uncommitted: modified `docs/handoff/reviewer-brief.md` (the reviewer's own edit, present before
  this session) and untracked `docs/handoff/prompts/`, `review-gate-3a.md`, `review-gate-3b-i.md`,
  `review-gate-3b-ii.md`, `review-handoff-gate-3c.md`, `review-intercom-log.md`,
  `review-phase3-plan.md`.

## 8. NOT DONE — plain list

- **No UI.** No overlay, no drift styling, no session screen (§4A.26 says so explicitly); Gate 4.
- **No real whole-paper pairing.** All evidence is deterministic fixtures and committed documents;
  pairing on the owner's four papers is unmeasured until Gate 5.
- **Choice-rule detection is not implemented.** `hasChoiceRules` is supplied by the caller; nothing
  derives it from a paper.
- **No K1 detection.** K1 is out of scope (owner §15b.3) and remains unsupported, not merely
  unselected.
- **Paper-level total extraction is untested against a real paper.** `printedTotal` requires a mark
  observation on a block with no question number; no real page has been shown to produce one.
- **No paid call, so nothing here validates provider behaviour, the 60 s cap or the image cap.**
  Those remain Gate 5.
- **Windows untested.** Linux results are not evidence for Windows.

## 9. Recommendation

**Historical Round 1 recommendation (superseded).** The implementation reported completion at
`2ee5a9c`. Independent review sent it back with five blockers; see
[`review-gate-3c.md`](review-gate-3c.md). The counts above describe the Round 1 suite, not evidence
that those five product paths worked.

## 10. Round 2 — corrections and validation

Round 2 started from `2ee5a9c` (`main`). The handover checkpoint below is historical.
**0 paid app-model calls.** No Gate 4 work, dependency changes, or CSP changes.

The handover's standalone node typecheck reproduced **four** missing `currentPageKey` fields
(exit 2). The runner now names the page it is about to join or admit, and publishes `null`
between pages and at settlement. Start and Retry now share a finalizer that runs before the
runner releases its claim; close drains both. Manifest ownership is checked inside the write
commit. Unit reads do not update the progress verdict cache, and incomplete selected evidence
cannot generate one-sided ID or unit drift claims.

| Command | Interim observation |
|---|---|
| `npm run fixtures` in the disposable handover snapshot, then again in the working checkout | Exit 0; 133 KiB text and 73.9 MiB scan fixtures |
| Focused tests (runner, pairing, product, unit, regressions, retry) in the handover snapshot | 81/81, 6 files, exit 0 before the finalizer and one-sided-drift refinements |
| Focused pairing/product/unit/regressions after those refinements | 61/61, 4 files, exit 0 |
| `npm test` and `npm test -- --fileParallelism=false` | 592/592 across 41 files in each mode, exit 0 |
| `npm run typecheck` and `npm run build` | Both exit 0 |
| `node scripts/smoke.mjs` | 22/22, exit 0 |
| `npm run test:phase2` | 17/17, exit 0 with assets already present. The known first-clean-build failure was not retested in this checkpoint. |

**Round 2 close-out.** The owner approved both defaults, recorded in `decisions.md` §30 and
spec §4A.27 before the dependent changes. Ambiguous IDs stay individually addressable with
printed labels, pages and marks attached; they do not establish pairing. Standalone total
observations from both slots are retained, but the shipped path does not claim comparable totals
without proven choice rules or printed scope. The disposable validation snapshot was
`/tmp/spm-3c-final.eYLPin/repo`; logs are under `/tmp/spm-3c-final.eYLPin/`.

| Command | Result |
|---|---|
| `npm run fixtures` | PASS; 133 KiB text and 73.9 MiB scan fixtures |
| Focused Gate 3c suite | **137/137**, 6 files |
| `npm test` | **600/600**, 41 files |
| `npm test -- --fileParallelism=false` | **600/600**, 41 files |
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `node scripts/smoke.mjs` | **22/22** |
| First clean `npm run test:phase2` | Exit 1, **14/17**: known missing local cMap/fonts/WASM in the first bundle |
| Rebuild then `npm run test:phase2` | **17/17** |

The focused suite adds production-seam coverage for unresolved identifiers, safe/unsafe same-page
box unions, conflicting mark scopes, printed-total provenance and unknown choice scope, and Stop →
close/reopen → resume → single-page repair. The retry test confirms the repaired page stays in the
same run and pairing is finalized after repair.

The built app passed both loopback runs (10 selected pages across the two slots):

```sh
node scripts/gate-3b-i-kill-driver.mjs mid-call --pages 1-5 --check-units
node scripts/gate-3b-i-kill-driver.mjs between-pages --pages 1-5 --check-units
```

Both returned one stitched unit with five fragments and one allocation, `null` for a missing
unit, and `E_INVALID` for a malformed ID. There are **9 registered analysis invokes and 3 pushes**;
Round 1 had 9 allowlisted invokes but only 8 registered.

- **mid-call:** 1 durable commit at kill, 9 new calls on resume, 11 total endpoint calls (one
  in-flight request repeated; no payment on loopback), same run ID, final 10/10 complete, no completed page resent;
  `analysis:unit` current/absent/invalid checks passed; 19 scoped progress events and 0 after
  unsubscribe.
- **between-pages:** 3 durable commits at kill, 7 new calls, 10 total endpoint calls, same run ID,
  final 10/10 complete, no completed page resent; 15 scoped progress events and 0 after
  unsubscribe.

No paid model calls were made. Windows, real-provider behavior, whole-paper accuracy, and geometry
on real pages have not been validated. Unknown choice rules are an intentional limit, not a totals
pass. The app fixture proves local recovery, not exactly-once external billing. Gate 4 has not
started. Owner approval is still required before advancing.

**Round 2 implementation tip:** `76bc3c0`. The commit intentionally excludes reviewer-only files.
