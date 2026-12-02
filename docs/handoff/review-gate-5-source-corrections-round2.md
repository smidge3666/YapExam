# Gate 5 source-corrections — round 2 technical re-review

## Scope

Read-only follow-up on the **P1 geometry exclusion** and **P2 native identifier collision** findings from `review/gate-5-source-corrections.md`, including their corrective source changes, regression tests and retained validation receipts.

Inspected the root working-tree diffs and corrected files in `/tmp/spm-g5-source-final.ckoAqR`. The additional `page-task.ts` seam was reviewed specifically to verify production propagation of native figure identifiers into validation and the existing retry/error path.

No edits, test execution, application execution, network requests, credential/profile operations or delegation were performed. Private gold was not opened. This report is additive: the first **BLOCK** review remains the historical verdict on the earlier candidate.

## Review

### Correct

- The corrections are narrow and implement the existing requirements in master-spec §4A.33 and the shared-text contract. They do not change schemas, acceptance criteria, provider defaults, request deadlines or retry policy.
- The regression evidence distinguishes assertion failures on the earlier implementation from successful validation after correction. Neither new negative-control failure was a timeout.

### Fixed: P1 — Foreign exclusively owned figures now block unsafe expanded boxes

**Location:** `src/app/main/analysis/question-unit.ts:173–181`

The blocker list now includes **every figure not in the current family’s `ownFigures`**, rather than only globally shared figures. Consequently, a diagram exclusively owned by another question remains an exclusion blocker even when that question’s body is outside the candidate rectangle.

This closes the original counterexample: expanding question A’s rectangle toward its outlying own figure cannot accept a union containing question B’s independently owned figure. Existing same-frame candidate checks, shared-text blockers and unrelated-body checks remain in place.

**Regression coverage:** `gate-5-source-corrections.test.ts:89–98` contains the exact two-question/two-figure arrangement from round 1 and requires a null accepted box. The same test also confirms that an outlying own figure is included when no foreign material makes that union unsafe.

**Disposition:** **Closed.**

### Fixed: P2 — Native stimulus/figure identifier collisions are rejected

**Locations:**

- `src/app/main/analysis/structure-reply.ts:137,269–273`
- `src/app/main/analysis/page-task.ts:1067–1086`
- `src/app/main/analysis/page-normaliser.ts:503–509`

Native validation now accepts an optional list of existing figure identifiers and rejects a stimulus identifier that collides with one. The production structure-call path explicitly supplies `native.figures` identifiers. Rejection enters the existing malformed-output validation/retry path rather than silently renaming or committing ambiguous targets.

The normaliser separately rejects the same collision defensively before constructing output blocks.

**Regression coverage:** `gate-5-source-corrections.test.ts:136–148` obtains the collision identifier from an actual `buildNativePage` picture-derived figure, assigns that identifier to a text stimulus, and requires validation failure. It does not rely on a guessed figure naming convention.

**Disposition:** **Closed.**

### Residual findings

No issues found.

This statement is limited to the two findings and their corrective changes; it is not a new whole-application or real-provider accuracy review.

## Validation evidence inspected

The following are retained execution receipts, **not reviewer-run tests**:

| Evidence under `tmp/gate-5/source-corrections/` | Observed result |
|---|---|
| `review-negative.log` / `.exit` | **2 assertion failures, 13 passes**, exit 1: unsafe foreign-figure union and accepted native identifier collision |
| `focused-review-fixed.log` | **19/19 across 2 files**: 15 source-correction tests plus 4 deadline tests |
| `unit-review-fixed.log` | **711/711 across 52 files** |
| `typecheck-review-fixed.log` | Both TypeScript projects complete |
| `build-review-fixed.log` | Main, preload and renderer builds complete |
| `commands.txt` | Records exit **0** for focused tests, full unit suite, typecheck and build |

The negative-control assertions reproduce both round-1 defects. The corrected source and subsequent passing receipts support closing them without changing expected truth or weakening criteria.

## Merge verdict: OK

**Technical code verdict only:** both round-1 findings are closed, with no residual issue found in this focused re-review. The earlier source-correction **BLOCK** is resolved by the corrected candidate; the original report should remain unchanged.

This verdict does **not** establish source accuracy, audit the frozen 94-page gold, authorize spending, accept Gate 5 or supply the owner’s final verdict. It does not alter existing §43 authorization or accounting: the prior 10 attempts remain immutable, and the new campaign is reported as **0/294**.