/**
 * The structure reply: IDs and roles in, a validated assignment out (contract §16j).
 *
 * Both producers use one structure call whose wire shape is deliberately poor in
 * content: the model says **which items belong to which question block**, and nothing
 * else. No transcript, no box, no mark value, no figure text. Everything the page shows
 * comes from the page.
 *
 * This module is the validator. It is pure: a reply string plus the page's real item
 * identifiers go in, a typed result comes out. That is what makes every rejection class
 * testable without a model, a network or a clock.
 *
 * The four checks that matter, and why each one is a refusal rather than a repair:
 *
 * - **unknown** — an ID the page does not have. Accepting it would mean the block is
 *   built from something that is not on the page.
 * - **duplicate** — one item in two blocks (or in two roles of one block). Its text
 *   would appear twice in the transcript and its marks could be counted twice.
 * - **omitted** — an item neither assigned nor declared unassigned. Silence is the one
 *   failure mode that loses printed marks without a trace.
 * - **contradictory** — one item both body and mark, a roman child as a block number, a
 *   mark on a block with no body. Each would produce a page that looks valid and is not.
 *
 * Nothing here knows a section name, a mark policy or an exam board (spec §22 rules 3–4).
 */

/** Raw reply shapes accepted from a structure call, before validation. */
export interface RawStructureReply {
  readonly sectionItemIds?: unknown;
  readonly blocks?: unknown;
  readonly unassignedItemIds?: unknown;
  readonly confidence?: unknown;
}

export type StructureIssueCode =
  | "empty_model_result"
  | "unknown_item"
  | "duplicate_item"
  | "omitted_item"
  | "contradictory_assignment"
  | "malformed_output";

export interface StructureIssue {
  readonly code: StructureIssueCode;
  readonly message: string;
  /** True when re-asking could plausibly fix it (contract §16j). */
  readonly retryable: boolean;
}

/** One block, as the reply described it, with its items resolved to real ones. */
export interface StructureBlock {
  /**
   * The printed identifier, as printed on the block's own body item, or `null`.
   *
   * A reply may suggest one, but the value stored is the SOURCE item's text: an identifier
   * with no printed origin is not accepted (review finding 1).
   */
  readonly number: string | null;
  readonly bodyItemIds: readonly string[];
  /** Per-criterion mark cells (`question_allocation` on a question paper). */
  readonly markItemIds: readonly string[];
  /** Printed maximum/total cells (`maximum`). */
  readonly totalItemIds: readonly string[];
}

export interface StructureAssignment {
  readonly sectionItemIds: readonly string[];
  readonly blocks: readonly StructureBlock[];
  readonly unassignedItemIds: readonly string[];
  readonly confidence: number;
}

export type StructureResult =
  | { readonly ok: true; readonly value: StructureAssignment }
  | { readonly ok: false; readonly issue: StructureIssue };

function fail(code: StructureIssueCode, message: string, retryable = true): StructureResult {
  return { ok: false, issue: { code, message, retryable } };
}

/**
 * Parse a structure reply.
 *
 * The empty/null/vacuous case is the owner's guardrail (§19.3) and is **terminal**: an
 * endpoint that answered nothing did not answer, and re-paying for the same nothing is
 * not a repair. That is the same rule the vision reply follows, in one place per shape.
 */
export function parseStructureReply(text: string): { ok: true; value: RawStructureReply } | { ok: false; issue: StructureIssue } {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { ok: false, issue: { code: "empty_model_result", message: "The model returned an empty body.", retryable: false } };
  }
  if (trimmed === "null") {
    return { ok: false, issue: { code: "empty_model_result", message: "The model returned JSON null instead of a structure.", retryable: false } };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, issue: { code: "malformed_output", message: "The model reply was not valid JSON.", retryable: true } };
  }

  if (parsed === null) {
    return { ok: false, issue: { code: "empty_model_result", message: "The model returned JSON null instead of a structure.", retryable: false } };
  }
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, issue: { code: "malformed_output", message: "The model reply was not a JSON object.", retryable: true } };
  }
  const root = parsed as RawStructureReply;
  if (Object.keys(root).length === 0) {
    return { ok: false, issue: { code: "empty_model_result", message: "The model returned an empty JSON object.", retryable: false } };
  }
  return { ok: true, value: root };
}

/** Roman-numeral child marker at the end of a printed number: `1(c)(ii)`. */
const ROMAN_CHILD = /\((?=[ivx])[ivx]+\)$/i;

/**
 * Validate a parsed reply against the page's real items.
 *
 * `existingIds` is the complete, ordered set of item identifiers on the page. Order is
 * preserved throughout, so a rebuilt block reads in the page's own order rather than the
 * reply's.
 */
export function validateStructure(
  root: RawStructureReply,
  options: {
    readonly pageKey: string;
    readonly existingIds: readonly string[];
    /**
     * Each item's printed text, so a suggested block number can be checked against what the
     * page actually prints. When absent, no number is accepted at all — the caller then
     * derives it from the block's first body item instead of trusting the reply.
     */
    readonly sourceText?: Readonly<Record<string, string>>;
  },
): StructureResult {
  const known = new Set(options.existingIds);

  if (!Array.isArray(root.blocks)) {
    return fail("malformed_output", "The model reply did not include a blocks array.");
  }
  const confidence = root.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
    return fail("malformed_output", "The model reply did not include a numeric confidence.");
  }

  const sectionIds = readIds(root.sectionItemIds, "sectionItemIds");
  if (sectionIds.error !== null) return fail("malformed_output", sectionIds.error);
  const unassignedIds = readIds(root.unassignedItemIds, "unassignedItemIds");
  if (unassignedIds.error !== null) return fail("malformed_output", unassignedIds.error);

  const seen = new Map<string, string>();
  const claim = (itemId: string, where: string): StructureResult | null => {
    if (!known.has(itemId)) {
      return fail("unknown_item", `Block assignment named an item that is not on ${options.pageKey}.`);
    }
    const prior = seen.get(itemId);
    if (prior !== undefined) {
      return fail("duplicate_item", `One item on ${options.pageKey} was assigned twice (${prior} and ${where}).`);
    }
    seen.set(itemId, where);
    return null;
  };

  for (const itemId of sectionIds.list) {
    const refused = claim(itemId, "section heading");
    if (refused) return refused;
  }
  for (const itemId of unassignedIds.list) {
    const refused = claim(itemId, "unassigned");
    if (refused) return refused;
  }

  const blocks: StructureBlock[] = [];
  for (const [index, raw] of root.blocks.entries()) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return fail("malformed_output", `Block ${index} was not an object.`);
    }
    const block = raw as Record<string, unknown>;

    const number = block["number"];
    if (number !== undefined && number !== null) {
      if (typeof number !== "string" || number.trim().length === 0) {
        return fail("malformed_output", `Block ${index} had a non-text number.`);
      }
      // Romans group under their parent (spec §22 rule 9): a reply that promotes one is
      // structurally wrong, not merely unusual — the same rule as the vision validator.
      if (ROMAN_CHILD.test(number.trim())) {
        return fail("contradictory_assignment", `Block ${number} was reported as an independent roman sub-part.`);
      }
    }

    // A suggested identifier must be printable from the block's own items. The reply is
    // not trusted for identity: an identifier with no printed origin is exactly how an
    // invented `999(a)` reached a committed page (review finding 1). The check runs here,
    // where the source text is available, so a fabricated number is refused with the rest
    // of the structural problems and never reaches the normaliser.
    const suggested = typeof number === "string" ? number.trim() : null;
    if (suggested !== null && options.sourceText !== undefined) {
      const bodyText = readIds(block["bodyItemIds"], "body");
      if (bodyText.error !== null) return fail("malformed_output", bodyText.error);
      const printed = bodyText.list
        .map((itemId) => options.sourceText?.[itemId] ?? "")
        .some((text) => text.trim() === suggested);
      if (!printed) {
        return fail(
          "contradictory_assignment",
          `Block ${index} was given the number "${suggested}", which no item on ${options.pageKey} prints.`,
        );
      }
    }

    const body = readIds(block["bodyItemIds"], `Block ${index} bodyItemIds`);
    if (body.error !== null) return fail("malformed_output", body.error);
    const marks = readIds(block["markItemIds"], `Block ${index} markItemIds`);
    if (marks.error !== null) return fail("malformed_output", marks.error);
    const totals = readIds(block["totalItemIds"], `Block ${index} totalItemIds`);
    if (totals.error !== null) return fail("malformed_output", totals.error);

    if (body.list.length === 0) {
      // A mark with no question body is not a block: nothing can be boxed or tagged from
      // it, and accepting it would create a phantom unit downstream.
      return fail("contradictory_assignment", `Block ${index} had marks or totals but no body text.`);
    }

    for (const itemId of body.list) {
      const refused = claim(itemId, `block ${index} body`);
      if (refused) return refused;
    }
    for (const itemId of marks.list) {
      const refused = claim(itemId, `block ${index} mark`);
      if (refused) return refused;
    }
    for (const itemId of totals.list) {
      const refused = claim(itemId, `block ${index} total`);
      if (refused) return refused;
    }

    blocks.push({
      number: suggested,
      bodyItemIds: orderByPage(body.list, options.existingIds),
      markItemIds: orderByPage(marks.list, options.existingIds),
      totalItemIds: orderByPage(totals.list, options.existingIds),
    });
  }

  // Silence loses printed marks, so every item must be accounted for explicitly.
  for (const itemId of options.existingIds) {
    if (!seen.has(itemId)) {
      return fail(
        "omitted_item",
        `An item on ${options.pageKey} was neither assigned to a block nor listed as unassigned.`,
      );
    }
  }

  return {
    ok: true,
    value: {
      sectionItemIds: orderByPage(sectionIds.list, options.existingIds),
      blocks,
      unassignedItemIds: orderByPage(unassignedIds.list, options.existingIds),
      confidence,
    },
  };
}

function readIds(value: unknown, what: string): { list: readonly string[]; error: string | null } {
  if (value === undefined || value === null) return { list: [], error: null };
  if (!Array.isArray(value)) return { list: [], error: `${what} was not a list.` };
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0) {
      return { list: [], error: `${what} contained a non-text identifier.` };
    }
    out.push(item);
  }
  return { list: out, error: null };
}

/** Re-order assigned identifiers into the page's own order, so a block reads as printed. */
function orderByPage(ids: readonly string[], pageOrder: readonly string[]): string[] {
  const position = new Map(pageOrder.map((id, index) => [id, index]));
  return [...ids].sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
}
