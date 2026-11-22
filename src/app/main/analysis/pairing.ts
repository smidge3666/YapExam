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
  QuestionMarkScope,
  SlotEvidence,
  TotalsEvidence,
  TotalsNotComparableReason,
  TotalsVerdict,
} from "@shared/pairing.js";
import { canonicalQuestionId, normaliseRoman, unresolvedUnitId } from "./question-unit.js";

/**
 * Build one slot's evidence from its committed pages.
 *
 * A failed page contributes **nothing**: not an empty question, not a zero mark. That is the
 * mechanism behind owner §29.2 — if failed pages contributed "0", a failed scheme page would
 * look like a maximum of zero and manufacture a mismatch against a real allocation.
 */
export function slotEvidenceFrom(pages: readonly PageAnalysis[], slot: PaperSlot, allowChildSum = false): SlotEvidence {
  const marksByQuestion = new Map<string, number | null>();
  const sectionByQuestion = new Map<string, string>();
  /**
   * Every question id this slot PRINTS, whether or not a mark was read for it.
   *
   * **Round 1 finding R2:** presence was derived from `marksByQuestion`, which only gains an
   * entry when a `question_allocation`/`maximum` observation is read. A scheme entry that prints
   * criteria but no explicit maximum therefore did not exist at all, so the pair reported
   * `unknown` with `question_only` drift for a question both papers plainly print. Identity and
   * marks are separate facts: a block's printed number says the question is there; the absence of
   * a printed maximum says only that no maximum was printed (owner §29.4), never that the entry
   * is missing.
   */
  const printedQuestionIds = new Set<string>();
  const markScope = new Map<string, QuestionMarkScope>();
  /**
   * Per-parent accumulation of its roman children's printed values.
   *
   * Round 1 finding R3: `1(c)(i) = 1` and `1(c)(ii) = 1` are two distinct one-mark children of
   * `1(c)`, so the parent is worth 2. Keeping only the first value made the parent look worth 1
   * and reported a false mismatch against the scheme's 2. Children are accumulated by their
   * **printed identity** (so a repeated child is not counted twice) and only ever summed when no
   * child is missing an unreadable number.
   */
  const childMarks = new Map<string, Map<string, number | null>>();
  const printedTotals: SlotEvidence["printedTotals"][number][] = [];
  const unresolvedUnitIds: string[] = [];
  const conflicts = new Set<string>();

  const committed = pages
    .filter((page) => page.slot === slot && page.status === "committed")
    // Fixed order, so "the first page that printed this" cannot depend on commit order.
    .slice()
    .sort((a, b) => a.pageNumber - b.pageNumber);
  for (const page of committed) {
    for (const [index, block] of page.blocks.entries()) {
      const questionId = canonicalQuestionId(block.number);
      if (!questionId) {
        if (block.number.trim()) unresolvedUnitIds.push(unresolvedUnitId(page.pageKey, index));
        else for (const mark of block.observations) {
          if (mark.value !== null && (mark.role === "maximum" || (slot === "question" && mark.role === "question_allocation"))) {
            printedTotals.push({ slot, value: mark.value, pageKey: page.pageKey, observationId: mark.observationId,
              label: mark.label, sectionTag: page.sectionTag === "unspecified" ? null : page.sectionTag });
          }
        }
        continue;
      }
      printedQuestionIds.add(questionId);

      // The slot's own role carries the mark that belongs to the question identity:
      // an allocation on a question paper, a maximum on a scheme. A criterion is a component
      // of an answer, never the question's own value, so it is not a candidate here — summing
      // criteria into a maximum is exactly what decisions §9 forbids.
      const role = slot === "question" ? "question_allocation" : "maximum";
      const owned = block.observations.filter((observation) => observation.role === role);

      /**
       * A mark printed on the question's OWN block sets its value directly.
       *
       * A mark printed on a roman child (`1(c)(i)`) belongs to the child, not to the parent yet:
       * it is accumulated under the parent so the parent's value can be their sum. Deciding this
       * from the block's own printed number is what keeps like compared with like.
       */
      const printed = block.number.replace(/\s+/gu, "");
      const isOwnBlock = printed === questionId;
      const children = childMarks.get(questionId) ?? new Map<string, number | null>();
      childMarks.set(questionId, children);
      const childId = questionId + printed.slice(questionId.length).toLowerCase();
      if (!isOwnBlock && !children.has(childId)) children.set(childId, null);
      if (isOwnBlock) for (const label of block.children) {
        const child = normaliseRoman(label);
        if (child && !children.has(questionId + child)) children.set(questionId + child, null);
      }
      for (const observation of owned) {
        if (!isOwnBlock) {
          const previousChild = children.get(childId);
          if (previousChild != null && observation.value != null && previousChild !== observation.value) conflicts.add(questionId);
          // A readable value beats an unreadable one for the same child; never sum `null`.
          if (previousChild === undefined || (previousChild === null && observation.value !== null)) {
            children.set(childId, observation.value);
          }
          childMarks.set(questionId, children);
          continue;
        }

        const existing = marksByQuestion.get(questionId);
        if (existing != null && observation.value != null && existing !== observation.value) conflicts.add(questionId);
        if (existing === undefined) {
          marksByQuestion.set(questionId, observation.value);
          markScope.set(questionId, observation.value === null ? "unreadable" : "own");
        } else if (existing === null && observation.value !== null) {
          // A continuation page may carry the same mark; a readable value beats an unreadable
          // one, and the unit keeps the duplicate as evidence (see `question-unit.ts`).
          marksByQuestion.set(questionId, observation.value);
          markScope.set(questionId, "own");
        }
        // Nothing else is stored: two different readable values for one question on one slot
        // is a page-level contradiction the extraction already fails on, so it cannot reach
        // here. Choosing silently between them would be the one thing we must not do.
      }

      if (!sectionByQuestion.has(questionId) && page.sectionTag !== "unspecified") {
        sectionByQuestion.set(questionId, page.sectionTag);
      }
    }
  }

  /**
   * A parent whose marks all live on its children takes their sum — but only when that sum is
   * *complete*.
   *
   * Round 1 finding R3's rule: "where the parent allocation is the sum of explicitly distinct and
   * fully covered printed child allocations, count each once; if that scope is ambiguous or
   * incomplete, do not assert a parent mismatch." A child whose number was printed but unreadable
   * makes the sum a lower bound, so the parent is marked `children_partial` and can never produce
   * a `mark_mismatch`. Scheme criteria are never summed into a maximum: only the slot's own role
   * reaches this map, so a criterion cannot become a total (decisions §9).
   */
  for (const [questionId, children] of childMarks) {
    if (marksByQuestion.has(questionId)) continue;
    const values = [...children.values()];
    if (values.length === 0) continue;
    if (slot !== "question" || !allowChildSum || unresolvedUnitIds.length || values.some((value) => value === null)) {
      marksByQuestion.set(questionId, null);
      markScope.set(questionId, "unreadable");
      continue;
    }
    const sum = values.reduce<number>((total, value) => total + (value ?? 0), 0);
    marksByQuestion.set(questionId, sum);
    markScope.set(questionId, "children_complete");
  }

  return {
    marksByQuestion,
    sectionByQuestion,
    questionIds: [...printedQuestionIds].sort(),
    markScope,
    committedPageKeys: committed.map((page) => page.pageKey).sort(),
    printedTotals, unresolvedUnitIds, conflicts,
  };
}

/** Everything the pairing decision needs, derived from committed pages. */
export function pairingEvidenceFrom(input: {
  readonly pages: readonly PageAnalysis[];
  readonly selectedPageKeys: { readonly question: readonly string[]; readonly scheme: readonly string[] };
  readonly questionRangeIsAll?: boolean;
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
    question: slotEvidenceFrom(inScope, "question", input.questionRangeIsAll === true &&
      input.selectedPageKeys.question.every((key) => inScope.some((page) => page.pageKey === key && page.status === "committed"))),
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
  const unresolvedUnitIds = [...question.unresolvedUnitIds, ...scheme.unresolvedUnitIds];
  const identityComplete = coverage === "complete" && unresolvedUnitIds.length === 0;
  const sharedQuestionIds = question.questionIds.filter((id) => scheme.questionIds.includes(id));
  const questionOnlyIds = identityComplete ? question.questionIds.filter((id) => !scheme.questionIds.includes(id)) : [];
  const schemeOnlyIds = identityComplete ? scheme.questionIds.filter((id) => !question.questionIds.includes(id)) : [];
  const mismatches: PairingQuestionMismatch[] = sharedQuestionIds.flatMap((questionId) => {
    const questionAllocation = question.marksByQuestion.get(questionId);
    const schemeMaximum = scheme.marksByQuestion.get(questionId);
    return questionAllocation == null || schemeMaximum == null || questionAllocation === schemeMaximum ||
      !isComparable(question, questionId) || !isComparable(scheme, questionId)
      ? [] : [{ questionId, questionAllocation, schemeMaximum }];
  });
  const reasons: PairingResult["reasons"][number][] = [];
  if (mismatches.length) reasons.push("mark_mismatch");
  if (questionOnlyIds.length || schemeOnlyIds.length) reasons.push("id_mismatch");
  if (reasons.length && coverage === "partial") reasons.push("partial_coverage");
  return {
    status: reasons.length ? "suspicious" : identityComplete && sharedQuestionIds.length &&
      !question.conflicts.size && !scheme.conflicts.size ? "paired" : "unknown",
    reasons, coverage, sharedQuestionIds, questionOnlyIds, schemeOnlyIds, mismatches, missingPageKeys, unresolvedUnitIds,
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
  readonly coverage?: PairingCoverage;
}): readonly DriftFlag[] {
  const { questionId, question, scheme } = input;
  const flags: DriftFlag[] = [];

  /**
   * Presence is asked of the IDENTITY map, not the mark map (round 1 finding R2).
   *
   * `marksByQuestion.get(id) === undefined` conflates "this slot does not print the question" with
   * "it prints the question but no readable value", which is exactly what made a scheme entry with
   * criteria and no explicit maximum look absent and raised a false `question_only`.
   */
  const questionPrintsIt = question.questionIds.includes(questionId);
  const schemePrintsIt = scheme.questionIds.includes(questionId);
  const inQuestion = question.marksByQuestion.get(questionId);
  const inScheme = scheme.marksByQuestion.get(questionId);

  // `scheme_only`: the scheme has criteria for a question the question paper never printed an
  // allocation for. Distinguished from a failed page by the caller: this slot's evidence is
  // committed, so the question genuinely is absent from that slot's covered range.
  //
  // Round 1 finding R2: a question whose counterpart has no readable value is NOT an absence.
  // The identity maps now record presence independently of marks, so `undefined` here means the
  // question id truly is absent from that slot's covered pages — never merely "no maximum was
  // printed for it".
  const canAssertAbsence = (input.coverage ?? "complete") === "complete" && !question.unresolvedUnitIds.length && !scheme.unresolvedUnitIds.length;
  if (canAssertAbsence && !questionPrintsIt && schemePrintsIt) {
    flags.push({
      kind: "scheme_only",
      detail: `scheme prints question ${questionId}; the question paper's covered pages do not`,
    });
  }
  if (canAssertAbsence && !schemePrintsIt && questionPrintsIt) {
    flags.push({
      kind: "question_only",
      detail: `question paper prints question ${questionId}; the scheme's covered pages do not`,
    });
  }

  // §29.4: BOTH values must be present. `null` is absence of a printed maximum, not a
  // disagreement — Sejarah 1(b) prints 15 criteria and no cap, and that is correct behaviour.
  if (
    inQuestion !== undefined &&
    inScheme !== undefined &&
    inQuestion !== null &&
    inScheme !== null &&
    inQuestion !== inScheme &&
    // Same rule as pairing: an incomparable value never produces a mismatch flag (R3).
    isComparable(question, questionId) &&
    isComparable(scheme, questionId)
  ) {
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

  if (question.conflicts.has(questionId) || scheme.conflicts.has(questionId)) flags.push({ kind: "mark_scope_conflict", detail: "Different values were printed for the same mark scope." });
  return flags;
}

/**
 * Sum the per-question values a slot establishes, for comparison with its printed total.
 *
 * Only comparably established questions contribute (round 1 finding R3's rule reused here): a
 * value summed from partially covered children, or an unreadable cell, is a lower bound and
 * including it would make a detected total that cannot legitimately be compared. A slot with
 * nothing comparable has no detected total at all, which is its own `not_comparable` reason.
 */
export function detectedTotalFrom(evidence: SlotEvidence): number | null {
  let total = 0;
  let counted = 0;
  for (const questionId of evidence.questionIds) {
    if (!isComparable(evidence, questionId)) return null;
    const value = evidence.marksByQuestion.get(questionId);
    if (value === null || value === undefined) return null;
    total += value;
    counted += 1;
  }
  return counted === 0 || evidence.unresolvedUnitIds.length || !Number.isSafeInteger(total) ? null : total;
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
  readonly printed: SlotEvidence["printedTotals"][number] | null;
  readonly printedSlot: PaperSlot | null;
  readonly coverage: PairingCoverage;
  readonly choiceRules: "unknown" | "optional" | "compulsory";
  readonly detectedQuestionIds: readonly string[];
  readonly printedQuestionIds: readonly string[] | null;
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
  if (input.coverage !== "complete") return skip("partial_coverage");
  if (input.choiceRules === "unknown") return skip("choice_rules_unknown");
  if (input.choiceRules === "optional") return skip("choice_rules");
  if (input.printedQuestionIds === null) return skip("printed_scope_unknown");
  const printedIds = new Set(input.printedQuestionIds);
  const detectedIds = new Set(input.detectedQuestionIds);
  if (!printedIds.size || printedIds.size !== detectedIds.size || [...printedIds].some((id) => !detectedIds.has(id))) return skip("scope_mismatch");
  if (input.detected === null) return skip("no_detected_total");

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

/**
 * Is this question's value established well enough to compare?
 *
 * `own` and a fully covered child sum are measured facts; a partial child sum and an unreadable
 * cell are not (round 1 finding R3, owner §29.4). A question with no recorded scope has no value
 * to compare in the first place, so it is not comparable rather than assumed sound.
 */
function isComparable(evidence: SlotEvidence, questionId: string): boolean {
  const scope = evidence.markScope.get(questionId);
  return !evidence.conflicts.has(questionId) && (scope === "own" || scope === "children_complete");
}
