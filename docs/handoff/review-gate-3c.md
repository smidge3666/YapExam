# Independent Gate 3c review — Round 1 at `2ee5a9c`

**Recommendation: send back for Gate 3c corrections. Do not start Gate 4.** The committed suites pass, but the shipped renderer cannot call `analysis:unit`, and independent checks show that pairing can certify an incomplete run, lose marks, or report disagreement from the wrong scope. No paid app-model calls. No source or spec edits in the shared checkout.

## Snapshot and verification

- `/home/psyop/Projects/SPM-harness`, `main`, reviewed commit `2ee5a9c9761c92bf5df06c8ec51427491d915543`, direct child of owner-approved `3a1cb86c0975443560570660d4bd2c28ea21e160`. Both resolved in Git. Index clean; only the previously authorized reviewer files are modified/untracked. `git diff --check 3a1cb86..2ee5a9c` exited 0. No changes to the dependency manifests or CSP. Spec v4.15 and decisions §29 are recorded in the implementation commit; Git shows the committed snapshot, not the order of edits within that commit.
- Reviewed against decisions §29, contract §§2.4, 9.5, 16c–16d and the Gate 3c launch prompt. Used a disposable `git archive` of the tip at `/tmp/spm-review-3c.WBZCB2/repo`, installed dependencies and optional local papers linked in, generated fixtures inside the archive. Node v22.23.4, Linux.

| Command | Independent result | Evidence under `/tmp/spm-review-3c.WBZCB2/` |
|---|---|---|
| `npm run fixtures` | Exit 0 | `fixtures.log` |
| `npm test -- src/app/main/analysis/{pairing,pairing-product,question-unit}.test.ts` | 48/48, 3 files, exit 0 | `focused.log` |
| `npm test` | 579/579, 40 files, exit 0 | `unit-parallel.log` |
| `npm test -- --fileParallelism=false` | 579/579, 40 files, exit 0 | `unit-serial.log` |
| `npm run typecheck` | Exit 0, both TS projects | `typecheck.log` |
| `npm run build` | Exit 0 | `build.log` |
| `node scripts/smoke.mjs` | 22/22, exit 0 | `smoke.log` |
| `npm run test:phase2` after first build | 14/17, exit 1; cMap, standard font and WASM missing from bundle | `phase2-clean.log` |
| Rebuild after assets exist, then `npm run test:phase2` | Build exit 0; 17/17, exit 0 | `prep-build.log`, `phase2-prepared.log` |
| `node scripts/reviewer-unit-probe.mjs` (archive only) | 22 legacy checks pass; new IPC check fails, 22/23, exit 1 | `unit-ipc.log` |
| `npm test -- src/app/main/analysis/reviewer-gate-3c.test.ts -t 'independent Gate 3c regressions'` (archive only) | 7 failures, exit 1; 12 intentionally filtered original tests | `adversarial.log` |
| Same file with `-t 'independent Gate 3c progress'` | 1 failure, exit 1; 19 intentionally filtered tests | `rollover.log` |

## Blocking findings

### R1. The renderer's `analysis:unit` is allowlisted but not registered [built Electron]

Calling the real `window.harness['analysis:unit']` from the built app with correctly shaped IDs and `1(a)` rejected with **`No handler registered for 'analysis:unit'`**. `analysis-ipc.ts` includes the channel in a TypeScript union and declares `MAX_UNIT_ID_CHARS`, but never calls `handle("analysis:unit", ...)`. There is no runtime request validation or response projection for this channel. The test named “serves `analysis:unit` as null” calls `service.readUnit` directly. Actual count at this tip: **8 registered analysis invokes, 9 allowlisted analysis invokes, 3 implemented analysis pushes**. Correct §9.5 and the report after fixing. Test real invoke for valid, absent and malformed units, plus projection of only declared fields and current run/scope.

### R2. Coverage and identity are derived from the wrong evidence [real SQLite, seeded through shipped service]

- **Stopped with one selected page never attempted:** `RunState.pageKeys = [q:01,s:01,s:02]`; the two existing pages agree. Expected `unknown / partial / [s:02]`; got **`paired / complete / []`**. `#selectedPageKeysFrom(manifest, pages)` in `session-analysis.ts` derives the denominator from page documents it could read, not the recorded run keys. The failed-page test only covers a whole slot failing, not a pending page having no record.
- **Scheme entry with criteria but no printed maximum:** `1(b)` exists on both papers, question allocation 2, scheme criterion 1, no `maximum` observation. Got **`unknown`, no shared ID and `question_only` drift**, even with both selected pages committed. `pairing.ts` derives ID presence from the marks map, which creates entries only for observed allocations/maxima. Preserve identity independently of maxima; a missing maximum is not a missing scheme entry or a zero. Prevent absence flags where the counterpart's relevant selected scope is incomplete or ambiguous, including one-sided text in warning notes on partial runs.
- **Selection leaks into units and drift:** with identical selected `1(a)` and excluded page 2 carrying `9(z)` with conflicting marks, overall pairing was `paired`, but both `9(z)` units were emitted with `mark_mismatch`. `deriveUnitsAndPairing` passes all loaded pages to the stitcher and separately to drift. Apply the same run-owned selection filter to all derived outputs. Keep old/stale run results historical, not evidence on a newer run.

### R3. Stitching can lose printed marks and multiply boxes [real SQLite and identity check]

- `1(c)(i) = 1` on page 2 and `1(c)(ii) = 1` on page 3, scheme parent maximum 2: product stored **one** `1` and put the other in `duplicateMarks`; pairing marked **`suspicious` (1 vs 2)**. The equal-valued marks are distinct observations on different printed children. `question-unit.ts:sameMark` equates role/value alone; `pairing.ts` independently keeps the first readable value for the parent. The existing reopen fixture gives the scheme parent a maximum of **1**, masking the error. Preserve child/parent scope and observation provenance; compare like with like. Where the parent allocation is the sum of explicitly distinct and fully covered printed child allocations, count each once; if that scope is ambiguous or incomplete, do not assert a parent mismatch. Never sum scheme criteria into a maximum. Include duplicate printed parent allocations, conflicting repeats, and distinct equal-valued scheme criteria as negative controls.
- Two roman-child blocks on the **same** page produced **four** fragments. The first loop adds the page once per matching block; the second enumerates both blocks on each copy. `seenPages` is populated but never checked. One parent/page box must cover the actual fragments without including shared stimuli or unrelated content; document and test the ambiguous case. Existing stimulus test checks reference strings on synthetic boxes, not geometry exclusion at the producer boundary.
- Canonical identity check: `1(i)` and `1(i)(ii)` both collapse to `1`. In a paper with an alphabetic `(i)`, this silently collides with the root question. Bare `(a)` also carries no parent information (the digital normaliser can emit it). Disambiguate from source evidence or flag unresolved identity; do not silently merge. Keep original IDs with provenance.

### R4. Printed-total verification is unreachable in the app [real SQLite and call-site trace]

Seeded a standalone scheme total of 12 with a tag, then read the committed page and passed it to the shipped evidence builder: the observation survived on the block but **`printedTotal` stayed `null`**. In `pairing.ts`, an empty canonical number `continue`s before a branch that requires an empty number. `compareTotals` is called only by `pairing.test.ts`; no service or IPC path evaluates, stores or reports a total verdict. Thus the report's “shipped path passes `false`” claim does not match the code. Even the helper considers a non-null tag and counts sufficient; equal counts do not prove equal question sets or known choice rules. Connect production comparison and preserve each source's scope, label, value and provenance. Where scope or choices cannot be proven, return `not_comparable` explicitly rather than claiming verification. Test comparable and non-comparable cases via the shipped service, not only a constructed helper input.

### R5. Progress can put the old verdict on a new run; finalization is not run-owned [real SQLite rollover; additional paths traced]

Derived a `suspicious` verdict for run A, then recorded a new active run B and drove the same service publication method the runner uses. Got **`A seq:1 suspicious`, `B seq:1 suspicious`**; B had no committed evidence and should be `unknown`. `#pairingBySession` is keyed only by session. `#publishProgress` also never drops a superseded event: an unequal ID merely deletes the last sequence entry and switches to the incoming run. The shipped callbacks always send `currentPageKey: null`.

By inspection, only `start` launches detached post-run derivation (not `retryPage`), and its callback takes session IDs but not the run it is finalizing. It can race the next run or close; `readUnit` also writes the entire derivation and repeats warnings on reads. A failed derivation is logged without the advertised toast. Tie derived evidence, progress and final publication to an exact run and orderly lifecycle. Recompute on successful repair; ensure superseded runs cannot overwrite the live manifest or session mirror, and repeated reads do not spam warnings. Prove Start/Stop/Resume/Retry, run A → B including a late A event, actual preload unsubscribe (the existing test swaps service sinks), and close/reopen with a counting local caller. No UI feature needed for these tests.

## What can be kept

The owner truth table is explicit, and the simple equal-ID/unequal-mark case does return `suspicious`. Section-only drift does not change the overall status in the committed fixture. A seeded two-page unit survives the committed close/reopen test. That test seeds page records; it does **not** establish request counts for a stitched run resumed through the runner. The new warning log in the recorded tests contains IDs, counts and reason codes, not page data or credentials. No paid calls, live provider tests, Windows, packaged runtime, or whole-paper accuracy claims. The first-clean-build asset gap is unchanged and remains open.

## Round 2 acceptance

Start at `2ee5a9c` or an explicitly accepted exact tip. Keep the owner rules and the Gate 3b-ii assigned-mark invariant; do not make extraction copy the other slot. Fix R1–R5 within Gate 3c and add focused regressions that fail on this tip. If identity or mark scope cannot be determined from recorded evidence, show the ambiguous case and ask before claiming a new rule. Re-run the matrix and reconcile §9.5, the implementation report and `docs/phase3-progress.md` with what actually ships. Zero paid app-model calls. No Gate 4 work. Owner decides whether to send this round back or approve a later tip.
