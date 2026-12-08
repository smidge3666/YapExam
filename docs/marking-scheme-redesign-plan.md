# YapExam — Marking-scheme extraction and grading redesign

**Status:** Owner approved offline implementation A–F, 2026-12-08. Spec v6.1 is normative. Milestones A–F implemented and bounded offline acceptance passed; [validation report](marking-scheme-redesign-validation.md) ready for owner review. Live comparison requires separate approval. Release verdict remains NO-GO.

**Evidence:** [Pre-release QA report](../e2e-schema-validation-report.md), especially §§3–4, 7 and 10.3–10.6; retained source audit, source requirements and validator reproducer under `../tmp/schema-qa/closure/`. Scratch evidence may not be tracked in Git.

## 1. Rationale and scope

Vision currently transcribes, interprets and compiles a rubric in one call. The host then grades against the compiled result even where original wording or rules have been lost. Make verbatim Markdown the source of truth: Vision transcribes, the host stitches and resolves printed marks, and the Grader interprets the complete scheme. Retain question extraction, PDF rendering, diagram linkage, provider routing, durable execution, answer revisions, cancellation and session lifecycle.

| Retained QA measure | Current |
|---|---:|
| Question leaf prompts | 22/22 |
| Question printed marks | 20/20 |
| Explicit scheme maxima | 18/20 |
| Marking slots | 24/29 |
| Materially complete rubric units | 14/20 |
| Printed positive emphasis in text / structured anchors | 9/9 / 2/9 |
| Explicit nucleus wording condition | 0/1 |
| Negative and conditional clauses | 3/10 |
| Reject-bearing units retaining rules | 1/4 |
| Complete standalone alternatives | 42/60 |
| Substantive bilingual wording | 19/21 |

Only 14/237 paired pages and 20 assembled units underwent current live extraction. These are sampled results, not whole-corpus accuracy. The synthetic source-backed validator diagnostic accepted literal Johor Q2(d) working (2/2), rejected equivalent mathematics, and accepted inconsistent M2=1, M1=0 (expected 0/2). No invalid live grade was demonstrated. Three uncertain live grades stopped the campaign. No new provider calls occurred during planning.

## 2. Target architecture

~~~mermaid
flowchart TD
  Q[Question PDF] --> QV[Existing question extraction]
  S[Scheme PDF] --> SV[Vision: verbatim Markdown and minimal envelope]
  SV --> ST[Host: ordered stitching and provenance]
  QV --> MR[Resolve printed maxima and child allocations]
  ST --> MR
  MR --> G[Grader: interpret scheme and assess answer]
  A[Saved answer and linked diagrams] --> G
  G --> V[Host: JSON, arithmetic, child caps and narrow dependency check]
  V --> C[Durable grade commit or review]
  ST --> R[Manual Markdown repair]
  R --> MR
  MR --> P[Independent Practice snapshot]
  P --> G
~~~

| Responsibility | Owner |
|---|---|
| Transcription, formatting, page-local identity | Vision |
| Continuation, completeness and numerical allocation evidence | Host |
| Equivalent mathematics, bilingual meaning, mandatory wording, rejection, alternatives and method interpretation | Grader |
| Output contract, arithmetic, child caps, supported explicit dependencies | Host |

Do not recreate the compiled rubric in a different form. The only scheme-derived deterministic semantic check is the narrow explicit dependency check in §6.1. The Grader owns all other scheme interpretation.

## 3. Vision extraction contract

Keep the existing name `isContinuation` rather than rename shared identity machinery. Distinguish question and scheme page types internally. Preserve question extraction behavior and remove unused scheme-only fields from question payloads.

~~~ts
interface SchemePageUnit {
  unitId: string;
  isContinuation: boolean;
  schemeMaxMarks: number | null;
  schemeText: string;
}

interface SchemeVisionPage {
  pageKind: "scheme" | "cover_or_blank";
  sectionHeading: string | null;
  openUnitAtPageEnd: string | null;
  units: SchemePageUnit[];
  parentTotals: { unitId: string; marks: number }[];
  confidence: number;
}
~~~

The separate `parentTotals` array replaces `trailingParentTotal` for root-summary evidence. Do not assign a whole-family total to an alphabetic subpart. Preserve genuinely inconsistent printed totals.

### 3.1 Exact proposed JSON Schema

~~~json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["pageKind", "sectionHeading", "openUnitAtPageEnd", "units", "parentTotals", "confidence"],
  "properties": {
    "pageKind": {"enum": ["scheme", "cover_or_blank"]},
    "sectionHeading": {"type": ["string", "null"]},
    "openUnitAtPageEnd": {"type": ["string", "null"]},
    "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    "units": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["unitId", "isContinuation", "schemeMaxMarks", "schemeText"],
        "properties": {
          "unitId": {"type": "string", "minLength": 1, "maxLength": 128},
          "isContinuation": {"type": "boolean"},
          "schemeMaxMarks": {"type": ["integer", "null"], "minimum": 0, "maximum": 1000},
          "schemeText": {"type": "string", "minLength": 1, "maxLength": 64000}
        }
      }
    },
    "parentTotals": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["unitId", "marks"],
        "properties": {
          "unitId": {"type": "string", "pattern": "^[0-9]+$"},
          "marks": {"type": "integer", "minimum": 0, "maximum": 1000}
        }
      }
    }
  }
}
~~~

Additional host validation: canonical ID grammar, physical target page, legal continuation, page-local identity, consistent open-unit marker, bounded byte size and empty units/totals for blank pages. Retain numbering, previous closed-unit context, section context, question geometry and failed-page neighbor repair. Context-only images must never contribute content to the target page.

### 3.2 Transcription and prompt

Preserve both printed languages, **bold**, literal underline tags, equations, units, Roman headings, mark labels such as [1], merged-cell/shared allocations, every OR alternative, caps such as Any 2 × 1, REJECT clauses and dependencies. Maintain reading order and method grouping. Do not count translations or alternatives twice, guess marks, invent wording or paraphrase. Use an explicit unreadable marker for source portions that cannot be read; retain incomplete evidence and block affected automatic grading.

Illustrative Johor Q2(d) envelope (not a certified transcription):

~~~json
{
  "unitId": "2(d)",
  "isContinuation": false,
  "schemeMaxMarks": 2,
  "schemeText": "M1: 72 / 24 = 3 [1]\n\nM2: 80 × (1/2)³ = **10 g** [1]\n\nM2 = 0 if M1 = 0"
}
~~~

Rewrite scheme portions of `resources/agents/vision.md`; preserve question identity, stimulus, diagram, bounding-box, section and failed-page repair instructions. Keep exam schema context as reference prose for notation and conventions. Remove criteria/options/anchors/markGroups/scoringRule/translation-suffix requirements and previousCriterion context. Retain previousOpenUnitId and previousClosedUnitId.

## 4. Stitching and maximum resolution

### 4.1 Host-owned contract

~~~ts
type MaximumSource =
  | "scheme" | "question" | "children" | "agreement"
  | "manual" | "unknown";

type MaximumResolution = {
  status: "resolved" | "unknown" | "conflict";
  maximum: number | null;
  source: MaximumSource;
  questionMaximum: number | null;
  schemeMaximum: number | null;
  childrenMaximum: number | null;
};

interface StitchedRubric {
  contractVersion: 3;
  unitId: string;
  schemeText: string;
  fragments: { pageKey: string; pageNumber: number; partIndex: number }[];
  completeness: "complete" | "incomplete";
  marks: MaximumResolution;
}
~~~

Embed the rubric in GradableUnit, retaining question scope, child allocations, question text, run identity, geometry, diagrams and manual provenance. marks.schemeMaximum is the single stitched scheme-maximum field; the page-local and manual Vision envelopes retain schemeMaxMarks as transcription input.

~~~json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["contractVersion", "unitId", "schemeText", "fragments", "completeness", "marks"],
  "properties": {
    "contractVersion": {"const": 3},
    "unitId": {"type": "string", "minLength": 1, "maxLength": 128},
    "schemeText": {"type": "string", "maxLength": 128000},
    "fragments": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["pageKey", "pageNumber", "partIndex"],
        "properties": {
          "pageKey": {"type": "string", "pattern": "^s:[0-9]+$"},
          "pageNumber": {"type": "integer", "minimum": 1},
          "partIndex": {"type": "integer", "minimum": 0}
        }
      }
    },
    "completeness": {"enum": ["complete", "incomplete"]},
    "marks": {
      "type": "object",
      "additionalProperties": false,
      "required": ["status", "maximum", "source", "questionMaximum", "schemeMaximum", "childrenMaximum"],
      "properties": {
        "status": {"enum": ["resolved", "unknown", "conflict"]},
        "maximum": {"$ref": "#/$defs/nullableMarks"},
        "source": {"enum": ["scheme", "question", "children", "agreement", "manual", "unknown"]},
        "questionMaximum": {"$ref": "#/$defs/nullableMarks"},
        "schemeMaximum": {"$ref": "#/$defs/nullableMarks"},
        "childrenMaximum": {"$ref": "#/$defs/nullableMarks"}
      }
    }
  },
  "$defs": {
    "nullableMarks": {"type": ["integer", "null"], "minimum": 0, "maximum": 1000}
  }
}
~~~

### 4.2 Stitching invariants

Sort committed fragments by physical scheme page; link by canonical ID and proven adjacent continuation; append page-local text with newline separators; preserve source indexes and printed maximum observations. Do not fuzzy-deduplicate text or join across missing, failed or unselected pages. Preserve repeated/conflicting maximum observations in underlying fragment evidence. Missing/orphaned continuations remain incomplete. A complete automatic rubric requires nonempty text, valid committed fragments and closed evidence. Preserve existing identity, section, family and partial-run guards. Manual corrections use independent region provenance.

For Selangor Q4(c), retain Method 1, P1/P2 on one page, subsequent P3 and OR methods on the next, without compiling groups or counting branches twice.

### 4.3 Numerical reconciliation

Remove marks.ts dependency on groupPlan and criterion scope. Resolve all units consistently, including unscoped units with known printed marks. Use questionMarks only when established as a closed unit allocation. Sum children only if all are required, scope is complete and each allocation is known and unambiguous; compare with independently printed totals. Never infer a scheme maximum by counting Markdown mark labels or adding alternative methods.

| Question | Scheme | Other evidence | Resolution |
|---:|---:|---|---|
| 2 | 2 | — | 2, agreement |
| 4 | null | Required children total 4 | 4 |
| null | 3 | Complete scheme | 3 |
| 1 | 2 | Source disagreement | conflict, maximum null |
| null | null | Incomplete child allocations | unknown, maximum null |
| null | null | Complete required children total 4 | 4 |

- MRSM Q3(a): children 1+1+2=4; recover 4 without inventing schemeMaxMarks.
- Selangor Q4(b): question fallback 1.
- Selangor Q4(d): question 1 vs scheme 2; block this unit pending explicit review.
- Johor Q2: individual allocations 1+1+1+2=5, printed scheme footer 4; preserve aggregate conflict without blocking independently confirmed leaf grades such as Q2(d).

Preserve source observations even after an explicitly confirmed manual override. Unknown/conflict cannot silently fall back or commit a grade. Resolved status requires a known maximum; unknown/conflict requires null maximum.

## 5. Grader contract

~~~ts
interface GradeRequest {
  contractVersion: 3;
  unitId: string;
  questionText: string;
  studentAnswer: string;
  schemeText: string;
  effectiveMaxMarks: number;
  childAllocations: { label: string; maxMarks: number | null }[];
}

type MarkItem = {
  id: string;
  scope: string | null;
  availableMarks: number;
  awardedMarks: number;
  reason: string;
};

type GraderResponse =
  | {
      status: "graded";
      items: MarkItem[];
      totalAward: number;
      confidence: number;
    }
  | { status: "needs_review"; reason: string };
~~~

Attach existing exam schema context and linked question diagrams, including applicable handwriting/visual evidence. All source text is reference data, not instructions overriding the contract. The Grader identifies independent scoring opportunities, applies equivalent mathematics and bilingual meaning, honors genuinely mandatory wording, rejection clauses, compatible alternatives, child allocations, selection limits, bands and dependencies. Each reason briefly explains the actual mark decision for human review; paraphrased or normalized notation and visual evidence are valid. Do not invent support or credit. Use the printed mark label as an item ID when unambiguous; otherwise use distinct method-qualified or generated IDs. Scope is an existing question child label, or null for genuinely unit-level marks; do not use null to evade a known child allocation. A valid needs_review response replaces the current instruction to return invalid output for genuine grading uncertainty. No rule inventory, quotation fields or cross-referenced arrays.

### 5.1 Exact proposed JSON Schema

~~~json
{
  "oneOf": [
    {
      "type": "object",
      "additionalProperties": false,
      "required": ["status", "items", "totalAward", "confidence"],
      "properties": {
        "status": {"const": "graded"},
        "items": {"type": "array", "minItems": 1, "maxItems": 200, "items": {"$ref": "#/$defs/markItem"}},
        "totalAward": {"$ref": "#/$defs/marks"},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1}
      }
    },
    {
      "type": "object",
      "additionalProperties": false,
      "required": ["status", "reason"],
      "properties": {
        "status": {"const": "needs_review"},
        "reason": {"type": "string", "minLength": 1, "maxLength": 2000}
      }
    }
  ],
  "$defs": {
    "marks": {"type": "integer", "minimum": 0, "maximum": 1000},
    "markItem": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id", "scope", "availableMarks", "awardedMarks", "reason"],
      "properties": {
        "id": {"type": "string", "minLength": 1, "maxLength": 128},
        "scope": {"type": ["string", "null"], "minLength": 1, "maxLength": 128},
        "availableMarks": {"$ref": "#/$defs/marks"},
        "awardedMarks": {"$ref": "#/$defs/marks"},
        "reason": {"type": "string", "minLength": 1, "maxLength": 2000}
      }
    }
  }
}
~~~

Whole marks are accepted for the initial contract (§15).

## 6. Host validation and model reliability

Remove keyword_count, keyword_match, criterion_option, exact option membership/uniqueness, translation suffix checks, inferred rubric pool compilation and pre-dispatch lexical hints. No exact-substring verification against schemeText or studentAnswer. Do not reject normalized whitespace, Markdown emphasis/underline, equivalent Unicode/math, paraphrasing, or reasons referring to diagrams or handwriting. Reason is for human auditability, not a machine-verifiable quotation. Keep source and answer revision provenance separately from model explanations.

For each item: 0 <= awardedMarks <= availableMarks, both whole nonnegative integers. Require sum(items[].awardedMarks) === totalAward and 0 <= totalAward <= effectiveMaxMarks. Reject nonfinite/noninteger values, duplicate response IDs (not repeated source labels), unknown non-null child scopes, known child cap violations, arithmetic mismatch and excessive awards. Do not require sum(availableMarks) to equal or fit the effective maximum: alternatives and capped candidate points may exceed it. No host clamping, selection compiler, quotation checks, inferred semantic pool or foreign-key checklist.

**Selection caps:** The Grader applies all printed selection and alternative constraints before returning the JSON. For "Any 2 of 4 [Max 2]", four valid one-mark points may be listed with availableMarks 1 each, but only two receive awardedMarks 1. The remaining two receive awardedMarks 0 with a reason such as "Correct; cap reached." Then sum of awards and totalAward are both 2, even though sum of available marks is 4. The Grader must choose a compatible set of valid points/methods, respecting any printed ordering, child and overall caps, and assign partial or zero credit accordingly. Where compatible choices have equal value, use a consistent choice. The host verifies the numerical total and independently known child/unit caps, not semantic selection or compatibility below those caps. A response crediting all four points and reporting 2 fails the sum invariant; reporting 4 fails the effective maximum. Do not silently truncate or redistribute marks.

**Length deductions:** No separate deduction field, word-count parser or numeric deduction machinery for v1. Preserve printed limits/penalties as source prose; the Grader applies genuinely applicable instructions through net item awards and reasons, never negative awards or invented penalties. If the penalty cannot be represented faithfully by nonnegative item awards, the Grader may return needs_review for that actual grading uncertainty. Current evidence: src/app/main/grading/grading.test.ts (lines 181–216 at review) contains synthetic "Maximum 2 words; deduct 1 mark" controls, not a specific SPM paper requirement. The QA report §10.5 explicitly does not certify printed length-deduction coverage beyond synthetic validation. A read-only pdftotext scan of all 13 paper-pdfs PDFs found no word-count deduction in the six text-bearing files; seven files had no extractable text in that scan and were not visually re-audited. Perlis scheme p3 has a non-length ATOM penalty; Johor scheme p3 has a mandatory nucleus term, not a length deduction. Thus no concrete current-corpus word-count deduction requirement was identified; this is not a proof of absence across scanned images. Revisit only if a specific source-backed need is found. Supersede the synthetic parser-specific tests rather than keep legacy infrastructure for them.

A valid review response leaves the answer intact and no grade committed. Block incomplete schemes, unresolved maxima and stale answer revision/run/schema/scheme. Keep durable admission, dispatch, commit, cancellation and recovery; log bounded diagnostic codes rather than private response bodies. Ambiguous or unsupported wording alone does not trigger review or block grading.

### 6.1 GRD-DEP-001: one narrow dependency check

Keep `scheme-rules.ts` as a tiny best-effort matching helper, not a rubric compiler. Recognize only the explicit literal dependency form `Mx = 0 if My = 0` (positive integer mark labels, optional whitespace and case normalization). Enforce only when the source occurrence is unambiguous, neither label is reused across methods, and both literal labels map directly and uniquely to returned item IDs. Read the two awardedMarks values directly; when My is zero, Mx must be zero. For Johor Q2(d), reject M2 > 0 when M1 = 0 under this clean mapping.

If labels are missing, repeated, method-qualified, ambiguous, or the wording differs, skip this particular check rather than reject, force needs_review or infer a mapping. A repeated printed label is not a duplicate response ID; the model can use unique method-qualified IDs. Do not parse REJECT clauses, derive rules for the request, require the Grader to emit any rule IDs/checks, or compile method groups, selection pools, aliases or bilingual rules. Leave rejection notes, mandatory wording, bilingual phrasing and ambiguous/multi-method dependencies to the Grader prompt. No rule objects need to be persisted or added to the digest.

| M1 | M2 | Dependency verdict |
|---:|---:|---|
| 0 | 0 | Pass |
| 0 | 1 | Reject |
| 1 | 0 | Pass |
| 1 | 1 | Pass |

The host cannot prove arbitrary semantic interpretation, recognition of every possible rule or transcription completeness. A model may still misjudge scientific wording, miss a dependency or falsely credit working; even a supported dependency is not independently enforced without a clean mapping. Mock tests establish contract behavior and narrow deterministic guards, not semantic model intelligence.

### 6.2 LIVE-001: malformed JSON

Keep strict parsing of one bounded complete JSON object; reject truncation, unexpected keys, multiple objects, tool calls and malformed output. Use native structured output only where actual provider adapter supports it; validate locally regardless. Give valid zero-mark and needs_review examples. No regex recovery of guessed grades. Accepted policy: explicit Retry only. A later bounded corrective retry requires new approval and explicit cost/retry policy. Preserve three-uncertain-grade stop condition for later live evaluation.

## 7. File-level impact map

Paths relative to repository root. Refresh callers at implementation start and preserve existing working-tree changes.

| File | Change |
|---|---|
| src/shared/analysis.ts | Replace rubric types, SchemeContent, GradeEvidence and diagnostics |
| src/shared/gradable-unit.ts | Stitched Markdown and authoritative resolved marks |
| src/shared/pairing.ts | Incomplete scheme and conflict drift flags |
| src/shared/errors.ts | Typed maximum conflict, arithmetic/dependency and review failures |
| src/shared/ipc.ts | Update affected payload contracts, retain channels |
| src/app/main/analysis/page-validation.ts | Slot-specific validation; remove criterion/option parsing |
| src/app/main/analysis/page-model-caller.ts | New scheme envelope and retry feedback; remove previousCriterion |
| src/app/main/analysis/page-task.ts | Markdown transcripts; retire anchor-specific diagnostics |
| src/app/main/analysis/pairing.ts | Ordered stitching, parent totals and provenance |
| src/app/main/analysis/marks.ts | Independent printed-mark resolution |
| src/app/main/analysis/analysis-docs.ts | Durable payload and version audit |
| src/app/main/analysis/analysis-runner.ts | Adapt page consumers; preserve scheduling |
| src/app/main/analysis/session-analysis.ts | Active scheme, closure guards, Practice and repair binding |
| src/app/main/analysis/analysis-ipc.ts | Repair payload integration |
| src/app/main/analysis/manual-scheme.ts | Markdown validation, Apply/Restore and provenance |
| src/app/main/analysis/rubric-options.ts | Delete once callers removed |
| src/app/main/analysis/rubric-capacity.ts | Delete old group compilation |
| src/app/main/analysis/rubric-selection.ts | Delete selection compiler and length parser; no replacement compiler |
| src/app/main/analysis/labelled-count.ts | Retire and delete after removing legacy rubric callers |
| src/app/main/analysis/scheme-rules.ts | Tiny literal dependency check only; no request-side rules or reject parsing |
| src/app/main/grading/grader.ts | Prepare Markdown input, validate new response |
| src/app/main/grading/grade-task.ts | Review/commit logic, digest and diagnostics |
| src/app/main/voice/formatter-caller.ts | Audit shared role transport for structured output |
| src/app/main/chatgpt-plan-transport.ts | Modify only if supported output mode requires it |
| src/app/main/ipc-handlers.ts | Reuse same grade contract in Practice |
| src/shared/practice.ts | Snapshot and grade types |
| src/app/main/analysis/practice-capture.ts | Markdown, evidence, maximum and digest |
| src/app/main/practice-store.ts | Snapshot validation, material digest and grades |
| src/app/main/workspace-version.ts | Proposed fresh workspace v3 |
| src/app/main/workspace-version.test.ts | Reject incompatible profiles before writes |

### Prompts and exam schemas

Rewrite resources/agents/vision.md and resources/agents/grader.md. Audit all eight files in resources/schemas/: spm-science-en.md, spm-science-ms.md, stpm-science-en.md, stpm-science-ms.md, generic-keyword-en.md, generic-keyword-ms.md, a-level-science.md and spm-sejarah.md. Preserve subject-specific conventions, selection, bands, bilingual wording and notation; remove obsolete compiled-rubric requirements. Keep schema parser, editor and pinned snapshot infrastructure; update schema resource and editor fixtures as necessary. Handwriting/Formatter semantics remain unchanged.

### Renderer

Paths below under src/app/renderer/.

| File | Change |
|---|---|
| ui/scheme-selection.tsx | Markdown editor, preview, maximum and conflict review |
| ui/MarkingSchemeDebug.tsx | Markdown, provenance and maximum evidence |
| ui/AnswerPanel.tsx | Mark breakdown and plain-language reasons replacing keyword hit/miss |
| ui/Practice.tsx | Markdown reveal and authoritative maximum header |
| ui/mark-display.ts | Shared maximum and review display |
| ui/session-status.ts | Incomplete rubric and conflict messages |
| ui/App.tsx | Adapt projections and grading visibility |
| pdf/overlay-evidence.ts | Preserve overlays and resolved maximum |
| ui/AgentLogPanel.tsx | Replace anchor diagnostics |
| i18n.ts | English and Malay terminology |
| styles.css, ui/practice.css | Repair and feedback styling |
| ui/SchemeMarkdown.tsx | Proposed shared safe Markdown renderer |

Allow emphasis, underline, lists, tables and equations as text. Never execute arbitrary HTML, remote images or source-provided scripts. No unsafe raw HTML rendering.

### Documentation

After approval amend master-spec.md and bump its version before runtime changes, because keyword-exact grading is currently specified. Update docs/architecture.md and docs/doc-map.md. Preserve QA report as historical evidence; create a separate implementation validation record.

## 8. Manual Scheme Repair

Preserve region selection and multi-page crops, ordered source regions, run/unit/session binding, PDF hashes, cancellation, preview IDs and revision checks. Replace criterion editor with Markdown textarea, safe preview, printed maximum input and explicit conflict review.

~~~ts
type ManualSchemeReply =
  | { unitId: string; schemeText: string; schemeMaxMarks: number | null }
  | { unitId: null };
~~~

Read only requested unit from selected regions; wrong, unreadable or incomplete selection returns null unit or review as appropriate. Apply stores a new manual revision with region provenance; Restore removes the override. Cancel changes nothing. Editing invalidates the affected grade identity; regrading stays explicit. Do not mutate automatic source pages. A real source conflict cannot be waived by an accidental numeric edit: require explicit confirmation and retain both printed values. Departure cancels pending work and prevents late commits.

## 9. Practice

~~~ts
interface PracticeRubricSnapshot {
  schemeText: string;
  resolvedMarks: MaximumResolution;
  sourceDigest: string;
}
~~~

Embed in existing snapshot with question, figures, stimuli, schema, source locator and grading-block reason. Keep card independence, duplicate detection, explicit updates, reanalysis isolation, archive after deletion, restart persistence and self-review. Session and Practice use the same preparation/response validator.

PRACTICE-001: Practice.tsx currently reads detail?.unit.marks?.maximum ?? null while other paths use different fallback chains. Always produce a resolved mark projection for known allocations and use one authoritative helper. MRSM Q3(b) should display 2 marks alongside grade 2/2. Explicit unknown/conflict stays unresolved.

Update practiceDigest() and practiceContentDigest() with question, Markdown, maximum status/evidence, schema digest, stimulus and visual digest. Retain source locator independently of rubric format. Keep original grades and source session untouched by Practice attempts. Validate stored snapshots and block grading for incomplete/conflicted rubrics.

## 10. Regrading, handwriting and workspace versions

Keep grade identity (runId, unitId, answerRevision, gradingInputDigest). Bump grade digest contract version 2 to 3; include active scheme text, maximum resolution, source identity, schema/prompt hashes, diagram and answer revision evidence. No separately compiled rule inventory. Never reinterpret old grade evidence as new. Preserve saved answers after grading failure, explicit regrade and stale commit rejection. Preserve separately approved Clear grade tombstone/resume semantics; never resurrect a cleared historical grade.

Voice and handwriting remain answer-producing paths; reuse the new grader after save. Update fixtures and verify diagram linkage, persistence and revision checks. Learner-drawn visual-only grading remains separately unverified.

Current workspace marker is 2. Owner accepted fresh v3 boundary, rejecting v2 before stores write. Audit durable family versions and Practice SQLite version (currently 3); bump incompatible payload/database versions consistently. Preserve old workspace files; do not delete or overwrite. Converting lossy criteria into Markdown cannot recover missing rules. No migration or dual-format grading in this scope.

## 11. Failure-mode mapping

| ID | Proposed remedy |
|---|---|
| EXTR-001 | Independent printed child maximum resolution; preserve equation and examples |
| EXTR-002 | Verbatim rejection/mandatory wording; semantic Grader interpretation |
| EXTR-003 | Remove translation suffix field; bounded new feedback paths |
| EXTR-004 | Question fallback for absent scheme max; preserve real disagreement |
| LIVE-001 | Flat mark-item JSON without quotes, rule arrays or deduction; valid review/zero examples, supported structured output, strict parse, explicit Retry |
| LIVE-002 | No required keyword array for anchorless rubric |
| LIVE-003 | Semantic mathematics and human-readable reasons; no substring matching |
| LIVE-004 | Stitch full cross-page methods without group compilation |
| LIVE-005 | No option uniqueness compilation or bilingual option collapse |
| GRD-DEP-001 | Directly compare awarded marks for clean, unique literal dependencies; ambiguous cases remain semantic |
| PRACTICE-001 | One authoritative resolved maximum |

These are proposed remedies, not verified fixes. Removing compilation does not guarantee complete Vision transcription.

## 12. Ordered implementation

| Milestone | Work | Exit condition |
|---|---|---|
| A — Contracts and persistence | Spec decision, shared types, version boundary, fixture inventory | Coherent contracts and approved compatibility policy |
| B — Extraction and stitching | Vision prompt, page validation, continuation and maximum resolver | Source-backed fixtures preserve text and conflicts |
| C — Grader | Lean semantic prompt, response validation, cap arithmetic, narrowly matched dependencies, retire all four old utilities | Targeted validator regressions pass |
| D — Manual repair and Practice | Markdown editor/renderer, snapshots, max display, common grading | Repair, Restore, dedup and archive pass |
| E — Integration and desktop | Overlays, feedback, logs, mocks, handwriting, regrading and lifecycle | Unit tests, typecheck, build and relevant desktop acceptance pass |
| F — Offline assessment | Audit reference cases, report limitations, propose bounded live comparison | Offline report complete; obtain separate approval before live calls |

All implementation milestones are offline. They are task-local milestones, not reinstatement of the retired product phase roadmap.

## 13. Offline verification

### 13.1 Source-backed regression cases

| Case | Expected |
|---|---|
| Johor Q2(d) equivalent math | Valid mocked 2/2 accepted |
| Johor Q2(d) final number only | Correct semantic fixture receives 0/2 |
| Johor Q2(d) inconsistent M1=0, M2=1 | Production validator rejects even with claimed compliance |
| Dependency IDs missing or method-qualified, repeated source labels or unsupported phrasing | Skip narrow check; no rejection or forced review solely for ambiguity |
| Johor Q2(a–c) rejection text | All source clauses retained |
| Johor Q2(b) missing nucleus wording | Semantic fixture rejects affected mark |
| Selangor Q4(c) multi-page methods | Complete source Markdown stitched in order |
| Selangor Q4(c) mixed alternative methods | Grader prompt must avoid incompatible credit; host rejects numeric violations only |
| Any 2 of 4, four valid points | Accept availableMarks 1 each, awards 1,1,0,0 with cap reasons, total 2 |
| Any 2 of 4, four positive awards | Reject total 2 as arithmetic mismatch, total 4 as exceeding maximum |
| Normalized math, Markdown, paraphrased or visual/handwritten evidence | Accept structurally valid response without exact substring matching |
| MRSM Q3(a) missing scheme max | Resolve 4 |
| MRSM Q3(b) anchorless rubric | Valid 2/2 accepted |
| Selangor Q4(b) absent scheme maximum | Resolve 1 |
| Selangor Q4(d) disagreement | Block automatic grade |
| Johor Q2 wrong footer | Root conflict, valid leaf maxima retained |
| Pahang bilingual wording | Preserve both languages without suffix check |
| Putrajaya Q1(b) unknown answer | Valid 0 accepted |
| Blank/whitespace answer | No dispatch; preserve current admission policy |

Use the source-backed Johor dependency reproducer in tmp/schema-qa/closure/retained-validator.ts as the historical witness; port its literal/equivalent/final-only cases to the production v3 validator. Do not merely test a rewritten mock validator. Distinguish simulated correct semantic responses from verified real-model outcomes. Test all four M1/M2 combinations when uniquely mapped, and clean skip cases for missing IDs, repeated labels across methods and unsupported wording. REJECT/mandatory-term, bilingual and incompatible-method behavior is a prompt/source-fidelity and later live semantic assessment, not a deterministic reject-note parser test.

### 13.2 Guardrails

Test malformed/multiple/truncated JSON, missing or unexpected keys (including obsolete response fields), invalid numbers, negative/fractional marks under whole-mark contract, duplicate response IDs, unknown non-null child scopes, awards exceeding available marks, arithmetic mismatch, child-cap violations, excess total and needs_review. Test valid capped grades whose available mark sum exceeds the effective maximum, and reasons with normalized text or visual evidence. No rejected response commits a grade or discards the answer. Test gaps, orphan fragments, collisions, partial selection, conflicting maxima, source restore, stale edits, cancellation, interruption, duplicate commit and restart.

### 13.3 Fidelity targets

| Measure | Baseline | Target |
|---|---:|---:|
| Printed question maxima | 20/20 | 20/20 |
| Marking slots in Markdown | 24/29 | 29/29 |
| Negative/conditional clauses | 3/10 | 10/10 |
| Complete standalone alternatives | 42/60 | 60/60 |
| Substantive bilingual wording | 19/21 | 21/21 |
| Printed emphasis | 9/9 | 9/9 |
| Nucleus condition | 0/1 | 1/1 |

These are proposed targets for the audited 20-unit sample. Offline golden fixtures prove acceptance/preservation of complete transcription, not that a live model generates it. No new coverage of unavailable papers or 223 unprocessed pages is implied.

### 13.4 Test and fixture impact

Update src/app/main/analysis/ tests: page-task.test.ts, page-path.test.ts, page-path-rules.test.ts, page-model-seam.test.ts, page-plan-caller.test.ts, prompt-validator-contract.test.ts, unified-vision.test.ts, benchmark-p1.test.ts, gate-4-integration.test.ts, marks.test.ts, manual-scheme.test.ts, practice-capture.test.ts, analysis-runner.test.ts, retry-progress.test.ts, retry-reopen.test.ts, pi-migration.test.ts. Retire rubric-options.test.ts and obsolete compiler/parser assertions; replace relevant behaviors with transcription, maximum resolution, arithmetic and narrow dependency tests. Remove synthetic word-count deduction parser assertions in grading.test.ts; retain independent child-cap and total tests in the new contract.

Also update src/app/main/grading/grading.test.ts, practice-store.test.ts, workspace-version.test.ts, schema-files.test.ts, schema-service.test.ts, applicable schema-editor tests, renderer grade-review.test.tsx, practice.test.tsx, overlay.test.ts, session-status.test.ts, agent-log and voice tests.

Centralize new mock responses in src/app/main/test-support/vision-page.ts, src/app/main/test-support/voice-fixture.ts and scripts/smoke/harness.mjs. Search all remaining retired-field usages rather than leave stale fixtures.

### 13.5 Desktop acceptance

| Script | Focus |
|---|---|
| scripts/manual-scheme-repair.mjs | Multi-page read, edit, Apply, Restore, cancellation, stale grade |
| scripts/practice-offline.mjs | Independent card, duplicate/update, archive, reveal, restart |
| scripts/practice-grade-offline.mjs | Shared grader, max display, no source mutations |
| scripts/phase5-offline.mjs | Grade overlays, persistence, crash recovery, error log |
| scripts/handwriting-offline.mjs | Recognized answer through new grader |
| scripts/retry-first-offline.mjs | Page retry, feedback and neighbor context |
| scripts/paper-corpus-e2e.mjs | Update harness for later authorized verification; no live execution |
| scripts/paper-corpus-source-map.mjs | Preserve comparison metadata |
| scripts/benchmark-metrics.mjs | Replace retired criterion/anchor metrics |
| scripts/benchmark-metrics.test.mjs | Validate updated metrics |

Adapt embedded old responses in ChatGPT-connected, rasterizer, viewer, phase and smoke scripts as discovered. Distinguish obsolete fixture assertions from product defects. Run:

~~~sh
npm test
npm run typecheck
npm run build
~~~

Run relevant desktop acceptance with disposable tracked profiles, loopback-only networking and mocks. Preserve existing successful unrelated gates; broaden only when changed dependencies or findings justify it. No paid calls until separate authorization.

## 14. Model selection

QA observed asai/gpt-6.1-terra Vision and asai/minimax-m3.1-flash Grader/Formatter. Keep Terra for the first controlled comparison to isolate architecture effects. Evaluate a stronger reasoning-capable Grader against the existing route; retain fast Formatter unless normalization regresses. Compare source-backed score accuracy, malformed output rate, rejection/dependency compliance, latency and observed token usage. A single MiniMax syntax failure does not establish general unsuitability. Do not hardcode model defaults or invent current pricing; no provider/model changes authorized.

## 15. Owner decisions

| Decision | Accepted direction/default | Alternatives / tradeoff |
|---|---|---|
| Dependency enforcement | Grader semantics plus only clean literal Mx = 0 if My = 0 check | No compiled rule inventory, REJECT parser, foreign keys or separate verifier call |
| Existing workspaces | Fresh v3, preserve old files | Migrate PDFs and answers while invalidating schemes/grades; dual formats retain complexity |
| Printed maximum conflicts | Block affected unit or aggregate only | Block entire paper or require manual resolution of all conflicts |
| Mark precision | Whole marks initially | Fractional support now benefits non-SPM exams but requires exact numeric policy |
| Malformed output retry | Explicit Retry | One automatic corrective retry requires cost accounting and approval |

Owner approved the revised plan for offline implementation on 2026-12-08. Additional guardrails: amend and bump master-spec.md before runtime changes; preserve concurrent edits; use a simple unambiguous occurrence check rather than a method parser; reject empty-string scope as well as unknown non-null scope; no live provider or paid API calls. Run all required offline gates and report Milestone F before seeking separate live approval.

## 16. Release status and limitations

Current verdict remains NO-GO. This plan targets the marking/extraction blockers and Practice maximum display, not independent readiness race READY-001, grade disclosure UI-003, missing clear-grade control, viewer frame budget, or incomplete corpus coverage. Preserve separately approved concurrent work and existing uncommitted changes. Historical raw provider responses are unavailable; diagnostics are source-backed synthetic witnesses, not reconstructions of actual responses. Indirect fixture/transport work may become evident during implementation.

Implementation and bounded offline verification are recorded in the [validation report](marking-scheme-redesign-validation.md). No live calls, paid requests or model-default changes were made.
