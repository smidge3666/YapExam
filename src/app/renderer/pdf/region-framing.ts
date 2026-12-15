export type RegionFraming = {
  bottom: number;
  bottomOffset?: number;
  align?: "center" | "top";
};

/** Pixel offset from the viewport top; preserve point reveals without valid region evidence. */
export function regionRevealOffset(top: number | undefined, topOffset: number, region: RegionFraming | undefined,
    pageHeight: number, clientHeight: number): number {
  if (pageHeight <= 0 || clientHeight <= 0 || top === undefined || !region ||
      !Number.isFinite(region.bottom) || region.bottom < top) return topOffset;
  const insetTop = Math.min(clientHeight, Math.max(0, topOffset));
  const insetBottom = Math.min(Math.max(0, clientHeight - insetTop), clientHeight * .6,
    Math.max(0, region.bottomOffset ?? 0));
  const usableHeight = Math.max(0, clientHeight - insetTop - insetBottom);
  const height = (region.bottom - top) * pageHeight;
  return region.align === "top" || height > usableHeight ? insetTop : insetTop + (usableHeight - height) / 2;
}
