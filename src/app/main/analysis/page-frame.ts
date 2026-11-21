/**
 * The one place print-space coordinates become viewer coordinates (review finding 3).
 *
 * A PDF's own text transform is in **print space**: origin bottom-left, y increasing
 * upwards, in points, on the unrotated page. The overlay, Phase 2's viewer and therefore a
 * stored `pdf-points` box use the **viewer frame**: origin top-left, y increasing downwards,
 * on the page *as displayed* (rotation applied).
 *
 * The previous implementation was `y = pageHeight − (baseline + height)`, which is correct
 * only for rotation 0 and for a box whose y is measured from the bottom. That is not enough:
 * a page may carry `/Rotate 90`, and a scanned set can mix rotations. This module converts
 * a print-space rectangle through an explicit transform, so rotation is visible and testable
 * instead of being an assumption.
 *
 * Every case below is derived from PDF.js's own `PageViewport` transform, which is the thing
 * the viewer actually draws with, so "matches the viewer" is checkable rather than asserted:
 *
 * | Rotation | Displayed size | Transform | A print point (x, y) appears at |
 * |---|---|---|---|
 * | 0° | W × H | `[1, 0, 0, −1, −x0, y1]` | (x − x0, y1 − y) |
 * | 90° | H × W | `[0, 1, 1, 0, −y0, −x0]` | (y − y0, x − x0) |
 * | 180° | W × H | `[−1, 0, 0, 1, x1, y0]` | (x1 − x, y − y0) |
 * | 270° | H × W | `[0, −1, −1, 0, y1, x1]` | (y1 − y, x1 − x) |
 *
 * Review round 2 caught the previous table with 90° and 270° **swapped** — 90° was written as
 * `(H − y, W − x)`, which is PDF.js's 270°, so every box on a `/Rotate 90` page was misplaced
 * (a reviewer-measured `(430, 306.9)` where the viewer draws `(400, 200)`). The table above is
 * read off `PageViewport.transform`, and `native-pdf.test.ts` now compares against
 * `getViewport()` itself for all four rotations rather than against a second copy of this code.
 *
 * `x0`/`y0` are the view box's own origin. They are not always zero — a cropped or offset
 * `MediaBox`/`CropBox` starts elsewhere — which is why the frame carries them instead of
 * assuming `(0, 0)`.
 *
 * For a rectangle, the print-space *top* edge is `y + height`; each corner is transformed
 * and the result is the axis-aligned box around them, so the conversion is correct for
 * every rotation without special-casing which edge is which.
 */

import type { Box } from "@shared/analysis.js";

/** A rectangle in print space: bottom-left origin, y up, points. */
export interface PrintRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How a page is laid out: its unrotated size, its view-box origin and its `/Rotate`. */
export interface PageFrame {
  /** Unrotated width in points (the view box's width). */
  readonly widthPt: number;
  /** Unrotated height in points. */
  readonly heightPt: number;
  /** Degrees clockwise: 0, 90, 180 or 270. */
  readonly rotation: number;
  /** The view box's left edge (default 0). */
  readonly originX?: number;
  /** The view box's bottom edge (default 0). */
  readonly originY?: number;
}

/** Normalise any `/Rotate` value onto {0, 90, 180, 270}. */
export function normaliseRotation(rotation: number): 0 | 90 | 180 | 270 {
  const normalised = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  return normalised as 0 | 90 | 180 | 270;
}

/** The page's size **as displayed**, after rotation. */
export function displayedSize(frame: PageFrame): { readonly widthPt: number; readonly heightPt: number } {
  const rotation = normaliseRotation(frame.rotation);
  return rotation === 90 || rotation === 270
    ? { widthPt: frame.heightPt, heightPt: frame.widthPt }
    : { widthPt: frame.widthPt, heightPt: frame.heightPt };
}

/** One print-space point in the viewer frame. */
function transformPoint(
  point: { readonly x: number; readonly y: number },
  frame: PageFrame,
): { readonly x: number; readonly y: number } {
  const rotation = normaliseRotation(frame.rotation);
  const { widthPt: w, heightPt: h } = frame;
  const x0 = frame.originX ?? 0;
  const y0 = frame.originY ?? 0;
  // The four cases below are `PageViewport.transform` applied to a point, written out.
  switch (rotation) {
    case 0:
      return { x: point.x - x0, y: y0 + h - point.y };
    case 90:
      return { x: point.y - y0, y: point.x - x0 };
    case 180:
      return { x: x0 + w - point.x, y: point.y - y0 };
    case 270:
      return { x: y0 + h - point.y, y: x0 + w - point.x };
  }
}

/**
 * Convert a print-space rectangle into a stored `pdf-points` box (top-left, displayed).
 *
 * All four corners are transformed, then the axis-aligned hull is taken. That is what makes
 * a single function correct for all four rotations: no branch has to decide which edge plays
 * the role of "top".
 *
 * A rectangle is axis-aligned in print space, so at rotation 0 or 180 the result is exactly
 * `width` × `height`; taking a hull of four transformed corners introduces float noise
 * (`123.60000000000002`) for no reason. The size is therefore carried across verbatim for
 * the two rotations that preserve axes, and computed from the corners for 90/270 where the
 * width genuinely becomes the height.
 */
export function toViewerBox(rect: PrintRect, frame: PageFrame): Box {
  const corners = [
    transformPoint({ x: rect.x, y: rect.y }, frame),
    transformPoint({ x: rect.x + rect.width, y: rect.y }, frame),
    transformPoint({ x: rect.x, y: rect.y + rect.height }, frame),
    transformPoint({ x: rect.x + rect.width, y: rect.y + rect.height }, frame),
  ];
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const rotation = normaliseRotation(frame.rotation);
  const swaps = rotation === 90 || rotation === 270;
  return {
    unit: "pdf-points",
    x: minX,
    y: minY,
    width: Math.max(swaps ? Math.max(...xs) - minX : rect.width, 0),
    height: Math.max(swaps ? Math.max(...ys) - minY : rect.height, 0),
  };
}

/**
 * Convert a stored `pdf-points` box back into print space.
 *
 * Needed by the figure/block enclosure rules, which compare a picture's placement (print
 * space, from the content stream) with a stored block box (viewer frame). Converting one
 * side once is the alternative to comparing two different frames, which is how the review
 * found a figure at x=400 pt "inside" a block ending at x=297.6 pt.
 */
export function fromViewerBox(box: Box, frame: PageFrame): PrintRect {
  const rotation = normaliseRotation(frame.rotation);
  const { widthPt: w, heightPt: h } = frame;
  const x0 = { originX: frame.originX ?? 0, originY: frame.originY ?? 0 };
  const inverse = (point: { readonly x: number; readonly y: number }): { readonly x: number; readonly y: number } => {
    switch (rotation) {
      case 0:
        return { x: point.x + x0.originX, y: x0.originY + h - point.y };
      case 90:
        return { x: point.y + x0.originX, y: point.x + x0.originY };
      case 180:
        return { x: x0.originX + w - point.x, y: point.y + x0.originY };
      case 270:
        return { x: x0.originX + w - point.y, y: x0.originY + h - point.x };
    }
  };
  const corners = [
    inverse({ x: box.x, y: box.y }),
    inverse({ x: box.x + box.width, y: box.y }),
    inverse({ x: box.x, y: box.y + box.height }),
    inverse({ x: box.x + box.width, y: box.y + box.height }),
  ];
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    x: minX,
    y: minY,
    width: Math.max(Math.max(...xs) - minX, 0),
    height: Math.max(Math.max(...ys) - minY, 0),
  };
}
