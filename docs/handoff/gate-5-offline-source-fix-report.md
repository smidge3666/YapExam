# Gate 5 offline source fixes after the four-page audit

**Offline correction checkpoint, not source acceptance.** No new provider request; the closed medium check remains **4/12**, campaign **4/294**, plus the immutable earlier **10**. The full stage remains locked, and the two failed source checks remain the historical result of the collected run. No edited output is substituted for that run.

## Corrections

Spec v4.32 §4A.36 and the contract were amended first. The stitcher now recognizes an explicitly numbered intro consumed only by that same parent's Roman children as its own family content. The accepted union can include its intro and exclusively attached diagram. A parent stem shared by alphabetic families stays shared; foreign figures, text and frame conflicts still veto unsafe unions. The raw stimulus classification is not rewritten, and a missing Arabic parent remains unresolved.

Native assignments can now reference each owned mark cell's printed Roman label(s) through `markScopes`. An empty child path explicitly names a real parent mark. The normalizer composes `printedNumber` from the validated parent and source labels and stores the source reference IDs. When a newly normalized Roman-family observation lacks a mapping its scope is explicitly null, never silently parent-owned. Serialization, stitched mark identity and pairing retain the scope; a scheme child's maximum is never summed into a family maximum. Existing committed evidence is unchanged. Updated instructions are Markdown, with no hardcoded provider/model, exam section or grading rule.

## Validation

| Check | Result |
| --- | --- |
| New source-fix suite on original implementation | Expected **5 assertion failures / 1 pass**, retained `live-fix-negative.log` |
| Focused old/new source suites | Initially **21/21**; after review regressions **25/25** |
| `npm test` | Initially **717/717**; corrected candidate **721/721**, 53 files |
| `npm run typecheck`; `npm run build` | PASS |
| Built-app Gate 4; smoke; Phase 2 | **44/44**, **22/22**, **18/18** |
| Real-PDF loopback UI recovery | **3/3** same-run cases; no committed-page resend |
| Private saved-evidence replay | **1/1**, no transport; original evidence SHA-256 unchanged |

The private replay re-stitched the actual Biologi question page: accepted `(c)` family bounds extend from normalized y **.254 to .689**, retain the own diagram and Roman child, and exclude the writing area starting below it. It then rebuilt native ownership lists from saved boxes/item references. With no new scope assertion, the former parent maximum becomes unresolved (honest containment, not guessed repair). Adding the source-checked `(i)` scope to its existing criterion/maximum IDs yields `1(c)(i)` observation identities through durable conversion and stitching, with **no comparable `1(c)` scheme maximum**. This second leg is an explicitly **source-corrected offline assignment**, not proof that a model will emit the revised prompt correctly.

The ten new synthetic regressions cover real-vs-own shared text, unsafe expansion, two equal-valued child maxima alongside a real parent maximum, null scope on omissions and malformed/foreign scope references. Private receipts and the disposable replay script are under `tmp/gate-5/source-corrections/`; no real text/images were added to tracked tests. Live journal/output hashes and original/owner-lockfile checks matched after the pass.

## Limitations and next action

[First technical review](review-gate-5-live-corrections.md) blocked on three P1 findings: alphabetic-only child blocks lost legacy scope, sibling Roman labels could compose invented nesting, and an unnumbered explicit scope could reach a normalizer exception. The follow-up uses Roman-only missing-scope fallback, refuses multi-label paths and rejects explicit scope without a source-backed parent before normalization. Round 2 closed the first two findings but found a residual identity-resolution mismatch. Explicit scoped blocks now require source identity references resolved by the same validator/normalizer function; the later-in-body counterexample is rejected before normalization. Four additional regressions close these cases. [Round 2](review-gate-5-live-corrections-round2.md) remains preserved, and [round 3](review-gate-5-live-corrections-round3.md) gives **OK with notes**, closing the scoped code blockers only. Final 25 focused / 721 unit, typecheck/build, 44 built-app, 22 smoke, 18 Phase 2, and private replay all pass. Do not spend remaining check allowance, manufacture its acceptance reference, or start full. A changed prompt/candidate invalidates the old preflight: further paid evidence would require a fresh declared finite campaign and independent source audit. Heap findings and full 36-page timing/source criteria remain open. No Steps 6–7.
