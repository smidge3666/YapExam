import type { PdfSlot } from "./types.js";

// Bump when the PDF.js version or pixel-affecting display render settings change.
export const PDF_RENDER_CACHE_SIGNATURE = "pdfjs-6.5.438-display-v1";
export const PDF_RENDER_CACHE_BASELINE_LONG_EDGE = 1600;
export const PDF_RENDER_CACHE_MAX_ENTRY_BYTES = 36 * 1024 * 1024;
export const PDF_RENDER_CACHE_MAX_PIXELS = 8_000_000;
export const PDF_RENDER_CACHE_MEMORY_LIMIT = 64 * 1024 * 1024;
export const PDF_RENDER_CACHE_DISK_LIMIT = 512 * 1024 * 1024;
export const PDF_RENDER_CACHE_MAX_PAGE = 100_000;

export interface PdfRenderCachePage {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly slot: PdfSlot;
  readonly sha256: string;
  readonly signature: string;
  readonly pageNumber: number;
  readonly rotation: number;
}

export interface PdfRenderCacheKey extends PdfRenderCachePage {
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

export interface PdfRenderCacheEntry {
  readonly key: PdfRenderCacheKey;
  readonly bytes: number;
}

export interface PdfRenderCacheLookup {
  readonly epoch: number;
  readonly entries: readonly PdfRenderCacheEntry[];
}

export interface PdfRenderCacheUsage {
  readonly epoch: number;
  readonly usedBytes: number;
  readonly limitBytes: number;
}
