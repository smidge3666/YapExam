/**
 * Source-backed marks and identity (review finding 1).
 *
 * The review committed a page with an **invented** question number `999(a)` and with a
 * printed **maximum dropped**, because `totalItemIds` was ignored and the reply's free-text
 * `number` was trusted. Each test below is one of those reproductions, plus the classes it
 * contained: a question allocation flattened to a criterion, an unreadable printed label
 * vanishing, and a body number being mistaken for a mark.
 *
 * Nothing here is a formatting check: every value, label and role asserted comes from a
 * source item, and every refusal is a refusal to commit.
 */

import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { buildNativePage, type NativePage } from "./native-page.js";
import { normaliseDigitalPage, readPrintedMark } from "./page-normaliser.js";
import { validateStructure } from "./structure-reply.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";

const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);
const MAX_LABEL = ANALYSIS_CONFIG.nativeMarkLabelMaxChars;

type PrintedMarkExpectation = "not-a-mark" | "unreadable" | `value:${number}`;

type ItemSpec = {
  text: string;
  bold?: boolean;
  x?: number;
  baselineY?: number;
  width?: number;
};

function page(items: ItemSpec[]): NativePage {
  return buildNativePage({
    pageNumber: 1,
    widthPt: 595,
    heightPt: 842,
    items: items.map((item, index) => ({
      index,
      text: item.text,
      bold: item.bold ?? false,
      x: item.x ?? 100,
      baselineY: item.baselineY ?? 700 - index * 20,
      width: item.width ?? Math.max(6, item.text.length * 6),
      height: 12,
    })),
    rules: [],
    pictures: [],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
}

const slot = "scheme" as const;

/** Validate then normalise, as the page task does, so a refusal is visible as `null`. */
function build(input: { page: NativePage; reply: unknown; slot?: "question" | "scheme" }) {
  const validated = validateStructure(input.reply as never, {
    pageKey: "s:01",
    existingIds: input.page.items.map((item) => item.itemId),
    sourceText: Object.fromEntries(input.page.items.map((item) => [item.itemId, item.text])),
  });
  if (!validated.ok) return { accepted: false as const, issue: validated.issue };
  return {
    accepted: true as const,
    content: normaliseDigitalPage({
      page: input.page,
      assignment: validated.value,
      slot: input.slot ?? "scheme",
      markLabelMaxChars: MAX_LABEL,
    }),
  };
}

// ---------------------------------------------------------------------------
// Identity: a number the page does not print is refused.
// ---------------------------------------------------------------------------

describe("a block number must be printed by the block's own items", () => {
  const source = page([
    { text: "(a)" },
    { text: "Answer text" },
    { text: "2", x: 533 },
    { text: "(b)" },
    { text: "More", width: 30 },
    { text: "1", x: 482 },
  ]);

  it("refuses the reviewer's invented 999(a), naming the reason", () => {
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [
          { number: null, bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] },
          { number: "999(a)", bodyItemIds: ["i:3", "i:4"], markItemIds: ["i:5"], totalItemIds: [] },
        ],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(false);
    if (result.accepted) return;
    expect(result.issue.code).toBe("contradictory_assignment");
    // The message quotes the invented value, so a log line is diagnosable without the reply.
    expect(result.issue.message).toContain("999(a)");
    expect(result.issue.retryable).toBe(true);
  });

  it("accepts a number the block's body actually prints", () => {
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [
          { number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] },
          { number: "(b)", bodyItemIds: ["i:3", "i:4"], markItemIds: ["i:5"], totalItemIds: [] },
        ],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.blocks.map((block) => block.number)).toEqual(["(a)", "(b)"]);
  });

  it("derives the printed number from the source when the reply sends none", () => {
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [
          { bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] },
          { bodyItemIds: ["i:3", "i:4"], markItemIds: ["i:5"], totalItemIds: [] },
        ],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.blocks.map((block) => block.number)).toEqual(["(a)", "(b)"]);
  });
});

// ---------------------------------------------------------------------------
// Marks: the printed maximum survives, with the right role.
// ---------------------------------------------------------------------------

describe("a printed maximum is stored as a maximum, not lost or flattened", () => {
  // The reviewer's shape: a criterion `1` and a printed total `10`, both printed.
  const source = page([
    { text: "(a)" },
    { text: "Answer text", width: 120 },
    { text: "1", x: 482 },
    { text: "10", x: 533 },
  ]);

  it("keeps both the criterion and the total, each with its own value and role", () => {
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [
          { bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: ["i:3"] },
        ],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    const observations = result.content.blocks[0]!.observations;
    expect(observations.map((entry) => [entry.role, entry.label, entry.value])).toEqual([
      // Totals first, then criteria, both in page order within their list.
      ["maximum", "10", 10],
      ["criterion", "1", 1],
    ]);
    // The total is NOT summed with the criterion, and neither is converted.
    expect(observations.every((entry) => entry.role !== "question_allocation")).toBe(true);
  });

  it("READS a bracketed printed mark instead of calling it unreadable", () => {
    const bracketed = page([
      { text: "(a)" },
      { text: "Answer text" },
      { text: "[2 markah]", x: 470, width: 50 },
    ]);
    const result = build({
      page: bracketed,
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    // Review round 2: `[2 markah]` prints its number as plainly as a bare cell does. The
    // previous version called this unreadable and failed a page whose maximum was legible.
    expect(result.content.unreadableMarks).toEqual([]);
    expect(result.content.blocks[0]!.observations).toEqual([
      { observationId: "obs:i:2", role: "maximum", label: "[2 markah]", value: 2 },
    ]);
  });

  it("does not invent a maximum when the page prints only criteria", () => {
    const criteriaOnly = page([
      { text: "(a)" },
      { text: "Answer text" },
      { text: "1", x: 482 },
      { text: "1", x: 482, baselineY: 660 },
    ]);
    const result = build({
      page: criteriaOnly,
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2", "i:3"], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.blocks[0]!.observations.map((entry) => entry.role)).toEqual([
      "criterion",
      "criterion",
    ]);
  });
});

describe("a readable printed mark is read, not failed (review round 2)", () => {
  /**
   * The reviewer's own two cases, at the parser and normaliser level: `[2 markah]` and
   * `2 marks` print their number, so the page must commit with that value on the first
   * attempt. The previous rule treated anything but bare digits as unreadable, which spent
   * three structure calls and then failed a page whose maximum was legible.
   */
  it.each(["[2 markah]", "2 marks", "[2 marks]", "2 markah", "(2)"])(
    "reads %s as a maximum of 2 with the label exactly as printed",
    (label) => {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 50 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted).toBe(true);
      if (!result.accepted) return;
      expect(result.content.unreadableMarks).toEqual([]);
      expect(result.content.blocks[0]!.observations).toEqual([
        { observationId: "obs:i:2", role: "maximum", label, value: 2 },
      ]);
    },
  );

  it("still reports a mark with NO printed number, so the page can fail", () => {
    // The complement: widening the rule must not turn "unreadable" into "guessed".
    const source = page([
      { text: "(a)" },
      { text: "Answer text", width: 120 },
      { text: "[? markah]", x: 470, width: 50 },
    ]);
    const result = build({
      page: source,
      slot: "scheme",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.unreadableMarks.map((mark) => mark.label)).toEqual(["[? markah]"]);
    expect(result.content.blocks[0]!.observations).toEqual([]);
  });
});

describe("a PARTLY unreadable quantity is unreadable, not a value (review round 3)", () => {
  /**
   * The reviewer's reproduction: two real Durable tasks, `[2? markah]` and `[?2 markah]`
   * explicitly assigned as printed maxima, both committed `maximum: 2` after one call.
   * `readPrintedMark` accepted a mixed digit/`?` token and then took its first digits, which
   * turns a cell the file itself marks as uncertain into a definite maximum — the exact thing
   * decisions §3 forbids, and a false total waiting to reach Gate 3c.
   *
   * A quantity is readable only when it is a COMPLETE number: no `?` in the cell, and one
   * distinct run of digits. Everything else keeps its label and fails the page.
   */
  it.each(["[2? markah]", "[?2 markah]", "[ 2 ? ]", "[2 or 3 markah]", "[3 / 2 markah]"])(
    "%s is unreadable and keeps its exact label",
    (label) => {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 60 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted).toBe(true);
      if (!result.accepted) return;
      // No observation was invented…
      expect(result.content.blocks[0]!.observations).toEqual([]);
      // …and the cell is reported with its label verbatim, so the page can fail visibly.
      expect(result.content.unreadableMarks).toEqual([
        { itemId: "i:2", label, value: null },
      ]);
    },
  );

  it("the readable forms are unaffected by the stricter rule", () => {
    // The complement that keeps this from being a test that always fails the page: a complete
    // quantity still reads, in every shape the file prints one.
    for (const [label, expected] of [
      ["[2 markah]", 2],
      ["2 marks", 2],
      ["[10 marks]", 10],
      ["(1)", 1],
      ["2 markah", 2],
      ["7", 7],
    ] as const) {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 60 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted, label).toBe(true);
      if (!result.accepted) continue;
      expect(result.content.unreadableMarks, label).toEqual([]);
      expect(result.content.blocks[0]!.observations, label).toEqual([
        { observationId: "obs:i:2", role: "maximum", label, value: expected },
      ]);
    }
  });
});

describe("the printed role depends on the paper, not on the parser", () => {
  const source = page([
    { text: "1(a)" },
    { text: "Nyatakan jenis sel.", width: 120 },
    { text: "[2 marks]", x: 470, width: 44 },
    { text: "(i)", x: 90, baselineY: 640 },
  ]);

  it("a question paper's printed allocation is question_allocation", () => {
    // A bare number on a question page is the printed allocation, so it is stored as one.
    const questionPage = page([
      { text: "1(a)" },
      { text: "Nyatakan jenis sel.", width: 120 },
      { text: "2", x: 500 },
    ]);
    const result = build({
      page: questionPage,
      slot: "question",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.blocks[0]!.observations).toEqual([
      { observationId: "obs:i:2", role: "question_allocation", label: "2", value: 2 },
    ]);
  });

  it("a scheme page's mark cell is a criterion, and its total stays a maximum", () => {
    // Its own page, because this test needs a genuine CRITERION cell as well as a total. The
    // shared `source` page carries `(i)` in that slot, and since round 5 an explicitly
    // assigned identifier is reported rather than skipped (§16j's invariant), which is a
    // different assertion from this one.
    const scheme = page([
      { text: "1(a)" },
      { text: "Nyatakan jenis sel.", width: 120 },
      { text: "[2 marks]", x: 470, width: 44 },
      { text: "1", x: 533 },
    ]);
    const result = build({
      page: scheme,
      slot: "scheme",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:3"], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    // `[2 marks]` is a readable printed total, so it is stored as a maximum with the value
    // the cell prints — not guessed, and not failed; `1` is a criterion with its own role.
    expect(result.content.unreadableMarks).toEqual([]);
    expect(result.content.blocks[0]!.observations).toEqual([
      { observationId: "obs:i:2", role: "maximum", label: "[2 marks]", value: 2 },
      { observationId: "obs:i:3", role: "criterion", label: "1", value: 1 },
    ]);
  });

  it("a scheme page's bare cells keep their own roles", () => {
    const bare = page([
      { text: "(a)" },
      { text: "Answer text", width: 120 },
      { text: "1", x: 482 },
      { text: "10", x: 533 },
    ]);
    const result = build({
      page: bare,
      slot: "scheme",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: ["i:3"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.blocks[0]!.observations.map((entry) => [entry.role, entry.value])).toEqual([
      ["maximum", 10],
      ["criterion", 1],
    ]);
  });
});

// ---------------------------------------------------------------------------
// Unreadable printed labels: reported, never silently dropped.
// ---------------------------------------------------------------------------

describe("a printed mark whose value cannot be read is reported (decisions §3)", () => {
  it("a short printed label with no bare number is unreadable, not absent", () => {
    const source = page([
      { text: "(a)" },
      { text: "Answer text" },
      { text: "[?]", x: 470, width: 20 },
    ]);
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    // The cell is reported as unreadable, and NOT committed as a criterion of any value.
    expect(result.content.unreadableMarks).toEqual([{ itemId: "i:2", label: "[?]", value: null }]);
    expect(result.content.blocks[0]!.observations).toEqual([]);
  });

  it("an unreadable TOTAL is reported too, not just an unreadable criterion", () => {
    const source = page([
      { text: "(a)" },
      { text: "Answer text" },
      { text: "[? markah]", x: 500, width: 40 },
    ]);
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.unreadableMarks).toEqual([{ itemId: "i:2", label: "[? markah]", value: null }]);
  });

  it("prose that contains a digit is not a mark cell at all", () => {
    // The longest audited mark label is 10 characters and the shortest scheme answer line is
    // 18, so an answer line is never mistaken for an unreadable mark.
    const source = page([
      { text: "(a)" },
      { text: "Answer text" },
      { text: "Menyatakan 2 fungsi utama akar tumbuhan", x: 133, width: 200 },
    ]);
    const result = build({
      page: source,
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: ["i:2"],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.unreadableMarks).toEqual([]);
    expect(result.content.blocks[0]!.observations).toEqual([]);
  });

  it("only a mark-shaped cell is ever treated as a mark", () => {
    // A table of every shape the rule has to tell apart. Widening the rule must break a row
    // here, which is what keeps "short and unreadable" from becoming "any short text".
    const cases: { text: string; expected: PrintedMarkExpectation }[] = [
      // A printed number is READ, however it is printed. Review round 2: the previous table
      // pinned `[2 markah]` and `(1)` as unreadable, which is how two pages with a legible
      // maximum ended up failing. Every row here is a value the file actually prints.
      { text: "2", expected: "value:2" },
      { text: "10", expected: "value:10" },
      { text: "[2 markah]", expected: "value:2" },
      // Review round 3: a quantity the file marks as uncertain is NOT a value. These were
      // committed as `2` before the fix.
      { text: "[2? markah]", expected: "unreadable" },
      { text: "[?2 markah]", expected: "unreadable" },
      { text: "[ 2 ? ]", expected: "unreadable" },
      // Review round 4: three more forms an ASSIGNED maximum must not turn into a guess or a
      // vanished cell. `2? marks` was prose, so the assigned item disappeared; the two
      // bracketed forms committed a definite 2 out of an ambiguous or two-number quantity.
      { text: "2? marks", expected: "unreadable" },
      { text: "[2\uFFFD markah]", expected: "unreadable" },
      { text: "[2 + 2 markah]", expected: "unreadable" },
      { text: "[2 / 3 markah]", expected: "unreadable" },
      { text: "(1)", expected: "value:1" },
      { text: "2 markah", expected: "value:2" },
      { text: "2 marks", expected: "value:2" },
      { text: "[10 marks]", expected: "value:10" },
      // Genuinely unreadable: mark-shaped, no number printed. This is the case decisions §3
      // says must fail the page rather than disappear.
      { text: "[? markah]", expected: "unreadable" },
      { text: "[?]", expected: "unreadable" },
      { text: "[ markah ]", expected: "unreadable" },
      // Not marks: an identifier, a bracketed word, prose, an answer label, a numbered
      // sub-part and a sentence that merely contains a digit.
      { text: "(a)", expected: "not-a-mark" },
      { text: "(i)", expected: "not-a-mark" },
      { text: "(betul)", expected: "not-a-mark" },
      { text: "Answer text", expected: "not-a-mark" },
      { text: "J :", expected: "not-a-mark" },
      { text: "2a", expected: "not-a-mark" },
      { text: "Nyatakan dua fungsi akar.", expected: "not-a-mark" },
      { text: "Menyatakan 2 fungsi utama akar tumbuhan", expected: "not-a-mark" },
    ];
    const built = page(cases.map((entry) => ({ text: entry.text })));
    for (const [index, entry] of cases.entries()) {
      const mark = readPrintedMark(built.items[index]!, MAX_LABEL);
      if (entry.expected === "not-a-mark") {
        expect(mark, entry.text).toBeNull();
      } else if (entry.expected === "unreadable") {
        expect(mark, entry.text).toEqual({ itemId: `i:${index}`, label: entry.text, value: null });
      } else {
        expect(mark?.value, entry.text).toBe(Number(entry.expected.split(":")[1]));
      }
    }
  });

  it("readPrintedMark classifies a bare number, a short label and prose", () => {
    const items = page([{ text: "12" }, { text: "[2 markah]" }, { text: "Nyatakan tiga contoh." }]).items;
    expect(readPrintedMark(items[0]!, MAX_LABEL)).toEqual({ itemId: "i:0", label: "12", value: 12 });
    expect(readPrintedMark(items[1]!, MAX_LABEL)).toEqual({
      itemId: "i:1",
      label: "[2 markah]",
      value: 2,
    });
    expect(readPrintedMark(items[2]!, MAX_LABEL)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The body fallback must not invent a mark — especially not the question number.
// ---------------------------------------------------------------------------

describe("with no mark list, the body is read without mistaking its identifier for a mark", () => {
  it("a question paper's own number item is not read as its allocation", () => {
    const source = page([
      { text: "(a)" },
      { text: "Answer text", width: 120 },
      { text: "2", x: 500 },
    ]);
    const result = build({
      page: source,
      slot: "question",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1", "i:2"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    // `2` IS a printed allocation here, but it is a separate cell from the identifier, so it
    // is kept — what must never happen is the identifier `(a)` being read as a mark.
    expect(result.content.blocks[0]!.number).toBe("(a)");
    expect(result.content.blocks[0]!.observations.map((entry) => entry.label)).toEqual(["2"]);
    expect(result.content.blocks[0]!.observations.every((entry) => entry.label !== "(a)")).toBe(true);
  });

  it("when the identifier is a bare number, that item is the number and not a mark", () => {
    const source = page([
      { text: "1" },
      { text: "Nyatakan", width: 60 },
    ]);
    const result = build({
      page: source,
      slot: "question",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.blocks[0]!.number).toBe("1");
    expect(result.content.blocks[0]!.observations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Review round 4: an ASSIGNED mark must not vanish or guess (three more forms).
// ---------------------------------------------------------------------------

describe("an assigned maximum that is not ONE number fails visibly, never vanishes", () => {
  /**
   * The reviewer's three cases, each explicitly assigned as a printed maximum on a real page,
   * each of which previously committed a WRONG page: `2? marks` was read as prose, so the
   * assigned item silently disappeared and the page committed with no maximum at all; the two
   * bracketed forms yielded a definite `2` from a quantity the file marks as ambiguous or that
   * prints two numbers. All three must keep their label and fail `null_mark_value`.
   *
   * Nothing here is a parser-only check: `build()` runs the same validate → normalise path the
   * page Task runs, so a cell that vanished would show as an empty observation list rather than
   * as an unreadable one.
   */
  it.each(["2? marks", "[2\uFFFD markah]", "[2 + 2 markah]", "[2 / 3 markah]"])(
    "%s is an unreadable maximum with its label kept, not a commit and not a silence",
    (label) => {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 70 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted).toBe(true);
      if (!result.accepted) return;
      // No maximum was invented from the ambiguous or two-number quantity.
      expect(result.content.blocks[0]!.observations).toEqual([]);
      // The cell is REPORTED with its label verbatim: it did not vanish as prose would.
      expect(result.content.unreadableMarks).toEqual([
        { itemId: "i:2", label, value: null },
      ]);
    },
  );

  it("the readable forms are untouched by the stricter grammar", () => {
    for (const [label, expected] of [
      ["[2 markah]", 2],
      ["2 marks", 2],
      ["[10 marks]", 10],
      ["(1)", 1],
      ["2 markah", 2],
      ["7", 7],
    ] as const) {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 60 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted, label).toBe(true);
      if (!result.accepted) continue;
      expect(result.content.unreadableMarks, label).toEqual([]);
      expect(result.content.blocks[0]!.observations, label).toEqual([
        { observationId: "obs:i:2", role: "maximum", label, value: expected },
      ]);
    }
  });

  it("prose and identifiers are not marks when SCANNED, and are rejected when ASSIGNED", () => {
    // Two different questions, and round 5 was caused by conflating them:
    //
    // * **Scanning** unassigned body text, a prose line or an identifier is simply not a mark.
    //   That is what keeps a question number from becoming a criterion (the case below).
    // * **Assignment** is a claim by the model that this item IS a mark or total. If the cell
    //   is prose or an identifier, that claim is wrong and must be rejected — storing nothing
    //   AND dropping nothing, which is what `unreadableMarks` makes visible (§16j).
    //
    // The previous version of this test asserted the scanning answer for an ASSIGNED item,
    // which is exactly the silent-skip path the review reproduced.
    for (const label of ["(a)", "(i)", "Answer text", "J :", "Nyatakan dua fungsi."]) {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 80 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          // ASSIGNED as a total: the claim must be rejected visibly.
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted, label).toBe(true);
      if (!result.accepted) continue;
      // Not stored as a mark…
      expect(result.content.blocks[0]!.observations, label).toEqual([]);
      // …and not silently dropped: the contradiction is named.
      expect(result.content.unreadableMarks.map((mark) => mark.itemId), label).toEqual(["i:2"]);
    }

    // And the SCANNING behaviour is unchanged: with no mark lists at all, a prose body item is
    // not reported as unreadable.
    const scanned = page([
      { text: "(a)" },
      { text: "Answer text", width: 120 },
      { text: "Nyatakan dua fungsi.", x: 470, width: 120 },
    ]);
    const result = build({
      page: scanned,
      slot: "scheme",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: ["i:2"],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.unreadableMarks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The explicit-assignment invariant (review round 5).
// ---------------------------------------------------------------------------

describe("an ASSIGNED cell yields a value or is reported — never silently skipped", () => {
  /**
   * The reviewer's four reproduced forms, at the normaliser level: `? marks`, `?2 marks`,
   * `\uFFFD marks` and `[\uFFFD]` were each explicitly assigned as a printed maximum, and all
   * four pages committed with **zero** maximum observations because `addMarks()` did
   * `if (!mark) continue`.
   *
   * This suite deliberately does NOT enumerate character spellings as its main claim — that is
   * what made rounds 3–4 fix one spelling at a time. It asserts the INVARIANT: whatever the cell
   * says, an assigned item is either stored with a value or reported in `unreadableMarks`.
   */
  it.each(["? marks", "?2 marks", "\uFFFD marks", "[\uFFFD]", "marks", "[ ]", "?", "\uFFFD"])(
    "%s assigned as a maximum is reported, not dropped",
    (label) => {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 60 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted, label).toBe(true);
      if (!result.accepted) return;
      // Nothing was stored as if it had been read…
      expect(result.content.blocks[0]!.observations, label).toEqual([]);
      // …and the assigned cell is NAMED, so the page can fail with it rather than without it.
      expect(result.content.unreadableMarks, label).toEqual([
        { itemId: "i:2", label, value: null },
      ]);
    },
  );

  it("an assigned cell that is genuine prose or an identifier is REJECTED, not stored", () => {
    // The reviewer's explicit instruction: "if the model assigned genuine prose or an
    // identifier, reject that assignment rather than storing a mark or dropping it silently".
    for (const label of ["Nyatakan dua fungsi akar.", "(b)", "Answer line", "J :"]) {
      const source = page([
        { text: "(a)" },
        { text: "Answer text", width: 120 },
        { text: label, x: 470, width: 140 },
      ]);
      const result = build({
        page: source,
        slot: "scheme",
        reply: {
          sectionItemIds: [],
          blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        },
      });
      expect(result.accepted, label).toBe(true);
      if (!result.accepted) continue;
      // Not stored as a mark…
      expect(result.content.blocks[0]!.observations, label).toEqual([]);
      // …and not silently dropped: the contradiction is visible.
      expect(result.content.unreadableMarks.map((mark) => mark.itemId), label).toEqual(["i:2"]);
    }
  });

  it("the body heuristic is unaffected: an UNASSIGNED non-mark stays unread", () => {
    // Keep the heuristic exactly as it was. With no mark lists at all, a body item that is not
    // a mark is not reported as unreadable — the invariant is about assignment, not scanning.
    const source = page([
      { text: "(a)" },
      { text: "Answer text", width: 120 },
      { text: "Nyatakan dua fungsi akar.", x: 470, width: 140 },
      { text: "2", x: 533, width: 6 },
    ]);
    const result = build({
      page: source,
      slot: "scheme",
      reply: {
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: ["i:2", "i:3"],
        confidence: 0.9,
      },
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.content.unreadableMarks).toEqual([]);
    expect(result.content.blocks[0]!.observations).toEqual([]);
  });
});
