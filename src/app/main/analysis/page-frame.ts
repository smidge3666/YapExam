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
 * Every case below is derived from the definition, not tuned:
 *
 * | Rotation | Displayed size | A print point (x, y) appears at |
 * |---|---|---|
 * | 0° | W × H | (x, H − y) |
 * | 90° | H × W | (H − y, W − x) |
 * | 180° | W × H | (W − x, y) |
 * | 270° | H × W | (y, x) |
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

/** How a page is laid out: its unrotated size and its `/Rotate` value. */
export interface PageFrame {
  /** Unrotated width in points (the PDF's `MediaBox` width). */
  readonly widthPt: number;
  /** Unrotated height in points. */
  readonly heightPt: number;
  /** Degrees clockwise: 0, 90, 180 or 270. */
  readonly rotation: number;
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
  switch (rotation) {
    case 0:
      return { x: point.x, y: h - point.y };
    case 90:
      return { x: h - point.y, y: w - point.x };
    case 180:
      return { x: w - point.x, y: point.y };
    case 270:
      return { x: point.y, y: point.x };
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
  const inverse = (point: { readonly x: number; readonly y: number }): { readonly x: number; readonly y: number } => {
    switch (rotation) {
      case 0:
        return { x: point.x, y: h - point.y };
      case 90:
        return { x: w - point.y, y: h - point.x };
      case 180:
        return { x: w - point.x, y: point.y };
      case 270:
        return { x: point.y, y: point.x };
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
