# Gate 5 live-check corrections — offline technical review

## Review

**Scope:** Read-only review of the dirty execution-checkout delta against the reviewer-launch baseline, supplied as tip `4092961`. Reviewed spec **v4.32 §4A.36**, the independent live-source audit, both changed prompts, the named implementation files, and the new regression suite.

This is **offline code-correctness review**, not acceptance of a new provider output or authorization to unlock the full campaign. No app, network, provider, profile, key, gold, or source-file operations were performed. No files were modified and no work was delegated. The supplied Git tip/history was not independently verified; the working-tree diff was available.

### Correct

- **Own-introduction recovery is page-local and conservatively bounded.** `pageBlockUnitIds()` requires an explicitly numbered alphabetic parent and at least one stimulus consumer; every consumer must name that exact parent followed by valid Roman suffixes. Duplicate parent candidates prevent recovery. It does not infer an Arabic parent or search another page (`src/app/main/analysis/question-unit.ts:317–338`).
- **Genuine shared material remains excluded.** Stimuli not recovered into the current family remain geometry blockers and linked references. Figure ownership must resolve exclusively to the current family; references from another family or unrecovered stimulus prevent inclusion (`question-unit.ts:172–179,201–204`). The new tests exercise alphabetic-family sharing and a foreign consumer (`gate-5-live-corrections.test.ts:37–49`).
- **Unsafe geometry still becomes null.** Candidate regions must share one frame; unrelated figures/stimuli remain blockers, and an expanded family union is checked against other block rectangles (`question-unit.ts:175–180`). The new unrelated-content case asserts null rather than falling back to a child-only accepted box (`gate-5-live-corrections.test.ts:43–45`).
- **Explicit scopes survive page-document conversion.** Both converters retain explicit `printedNumber: null`, child scope strings, and copied source-reference arrays while leaving absent legacy fields absent (`src/app/main/analysis/analysis-docs.ts:437–455,479–500`).
- **The demonstrated scheme-child case no longer becomes a parent maximum.** Pairing skips explicitly unresolved observations, distinguishes child from parent scope, and never sums scheme child maxima. Stitching distinguishes equal-valued maxima on different printed child identities (`src/app/main/analysis/pairing.ts:126–145,180–195`; `question-unit.ts:220–235,286–288`). The new suite demonstrates two separate child maxima, an explicit parent maximum, and child-only non-comparability (`gate-5-live-corrections.test.ts:60–70`).
- **Legacy committed observations retain their interpretation.** Absent observation scope still falls back to the block’s number in stitching and pairing; the converters do not synthesize scope on read. This preserves old committed evidence rather than silently rewriting it.

### Findings

#### Finding: P1 — Missing-scope fallback also invalidates blocks with only alphabetic children

**Location:** `src/app/main/analysis/page-normaliser.ts:572`; supporting implementation at `page-normaliser.ts:475–480`.

The new fallback uses **any** `built.block.children.length` to decide that an unmapped observation has unresolved Roman scope. However, `derivedChildren()` explicitly collects both alphabetic and Roman labels.

A valid native block whose body contains printed `1`, `(a)`, `(b)` and whose assigned maximum has no `markScopes` therefore changes from implicit parent scope to `printedNumber: null`, despite having **no Roman children**. Pairing then discards that maximum at `pairing.ts:128`.

This contradicts §4A.36’s distinction: omitted mappings are unresolved on Roman-family blocks; blocks without those children retain legacy parent scope. It also affects saved/user-edited structure prompts that do not yet emit the new optional field.

**Smallest fix:** Base the fallback on the presence of actual Roman children rather than the length of the mixed child-label list.

**Minimal regression:** Validate and normalize a parent block with alphabetic-only children and an omitted `markScopes` property. Assert that its parent maximum remains comparable after document conversion. Retain the existing Roman missing-scope case, which must remain unresolved.

#### Finding: P1 — Sibling Roman labels can be accepted as a fabricated nested scope

**Location:** `src/app/main/analysis/structure-reply.ts:265–268`; composition at `page-normaliser.ts:569–570`.

The validator checks that scope child references are distinct, owned body items with Roman-label text. It does **not** establish that they form a nested path, as required by §4A.36 and the structure prompt.

Using the existing `nativeScope()` fixture, changing the first mark’s `childItemIds` to `["i:2", "i:5"]` passes these checks: those items print the sibling labels `(i)` and `(ii)`, each preceding its separate response. The normalizer concatenates them into **`7(c)(i)(ii)`**, a nested identity not established by that source. Pairing accepts it as a child scope, and stitching retains the invented identity for duplicate detection.

**Smallest fix:** Refuse multi-label paths unless their nesting relationship can be validated from supported source structure. If the current representation cannot establish nesting, conservatively support a single Roman label rather than accepting arbitrary concatenation.

**Minimal regression:** Reuse the existing two-sibling fixture with both labels assigned to one scope. Require a retryable contradiction instead of a composed nested identity. If nested paths remain supported, add a positive case that demonstrates the evidence distinguishing nesting from siblings.

#### Finding: P1 — A validated scope on an unnumbered block can throw outside structured page-failure handling

**Location:** `src/app/main/analysis/structure-reply.ts:259–268`; `page-normaliser.ts:568`; production call at `src/app/main/analysis/page-task.ts:854–861`.

An empty child path is accepted whenever its `itemId` names an owned mark, without requiring a usable parent identity. Unnumbered native blocks are otherwise permitted.

For example, a body containing only `Total`, an assigned readable maximum, and `markScopes: [{ itemId: <maximum>, childItemIds: [] }]` passes `validateStructure()`. Normalization derives an empty number and throws **`Mark scope has no source identity`**.

`validateDigital()` calls the normalizer without a catch and therefore does not route this newly reachable contradiction through `advanceOrSettle()`. Invalid mappings rejected by the validator receive the normal bounded retry/failure path (`page-task.ts:1074–1085`); this accepted mapping instead faults the task.

**Smallest fix:** Reject scopes lacking a usable source-backed identity during validation, or convert the normalization contradiction into the existing structured retryable failure path. Do not allow a validated assignment to escape as an uncaught normalization exception.

**Minimal regression:** Exercise an unnumbered body with an owned maximum and explicit empty scope through the production page task. Require a documented validation rejection or bounded visible page failure—not a thrown task exception. Also preserve the legacy unnumbered-total case without `markScopes`.

### Validation receipts inspected

These are supplied execution receipts, **not tests rerun by this reviewer**.

| Receipt | Actual recorded result |
|---|---|
| `../live-fix-negative.log:126–130` | **5 failed, 1 passed, 6 total**; one failed test file |
| `../live-fix-negative.exit:1` | Exit **1** |
| `../live-fix-focused.log:5–8` | **21 passed / 21**, **2 passed files** |
| `../live-fix-unit.log:45–48` | **717 passed / 717**, **53 passed files**, no skipped tests reported |
| `../live-fix-typecheck.log:2–3` | Both node and web TypeScript checks invoked; no diagnostics recorded |
| `../live-fix-build.log:11,17,26` | Main, preload, and renderer builds completed successfully |

The negative control meaningfully detects the intended introduction and mark-scope changes. The six new tests do not cover the three failure modes above; passing totals do not resolve them.

After correction, the supervisor should rerun the focused correction/source-correction suites, then `npm test`, `npm run typecheck`, and `npm run build`.

### Fixed

None. Review-only; no edits applied.

### Merge verdict: **BLOCK**

The intended synthetic own-introduction and scoped-child examples are substantially improved, but the new scope handling still has a backward-compatibility regression, accepts unsupported nested identities, and exposes a validated-input exception path. Close these narrowly and add the specified regressions before treating the offline correction as complete.

This verdict neither accepts new provider source accuracy nor changes the retained **BLOCK-FULL** disposition of the live audit.