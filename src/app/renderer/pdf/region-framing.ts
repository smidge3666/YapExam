export type RegionFraming = {
  bottom?: number;
  bottomOffset?: number;
  left?: number;
  right?: number;
  overflow?: "top" | "bottom";
  align?: "center" | "top";
};

/** Pixel offset from the viewport top; preserve point reveals without valid region evidence. */
export function regionRevealOffset(top: number | undefined, topOffset: number, region: RegionFraming | undefined,
    pageHeight: number, clientHeight: number): number {
  if (!Number.isFinite(pageHeight) || pageHeight <= 0 || !Number.isFinite(clientHeight) || clientHeight <= 0 ||
      top === undefined || !Number.isFinite(top) || region?.bottom === undefined || !Number.isFinite(region.bottomOffset ?? 0) ||
      !Number.isFinite(region.bottom) || region.bottom < top) return topOffset;
  const insetTop = Math.min(clientHeight, Math.max(0, topOffset));
  const insetBottom = Math.min(Math.max(0, clientHeight - insetTop), clientHeight * .6,
    Math.max(0, region.bottomOffset ?? 0));
  const usableHeight = Math.max(0, clientHeight - insetTop - insetBottom);
  const height = (region.bottom - top) * pageHeight;
  if (region.align === "top") return insetTop;
  if (height > usableHeight) return region.overflow === "bottom" ? insetTop + usableHeight - height : insetTop;
  return insetTop + (usableHeight - height) / 2;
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
