# Gate 5 offline source correction — final narrow round 3 review

## Review

**Scope:** Read-only re-review of the residual P1 in managed round 2 artifact `d5bbe89a-fe22-4d7d-b135-ef3b3a8540cd/review/gate-5-live-corrections-round2.md`: a suggested number printed later in the body could pass validation while normalization derived an empty identity and threw.

Inspected the working-tree diff, validator/resolver, normalizer and production validation boundary, new regression, relevant spec/contract/prompt text, and the four requested round-3 receipts. This is a working-tree review, not verification of a committed range or commit tip. No source or progress files were edited. No tests were rerun, and no app, network, provider, profile, or key operations were performed. **Zero new provider calls by this review.**

### Correct

- **Residual P1 — CLOSED.**  
  Explicit scopes now require a nonempty number, source text, and nonempty `numberItemIds` (`src/app/main/analysis/structure-reply.ts:291`). The immediately following validation invokes `resolveStructureNumber()` and rejects unresolved references (`structure-reply.ts:292–295`).

  Normalization calls that **same resolver** whenever identity references are present (`src/app/main/analysis/page-normaliser.ts:560–568`). Thus an accepted explicitly scoped block cannot take the previous no-reference fallback to `built.block.number`, which was the path to an empty derived identity.

- **The round-2 counterexample is rejected before normalization.**  
  A block whose first two body items are `Context` and `Response`, whose later item prints `1(c)`, and whose maximum has an explicit empty scope now fails validation without identity references. The new regression checks for a retryable `contradictory_assignment` (`src/app/main/analysis/gate-5-live-corrections.test.ts:95–98`).

  Production routes validator refusals through its existing bounded retry/failure mechanism before retaining the assignment for normalization (`src/app/main/analysis/page-task.ts:1067–1095`).

- **The literal own-body reference remains valid.**  
  The same regression adds `numberItemIds: ["b2"]` and asserts acceptance (`gate-5-live-corrections.test.ts:99–100`). For a single reference, the shared resolver requires that item to belong to the block’s own body and that its source text match the suggested identity after whitespace normalization (`src/app/main/analysis/structure-reply.ts:336–342`). Normalization therefore receives the source-backed `1(c)`, rather than relying on first-body-item derivation.

- **Documentation matches the correction.**  
  `master-spec.md:1157–1163` requires explicit scoped blocks to carry identity references so validation and normalization resolve the identical source-backed parent. `docs/phase3-contract.md:1651–1653` states the same requirement. `resources/agents/structure.md:86–89` explicitly tells the structure producer to provide references even for a literal number.

### Fixed

None applied by this reviewer; review-only.

### Findings

No issues found.

### Validation receipts inspected

These are supplied execution receipts, not reviewer-executed tests.

| Receipt | Actual recorded result |
|---|---|
| `../live-fix-round3-focused.log:5–8` | **25/25 tests passed**, **2/2 files**, duration **1.04 s** |
| `../live-fix-round3-unit.log:45–48` | **721/721 tests passed**, **53/53 files**, duration **27.77 s** |
| `../live-fix-round3-typecheck.log:2–3` | Node and web TypeScript checks invoked; no diagnostics recorded |
| `../live-fix-round3-build.log:11,17,26` | Main, preload, and renderer builds completed successfully |

The requested **25 focused / 721 unit** counts are confirmed by the actual receipts.

### Merge verdict: **OK with notes**

**The scoped residual code blocker is closed.** The validator now enforces the same source-identity resolution that normalization consumes, and the new regression covers the exact previously accepted counterexample plus its valid referenced form.

This is only an **offline correctness closure**. **BLOCK-FULL remains in force.** No fresh provider accuracy, source acceptance, campaign unlock, spending authorization, or final Gate 5 acceptance is established by this review.