/**
 * The Gate 3c truth table, one test per owner decision (contract §16c, decisions §29).
 *
 * These are the rows the gate prompt requires evidence for: equal IDs with equal and unequal
 * marks, missing/failed selected pages, a proven disagreement during a partial run, absent
 * maxima, section drift, choice rules and out-of-range pages. Each test names the clause it
 * pins, so a future change that contradicts a decision fails here rather than in a review.
 *
 * Pure functions only: no Harness, no model, no clock, no filesystem. **0 paid calls.**
 */

import { describe, expect, it } from "vitest";
import type { PageAnalysis, PageBlock, PaperSlot } from "@shared/analysis.js";
import {
  compareTotals,
  driftForUnit,
  evaluatePairing,
  pairingEvidenceFrom,
  slotEvidenceFrom,
} from "./pairing.js";
import type { PairingEvidence } from "@shared/pairing.js";

/** A committed page carrying one block per printed question. */
function page(input: {
  slot: PaperSlot;
  pageNumber: number;
  status?: "committed" | "failed";
  sectionTag?: string;
  questions: readonly {
    number: string;
    role: "question_allocation" | "maximum";
    value: number | null;
  }[];
}): PageAnalysis {
  const blocks: PageBlock[] = input.questions.map((question) => ({
    number: question.number,
    box: { unit: "pdf-points", x: 0, y: 0, width: 10, height: 10 },
    children: [],
    observations: [
      {
        observationId: `obs:${question.number}`,
        role: question.role,
        label: question.value === null ? "[?]" : String(question.value),
        value: question.value,
      },
    ],
    stimulusRefs: [],
    figureRefs: [],
  }));
  return {
    pageKey: `${input.slot === "question" ? "q" : "s"}:${String(input.pageNumber).padStart(2, "0")}`,
    runId: "run-1",
    slot: input.slot,
    pageNumber: input.pageNumber,
    producer: "digital",
    status: input.status ?? "committed",
    approachEvidence: { textRuns: 95 },
    pageHeightPt: 842,
    nativeEvidence: null,
    transcript: "",
    sectionHeading: null,
    sectionTag: input.sectionTag ?? "unspecified",
    blocks,
    figures: [],
    confidence: 0.95,
    prompt: { promptHash: "h", promptSource: "bundled" },
    modelId: "m",
    providerId: "p",
    renderSettings: {
      longEdgePx: 1600,
      pixelWidth: 100,
      pixelHeight: 100,
      mimeType: "image/png",
      encodedBytes: 1,
    },
    requestSettings: { thinking: "high", maxOutputTokens: null, temperature: null },
    usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, cost: null },
    latencyMs: 1,
    attempts: 1,
    flags: [],
    error: input.status === "failed" ? { code: "page_failed", message: "failed" } : null,
    committedAt: 1,
  };
}

/** Evidence with every selected page committed. */
function evidenceFrom(
  pages: readonly PageAnalysis[],
  selected: { question: readonly number[]; scheme: readonly number[] },
): PairingEvidence {
  const key = (slot: PaperSlot, n: number): string =>
    `${slot === "question" ? "q" : "s"}:${String(n).padStart(2, "0")}`;
  return pairingEvidenceFrom({
    pages,
    selectedPageKeys: {
      question: selected.question.map((n) => key("question", n)),
      scheme: selected.scheme.map((n) => key("scheme", n)),
    },
  });
}

/** A fully covered, agreeing pair of one page per slot. */
function agreeingPair(input?: {
  question?: readonly { number: string; value: number | null }[];
  scheme?: readonly { number: string; value: number | null }[];
}): PairingEvidence {
  const questions = input?.question ?? [
    { number: "1(a)", value: 2 },
    { number: "1(b)", value: 3 },
  ];
  const schemeQuestions = input?.scheme ?? questions;
  return evidenceFrom(
    [
      page({
        slot: "question",
        pageNumber: 1,
        questions: questions.map((q) => ({ number: q.number, role: "question_allocation", value: q.value })),
      }),
      page({
        slot: "scheme",
        pageNumber: 1,
        questions: schemeQuestions.map((q) => ({ number: q.number, role: "maximum", value: q.value })),
      }),
    ],
    { question: [1], scheme: [1] },
  );
}

describe("gate 3c truth table — pairing (decisions §29)", () => {
  it("row 1: fully covered, equal IDs, equal marks → paired", () => {
    const result = evaluatePairing(agreeingPair());
    expect(result.status).toBe("paired");
    expect(result.reasons).toEqual([]);
    expect(result.coverage).toBe("complete");
    expect(result.sharedQuestionIds).toEqual(["1(a)", "1(b)"]);
    expect(result.mismatches).toEqual([]);
  });

  it("row 2: equal IDs with unequal marks → suspicious, never paired (§29.1)", () => {
    const result = evaluatePairing(
      agreeingPair({
        question: [
          { number: "1(a)", value: 2 },
          { number: "1(b)", value: 3 },
        ],
        scheme: [
          { number: "1(a)", value: 2 },
          // The disagreement: same question id, different printed marks.
          { number: "1(b)", value: 4 },
        ],
      }),
    );
    expect(result.status).toBe("suspicious");
    expect(result.status).not.toBe("paired");
    // §29.1: the ID match is still reported, and both values are preserved.
    expect(result.sharedQuestionIds).toEqual(["1(a)", "1(b)"]);
    expect(result.questionOnlyIds).toEqual([]);
    expect(result.schemeOnlyIds).toEqual([]);
    expect(result.mismatches).toEqual([
      { questionId: "1(b)", questionAllocation: 3, schemeMaximum: 4 },
    ]);
    expect(result.reasons).toContain("mark_mismatch");
  });

  it("row 3: fully covered with one-sided IDs → suspicious with the ids named", () => {
    const result = evaluatePairing(
      agreeingPair({
        question: [
          { number: "1(a)", value: 2 },
          { number: "2(a)", value: 4 },
        ],
        scheme: [
          { number: "1(a)", value: 2 },
          { number: "3(a)", value: 5 },
        ],
      }),
    );
    expect(result.status).toBe("suspicious");
    expect(result.questionOnlyIds).toEqual(["2(a)"]);
    expect(result.schemeOnlyIds).toEqual(["3(a)"]);
    expect(result.reasons).toContain("id_mismatch");
    // No shared question disagrees, so there is no mark mismatch to report.
    expect(result.mismatches).toEqual([]);
  });

  it("row 4: a failed selected page with nothing proven → unknown, never an inference (§29.2)", () => {
    // Genuinely PARTIAL: two question pages selected, one committed; the scheme agrees with the
    // question page that did commit. No disagreement exists, so nothing can be concluded.
    // (A slot that commits NOTHING is the stronger case and is row 6: coverage `none`.)
    const result = evaluatePairing(
      evidenceFrom(
        [
          page({
            slot: "question",
            pageNumber: 1,
            questions: [{ number: "1(a)", role: "question_allocation", value: 2 }],
          }),
          // The second selected question page FAILED: no question, no mark, no zero.
          page({ slot: "question", pageNumber: 2, status: "failed", questions: [] }),
          page({
            slot: "scheme",
            pageNumber: 1,
            questions: [{ number: "1(a)", role: "maximum", value: 2 }],
          }),
        ],
        { question: [1, 2], scheme: [1] },
      ),
    );
    expect(result.status).toBe("unknown");
    expect(result.coverage).toBe("partial");
    // The failed page is named, so the warning can say which evidence is missing.
    expect(result.missingPageKeys).toEqual(["q:02"]);
    // §29.2: absence is not a zero mark and not an absent question.
    expect(result.mismatches).toEqual([]);
    expect(result.schemeOnlyIds).toEqual([]);
    expect(result.questionOnlyIds).toEqual([]);
  });

  it("row 5: partial coverage WITH a proven mismatch → suspicious plus a partial flag (§29.3)", () => {
    // Two question pages selected; one committed. The scheme disagrees with the committed one.
    const result = evaluatePairing(
      evidenceFrom(
        [
          page({
            slot: "question",
            pageNumber: 1,
            questions: [{ number: "1(a)", role: "question_allocation", value: 2 }],
          }),
          page({ slot: "question", pageNumber: 2, status: "failed", questions: [] }),
          page({
            slot: "scheme",
            pageNumber: 1,
            questions: [{ number: "1(a)", role: "maximum", value: 3 }],
          }),
        ],
        { question: [1, 2], scheme: [1] },
      ),
    );
    expect(result.status).toBe("suspicious");
    expect(result.coverage).toBe("partial");
    expect(result.reasons).toContain("mark_mismatch");
    // The flag is not optional: the status alone would overstate the evidence.
    expect(result.reasons).toContain("partial_coverage");
    expect(result.missingPageKeys).toEqual(["q:02"]);
    expect(result.mismatches).toEqual([
      { questionId: "1(a)", questionAllocation: 2, schemeMaximum: 3 },
    ]);
  });

  it("row 6: a slot with no committed pages → unknown (contract §16c)", () => {
    const result = evaluatePairing(
      evidenceFrom(
        [page({ slot: "question", pageNumber: 1, questions: [{ number: "1(a)", role: "question_allocation", value: 2 }] })],
        { question: [1], scheme: [1] },
      ),
    );
    expect(result.status).toBe("unknown");
    expect(result.coverage).toBe("none");
  });

  it("row 7: out-of-range pages never enter the comparison (§29.5)", () => {
    // Page 2 is committed but NOT selected, and it carries a disagreement and a one-sided id.
    const pages = [
      page({ slot: "question", pageNumber: 1, questions: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      page({ slot: "scheme", pageNumber: 1, questions: [{ number: "1(a)", role: "maximum", value: 2 }] }),
      page({ slot: "question", pageNumber: 2, questions: [{ number: "9(z)", role: "question_allocation", value: 9 }] }),
      page({ slot: "scheme", pageNumber: 2, questions: [{ number: "9(z)", role: "maximum", value: 7 }] }),
    ];
    const selectedOnly = evaluatePairing(evidenceFrom(pages, { question: [1], scheme: [1] }));
    expect(selectedOnly.status).toBe("paired");
    expect(selectedOnly.coverage).toBe("complete");
    expect(selectedOnly.mismatches).toEqual([]);
    expect(selectedOnly.questionOnlyIds).toEqual([]);

    // The same pages, with page 2 selected, DO produce the mismatch — proving the exclusion
    // above is the selection at work and not a comparison that never looked at page 2.
    const selectedBoth = evaluatePairing(evidenceFrom(pages, { question: [1, 2], scheme: [1, 2] }));
    expect(selectedBoth.status).toBe("suspicious");
    expect(selectedBoth.mismatches).toEqual([
      { questionId: "9(z)", questionAllocation: 9, schemeMaximum: 7 },
    ]);
  });

  it("row 8: a null maximum is absence, not a mismatch (§29.4)", () => {
    // Sejarah 1(b) shape: criteria printed, no cap. The scheme's maximum is null.
    const result = evaluatePairing(
      agreeingPair({
        question: [
          { number: "1(a)", value: 2 },
          { number: "1(b)", value: 15 },
        ],
        scheme: [
          { number: "1(a)", value: 2 },
          { number: "1(b)", value: null },
        ],
      }),
    );
    expect(result.status).toBe("paired");
    expect(result.mismatches).toEqual([]);
    expect(result.reasons).toEqual([]);
  });

  it("§29.6: a section-tag difference is per-unit drift and never changes pairing", () => {
    const question = slotEvidenceFrom(
      [
        page({
          slot: "question",
          pageNumber: 1,
          sectionTag: "Bahagian A",
          questions: [{ number: "1(a)", role: "question_allocation", value: 2 }],
        }),
      ],
      "question",
    );
    const scheme = slotEvidenceFrom(
      [
        page({
          slot: "scheme",
          pageNumber: 1,
          sectionTag: "Bahagian B",
          questions: [{ number: "1(a)", role: "maximum", value: 2 }],
        }),
      ],
      "scheme",
    );

    const drift = driftForUnit({ questionId: "1(a)", question, scheme });
    expect(drift.map((flag) => flag.kind)).toEqual(["section_mismatch"]);

    const result = evaluatePairing(
      evidenceFrom(
        [
          page({
            slot: "question",
            pageNumber: 1,
            sectionTag: "Bahagian A",
            questions: [{ number: "1(a)", role: "question_allocation", value: 2 }],
          }),
          page({
            slot: "scheme",
            pageNumber: 1,
            sectionTag: "Bahagian B",
            questions: [{ number: "1(a)", role: "maximum", value: 2 }],
          }),
        ],
        { question: [1], scheme: [1] },
      ),
    );
    expect(result.status).toBe("paired");
  });
});

describe("gate 3c truth table — per-unit drift (contract §16d)", () => {
  const question = slotEvidenceFrom(
    [page({ slot: "question", pageNumber: 1, questions: [{ number: "1(a)", role: "question_allocation", value: 2 }] })],
    "question",
  );
  const scheme = slotEvidenceFrom(
    [
      page({
        slot: "scheme",
        pageNumber: 1,
        questions: [
          { number: "1(a)", role: "maximum", value: 3 },
          { number: "1(b)", role: "maximum", value: 4 },
        ],
      }),
    ],
    "scheme",
  );

  it("flags a mark mismatch with both values in the detail", () => {
    const drift = driftForUnit({ questionId: "1(a)", question, scheme });
    const mismatch = drift.find((flag) => flag.kind === "mark_mismatch");
    expect(mismatch).toBeDefined();
    expect(mismatch?.detail).toContain("question paper 2");
    expect(mismatch?.detail).toContain("scheme 3");
  });

  it("flags a scheme-only question without inventing a question-paper value", () => {
    const drift = driftForUnit({ questionId: "1(b)", question, scheme });
    expect(drift.map((flag) => flag.kind)).toContain("scheme_only");
    expect(drift.some((flag) => flag.kind === "mark_mismatch")).toBe(false);
  });
});

describe("gate 3c truth table — printed totals (contract §16c-bis, §29.4)", () => {
  const base = {
    detected: 12,
    printed: { value: 12, pageKey: "s:09", slot: "scheme" as const, sectionTag: "Part I", label: "12 marks", observationId: "obs:total" },
    printedSlot: "scheme" as const,
    coverage: "complete" as const,
    choiceRules: "compulsory" as const,
    detectedQuestionIds: ["1(a)", "2(a)"],
    printedQuestionIds: ["1(a)", "2(a)"],
  };

  it("compares like-for-like and reports verified", () => {
    const verdict = compareTotals(base);
    expect(verdict.kind).toBe("verified");
    if (verdict.kind === "verified") {
      expect(verdict.detected).toBe(12);
      expect(verdict.printed).toBe(12);
    }
  });

  it("reports a real mismatch when both scopes match and the numbers differ", () => {
    const verdict = compareTotals({ ...base, detected: 13 });
    expect(verdict.kind).toBe("mismatch");
  });

  it("is not comparable when the paper makes questions optional", () => {
    const verdict = compareTotals({ ...base, choiceRules: "optional" });
    expect(verdict.kind).toBe("not_comparable");
    if (verdict.kind === "not_comparable") expect(verdict.reason).toBe("choice_rules");
  });

  it("is not comparable when coverage is partial — never a mismatch, never verified", () => {
    const verdict = compareTotals({ ...base, coverage: "partial", detected: 13 });
    expect(verdict.kind).toBe("not_comparable");
    if (verdict.kind === "not_comparable") expect(verdict.reason).toBe("partial_coverage");
  });

  it("is not comparable when the printed total's scope is unstated", () => {
    const verdict = compareTotals({ ...base, printedQuestionIds: null });
    expect(verdict.kind).toBe("not_comparable");
    if (verdict.kind === "not_comparable") expect(verdict.reason).toBe("printed_scope_unknown");
  });

  it("does not equate different question sets of equal size", () => {
    expect(compareTotals({ ...base, printedQuestionIds: ["1(a)", "3(a)"] })).toMatchObject({
      kind: "not_comparable", reason: "scope_mismatch",
    });
  });

  it("is not comparable when nothing printed a paper-level total", () => {
    const verdict = compareTotals({ ...base, printed: null, printedSlot: null });
    expect(verdict.kind).toBe("not_comparable");
    if (verdict.kind === "not_comparable") expect(verdict.reason).toBe("no_printed_total");
  });

  it("preserves both sides even when the comparison is skipped", () => {
    const verdict = compareTotals({ ...base, choiceRules: "unknown", detected: 99 });
    expect(verdict).toMatchObject({ kind: "not_comparable", reason: "choice_rules_unknown" });
    expect(verdict.evidence.detected).toBe(99);
    expect(verdict.evidence.printed).toBe(12);
    expect(verdict.evidence.printedPageKey).toBe("s:09");
  });
});

describe("gate 3c negative controls — the precedence must be load-bearing", () => {
  /** The row-2 evidence: equal IDs, one unequal mark, fully covered. */
  const unequal = (): PairingEvidence =>
    agreeingPair({
      question: [
        { number: "1(a)", value: 2 },
        { number: "1(b)", value: 3 },
      ],
      scheme: [
        { number: "1(a)", value: 2 },
        { number: "1(b)", value: 4 },
      ],
    });

  it("§29.1 is not satisfied by a set-equality-only rule", () => {
    // A rule that returned `paired` on equal IDs alone would pass a naive test, because the ID
    // sets here ARE equal. This asserts the mark comparison actually overrides it.
    const result = evaluatePairing(unequal());
    expect(result.sharedQuestionIds).toEqual(["1(a)", "1(b)"]);
    expect(result.status).not.toBe("paired");
  });

  it("§29.3's partial flag is only added when a disagreement exists", () => {
    const withMismatch = evaluatePairing(
      evidenceFrom(
        [
          page({ slot: "question", pageNumber: 1, questions: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
          page({ slot: "question", pageNumber: 2, status: "failed", questions: [] }),
          page({ slot: "scheme", pageNumber: 1, questions: [{ number: "1(a)", role: "maximum", value: 5 }] }),
        ],
        { question: [1, 2], scheme: [1] },
      ),
    );
    const withoutMismatch = evaluatePairing(
      evidenceFrom(
        [
          page({ slot: "question", pageNumber: 1, questions: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
          page({ slot: "question", pageNumber: 2, status: "failed", questions: [] }),
          page({ slot: "scheme", pageNumber: 1, questions: [{ number: "1(a)", role: "maximum", value: 2 }] }),
        ],
        { question: [1, 2], scheme: [1] },
      ),
    );
    expect(withMismatch.reasons).toContain("partial_coverage");
    expect(withMismatch.status).toBe("suspicious");
    // Same missing page, no disagreement → unknown and NO partial_coverage reason.
    expect(withoutMismatch.status).toBe("unknown");
    expect(withoutMismatch.reasons).toEqual([]);
  });

  it("an unreadable question allocation is absence, not a mismatch (§29.4)", () => {
    const result = evaluatePairing(
      agreeingPair({
        question: [{ number: "1(a)", value: null }],
        scheme: [{ number: "1(a)", value: 3 }],
      }),
    );
    // One side absent: nothing comparable, so the pair is not made suspicious by it.
    expect(result.mismatches).toEqual([]);
    expect(result.status).toBe("paired");
  });
});
