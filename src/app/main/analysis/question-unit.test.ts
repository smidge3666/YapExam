/**
 * Cross-page stitching (contract §2.4, Phase 3 prompt Step 3).
 *
 * The properties the gate requires evidence for, each pinned here:
 *
 * - one unit per question id, with `1(c)(i)` and `1(c)(ii)` merged into one parent;
 * - one box per page fragment, in the frame its producer measured;
 * - marks recorded **once** even when a continuation page repeats them;
 * - shared stimuli linked, never duplicated into a box;
 * - idempotent and order-independent, so a checkpointed recompute cannot change the answer.
 *
 * Pure function, synthetic pages, **0 paid calls**.
 */

import { describe, expect, it } from "vitest";
import type { PageAnalysis, PageBlock, PaperSlot } from "@shared/analysis.js";
import { canonicalQuestionId, normaliseRoman, stitchQuestionUnits } from "./question-unit.js";

function block(input: {
  number: string;
  children?: readonly string[];
  observations?: readonly { role: string; label: string; value: number | null }[];
  stimulusRefs?: readonly string[];
  figureRefs?: readonly string[];
  text?: string;
  y?: number;
}): PageBlock {
  return {
    number: input.number,
    box: { unit: "pdf-points", x: 10, y: input.y ?? 20, width: 100, height: 12 },
    children: input.children ?? [],
    observations: (input.observations ?? []).map((observation, index) => ({
      observationId: `obs:${input.number}:${index}`,
      role: observation.role as never,
      label: observation.label,
      value: observation.value,
    })),
    stimulusRefs: input.stimulusRefs ?? [],
    figureRefs: input.figureRefs ?? [],
    ...(input.text === undefined ? {} : { text: input.text }),
  };
}

function page(input: {
  slot: PaperSlot;
  pageNumber: number;
  blocks: readonly PageBlock[];
  status?: "committed" | "failed";
  runId?: string;
  sectionTag?: string;
}): PageAnalysis {
  const slot = input.slot === "question" ? "q" : "s";
  return {
    pageKey: `${slot}:${String(input.pageNumber).padStart(2, "0")}`,
    runId: input.runId ?? "run-1",
    slot: input.slot,
    pageNumber: input.pageNumber,
    producer: "digital",
    status: input.status ?? "committed",
    approachEvidence: { textRuns: 90 },
    pageHeightPt: 842,
    nativeEvidence: null,
    transcript: "",
    sectionHeading: null,
    sectionTag: input.sectionTag ?? "unspecified",
    blocks: input.blocks,
    figures: [],
    confidence: 0.95,
    prompt: { promptHash: "h", promptSource: "bundled" },
    modelId: "m",
    providerId: "p",
    renderSettings: { longEdgePx: 1600, pixelWidth: 10, pixelHeight: 10, mimeType: "image/png", encodedBytes: 1 },
    requestSettings: { thinking: "high", maxOutputTokens: null, temperature: null },
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
    latencyMs: 1,
    attempts: 1,
    flags: [],
    error: input.status === "failed" ? { code: "page_failed", message: "failed" } : null,
    committedAt: 1,
  };
}

describe("canonical question identity", () => {
  it("collapses roman children into their parent (spec §22 rule 9)", () => {
    expect(canonicalQuestionId("1(c)(i)")).toBe("1(c)");
    expect(canonicalQuestionId("1(c)(ii)")).toBe("1(c)");
    expect(canonicalQuestionId("2(a)(iv)")).toBe("2(a)");
  });

  it("leaves a parent id alone", () => {
    expect(canonicalQuestionId("1(a)")).toBe("1(a)");
    expect(canonicalQuestionId("3")).toBe("3");
  });

  it("removes layout whitespace without changing case", () => {
    expect(canonicalQuestionId(" 1 (a) ")).toBe("1(a)");
    expect(canonicalQuestionId("1(A)")).toBe("1(A)");
  });

  it("recognises roman children in either form", () => {
    expect(normaliseRoman("(i)")).toBe("(i)");
    expect(normaliseRoman("ii")).toBe("(ii)");
    expect(normaliseRoman("(a)")).toBeNull();
    expect(normaliseRoman("")).toBeNull();
  });
});

describe("cross-page stitching", () => {
  /** The Gate 1 throwaway case, now through the product function. */
  const crossPage = (): PageAnalysis[] => [
    page({
      slot: "question",
      pageNumber: 2,
      blocks: [
        block({
          number: "1(c)(i)",
          observations: [{ role: "question_allocation", label: "1", value: 1 }],
          text: "1(c)(i) State one function.",
        }),
      ],
    }),
    page({
      slot: "question",
      pageNumber: 3,
      blocks: [
        block({
          number: "1(c)(ii)",
          observations: [{ role: "question_allocation", label: "1", value: 1 }],
          text: "1(c)(ii) State another function.",
        }),
      ],
    }),
  ];

  it("merges a roman child across pages into ONE parent unit", () => {
    const units = stitchQuestionUnits({ runId: "run-1", pages: crossPage() });
    expect(units).toHaveLength(1);
    const unit = units[0]!;
    expect(unit.unitId).toBe("1(c)");
    // One box per page fragment, in page order.
    expect(unit.fragments.map((fragment) => fragment.pageKey)).toEqual(["q:02", "q:03"]);
    expect(unit.fragments.map((fragment) => fragment.pageNumber)).toEqual([2, 3]);
    // Roman children grouped under the parent, never units of their own.
    expect(unit.romanChildren).toEqual(["(i)", "(ii)"]);
  });

  it("stores each fragment's box in its own producer frame", () => {
    const units = stitchQuestionUnits({ runId: "run-1", pages: crossPage() });
    for (const fragment of units[0]!.fragments) {
      expect(fragment.boxUnit).toBe("pdf-points");
      // A PDF-points box is unusable without its page height (contract §3.3).
      expect(fragment.pageHeightPt).toBe(842);
      // The page address names the run, so a fragment can be traced to its evidence.
      expect(fragment.pageAddress).toBe(`run-1/${fragment.pageKey}`);
    }
  });

  it("is idempotent: the same pages produce deep-equal units", () => {
    const first = stitchQuestionUnits({ runId: "run-1", pages: crossPage() });
    const second = stitchQuestionUnits({ runId: "run-1", pages: crossPage() });
    expect(second).toEqual(first);
  });

  it("is order-independent: a reordered input produces the same units", () => {
    const pages = crossPage();
    const reversed = [...pages].reverse();
    expect(stitchQuestionUnits({ runId: "run-1", pages: reversed })).toEqual(
      stitchQuestionUnits({ runId: "run-1", pages }),
    );
  });

  it("records a repeated mark ONCE and keeps the repetition as evidence", () => {
    // A continuation page repeating `[2 markah]` must not double the total.
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [
        page({
          slot: "scheme",
          pageNumber: 1,
          blocks: [
            block({
              number: "1(a)",
              observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
            }),
          ],
        }),
        page({
          slot: "scheme",
          pageNumber: 2,
          blocks: [
            block({
              // A continuation page prints the SAME question id; the repeat is what the
              // stitcher must absorb rather than treating as a second question.
              number: "1(a)",
              observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
            }),
          ],
        }),
      ],
    });
    const unit = units[0]!;
    expect(unit.unitId).toBe("1(a)");
    expect(unit.fragments).toHaveLength(2);
    // Stored once.
    expect(unit.marks).toHaveLength(1);
    expect(unit.marks[0]!.value).toBe(2);
    // …and the repetition is not silently dropped.
    expect(unit.duplicateMarks).toHaveLength(1);
  });

  it("takes the section tag from the introducing page", () => {
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [
        page({
          slot: "question",
          pageNumber: 2,
          sectionTag: "Bahagian A",
          blocks: [block({ number: "1(a)" })],
        }),
        page({
          slot: "question",
          pageNumber: 3,
          sectionTag: "Bahagian B",
          blocks: [block({ number: "1(a)" })],
        }),
      ],
    });
    expect(units[0]!.sectionTag).toBe("Bahagian A");
  });

  it("links a shared stimulus instead of duplicating it into units", () => {
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [
        page({
          slot: "question",
          pageNumber: 1,
          blocks: [
            block({ number: "2(a)", stimulusRefs: ["stim:1"] }),
            block({ number: "2(b)", stimulusRefs: ["stim:1"] }),
          ],
        }),
      ],
    });
    // Both units reference it; neither owns it as a mark or a mark-bearing copy.
    expect(units.map((unit) => unit.unitId)).toEqual(["2(a)", "2(b)"]);
    for (const unit of units) expect(unit.stimulusRefs).toEqual(["stim:1"]);
  });

  it("ignores a failed page entirely — no unit, no zero mark (§29.2)", () => {
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [
        page({
          slot: "scheme",
          pageNumber: 1,
          status: "failed",
          blocks: [block({ number: "1(a)", observations: [{ role: "maximum", label: "[2 markah]", value: 2 }] })],
        }),
      ],
    });
    expect(units).toEqual([]);
  });

  it("keeps question and scheme units apart even for the same id", () => {
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [
        page({
          slot: "question",
          pageNumber: 1,
          blocks: [block({ number: "1(a)", observations: [{ role: "question_allocation", label: "2", value: 2 }] })],
        }),
        page({
          slot: "scheme",
          pageNumber: 1,
          blocks: [block({ number: "1(a)", observations: [{ role: "maximum", label: "3", value: 3 }] })],
        }),
      ],
    });
    expect(units.map((unit) => unit.slot)).toEqual(["question", "scheme"]);
    // Two slots disagreeing does NOT mean an overwrite: both values survive on their own unit.
    expect(units[0]!.marks[0]!.value).toBe(2);
    expect(units[1]!.marks[0]!.value).toBe(3);
  });

  it("sorts questions numerically so 2 precedes 10", () => {
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [
        page({
          slot: "question",
          pageNumber: 1,
          blocks: [block({ number: "10(a)" }), block({ number: "2(a)" }), block({ number: "1(a)" })],
        }),
      ],
    });
    expect(units.map((unit) => unit.unitId)).toEqual(["1(a)", "2(a)", "10(a)"]);
  });

  it("does not invent a unit for a block with no question identity", () => {
    // A furniture block (a page header) has no printable number: it must not become a question.
    const units = stitchQuestionUnits({
      runId: "run-1",
      pages: [page({ slot: "question", pageNumber: 1, blocks: [block({ number: "", text: "SULIT" })] })],
    });
    expect(units).toEqual([]);
  });
});
