/**
 * The structure call: one text-only request, IDs in, IDs out (contract §16j).
 *
 * Two properties are enforced here rather than by the prompt's good behaviour:
 *
 * 1. **No image.** The request body built here has no image part. A digital page's pixels
 *    are never rendered, so there is nothing to send; the type of `PageCallInput` still
 *    carries an image because it is the vision path's shape, so this module builds the
 *    structure input through its own narrow type instead.
 * 2. **No mark values.** Each item is reduced to `{ itemId, text, bold, underline }`
 *    before it leaves this module. The host reads a mark's value from the item itself, so
 *    a model that never sees the parsed number cannot copy it into a block.
 *
 * The call goes through the **same** `PageModelCaller` seam as the vision call, which is
 * what keeps credentials in one place and makes "0 paid calls" a property of the test
 * suite rather than of the environment (owner §21.1).
 */

import type { PageCallResult, PageModelCaller, PageModelTarget } from "./page-model-caller.js";
import type { NativeItem, NativePage } from "./native-page.js";

/** The item digest the structure call is allowed to see. Nothing else crosses. */
export interface StructureItemDigest {
  readonly itemId: string;
  readonly text: string;
  readonly bold: boolean;
  readonly underline: boolean;
}

/** What the model is sent, as JSON. Per `resources/agents/structure.md`. */
export interface StructureRequestPayload {
  readonly slot: "question" | "scheme";
  readonly pageNumber: number;
  readonly items: readonly StructureItemDigest[];
}

/** Build the digest: text and formatting only, no mark values, no geometry. */
export function structureDigest(items: readonly NativeItem[]): StructureItemDigest[] {
  return items.map((item) => ({
    itemId: item.itemId,
    text: item.text,
    bold: item.bold,
    underline: item.underline,
  }));
}

/** The JSON body that goes in the prompt's payload section. */
export function structurePayload(page: NativePage, slot: "question" | "scheme"): StructureRequestPayload {
  return {
    slot,
    pageNumber: page.pageNumber,
    items: structureDigest(page.items),
  };
}

/**
 * The prompt text for one structure call.
 *
 * The role prompt file is the authority on the wire shape; this function only appends
 * the page's own digest, so a prompt edit takes effect without touching TypeScript
 * (contract §16e) and the digest is never described in code.
 */
export function structurePromptText(promptText: string, page: NativePage, slot: "question" | "scheme"): string {
  return `${promptText}\n\n## This page\n\n\`\`\`json\n${JSON.stringify(structurePayload(page, slot))}\n\`\`\``;
}

/**
 * Ask for one page's structure.
 *
 * Returns the model's raw text; validation and rebuilding from source items happen in
 * `structure-reply.ts` and `page-normaliser.ts`, so a malformed reply is a value here
 * rather than an exception that could be swallowed.
 */
export function requestStructure(input: {
  readonly caller: PageModelCaller;
  readonly target: PageModelTarget;
  readonly promptText: string;
  readonly page: NativePage;
  readonly slot: "question" | "scheme";
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly slowWarnMs: number;
  readonly onSlow?: (elapsedMs: number) => void;
}): Promise<PageCallResult> {
  // `callText`, not `call`: the text-only seam has no image field, so a digital page's
  // pixels cannot be sent even by mistake (contract §16j).
  return input.caller.callText(input.target, {
    promptText: structurePromptText(input.promptText, input.page, input.slot),
    signal: input.signal,
    timeoutMs: input.timeoutMs,
    slowWarnMs: input.slowWarnMs,
    ...(input.onSlow ? { onSlow: input.onSlow } : {}),
  });
}
