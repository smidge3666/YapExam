# Gate 5 offline source correction — narrow round 2 review

## Review

**Scope:** Read-only review of the dirty checkout supplied as base `4092961`, focused on the three P1 findings in managed review `0ce1f701-7759-40f3-bac8-bed7db333206`. Inspected the working-tree diff, corrected normalizer and validator, three added regressions, spec §4A.36, and the four requested round-2 validation receipts.

The supplied base hash/history was not independently verified; the review tool exposes the working-tree delta, not committed ranges. No tests were rerun by this reviewer. No files were edited, and no app, network, provider, profile, or key operations were performed. **Zero new provider calls.**

### Correct

- **Prior P1: alphabetic-only children lose parent scope — CLOSED.**  
  The missing-scope fallback now checks for an actual Roman label rather than any child label (`src/app/main/analysis/page-normaliser.ts:572`). The new alphabetic-only regression asserts that observations retain absent legacy scope and that the parent remains comparable after durable conversion (`src/app/main/analysis/gate-5-live-corrections.test.ts:79–88`). The existing Roman-family omission test still requires explicit unresolved scope (`gate-5-live-corrections.test.ts:72–78`).

- **Prior P1: siblings accepted as invented nesting — CLOSED.**  
  Validation now refuses more than one child reference per scope, before composition (`src/app/main/analysis/structure-reply.ts:266`). Normalization also guards against multi-label paths (`page-normaliser.ts:568`). The new two-sibling regression expects a retryable contradiction (`gate-5-live-corrections.test.ts:95–98`). This matches the explicit single-label restriction in `master-spec.md:1157–1161`.

- **The originally reported unnumbered example is now rejected.**  
  A scope on a block without a suggested number, or without source text, is refused by `structure-reply.ts:291`. The regression covers an unnumbered `Total` block with an explicit empty scope and preserves legacy validation when the scope is removed (`gate-5-live-corrections.test.ts:89–94`). However, this does **not fully close** the validated-input exception finding; see below.

### Fixed

None applied by this reviewer; review-only.

### Finding: P1 — A source-matched suggested number can still pass validation but normalize to an empty identity and throw

**Locations:**  
`src/app/main/analysis/structure-reply.ts:218–230,291`  
`src/app/main/analysis/page-normaliser.ts:329,461–470,562–568`  
`src/app/main/analysis/page-task.ts:854–861,1067–1085`

**Status:** Residual of prior P1 #3; remains open.

The added validator guard requires a nonempty **suggested** number and available source text. Without `numberItemIds`, validation establishes only that some body item exactly prints that suggestion. Normalization does not use the suggested number in this case: it derives the identity from the **first two body items**.

Consequently, a valid-looking source number later in the body still exposes the exception. For example, use these ordered source items:

| ID | Source text | Assignment |
|---|---|---|
| `body:0` | `Context` | Body |
| `body:1` | `Response` | Body |
| `body:2` | `1(c)` | Body |
| `mark` | `2` | Maximum |

With the block:

```json
{
  "number": "1(c)",
  "bodyItemIds": ["body:0", "body:1", "body:2"],
  "totalItemIds": ["mark"],
  "markScopes": [
    { "itemId": "mark", "childItemIds": [] }
  ]
}
```

and all four IDs accounted for:

1. `validateStructure()` accepts the suggested `1(c)` because a body item prints it exactly (`structure-reply.ts:218–230`).
2. The new guard passes because `block.number` is nonempty and `sourceText` exists (`structure-reply.ts:291`).
3. `deriveNumber()` examines only the first two body items. Neither is an identifier, so `blockFromNative()` stores `number: ""` (`page-normaliser.ts:329,461–470`).
4. There are no `numberItemIds`, so normalization uses that empty derived number and throws **`Mark scope has no source identity`** (`page-normaliser.ts:562–568`).
5. Production calls the normalizer without a catch at `page-task.ts:854–861`. This bypasses the bounded retry/failure path used for validator refusals at `page-task.ts:1067–1085`.

This is a source-traced counterexample, not a reviewer-executed test. It demonstrates that the new nonempty-number check does not guarantee the identity the normalizer actually consumes.

**Smallest fix:** Validate explicit scopes against the same source-identity resolution used by normalization, or route this normalization contradiction into the existing structured retry/failure path. A nonempty suggested string alone is insufficient.

**Regression:** Add a source-matched number outside the first two body items, with an owned maximum and explicit empty scope. Require a retryable validation refusal or bounded visible page failure—not an uncaught exception. Keep the newly added unnumbered and legacy-total controls.

### Validation receipts inspected

These are supplied execution receipts, not independently rerun tests.

| Receipt | Actual recorded result |
|---|---|
| `../live-fix-round2-focused.log:5–8` | **24/24 tests passed**, **2/2 files**, duration **1.43 s** |
| `../live-fix-round2-unit.log:45–48` | **720/720 tests passed**, **53/53 files**, duration **27.16 s** |
| `../live-fix-round2-typecheck.log:2–3` | Node and web TypeScript checks invoked; no diagnostics recorded |
| `../live-fix-round2-build.log:11,17,26` | Main, preload, and renderer builds completed successfully |

The requested focused and unit counts are confirmed. The correction suite now contains nine tests, including the three added regressions (`gate-5-live-corrections.test.ts:79–98`). Their passing results do not cover the remaining identity-resolution mismatch.

After correction, rerun the focused suites, `npm test`, `npm run typecheck`, and `npm run build`.

### Merge verdict: **BLOCK**

Two prior P1 findings are closed. The originally reported unnumbered case is fixed, but prior P1 #3 remains reachable through a source-matched suggested number that normalization cannot derive.

This is an **offline correctness verdict only**. The full stage remains **BLOCK-FULL**; no fresh provider output, source acceptance, campaign unlock, or spending authorization is established by this review.