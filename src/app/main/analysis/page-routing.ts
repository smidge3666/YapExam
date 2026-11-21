/**
 * Per-page path routing (contract §6 `digitalTextRunMin`, decisions §4).
 *
 * The decision is deterministic and cheap: count `showText` operators, compare to the
 * configured threshold. Measured on all 95 pages of the four papers: digital pages span
 * 72–290 runs, scanned pages 0–2, so 20 sits in an empty band of 70 (contract §6).
 *
 * **Gate 3b-i builds only the vision producer** (owner decision §19.1). This module is
 * honest about that: when the text layer says "digital" but no digital producer is
 * installed, the page is analysed by vision and the reason is recorded, rather than
 * pretending the routing rule ran or silently skipping the page. Gate 3b-ii installs the
 * digital producer; the test suite proves the flag is all that has to change.
 */

import type { PageApproach } from "@shared/analysis.js";

/** Which producers exist in this build. Vision only until Gate 3b-ii. */
export interface ProducerCapabilities {
  readonly vision: boolean;
  readonly digital: boolean;
}

export type RoutingReason = "no_text_layer" | "digital_text_layer" | "digital_path_not_built";

export interface RoutingDecision {
  /** The path actually used. */
  readonly approach: PageApproach;
  /** Why. Logged with the page, never guessed. */
  readonly reason: RoutingReason;
}

/**
 * Decide how to analyse one page.
 *
 * `textRuns` comes from the page's own PDF operator count, supplied by the renderer
 * together with the bitmap. It is never inferred from characters: a character-count
 * test misclassifies four pages that carry only a watermark (contract §6).
 */
export function decideApproach(input: {
  readonly textRuns: number;
  readonly digitalTextRunMin: number;
  readonly producers: ProducerCapabilities;
}): RoutingDecision {
  if (input.textRuns < input.digitalTextRunMin) {
    return { approach: "vision", reason: "no_text_layer" };
  }
  if (!input.producers.digital) {
    // Not a silent fallback: the caller records this reason with the page, so the
    // report and Gate 4 can show that a digital page was read by the vision path.
    return { approach: "vision", reason: "digital_path_not_built" };
  }
  return { approach: "digital", reason: "digital_text_layer" };
}
