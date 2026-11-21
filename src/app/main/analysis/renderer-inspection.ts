/**
 * What main needs to know about a page before routing it (contract §4.1).
 *
 * A page's routing evidence is its `showText` count, and its frame is its size plus its
 * `/Rotate`. Both are read by the renderer's PDF.js (main does not re-parse the document for
 * this), and both travel as this small object — no pixels, no text, no path.
 *
 * The shape lives in its own module because three layers use it (the renderer's answer, the
 * session service's waiter, the page task's input) and none of them should import another
 * layer's implementation to name it.
 */

export interface PageInspection {
  /** `q:07` / `s:03`, the same address the page document uses. */
  readonly pageKey: string;
  /** `showText` + `showSpacedText` operators on the page: the routing evidence. */
  readonly textRuns: number;
  /** The page's UNROTATED width in points. */
  readonly widthPt: number;
  /** The page's UNROTATED height in points. */
  readonly heightPt: number;
  /** `/Rotate` in degrees: 0, 90, 180 or 270. */
  readonly rotation: number;
}
