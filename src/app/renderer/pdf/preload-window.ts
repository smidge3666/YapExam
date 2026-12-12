import { PDF_VIEWER_CONFIG as C, isMobilePdfViewer, pdfViewerLimits } from "../pdf-viewer-config.js";

export const PRELOAD_PAGE_OPTIONS = [0, 1, 2, 3, "all"] as const;
export type PreloadPages = typeof PRELOAD_PAGE_OPTIONS[number];

export function resolvePreloadPages(raw: unknown): PreloadPages {
  return PRELOAD_PAGE_OPTIONS.find(value => raw === String(value) || raw === value) ?? C.defaultPreloadPages;
}

/** Mobile never warms a whole document; retain at most one/two nearby pages. */
export function effectivePreloadPages(radius: PreloadPages, mobile: boolean, width: number): PreloadPages {
  if (!mobile) return radius;
  const cap = width < 768 ? 1 : 2;
  return radius === "all" ? cap : Math.min(radius, cap) as PreloadPages;
}

export interface PageExtent {
  pageNumber: number;
  top: number;
  height: number;
  pixels: number;
}

/** Admit visible pages first, then adjacent pages in order of proximity to the viewport.
 *  The planned budget is for one canvas per page; the controller still enforces the
 *  hard budget for both preview and replacement buffers during zoom and resize.
 */
export function preloadWindow(pages: readonly PageExtent[], top: number, height: number, radius: PreloadPages, mobile = isMobilePdfViewer()): Set<number> {
  if (!pages.length || height <= 0) return new Set();
  const adjacent = radius === "all" ? C.defaultPreloadPages : radius;
  const center = top + height / 2;
  const distance = (page: PageExtent) => Math.abs(page.top + page.height / 2 - center);
  const visible = (page: PageExtent) => page.top < top + height && page.top + page.height > top;
  const inView = pages.filter(visible);
  const nearest = inView.length ? inView : [pages.reduce((a, b) => distance(a) <= distance(b) ? a : b)];
  const first = nearest[0]!.pageNumber;
  const last = nearest[nearest.length - 1]!.pageNumber;
  const candidates = pages.filter(page => page.pageNumber >= first - adjacent && page.pageNumber <= last + adjacent)
    .sort((a, b) => Number(visible(b)) - Number(visible(a)) || distance(a) - distance(b));
  const selected = new Set<number>();
  let pixels = 0;
  const limits = pdfViewerLimits(mobile);
  for (const page of candidates) {
    if (selected.size >= limits.hardCanvasCap || pixels + page.pixels > limits.totalCanvasPixels) break;
    selected.add(page.pageNumber);
    pixels += page.pixels;
  }
  return selected;
}
