import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";

/** Fit the selected column inside the padded reading width. Height never limits scale. */
export function focusZoom(pageWidth: number, widest: number, width: number, left: number, right: number, previous?: number): number {
  const span = right - left;
  if (!(pageWidth > 0 && widest >= pageWidth && width > 0 && left >= 0 && right <= 1.000001 && span > 0)) return 1;
  const fit = widest / pageWidth;
  const margin = Math.min(24, width * .05);
  const desired = fit * (span >= .8 ? 1 : (1 - 2 * margin / width) / span);
  const zoom = Math.min(C.zoomSteps.at(-1)!, Math.max(1, desired));
  // Retain the last scale only while both edges still have breathing room.
  const stable = previous && span < .8 && Math.abs(previous / zoom - 1) <= .05 &&
    previous * span / fit <= 1 - margin / width ? previous : zoom;
  return Math.round(stable * 100) / 100;
}

export type RegionFraming = {
  focus?: boolean;
  /** Re-read clearance after a pane resize or orientation change. */
  measureInsets?: () => { top: number; bottom?: number };
  bottom?: number;
  /** Optional ending page and bottom fraction for cross-page framing across adjacent pages. */
  endPage?: number;
  endBottom?: number;
  bottomOffset?: number;
  left?: number;
  right?: number;
  overflow?: "top" | "bottom";
  align?: "center" | "top";
};

/** Pixel offset from the viewport top for a known pixel span height (single-page or cross-page). */
export function regionRevealOffsetForSpan(heightPx: number, topOffset: number, region: RegionFraming | undefined,
    clientHeight: number): number {
  if (!Number.isFinite(heightPx) || heightPx < 0 || !Number.isFinite(clientHeight) || clientHeight <= 0 ||
      !Number.isFinite(region?.bottomOffset ?? 0)) return topOffset;
  const insetTop = Math.min(clientHeight, Math.max(0, topOffset));
  const insetBottom = Math.min(Math.max(0, clientHeight - insetTop), clientHeight * .6,
    Math.max(0, region?.bottomOffset ?? 0));
  const usableHeight = Math.max(0, clientHeight - insetTop - insetBottom);
  if (region?.align === "top") return insetTop;
  if (heightPx > usableHeight) return region?.overflow === "bottom" ? insetTop + usableHeight - heightPx : insetTop;
  return insetTop + (usableHeight - heightPx) / 2;
}

/** Pixel offset from the viewport top; preserve point reveals without valid region evidence. */
export function regionRevealOffset(top: number | undefined, topOffset: number, region: RegionFraming | undefined,
    pageHeight: number, clientHeight: number): number {
  if (!Number.isFinite(pageHeight) || pageHeight <= 0 || !Number.isFinite(clientHeight) || clientHeight <= 0 ||
      top === undefined || !Number.isFinite(top) || region?.bottom === undefined || !Number.isFinite(region.bottomOffset ?? 0) ||
      !Number.isFinite(region.bottom) || region.bottom < top) return topOffset;
  return regionRevealOffsetForSpan((region.bottom - top) * pageHeight, topOffset, region, clientHeight);
}

/** A null target preserves the current pan for page jumps and bookmark restores. */
export function regionHorizontalScroll(wrapperLeft: number, pageWidth: number, clientWidth: number,
    scrollableWidth: number, left?: number, right?: number): number | null {
  if (!Number.isFinite(wrapperLeft) || !Number.isFinite(pageWidth) || pageWidth <= 0 ||
      !Number.isFinite(clientWidth) || clientWidth <= 0 || !Number.isFinite(scrollableWidth) || scrollableWidth < 0 ||
      left === undefined || right === undefined || !Number.isFinite(left) || !Number.isFinite(right) || right < left) return null;
  const midX = wrapperLeft + ((left + right) / 2) * pageWidth;
  return Math.max(0, Math.min(scrollableWidth, midX - clientWidth / 2));
}
