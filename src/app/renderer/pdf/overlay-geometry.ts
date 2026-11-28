/**
 * Turning a stored box into pixels, in the one place that is allowed to do it.
 *
 * This is the implementation of owner decision §33.1, which retracted contract §12's claim that
 * "the stored value is already points". A stored `Box` names its own frame in `Box.unit`, and the
 * **reader** converts; no producer gains a conversion.
 *
 * Why it matters at this exact line of code: a `normalised` box is 0–1 and a `pdf-points` box is
 * hundreds. Multiplying a normalised box by the viewer's scale draws a 0.4×0.4 px rectangle in the
 * page's top-left corner — which looks like "no overlay yet" rather than like a bug. Multiplying a
 * points box by a page width draws it off the page. Neither failure throws, so the arithmetic is
 * stated once, here, and tested against real numbers.
 *
 * The frames, both stated in the same terms so they can be compared:
 *
 * | `unit` | Origin | Extent | Rotation |
 * |---|---|---|---|
 * | `pdf-points` | top-left of the page | PDF points | already applied — the stored box is in the page's DISPLAYED frame |
 * | `normalised` | top-left of the page | 0–1 of the page's displayed size | not applicable; it is relative |
 *
 * `PageGeometry.width/height` from the viewer are the **displayed** size at scale 1
 * (`getViewport({ scale: 1 })` applies `/Rotate`), which is exactly the frame a `pdf-points` box is
 * stored in. That is why one size serves both units and why no rotation maths appears here: the
 * rotation was resolved when the box was measured (contract §3.3, `page-frame.ts`).
 */

import type { Box } from "@shared/analysis.js";

/** The page's own displayed size at scale 1, in CSS points, plus the viewer's current scale. */
export interface OverlayFrame {
  /** The page's displayed width in points, rotation applied. */
  readonly pageWidthPt: number;
  /** The page's displayed height in points, rotation applied. */
  readonly pageHeightPt: number;
  /**
   * The viewer's current scale (CSS pixels per point).
   *
   * The controller computes it as `fitScale * zoom`, so it is the same factor the canvas was
   * drawn at. Using the wrapper's measured size instead would drift from the canvas by a rounding
   * pixel and would need the wrapper's border/padding to be re-derived here.
   */
  readonly scale: number;
}

/** A rectangle in CSS pixels, relative to the page wrapper's top-left corner. */
export interface OverlayRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Why a box could not be placed. Returned rather than thrown: a box that cannot be drawn is one
 * box, not a broken viewer, and the caller decides whether to skip it or report it.
 */
export type OverlayRejection =
  /** The page's own size is unknown (a page that failed to load). */
  | "no_page_geometry"
  /** The viewer's scale is not a usable positive number. */
  | "no_scale"
  /** The box's `unit` is not one this module knows. */
  | "unknown_unit"
  /** The page size is not positive, so a normalised box has nothing to be a fraction of. */
  | "invalid_page_size";

export type OverlayPlacement =
  | { readonly ok: true; readonly rect: OverlayRect }
  | { readonly ok: false; readonly reason: OverlayRejection };

/**
 * Convert one stored box into a CSS-pixel rectangle.
 *
 * A reader with no usable page geometry **refuses** instead of assuming a size (owner §33.1): a
 * guessed page size produces a plausible-looking box in the wrong place, which is worse than no
 * box at all, because the user would trust it.
 */
export function placeBox(box: Box, frame: OverlayFrame | null): OverlayPlacement {
  if (!frame) return { ok: false, reason: "no_page_geometry" };
  if (!(frame.scale > 0) || !Number.isFinite(frame.scale)) return { ok: false, reason: "no_scale" };
  if (
    !(frame.pageWidthPt > 0) ||
    !(frame.pageHeightPt > 0) ||
    !Number.isFinite(frame.pageWidthPt) ||
    !Number.isFinite(frame.pageHeightPt)
  ) {
    return { ok: false, reason: "invalid_page_size" };
  }

  switch (box.unit) {
    case "pdf-points":
      // Already in the page's displayed frame at scale 1: one multiplication, nothing else.
      return { ok: true, rect: scaled(box, frame.scale) };
    case "normalised":
      // A fraction of the page's displayed size, then the viewer's scale.
      return {
        ok: true,
        rect: scaled(
          {
            x: box.x * frame.pageWidthPt,
            y: box.y * frame.pageHeightPt,
            width: box.width * frame.pageWidthPt,
            height: box.height * frame.pageHeightPt,
          },
          frame.scale,
        ),
      };
    default: {
      // A `unit` added to the type without a case here is a compile-time error at the switch's
      // exhaustiveness check below, and a runtime refusal if a value ever arrives from storage
      // written by a newer build.
      const exhaustive: never = box.unit;
      void exhaustive;
      return { ok: false, reason: "unknown_unit" };
    }
  }
}

function scaled(box: { x: number; y: number; width: number; height: number }, scale: number): OverlayRect {
  return {
    left: box.x * scale,
    top: box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  };
}

/**
 * Is a placed box inside its page, to within `tolerancePx`?
 *
 * Used by tests and by the self-review rather than by the renderer: a box that lands outside its
 * page is the visible symptom of a frame mix-up, and it is worth being able to assert on rather
 * than eyeball. A small tolerance is allowed because a real extraction can end a fraction of a
 * point outside the media box at the page's own edge.
 */
export function isInsidePage(rect: OverlayRect, frame: OverlayFrame, tolerancePx = 1): boolean {
  const pageWidth = frame.pageWidthPt * frame.scale;
  const pageHeight = frame.pageHeightPt * frame.scale;
  return (
    rect.left >= -tolerancePx &&
    rect.top >= -tolerancePx &&
    rect.left + rect.width <= pageWidth + tolerancePx &&
    rect.top + rect.height <= pageHeight + tolerancePx
  );
}
