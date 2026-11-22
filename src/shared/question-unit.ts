/**
 * The renderer's view of a stitched question unit (contract §2.4, §9).
 *
 * Types only, no runtime imports: this file is bundled into the renderer.
 *
 * It is a **separate type from the main-process `QuestionUnit`** on purpose, and not a
 * re-export of it. The service's type is free to grow storage-shaped fields; the wire type is
 * the surface a sandboxed renderer is allowed to see, and keeping them apart means a new main
 * field cannot silently reach the renderer just because it was convenient.
 *
 * Deliberately absent: any field named `key` (the logger redacts that name, contract §13), any
 * file path, any credential, and any rule content — nothing here knows what a "Bahagian" is
 * (spec §22 rules 3–4).
 */

import type { Box, PaperSlot } from "./analysis.js";
import type { DriftFlag } from "./pairing.js";

/** One page's contribution to a unit. There is deliberately no marks field. */
export interface UnitFragmentView {
  /** `<runId>/<pageKey>`, so a fragment names its own evidence. */
  readonly pageAddress: string;
  readonly pageKey: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  readonly box: Box;
  readonly pageHeightPt: number;
  readonly text: string | null;
}

/** One printed mark on a unit, with the page that printed it. */
export interface UnitMarkView {
  readonly role: string;
  readonly label: string;
  readonly value: number | null;
  readonly pageKey: string;
}

/** A stitched question unit as the renderer receives it. */
export interface QuestionUnitView {
  readonly unitId: string;
  readonly runId: string;
  readonly slot: PaperSlot;
  readonly fragments: readonly UnitFragmentView[];
  readonly romanChildren: readonly string[];
  readonly marks: readonly UnitMarkView[];
  /** Printed marks repeated on a continuation page; evidence, never added to `marks`. */
  readonly duplicateMarks: readonly UnitMarkView[];
  readonly stimulusRefs: readonly string[];
  readonly figureRefs: readonly string[];
  readonly sectionTag: string;
  readonly drift: readonly DriftFlag[];
}
