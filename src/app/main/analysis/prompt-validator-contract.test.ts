/**
 * The bundled prompt and the validator must agree, proved round-trip (review finding 1).
 *
 * The review fed the prompt's documented shape to the real validator and found printed
 * marks silently dropped: the prompt asked for `blocks[].marks.observations`, the validator
 * read `blocks[].observations`, and absence was treated as "no marks". No test had ever
 * passed the prompt's own shape through the validator, so the divergence was invisible.
 *
 * These tests take the shape **from the prompt file itself** — they read
 * `resources/agents/vision.md`, extract its JSON example, and validate a realistic
 * instance of it. A future prompt edit that changes the wire shape fails here.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MARK_ROLES } from "@shared/analysis.js";
import { validateReply, parseReplyText, shouldFlagZeroAnchor, countObservations } from "./page-validation.js";

const PROMPT = readFileSync("resources/agents/vision.md", "utf8");

/** The prompt's documented JSON example, with its type alternatives made concrete. */
function promptExample(): Record<string, unknown> {
  const match = /```json\n([\s\S]*?)```/.exec(PROMPT);
  if (!match) throw new Error("the bundled prompt has no JSON example block");
  const concrete = match[1]!
    .replace('"BAHAGIAN A" | null', '"BAHAGIAN A"')
    .replace('"criterion|maximum|selection"', '"criterion"');
  return JSON.parse(concrete) as Record<string, unknown>;
}

/** The example's box is a 0×0 placeholder; a real reply always has a real box. */
const REAL_BOX = { x: 0.1, y: 0.2, width: 0.6, height: 0.15 };

function realistic(
  overrides: {
    number?: string;
    marks?: unknown;
    transcript?: string;
    extra?: Record<string, unknown>;
    /** Include a figure placeholder and its figure. Off when a test wants a text-only page. */
    withFigure?: boolean;
  } = {},
) {
  const example = promptExample();
  const blocks = example["blocks"] as Record<string, unknown>[];
  const withFigure = overrides.withFigure ?? true;
  const transcript =
    overrides.transcript ??
    (withFigure ? 'SOALAN 1 <b>dua</b> jenis sel. <figure id="fig-1"/>' : "SOALAN 1 <b>dua</b> jenis sel.");
  // A figure must be referenced wherever it is both placed in the transcript and reported,
  // so the two are decided together rather than drifting apart.
  const figureInTranscript = transcript.includes("<figure");
  return {
    ...example,
    transcript,
    blocks: [
      {
        ...blocks[0]!,
        number: overrides.number ?? "1(a)",
        box: REAL_BOX,
        figureRefs: figureInTranscript ? ["fig-1"] : [],
        ...(overrides.marks === undefined ? {} : { marks: overrides.marks }),
        ...(overrides.extra ?? {}),
      },
    ],
    figures: figureInTranscript
      ? [{ figureId: "fig-1", box: { x: 0.2, y: 0.5, width: 0.3, height: 0.2 }, caption: null }]
      : [],
  };
}

describe("the bundled prompt's own shape validates and keeps its marks", () => {
  it("the prompt documents marks.observations, and the roles it names are the stored roles", () => {
    expect(PROMPT).toContain('"marks"');
    expect(PROMPT).toContain('"observations"');
    const example = promptExample();
    const block = (example["blocks"] as Record<string, unknown>[])[0]!;
    expect(block["marks"]).toBeDefined();
    expect((block["marks"] as Record<string, unknown>)["observations"]).toBeDefined();

    // Every role the prompt may emit is a stored role: no prompt-only vocabulary.
    const documented = PROMPT.match(/`(question_allocation|criterion|maximum|selection_instruction)`/g) ?? [];
    expect(documented.length).toBeGreaterThanOrEqual(4);
    for (const role of MARK_ROLES) expect(PROMPT).toContain(`\`${role}\``);
  });

  it("a scheme page in the prompt's shape keeps its printed maximum", () => {
    const reply = realistic({ marks: { observations: [{ role: "maximum", label: "[2 markah]", value: 2 }] } });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.blocks).toHaveLength(1);
    expect(result.value.blocks[0]!.observations).toHaveLength(1);
    expect(result.value.blocks[0]!.observations[0]).toMatchObject({
      role: "maximum",
      label: "[2 markah]",
      value: 2,
    });
    // The figure round-trips: it is in the transcript and reported.
    expect(result.value.figures).toHaveLength(1);
  });

  it("a question page in the prompt's shape keeps its allocation", () => {
    const reply = realistic({
      number: "1(a)",
      marks: { observations: [{ role: "question_allocation", label: "[2 marks]", value: 2 }] },
    });
    const result = validateReply(reply, { pageKey: "q:01", slot: "question" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.blocks[0]!.observations[0]).toMatchObject({
      role: "question_allocation",
      value: 2,
    });
  });

  it("criteria and the maximum are kept apart, never summed or converted", () => {
    const reply = realistic({
      marks: {
        observations: [
          { role: "criterion", label: "1", value: 1 },
          { role: "criterion", label: "1", value: 1 },
          { role: "maximum", label: "[2 markah]", value: 2 },
        ],
      },
    });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const observations = result.value.blocks[0]!.observations;
    expect(observations.map((o) => o.role)).toEqual(["criterion", "criterion", "maximum"]);
    expect(observations.map((o) => o.value)).toEqual([1, 1, 2]);
  });

  it("a scheme page with criteria and no printed maximum invents nothing", () => {
    const reply = realistic({
      marks: {
        observations: [
          { role: "criterion", label: "1", value: 1 },
          { role: "criterion", label: "1", value: 1 },
        ],
      },
    });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // No observation claims to be a maximum; the page carries only what was printed.
    expect(result.value.blocks[0]!.observations.filter((o) => o.role === "maximum")).toHaveLength(0);
  });

  it("a printed mark with an unreadable value is null_mark_value, in the prompt's shape", () => {
    const reply = realistic({
      marks: { observations: [{ role: "maximum", label: "[? markah]", value: null }] },
    });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("null_mark_value");
    expect(result.issue.retryable).toBe(true);
  });

  it("a scheme page in the prompt's shape with marks and no anchors is flagged, not failed", () => {
    const reply = realistic({
      transcript: "1(a) Nyatakan dua jenis sel.",
      withFigure: false,
      marks: { observations: [{ role: "maximum", label: "[2 markah]", value: 2 }] },
    });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // This is the case the review found could silently pass: zero anchors AND stored
    // marks must both be visible to the guardrail.
    expect(countObservations(result.value.blocks)).toBe(1);
    expect(shouldFlagZeroAnchor("scheme", result.value)).toBe(true);
  });

  it("the bare observations shape from an older prompt still validates", () => {
    const reply = realistic({ marks: undefined, extra: { observations: [{ role: "maximum", label: "[2]", value: 2 }] } });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.blocks[0]!.observations[0]!.value).toBe(2);
  });

  it("a present but wrong-shaped marks value is an error, not 'no marks'", () => {
    const reply = realistic({ marks: { observations: "not a list" } });
    const result = validateReply(reply, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("malformed_output");
  });
});

describe("a blank page and a delivery failure are different events (contract §5)", () => {
  it("the prompt's blank-page object commits as a page with no content", () => {
    const blank = {
      sectionHeading: null,
      confidence: 0.2,
      transcript: "",
      blocks: [],
      figures: [],
    };
    const result = validateReply(blank, { pageKey: "s:04", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.transcript).toBe("");
    expect(result.value.blocks).toHaveLength(0);
    // No marks, so the zero-anchor guardrail does not fire on a genuinely blank page.
    expect(shouldFlagZeroAnchor("scheme", result.value)).toBe(false);
  });

  it("an empty transcript that still reports blocks contradicts itself", () => {
    const contradictory = {
      sectionHeading: null,
      confidence: 0.2,
      transcript: "",
      blocks: [
        {
          number: "1(a)",
          box: REAL_BOX,
          children: [],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    };
    const result = validateReply(contradictory, { pageKey: "s:04", slot: "scheme" });
    expect(result.ok).toBe(false);
  });

  it("an empty body, null root or {} never reaches validation: it is a delivery failure", () => {
    for (const raw of ["", "   ", "null", "{}"]) {
      const parsed = parseReplyText(raw);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.issue.code).toBe("empty_model_result");
      expect(parsed.issue.retryable).toBe(false);
    }
  });
});
