/**
 * Pairing, per-unit drift and printed-total comparison (contract §16c, §16c-bis, §16d).
 *
 * Pure, deterministic, no I/O and no model call: everything here is derived from committed
 * pages, so it can be recomputed on any read and a replay cannot change it.
 *
 * The rules are owner decisions (`decisions.md` §29), taken before this code because the
 * earlier contract text was self-contradictory — it could call a pair `paired` and
 * `suspicious` at once, and left a partial run undefined. Every branch below cites the
 * clause it implements, because the precedence is the whole point of the decision:
 *
 * | Situation | Status | Clause |
 * |---|---|---|
 * | full coverage, equal ids, no comparable disagreement | `paired` | §29.1/§29.7 |
 * | full coverage, a comparable disagreement | `suspicious` (ids still reported) | §29.1 |
 * | full coverage, unexplained one-sided ids | `suspicious` | §29.7 |
 * | partial coverage, no proven disagreement | `unknown` | §29.2 |
 * | partial coverage, disagreement proven on covered questions | `suspicious` + partial | §29.3 |
 * | a slot has no committed pages | `unknown` | §29.2/§16c |
 * | out-of-range pages | excluded entirely | §29.5 |
 * | `maximum: null` | absence, never a mismatch | §29.4 |
 * | section tag differs | per-unit drift, pairing unchanged | §29.6 |
 */

import type { PageAnalysis, PaperSlot } from "@shared/analysis.js";
import type {
  DriftFlag,
  PairingCoverage,
  PairingEvidence,
  PairingQuestionMismatch,
  PairingResult,
  SlotEvidence,
  TotalsEvidence,
  TotalsNotComparableReason,
  TotalsVerdict,
} from "@shared/pairing.js";
import { canonicalQuestionId } from "./question-unit.js";

/**
 * Build one slot's evidence from its committed pages.
 *
 * A failed page contributes **nothing**: not an empty question, not a zero mark. That is the
 * mechanism behind owner §29.2 — if failed pages contributed "0", a failed scheme page would
 * look like a maximum of zero and manufacture a mismatch against a real allocation.
 */
export function slotEvidenceFrom(pages: readonly PageAnalysis[], slot: PaperSlot): SlotEvidence {
  const marksByQuestion = new Map<string, number | null>();
  const sectionByQuestion = new Map<string, string>();
  let printedTotal: SlotEvidence["printedTotal"] = null;

  const committed = pages
    .filter((page) => page.slot === slot && page.status === "committed")
    // Fixed order, so "the first page that printed this" cannot depend on commit order.
    .slice()
    .sort((a, b) => a.pageNumber - b.pageNumber);
  for (const page of committed) {
    for (const block of page.blocks) {
      const questionId = canonicalQuestionId(block.number);
      if (questionId.length === 0) continue;

      // The slot's own role carries the mark that belongs to the question identity:
      // an allocation on a question paper, a maximum on a scheme. A criterion is a component
      // of an answer, never the question's own value, so it is not a candidate here — summing
      // criteria into a maximum is exactly what decisions §9 forbids.
      const role = slot === "question" ? "question_allocation" : "maximum";
      const owned = block.observations.filter((observation) => observation.role === role);

      for (const observation of owned) {
        // `value: null` is absence of a readable number, not zero (owner §29.4). It is
        // recorded as `null` so the comparison can tell "not printed" from "printed as 0",
        // which a real paper can.
        const existing = marksByQuestion.get(questionId);
        if (existing === undefined) {
          marksByQuestion.set(questionId, observation.value);
        } else if (existing === null && observation.value !== null) {
          // A continuation page may carry the same mark; a readable value beats an unreadable
          // one, and the unit keeps the duplicate as evidence (see `question-unit.ts`).
          marksByQuestion.set(questionId, observation.value);
        }
        // Nothing else is stored: two different readable values for one question on one slot
        // is a page-level contradiction the extraction already fails on, so it cannot reach
        // here. Choosing silently between them would be the one thing we must not do.
      }

      if (!sectionByQuestion.has(questionId) && page.sectionTag !== "unspecified") {
        sectionByQuestion.set(questionId, page.sectionTag);
      }

      // A paper-level total is a mark observation that is not attached to a question id.
      // `printedTotal` keeps it whole with its provenance; it is never split into questions.
      for (const observation of owned) {
        if (observation.role !== "maximum" && observation.role !== "question_allocation") continue;
        if (printedTotal !== null || observation.value === null) continue;
        if (block.number.trim().length === 0) {
          printedTotal = {
            value: observation.value,
            pageKey: page.pageKey,
            sectionTag: page.sectionTag === "unspecified" ? null : page.sectionTag,
          };
        }
      }
    }
  }

  return {
    marksByQuestion,
    sectionByQuestion,
    questionIds: [...marksByQuestion.keys()].sort(),
    committedPageKeys: committed.map((page) => page.pageKey).sort(),
    printedTotal,
  };
}

/** Everything the pairing decision needs, derived from committed pages. */
export function pairingEvidenceFrom(input: {
  readonly pages: readonly PageAnalysis[];
  readonly selectedPageKeys: { readonly question: readonly string[]; readonly scheme: readonly string[] };
}): PairingEvidence {
  // **Out-of-range pages are excluded entirely** (owner §29.5). Filtering here rather than at
  // the comparison is deliberate: a committed page outside the selection is not evidence the
  // user asked about, and letting it reach `slotEvidenceFrom` would let it create an ID
  // difference, a mark mismatch or a coverage gap in a result the user cannot act on.
  // My own truth-table test caught this: the first version passed every committed page through
  // and reported an out-of-selection disagreement as if it were in scope.
  const inScope = input.pages.filter((page) => {
    const selected = page.slot === "question" ? input.selectedPageKeys.question : input.selectedPageKeys.scheme;
    return selected.includes(page.pageKey);
  });

  return {
    question: slotEvidenceFrom(inScope, "question"),
    scheme: slotEvidenceFrom(inScope, "scheme"),
    selectedPageKeys: {
      question: [...input.selectedPageKeys.question].sort(),
      scheme: [...input.selectedPageKeys.scheme].sort(),
    },
  };
}

/**
 * Decide the pair's status, implementing owner §29's precedence exactly.
 *
 * The order of the branches is the decision, so it is written out rather than folded into a
 * boolean expression: a reader must be able to check it against §29 line by line.
 */
export function evaluatePairing(evidence: PairingEvidence): PairingResult {
  const { question, scheme } = evidence;

  const missingPageKeys = missingPages(evidence);
  const coverage = coverageOf(evidence);

  const qIds = new Set(question.questionIds);
  const sIds = new Set(scheme.questionIds);

  const sharedQuestionIds = question.questionIds.filter((id) => sIds.has(id));
  const questionOnlyIds = question.questionIds.filter((id) => !sIds.has(id));
  const schemeOnlyIds = scheme.questionIds.filter((id) => !qIds.has(id));

  // §29.1/§29.4: a mismatch needs BOTH values present. `null` is absence, never a disagreement.
  const mismatches: PairingQuestionMismatch[] = [];
  for (const questionId of sharedQuestionIds) {
    const questionAllocation = question.marksByQuestion.get(questionId) ?? null;
    const schemeMaximum = scheme.marksByQuestion.get(questionId) ?? null;
    if (questionAllocation === null || schemeMaximum === null) continue;
    if (questionAllocation !== schemeMaximum) {
      mismatches.push({ questionId, questionAllocation, schemeMaximum });
    }
  }

  // §29.2: a slot with no committed pages is `unknown`, before anything else is considered.
  // There is nothing to compare, and a disagreement cannot have been "proven" from nothing.
  if (question.questionIds.length === 0 || scheme.questionIds.length === 0) {
    return {
      status: "unknown",
      reasons: [],
      coverage,
      sharedQuestionIds,
      questionOnlyIds,
      schemeOnlyIds,
      mismatches,
      missingPageKeys,
    };
  }

  const reasons: PairingResult["reasons"][number][] = [];
  if (mismatches.length > 0) reasons.push("mark_mismatch");
  // §29.7: `suspicious` requires "unexplained one-sided IDs **after coverage**". A question that
  // appears only in the question slot may simply sit on the scheme page that failed, so a
  // one-sided ID is only evidence when both slots' evidence is complete. Reporting it on a
  // partial run would be exactly the inference §29.2 forbids — and it was: this test failed on
  // the first version, which raised `id_mismatch` from a failed scheme page.
  if (coverage === "complete" && (questionOnlyIds.length > 0 || schemeOnlyIds.length > 0)) {
    reasons.push("id_mismatch");
  }

  // §29.3: partial coverage with a PROVEN disagreement reports suspicious plus a flag.
  // §29.2: partial coverage with nothing proven is `unknown` — never an inference.
  if (coverage !== "complete") {
    if (reasons.length > 0) {
      // §29.3: the proven part is real evidence, so it is reported; the coverage flag keeps
      // the status from claiming more than was examined.
      return {
        status: "suspicious",
        reasons: [...reasons, "partial_coverage"],
        coverage,
        sharedQuestionIds,
        questionOnlyIds,
        schemeOnlyIds,
        mismatches,
        missingPageKeys,
      };
    }
    return {
      status: "unknown",
      reasons: [],
      coverage,
      sharedQuestionIds,
      questionOnlyIds,
      schemeOnlyIds,
      mismatches,
      missingPageKeys,
    };
  }

  // §29.1: `paired` requires equal ids AND no comparable disagreement. Both directions of the
  // id comparison count, so a one-sided question cannot pass as paired.
  if (reasons.length > 0) {
    return {
      status: "suspicious",
      reasons,
      coverage,
      sharedQuestionIds,
      questionOnlyIds,
      schemeOnlyIds,
      mismatches,
      missingPageKeys,
    };
  }

  return {
    status: "paired",
    reasons: [],
    coverage,
    sharedQuestionIds,
    questionOnlyIds,
    schemeOnlyIds,
    mismatches,
    missingPageKeys,
  };
}

/**
 * How much of the selected evidence actually committed.
 *
 * `none` has one precise meaning and it is the one the contract already uses: **the analysed
 * evidence for this pair is empty** — either a slot committed nothing, or every selected page
 * is missing. It is not "a lot is missing"; that is `partial`.
 *
 * A slot committing zero pages is `none` even when the other slot committed everything, because
 * the pair has nothing to compare against and the contract defines that case as `unknown`
 * (§16c). Calling it `partial` would suggest some comparison had been possible.
 */
function coverageOf(evidence: PairingEvidence): PairingCoverage {
  const selected =
    evidence.selectedPageKeys.question.length + evidence.selectedPageKeys.scheme.length;
  if (selected === 0) return "none";
  // A slot with no committed page leaves nothing to pair, whatever the other slot has.
  if (evidence.question.committedPageKeys.length === 0) return "none";
  if (evidence.scheme.committedPageKeys.length === 0) return "none";
  const missing = missingPages(evidence).length;
  if (missing === 0) return "complete";
  return missing >= selected ? "none" : "partial";
}

/**
 * Selected pages with no committed record, as page keys.
 *
 * A selected page whose record is `failed` is missing evidence just as much as one that never
 * settled: neither carries marks or question ids (owner §29.2). Coverage is measured against
 * the SELECTED pages only (§29.5), so a page outside the selection can never appear here — it
 * was never in scope, so it cannot make a run look partial.
 */
function missingPages(evidence: PairingEvidence): string[] {
  const missing: string[] = [];
  for (const key of evidence.selectedPageKeys.question) {
    if (!evidence.question.committedPageKeys.includes(key)) missing.push(key);
  }
  for (const key of evidence.selectedPageKeys.scheme) {
    if (!evidence.scheme.committedPageKeys.includes(key)) missing.push(key);
  }
  return missing.sort();
}

/**
 * Per-unit drift for one stitched question (contract §16d).
 *
 * Drift asks "did the two analyses disagree about **this** question?"; it is per unit and never
 * per fragment, and it never changes pairing status by itself (owner §29.6).
 */
export function driftForUnit(input: {
  readonly questionId: string;
  readonly question: SlotEvidence;
  readonly scheme: SlotEvidence;
}): readonly DriftFlag[] {
  const { questionId, question, scheme } = input;
  const flags: DriftFlag[] = [];

  const inQuestion = question.marksByQuestion.get(questionId);
  const inScheme = scheme.marksByQuestion.get(questionId);

  // `scheme_only`: the scheme has criteria for a question the question paper never printed an
  // allocation for. Distinguished from a failed page by the caller: this slot's evidence is
  // committed, so the question genuinely is absent from that slot's covered range.
  if (inQuestion === undefined && inScheme !== undefined) {
    flags.push({
      kind: "scheme_only",
      detail: `scheme prints question ${questionId}; the question paper's covered pages do not`,
    });
  }
  if (inScheme === undefined && inQuestion !== undefined) {
    flags.push({
      kind: "question_only",
      detail: `question paper prints question ${questionId}; the scheme's covered pages do not`,
    });
  }

  // §29.4: BOTH values must be present. `null` is absence of a printed maximum, not a
  // disagreement — Sejarah 1(b) prints 15 criteria and no cap, and that is correct behaviour.
  if (inQuestion !== undefined && inScheme !== undefined && inQuestion !== null && inScheme !== null && inQuestion !== inScheme) {
    flags.push({
      kind: "mark_mismatch",
      detail: `question ${questionId}: question paper ${inQuestion}, scheme ${inScheme}`,
    });
  }

  // §29.6: section-tag disagreement is per-unit drift only and never moves the pairing status.
  const qSection = question.sectionByQuestion.get(questionId);
  const sSection = scheme.sectionByQuestion.get(questionId);
  if (qSection !== undefined && sSection !== undefined && qSection !== sSection) {
    flags.push({
      kind: "section_mismatch",
      detail: `question ${questionId}: question paper tagged ${qSection}, scheme tagged ${sSection}`,
    });
  }

  return flags;
}

/**
 * Compare a detected total with the total the paper prints (contract §16c-bis).
 *
 * Everything that cannot be compared like-for-like is `not_comparable` with a reason, because
 * owner §29.4 forbids both directions of overclaiming: calling a narrowed range a "mismatch"
 * accuses the user's scope choice, and calling it "verified" asserts a check never performed.
 *
 * The caller supplies `coveredQuestionCount` and `printedQuestionCount` so this function can
 * see a scope difference without knowing anything about the paper (spec §22 rules 3–4).
 */
export function compareTotals(input: {
  readonly detected: number | null;
  readonly printed: SlotEvidence["printedTotal"];
  readonly printedSlot: PaperSlot | null;
  readonly coverage: PairingCoverage;
  /** True when the paper makes any question optional, so the covered set need not be the printed set. */
  readonly hasChoiceRules: boolean;
  /** Questions with a committed record in both slots. */
  readonly coveredQuestionCount: number;
  /** The number of questions the analysed scope was meant to cover. */
  readonly selectedQuestionCount: number;
}): TotalsVerdict {
  const evidence: TotalsEvidence = {
    detected: input.detected,
    printed: input.printed?.value ?? null,
    printedPageKey: input.printed?.pageKey ?? null,
    printedSlot: input.printed ? input.printedSlot : null,
  };

  const skip = (reason: TotalsNotComparableReason): TotalsVerdict => ({
    kind: "not_comparable",
    reason,
    evidence,
  });

  if (input.printed === null) return skip("no_printed_total");
  if (input.detected === null) return skip("no_detected_total");
  // An unstated printed scope cannot be assumed to equal the analysed one.
  if (input.printed.sectionTag === null) return skip("printed_scope_unknown");
  if (input.coverage !== "complete") return skip("partial_coverage");
  // An optional-question paper means the covered set need not equal the printed scope.
  if (input.hasChoiceRules) return skip("choice_rules");
  // A narrowed selection covering fewer questions than the scope is not the same scope.
  if (input.coveredQuestionCount < input.selectedQuestionCount) return skip("partial_coverage");

  if (input.detected === input.printed.value) {
    return { kind: "verified", evidence, detected: input.detected, printed: input.printed.value };
  }
  return { kind: "mismatch", evidence, detected: input.detected, printed: input.printed.value };
}

/**
 * A short, safe note explaining a `suspicious` pair (contract §16c).
 *
 * Names question ids and what kind of disagreement it is — never a model's output, never a
 * score, never a file path. Used for the session summary's `pairingNote`, which is why it must
 * stay readable in one line and free of anything that could carry page content.
 */
export function pairingNoteFor(pairing: PairingResult): string | null {
  if (pairing.status !== "suspicious") return null;
  const parts: string[] = [];
  if (pairing.mismatches.length > 0) {
    const named = pairing.mismatches
      .map((m) => `${m.questionId} (${m.questionAllocation} vs ${m.schemeMaximum})`)
      .join(", ");
    parts.push(`marks disagree for ${named}`);
  }
  if (pairing.questionOnlyIds.length > 0) {
    parts.push(`only in the question paper: ${pairing.questionOnlyIds.join(", ")}`);
  }
  if (pairing.schemeOnlyIds.length > 0) {
    parts.push(`only in the scheme: ${pairing.schemeOnlyIds.join(", ")}`);
  }
  if (pairing.coverage !== "complete") {
    parts.push(
      `coverage incomplete (${pairing.missingPageKeys.length} selected page(s) missing)`,
    );
  }
  return parts.length > 0 ? parts.join("; ") : null;
}
