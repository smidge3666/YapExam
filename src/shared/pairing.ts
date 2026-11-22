/**
 * Pairing, drift and printed-total comparison vocabulary (contract §16c, §16c-bis, §16d).
 *
 * Types only, no runtime imports: this file is bundled into the renderer, so a runtime
 * import from `node:*` or a package would ship to the sandbox.
 *
 * Owner decisions of record: `decisions.md` §29, taken **before** this code as rule 19
 * requires. Those six answers resolved a genuine contradiction in the earlier §16c, which
 * could report a pair as `paired` and `suspicious` at the same time and had no defined
 * outcome for a partial run. Nothing here decides precedence; `pairing.ts` (main) does,
 * and it must implement §29 exactly.
 *
 * No rule content: nothing here names a section heading, a mark policy, an exam board or a
 * paper. A choice instruction is whatever the paper printed, never a word this file knows
 * (spec §22 rules 3–4).
 */

import type { PaperSlot } from "./analysis.js";

/**
 * The overall verdict for one question/scheme pair (contract §16c).
 *
 * This is deliberately only three values, matching the Phase 2 `PdfPairingStatus` the
 * session summary already carries, so the manifest value can be mirrored without a
 * translation table that could drift.
 */
export type PairingStatus = "paired" | "suspicious" | "unknown";

/**
 * Why a pair is `suspicious` (contract §16c).
 *
 * More than one can hold at once — a paper can be the right pair *and* disagree about two
 * questions — so this is a list, not a single reason.
 */
export type PairingReason =
  /** A question both slots printed, with both marks readable, and the values disagree. */
  | "mark_mismatch"
  /** Question ids present in one slot and not the other, after coverage is accounted for. */
  | "id_mismatch"
  /** A disagreement was proven, but not every selected page committed (owner §29.3). */
  | "partial_coverage";

/**
 * How complete the evidence behind a verdict is.
 *
 * **Coverage is a separate axis from the verdict on purpose.** Owner §29.2 and §29.3 make the
 * same evidence support two different statuses depending on whether a disagreement was
 * independently proven, so the coverage fact has to travel with the status rather than be
 * folded into it — otherwise a `suspicious` pairing on one committed page would be
 * indistinguishable from a `suspicious` pairing over the whole paper.
 */
export type PairingCoverage = "complete" | "partial" | "none";

/**
 * One question where the two slots disagree, with both values preserved (decisions §9).
 *
 * Nothing is averaged, reconciled, chosen between or overwritten. `null` means the value was
 * not printed or could not be read — which is **absence**, never zero and never a
 * disagreement by itself (owner §29.4).
 */
export interface PairingQuestionMismatch {
  /** The question id exactly as both slots print it. */
  readonly questionId: string;
  /** The question paper's printed allocation for this question, when it printed one. */
  readonly questionAllocation: number | null;
  /** The scheme's printed maximum for this question, when it printed one. */
  readonly schemeMaximum: number | null;
}

/**
 * The full pairing result (contract §16c).
 *
 * A derived value: recomputed from committed pages on every evaluation and never
 * incremented, so replaying or reordering the same input cannot change it (owner §29.7).
 */
export interface PairingResult {
  readonly status: PairingStatus;
  /** Empty for `paired` and `unknown`; never empty for `suspicious`. */
  readonly reasons: readonly PairingReason[];
  readonly coverage: PairingCoverage;
  /** Question ids in both slots, ascending. Reported even when the pair is `suspicious`. */
  readonly sharedQuestionIds: readonly string[];
  /** Question ids only the question paper printed, after coverage is accounted for. */
  readonly questionOnlyIds: readonly string[];
  /** Question ids only the scheme printed, after coverage is accounted for. */
  readonly schemeOnlyIds: readonly string[];
  /** Every comparable disagreement, both values intact. Drives the per-box evidence. */
  readonly mismatches: readonly PairingQuestionMismatch[];
  /**
   * Selected pages that did not commit, as `q:07`/`s:03`.
   *
   * Named rather than counted so the warning can say *which* evidence is missing, and so a
   * reader can tell "one scheme page failed" from "the whole slot failed".
   */
  readonly missingPageKeys: readonly string[];
  readonly unresolvedUnitIds: readonly string[];
}

/**
 * Which question ids live where, and which pages carried them (contract §16c).
 *
 * Built from committed pages only, so a page that failed contributes nothing — not an empty
 * question, not a zero mark. `printedTotal` is the paper-level total the page printed, when a
 * page printed one; it is evidence for §16c-bis and never a substitute for per-question marks.
 */
export interface PairingEvidence {
  readonly question: SlotEvidence;
  readonly scheme: SlotEvidence;
  /** Pages the owner selected for this slot, whether or not they committed. */
  readonly selectedPageKeys: { readonly question: readonly string[]; readonly scheme: readonly string[] };
}

/** One slot's committed evidence. */
export interface SlotEvidence {
  /** Question id → the printed allocation (question) or maximum (scheme), `null` if absent. */
  readonly marksByQuestion: ReadonlyMap<string, number | null>;
  /** Question id → the section tag the page was committed with (contract §16d). */
  readonly sectionByQuestion: ReadonlyMap<string, string>;
  /** Question ids in this slot, ascending. Derived from `marksByQuestion`'s keys. */
  readonly questionIds: readonly string[];
  /**
   * How each question's value was obtained, which decides whether it can be COMPARED.
   *
   * Round 1 finding R3: a cross-page question whose marks live on its roman children
   * (`1(c)(i) = 1`, `1(c)(ii) = 1`) has a parent value of 2, and the old code kept only the
   * first child's 1 — manufacturing a mismatch against the scheme's 2. Summing the children is
   * only legitimate when every printed child is covered; otherwise the sum is a lower bound
   * and asserting a mismatch would invent one. So the provenance of the value travels with it:
   *
   * | Value | Comparable? |
   * |---|---|
   * | `"own"` — the parent block itself printed the mark | yes |
   * | `"children_complete"` — summed from children, all covered | yes |
   * | `"children_partial"` — summed from children, some may be uncovered | **no** |
   * | `"unreadable"` — printed but its number could not be read | **no** (absence, §29.4) |
   */
  readonly markScope: ReadonlyMap<string, QuestionMarkScope>;
  /**
   * Pages of this slot that actually committed, as `q:07`/`s:03`.
   *
   * Kept because coverage is about **pages**, not questions: a committed page that printed no
   * question still covers its page (owner §29.2). Deriving coverage from question ids would
   * report a page of pure directions as missing evidence and turn a complete run `unknown`.
   */
  readonly committedPageKeys: readonly string[];
  /**
   * A paper-level printed total, when one page printed it.
   *
   * Kept as a whole-paper figure with its own provenance; it is **never** decomposed into
   * per-question marks and never inferred from them.
   */
  readonly printedTotals: readonly PairingPrintedTotal[];
  readonly conflicts: ReadonlySet<string>;
  readonly unresolvedUnitIds: readonly string[];
}

/**
 * Where a question's mark value came from, which decides whether a disagreement may be asserted.
 *
 * A value that is not comparably established must never produce a `mark_mismatch`: reporting one
 * would accuse the paper of disagreeing when the truth is that this gate could not measure it.
 */
export type QuestionMarkScope =
  /** The question's own block printed the mark. Authoritative. */
  | "own"
  /** Summed from its printed roman children, all of which were found. Comparable. */
  | "children_complete"
  /** Summed from children, but coverage could not be proven. NOT comparable. */
  | "children_partial"
  /** Printed, but its number could not be read (decisions §3, owner §29.4). NOT comparable. */
  | "unreadable";

/** A total a paper prints for the paper (or a section) as a whole. */
export interface PairingPrintedTotal {
  readonly value: number;
  readonly slot: PaperSlot;
  readonly label: string;
  readonly observationId: string;
  /** The slot page that printed it, e.g. `s:29`. */
  readonly pageKey: string;
  /**
   * The scope the total claims, as the page's section tag recorded it.
   *
   * `null` means the page did not say, which is **not comparable** rather than "the whole
   * paper" (owner §29.4): an unstated scope cannot be assumed to be the one that was analysed.
   */
  readonly sectionTag: string | null;
}

/**
 * The outcome of comparing a detected total with a printed one (contract §16c-bis).
 *
 * `not_comparable` is a first-class result, not a failure: a narrowed range or an
 * optional-question paper cannot be compared with a whole-paper total, and calling that
 * either "mismatch" or "verified" would assert something that was never checked.
 */
export type TotalsVerdict =
  | {
      readonly kind: "not_comparable";
      /** Why, in a form the UI can localise without parsing English. */
      readonly reason: TotalsNotComparableReason;
      /** Both sides preserved even when the comparison is skipped (decisions §9). */
      readonly evidence: TotalsEvidence;
    }
  | {
      readonly kind: "verified" | "mismatch";
      readonly evidence: TotalsEvidence;
      readonly detected: number;
      readonly printed: number;
    };

/** Why a total comparison was skipped. */
export type TotalsNotComparableReason =
  /** No page printed a paper-level total to compare against. */
  | "no_printed_total"
  /** The printed total's scope is unknown, so it cannot be matched to the analysed scope. */
  | "printed_scope_unknown"
  /** Only part of the printed scope is covered by committed pages. */
  | "partial_coverage"
  /** The paper makes questions optional, so the covered set need not equal the printed scope. */
  | "choice_rules"
  | "choice_rules_unknown"
  | "scope_mismatch"
  /** The slot produced no detected total at all. */
  | "no_detected_total";

/** Both sides of a total comparison, so a skipped comparison still shows its inputs. */
export interface TotalsEvidence {
  readonly detected: number | null;
  readonly printed: number | null;
  readonly printedPageKey: string | null;
  /** The slot that printed the total; `null` when nothing printed one. */
  readonly printedSlot: PaperSlot | null;
}

/** One question's drift, stored per unit and never per fragment (contract §16d). */
export type DriftKind = "scheme_only" | "question_only" | "mark_mismatch" | "section_mismatch" | "mark_scope_conflict";

/** A per-unit drift flag with the evidence that produced it. */
export interface DriftFlag {
  readonly kind: DriftKind;
  /** Safe, specific text naming the values — never model output, never a file path. */
  readonly detail: string;
}
