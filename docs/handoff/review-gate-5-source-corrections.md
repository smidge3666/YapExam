# Gate 5 source-corrections technical review

## Scope and method

Independent **read-only** review of the named source corrections in `/tmp/spm-g5-source-final.ckoAqR`, against active master-spec v4.29 §4A.33, decisions §§42–43, contract §2.4 and the native-assignment/shared-text contract, and current progress.

Only the requested source files and prompts were reviewed. No files were edited; no tests, application, provider requests, credential/profile operations, decryption or delegation were performed. The private full-gold material was not opened.

Baseline identifiers `4b037c4` / product baseline `c2…` are supplied task context; this review does **not** claim an independently inspected committed Git range. The available working-tree diff and final execution-worktree files were inspected directly.

Line references below are relative to the execution worktree unless explicitly identified as documentation.

## Review

### Correct

- **Native composite identity uses source evidence rather than accepting an arbitrary model number.** `structure-reply.ts:268–282,317–337` checks identity references, rejects references into assigned marks/totals or another question’s body, and resolves the proposed parent/local-part combination from actual text. The normaliser uses that resolved identity and retains the referenced item/text provenance instead of dropping back to the bare local label (`page-normaliser.ts:559–566`).

- **Local Roman grouping remains page-scoped and unresolved.** `question-unit.ts:307–317` requires a unique explicitly printed local root, preserves root spelling/case, and does not infer an Arabic parent. Grouped source regions retain their printed numbers (`:168–171`), while mark observations and duplicate evidence remain available (`:225–244`). The focused tests cover ambiguous roots, case differences and an earlier-page Arabic parent that must not resolve a later partial label (`gate-5-source-corrections.test.ts:80–88`).

- **Shared text is excluded from answerable identity and pairing evidence.** Both producers retain stimulus metadata/text (`page-normaliser.ts:540–546,651–661`); the stitcher excludes stimulus blocks from unit identity (`question-unit.ts:308`); pairing skips their identities, marks and totals (`pairing.ts:83–86`). Durable conversion copies the new metadata and native number provenance in both directions (`analysis-docs.ts:436–455,474–501`). Missing `kind` continues to mean question.

- **Vision stimulus validation rejects important contradictions.** Identity/text, marks/children, transcript presence, duplicate/colliding targets and dangling references are checked at `page-validation.ts:235–239,317–326,358–367`. Native item ownership remains one-time ownership even when parent identity is referenced repeatedly.

- **The deadline correction is appropriately test-only.** The controlled clock is advanced only after the real loopback server receives the complete request, with pending-state proof at 399 ms and timeout proof at 400 ms (`page-deadline.test.ts:59–103`). Teardown restores real timers and force-closes only the fixture servers’ connections (`:16–24`). This is not evidence of production wall-clock suitability, and no production caller change is included in this correction.

- **The reviewed source adds no credential transport, renderer channel, provider/model default or dependency.** Prompt instructions remain in Markdown. Source text/provenance is retained as analysis evidence rather than added to logging by these changes. Renderer implementation was outside scope and was not re-reviewed.

### Finding: P1 — An expanded accepted box can enclose a figure owned by another question

**Location:** `src/app/main/analysis/question-unit.ts:173–181`

The new candidate includes the current unit’s own figures, but the figure blockers include only figures classified as shared. A figure exclusively owned by **another** unit is neither an own figure nor a blocker. Checking the other unit’s body rectangle does not protect its outlying diagram.

**Deterministic source-level counterexample** — all boxes use the normalised frame:

| Material | Owner | Box `(x, y, width, height)` |
|---|---|---|
| Question body | `1(a)` | `(0.1, 0.1, 0.1, 0.1)` |
| Own figure A | `1(a)` | `(0.5, 0.5, 0.1, 0.1)` |
| Question body | `2(a)` | `(0.8, 0.8, 0.1, 0.1)` |
| Own figure B | `2(a)` | `(0.3, 0.3, 0.1, 0.1)` |

Give each block only its corresponding `figureRefs`, with both figures `shared: false`.

For `1(a)`:

1. Each figure has exactly one family owner, so neither satisfies `shared`.
2. Its candidate expands to `(0.1, 0.1, 0.5, 0.5)` to include figure A.
3. The other question’s body is outside that candidate.
4. Figure B is absent from the blockers.
5. The candidate is therefore accepted despite enclosing another question’s diagram.

This is made reachable by the new own-figure expansion; the original single body box did not enclose figure B. It contradicts §4A.33’s requirement that unrelated material block unsafe unions and contract §2.4’s prohibition on accepted unions enclosing known unrelated content. It would produce an unsafe **accepted** box; renderer rejection fallback is not the issue.

**Smallest fix:** make every figure that is not safely owned by the current family an exclusion blocker, including figures exclusively owned by another family. Retain the existing shared/unowned/stimulus and frame protections.

**Coverage needed:** add the counterexample above, alongside a positive test where an outlying own figure is safely included. Existing geometry negatives cover another body and an explicitly shared figure, not a foreign exclusively owned figure (`gate-5-source-corrections.test.ts:89–98`).

### Finding: P2 — Native stimulus identifiers can collide with extracted figure identifiers

**Locations:**  
`src/app/main/analysis/structure-reply.ts:268–282`  
`src/app/main/analysis/page-normaliser.ts:502–507,540–546,569–575`

Native validation checks stimulus identifiers only against other stimulus identifiers. It does not receive the page’s figure identifiers, and the normaliser—which does know those identifiers—does not reject a collision.

A native assignment can therefore declare a stimulus whose `stimulusId` equals an extracted figure’s `figureId`, with a question referencing that same string. Validation accepts it and normalisation retains both targets under the same identifier. Downstream geometry also interprets that text-stimulus reference as a figure reference when deciding whether a figure is shared (`question-unit.ts:174`).

This contradicts the active shared-text contract’s requirement that **colliding references be rejected** (`docs/phase3-contract.md:1779–1785`). The vision producer explicitly rejects the equivalent collision (`page-validation.ts:358–361`).

**Smallest fix:** reject stimulus/figure identifier collisions at the native page boundary where both sets are known, using the existing visible validation/retry failure path. Add a native fixture with a stimulus identifier equal to an actual page figure identifier; do not silently rename either target.

### Fixed

None. This was a read-only review.

## Validation evidence inspected

These are retained execution receipts, **not reviewer-run validation**:

| Receipt | Observed result |
|---|---|
| `focused-final.log` / `.exit` | **13/13**, exit 0, execution worktree |
| `typecheck-final.log` / `.exit` | Both TypeScript projects complete; exit 0 |
| `unit-latest.log` / `.exit` | **709/709 across 52 files**, exit 0 |
| `deadline-controlled-final.log` | **4/4** |
| `build.log` / `.exit` | Build completes; exit 0 |
| `negative-control.log` / `.exit` | Original-candidate control: **6 assertion failures, 5 passes**, exit 1, 11-test revision |

Failure evidence remains distinguishable from final passes:

- `unit-first.log`: **706 passes, one failure** because the short real-clock deadline expired before request receipt.
- `deadline-controlled.log`: first controlled-clock version failed its teardown hook at 10 seconds.
- `focused-root-fallback.log`: ran in the parent repository and failed on the test-only `collectSlotEvidence` export mistake; it is not a valid execution-worktree negative control.

The two added native-stimulus tests explain the change from the earlier 11-test focused revision to the final 13-test suite. These passing receipts do not cover the two findings above and do not establish revised-prompt provider accuracy.

After corrective edits, the supervisor should run the focused source/deadline suites, `npm test`, `npm run typecheck` and `npm run build`, retaining the new receipts and earlier failures.

## Merge verdict: BLOCK

The P1 unrelated-figure exclusion defect is a concrete geometry-safety blocker for the current source-corrections candidate and should be corrected before further paid validation. The native identifier collision is an additional contract-consistency finding.

This is a technical source review only. It neither authorizes spending nor accepts Gate 5, changes acceptance criteria, validates the frozen gold, or changes paid-attempt accounting.