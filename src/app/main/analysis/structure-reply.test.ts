/**
 * The structure reply's four refusal classes (contract §16j).
 *
 * Each test is a counterexample the gate prompt names: **unknown**, **duplicate**,
 * **omitted** and **contradictory** identifiers. The point of all four is the same — a
 * reply that would make the page mean something the file does not say is refused, and the
 * page settles as a visible, retryable failure rather than a plausible-looking page.
 */

import { describe, expect, it } from "vitest";
import { parseStructureReply, validateStructure } from "./structure-reply.js";

const PAGE_KEY = "s:01";
/** A small page: an identifier, two body items and a mark cell. */
const ITEMS = ["i:0", "i:1", "i:2", "i:3"];

function reply(overrides: Record<string, unknown> = {}) {
  return {
    sectionItemIds: [],
    blocks: [
      { number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] },
    ],
    unassignedItemIds: ["i:3"],
    confidence: 0.9,
    ...overrides,
  };
}

const validate = (overrides: Record<string, unknown> = {}) =>
  validateStructure(reply(overrides), { pageKey: PAGE_KEY, existingIds: ITEMS });

describe("a well-formed structure reply is accepted and rebuilt from the page's order", () => {
  it("accepts an assignment where every item appears exactly once", () => {
    const result = validate();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.blocks).toHaveLength(1);
    expect(result.value.blocks[0]).toMatchObject({ number: "(a)", markItemIds: ["i:2"] });
    expect(result.value.unassignedItemIds).toEqual(["i:3"]);
  });

  it("re-orders identifiers into the page's own order, whatever order the reply used", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: ["i:1", "i:0"], markItemIds: [], totalItemIds: [] }],
      unassignedItemIds: ["i:3", "i:2"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.blocks[0]!.bodyItemIds).toEqual(["i:0", "i:1"]);
    expect(result.value.unassignedItemIds).toEqual(["i:2", "i:3"]);
  });

  it("accepts a block with no printed number, because some blocks print none", () => {
    const result = validate({
      blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.blocks[0]!.number).toBeNull();
  });
});

describe("unknown identifiers are refused", () => {
  it("a body item that is not on the page", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:999"], markItemIds: [], totalItemIds: [] }],
      unassignedItemIds: ["i:1", "i:2", "i:3"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("unknown_item");
    expect(result.issue.retryable).toBe(true);
  });

  it("a section heading item that is not on the page", () => {
    const result = validate({ sectionItemIds: ["i:42"] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("unknown_item");
  });
});

describe("duplicate identifiers are refused", () => {
  it("the same item in two blocks", () => {
    const result = validate({
      blocks: [
        { number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] },
        { number: "(b)", bodyItemIds: ["i:1"], markItemIds: [], totalItemIds: [] },
      ],
      unassignedItemIds: ["i:2", "i:3"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("duplicate_item");
  });

  it("the same item as body and as a mark — a contradictory assignment", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: ["i:0"], markItemIds: ["i:0"], totalItemIds: [] }],
      unassignedItemIds: ["i:1", "i:2", "i:3"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("duplicate_item");
  });

  it("the same item as body and as unassigned", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
      unassignedItemIds: ["i:1", "i:3"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("duplicate_item");
  });
});

describe("omitted identifiers are refused — silence must not lose printed marks", () => {
  it("an item in neither a block nor the unassigned list", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
      unassignedItemIds: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("omitted_item");
    expect(result.issue.retryable).toBe(true);
  });

  it("an item left out because the reply used a different identifier for it", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1", "i:2"], markItemIds: [], totalItemIds: [] }],
      unassignedItemIds: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("omitted_item");
  });
});

describe("contradictory assignments are refused", () => {
  it("a roman child promoted to a block of its own", () => {
    const result = validate({
      blocks: [{ number: "1(a)(ii)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("contradictory_assignment");
  });

  it("marks with no question body", () => {
    const result = validate({
      blocks: [{ number: "(a)", bodyItemIds: [], markItemIds: ["i:0"], totalItemIds: [] }],
      unassignedItemIds: ["i:1", "i:2", "i:3"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("contradictory_assignment");
  });
});

describe("a delivery failure is not a page (§19.3, unchanged for this wire)", () => {
  it("an empty body, null or {} is empty_model_result and is never retried", () => {
    for (const raw of ["", "   ", "null", "{}"]) {
      const parsed = parseStructureReply(raw);
      expect(parsed.ok, raw).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.issue.code).toBe("empty_model_result");
      expect(parsed.issue.retryable).toBe(false);
    }
  });

  it("unparseable JSON is malformed_output and is retried", () => {
    const parsed = parseStructureReply('{"blocks": [');
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.issue.code).toBe("malformed_output");
    expect(parsed.issue.retryable).toBe(true);
  });

  it("a non-object root is malformed", () => {
    const parsed = parseStructureReply("[1,2,3]");
    expect(parsed.ok).toBe(false);
  });

  it("a reply missing its blocks or confidence is malformed", () => {
    expect(validate({ blocks: undefined }).ok).toBe(false);
    expect(validate({ confidence: undefined }).ok).toBe(false);
  });

  it("a block list that is not a list of objects is malformed", () => {
    expect(validate({ blocks: ["i:0"] }).ok).toBe(false);
  });

  it("a role field is not part of this wire, so a reply carrying one is simply not read", () => {
    // The structure call cannot assign a mark role. A reply that volunteers one changes
    // nothing: the validator reads identifiers, and the host reads values from the file.
    const result = validate({
      blocks: [
        {
          number: "(a)",
          bodyItemIds: ["i:0", "i:1"],
          markItemIds: ["i:2"],
          totalItemIds: [],
          marks: [{ role: "maximum", value: 99 }],
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Nothing from the volunteered field reached the assignment.
    expect(JSON.stringify(result.value)).not.toContain("99");
  });
});
