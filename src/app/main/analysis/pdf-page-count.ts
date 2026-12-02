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
 * main process, and returns the page tree's own count. `pdfjs-dist` is already a production
 * dependency (the viewer needs it), and the main bundle externalises dependencies, so this
 * adds no package and no new runtime surface beyond a dynamic `import()`.
 *
 * The document is opened with scripting and font loading disabled: this call only needs the
 * catalogue and page tree, and main must not evaluate anything a PDF contains.
 */

import { log } from "../logger.js";

/** Pages found in a PDF, or `null` when the file could not be read or parsed. */
export async function countPdfPages(path: string): Promise<number | null> {
  let bytes: Uint8Array;
  try {
    const { readFile } = await import("node:fs/promises");
    bytes = new Uint8Array(await readFile(path));
  } catch (error) {
    log.warn("analysis.pdf.count_failed", "Could not read a PDF to count its pages", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }

  let task: ReturnType<PdfjsModule["getDocument"]> | undefined;
  let count: number | null = null;
  try {
    const pdfjs = await loadPdfjs();
    // `data` is copied by PDF.js; `disableFontFace`, `isEvalSupported` and `isOffscreenCanvasSupported`
    // keep this to structure-only parsing. No page content is rendered or executed.
    task = pdfjs.getDocument({
      data: bytes,
      isEvalSupported: false,
      disableFontFace: true,
      disableAutoFetch: true,
      disableStream: true,
    } as Parameters<typeof pdfjs.getDocument>[0]);

    const pages = (await task.promise).numPages;
    if (!Number.isInteger(pages) || pages < 1) {
      log.warn("analysis.pdf.count_unavailable", "A PDF reported no pages", {});
    } else {
      count = pages;
    }
  } catch (error) {
    // A damaged or encrypted file is a real answer ("cannot verify"), not a crash: the caller
    // refuses the run rather than analysing pages it cannot confirm exist.
    log.warn("analysis.pdf.count_failed", "A PDF could not be parsed to count its pages", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  } finally {
    // Cleanup is page-cache eviction, not document/worker destruction. Even a failed load
    // owns a task that must be released. Refuse verification if release itself fails.
    if (task) {
      try { await task.destroy(); }
      catch (error) {
        log.error("analysis.pdf.count_release_failed", "Could not release the PDF after counting its pages", error, {});
        count = null;
      }
    }
  }
  return count;
}

/** The slice of the installed PDF.js surface this module uses. */
interface PdfjsModule {
  getDocument(source: unknown): { promise: Promise<{ readonly numPages: number }>; destroy(): Promise<void> };
}

let loaded: Promise<PdfjsModule> | null = null;

/**
 * Load PDF.js once, lazily.
 *
 * Imported through a runtime specifier so the bundler keeps it external (the main build
 * externalises dependencies). The legacy build is the one that runs without a DOM.
 */
function loadPdfjs(): Promise<PdfjsModule> {
  loaded ??= import("pdfjs-dist/legacy/build/pdf.mjs" as string).then(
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
