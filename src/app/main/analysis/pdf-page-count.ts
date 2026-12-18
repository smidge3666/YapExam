/**
 * Count a PDF's pages in main, using the app's real parser (review round 3, finding 4).
 *
 * The renderer tells main how many pages a PDF has when it asks for a run. That number is a
 * *claim*, and validating a range against a claimed count only proves the claim is
 * self-consistent. An earlier version of this module scanned the bytes for `/Count` or
 * `/Type /Page` text, which the review correctly called out: a byte scan does not establish
 * the page tree, so a valid document with compressed object streams, an out-of-date `/Count`
 * or a different fixture layout could be miscounted or rejected.
 *
 * This now parses the document with PDF.js — the same library the renderer uses — in the
 * main process (or the mobile browser core), and returns the page tree's own count. `pdfjs-dist`
 * is already a production dependency (the viewer needs it), and the desktop main bundle
 * externalises dependencies.
 *
 * The document is opened with scripting and font loading disabled: this call only needs the
 * catalogue and page tree, and main must not evaluate anything a PDF contains.
 */

import { open, stat, type FileHandle } from "node:fs/promises";
import { MAX_PDF_BYTES } from "../fs.js";
import { log } from "../logger.js";

const CHUNK = 8 * 1024;

/** PDF.js may merge adjacent ranges, especially during recovery. Bound
 * each bridge operation and never pass it a partial or pooled buffer. */
async function readRange(file: FileHandle, size: number, begin = 0, end = size, limit = size): Promise<Uint8Array> {
  if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || begin >= end || end > size)
    throw new Error("Invalid PDF range");
  const bytes = new Uint8Array(end - begin);
  for (let offset = 0; offset < bytes.length;) {
    const { bytesRead } = await file.read(bytes, offset, Math.min(bytes.length - offset, limit), begin + offset);
    if (!bytesRead) throw new Error("Unexpected end of PDF");
    offset += bytesRead;
  }
  return bytes;
}

/** Pages found in a PDF, or null if parsing, range I/O or release fails. */
export async function countPdfPages(path: string, { requireFirstPage = false } = {}): Promise<number | null> {
  let file: FileHandle | undefined;
  let task: ReturnType<PdfjsModule["getDocument"]> | undefined;
  let count: number | null = null;
  let stopped = false;
  let pending = Promise.resolve();
  let failureTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const handle = await open(path, "r");
    file = handle;
    const before = await handle.stat();
    const { size } = before;
    if (!before.isFile() || size < 1 || size > MAX_PDF_BYTES) throw new Error("Invalid PDF size");
    const pdfjs = await loadPdfjs();
    // A single owned read is cheaper than many range requests for small
    // desktop papers. The mobile bridge always avoids large base64 payloads.
    let source;
    let readFailed = false;
    let rejectRange!: (reason: unknown) => void;
    const failure = new Promise<never>((_, reject) => { rejectRange = reject; });
    if (size <= (pdfjs.mobile ? CHUNK : 8 * 1024 * 1024)) {
      source = { data: await readRange(handle, size) };
    } else {
      const range = new pdfjs.PDFDataRangeTransport(size, null);
      range.requestDataRange = (begin, end) => {
        pending = pending.then(async () => {
          if (stopped) return;
          let bytes: Uint8Array | undefined;
          if (!readFailed) {
            try { bytes = await readRange(handle, size, begin, end, 256 * 1024); }
            catch (error) {
              readFailed = true;
              // During xref recovery PDF.js can wait for the entire stream
              // even after a range rejects. Bound that failure path too.
              failureTimer = setTimeout(() => rejectRange(error), 500);
            }
          }
          // The pinned PDF.js transport has no error callback. Report a
          // truncated chunk (neither aligned nor ending at EOF) to reject
          // the pending request before destroying the worker. Never accept
          // a count after a failed read, even if the parser recovers.
          if (!stopped) range.onDataRange(begin, bytes ?? new Uint8Array(size - begin === 1 ? 2 : 1));
        }).catch(rejectRange);
      };
      range.abort = () => { stopped = true; };
      source = { range, rangeChunkSize: CHUNK };
    }
    task = pdfjs.getDocument({
      ...source,
      isEvalSupported: false,
      disableFontFace: true,
      disableAutoFetch: true,
      disableStream: true,
    });
    const opened = task.promise;
    void opened.catch(() => undefined);
    const document = await Promise.race([opened, failure]);
    const { numPages } = document;
    // Slot replacement needs a readable opening page, not merely a catalogue
    // claiming a positive page count. Do not rasterize or scan the full paper.
    if (requireFirstPage && numPages > 0) {
      const firstPage = document.getPage(1);
      void firstPage.catch(() => undefined);
      await Promise.race([firstPage, failure]);
    }
    if (readFailed) throw new Error("PDF range unavailable");
    const after = await stat(path);
    if (before.dev !== after.dev || before.ino !== after.ino || size !== after.size ||
        before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs)
      throw new Error("PDF changed during page count");
    if (Number.isInteger(numPages) && numPages > 0) count = numPages;
  } catch (error) {
    log.warn("analysis.pdf.count_failed", "Could not verify a PDF page count", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  } finally {
    stopped = true;
    await pending;
    clearTimeout(failureTimer);
    try { await task?.destroy(); }
    catch (error) {
      log.error("analysis.pdf.count_release_failed", "Could not release PDF parser", error, {});
      count = null;
    }
    try { await file?.close(); }
    catch { count = null; }
  }
  return count;
}

/** The slice of the installed PDF.js surface this module uses. */
interface PdfjsModule {
  mobile?: boolean;
  PDFDataRangeTransport: typeof import("pdfjs-dist").PDFDataRangeTransport;
  getDocument(source: unknown): { promise: Promise<Pick<import("pdfjs-dist").PDFDocumentProxy, "numPages" | "getPage">>; destroy(): Promise<void> };
}

let loaded: Promise<PdfjsModule> | null = null;

/**
 * Load PDF.js once, lazily.
 *
 * The desktop main build externalises dependencies; the legacy build runs without a DOM.
 * Keep the specifier literal so the mobile Vite build can resolve it to its browser adapter.
 */
function loadPdfjs(): Promise<PdfjsModule> {
  loaded ??= import("pdfjs-dist/legacy/build/pdf.mjs").then(
    (module) => module as unknown as PdfjsModule,
    (error: unknown) => {
      // A missing PDF.js must not silently disable verification; it surfaces as "cannot count".
      log.error("analysis.pdf.parser_unavailable", "PDF.js could not be loaded in main", error, {});
      throw error;
    },
  );
  return loaded;
}

/**
 * Check a caller's page-count claim against the file.
 *
 * Returns the trusted count, or `null` when the file cannot be counted. A claim that disagrees
 * with the file is **rejected**: the run would otherwise analyse pages that do not exist, or
 * skip pages that do.
 */
export async function trustedPageCount(
  path: string,
  claimed: number,
): Promise<{ ok: true; pages: number } | { ok: false; reason: string }> {
  const actual = await countPdfPages(path);
  if (actual === null) {
    // Not verifiable: refuse rather than trust a claim we cannot check.
    return { ok: false, reason: "the PDF's page count could not be verified" };
  }
  if (actual !== claimed) {
    return {
      ok: false,
      reason: `the PDF has ${actual} pages, not the ${claimed} reported`,
    };
  }
  return { ok: true, pages: actual };
}
