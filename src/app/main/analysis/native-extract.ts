/**
 * Read a digital page's own content in main (contract §4.1).
 *
 * This is the only part of the digital path that touches PDF.js, and it does as little
 * as possible: it opens the document, asks for the text content and the operator list of
 * one page, and hands both to the pure extractor in `native-page.ts`. The rules about
 * what is bold, what is a ruled line and what is a figure therefore stay testable without
 * a document, a worker or a canvas.
 *
 * Three deliberate limits:
 *
 * - **Structure-only parsing.** `isEvalSupported: false`, `disableFontFace: true` and no
 *   rendering: main must never execute anything a PDF contains, and a page needs no
 *   canvas to be read.
 * - **No renderer involvement.** A digital page requests no bitmap; the renderer is not
 *   asked for anything, which is what makes "no image is sent for a digital page" a
 *   property of the pipeline rather than a promise.
 * - **The file, not the session copy's identity.** The caller passes the session's own
 *   `question.pdf`/`scheme.pdf`, the same bytes the hash in the manifest was taken from.
 */

import { readFile } from "node:fs/promises";
import { log } from "../logger.js";
import {
  buildNativePage,
  isBoldFont,
  isRuleCandidate,
  type NativePage,
  type RuleCandidate,
  type UnderlineRules,
} from "./native-page.js";

/** The config subset this module reads; named so a test can pass its own. */
export interface NativeExtractionConfig extends UnderlineRules {
  readonly figureMinSidePt: number;
}

/** PDF.js operator codes this module inspects, read from the module itself (no literals). */
interface PdfjsOps {
  readonly save: number;
  readonly restore: number;
  readonly transform: number;
  readonly constructPath: number;
  readonly paintImageXObject: number;
  readonly paintInlineImageXObject: number;
  readonly stroke: number;
  readonly fill: number;
  readonly eoFill: number;
}

interface PdfjsModule {
  getDocument(source: unknown): { promise: Promise<PdfDocument>; destroy?(): Promise<void> | void };
  readonly OPS: PdfjsOps;
}

interface PdfDocument {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  cleanup(): Promise<void> | void;
  destroy?(): Promise<void> | void;
}

interface PdfPage {
  readonly commonObjs: { get(id: string): unknown };
  getViewport(input: { scale: number }): { width: number; height: number };
  getTextContent(input?: { disableNormalization?: boolean }): Promise<PdfTextContent>;
  getOperatorList(): Promise<PdfOperatorList>;
  cleanup(): Promise<void> | void;
}

interface PdfTextContent {
  readonly items: readonly {
    readonly str?: string;
    readonly fontName?: string;
    readonly width?: number;
    readonly height?: number;
    readonly transform?: readonly number[];
  }[];
}

interface PdfOperatorList {
  readonly fnArray: readonly number[];
  readonly argsArray: readonly unknown[];
}

let loaded: Promise<PdfjsModule> | null = null;

/** Load PDF.js once, lazily, through a runtime specifier (the main build externalises it). */
function loadPdfjs(): Promise<PdfjsModule> {
  loaded ??= import("pdfjs-dist/legacy/build/pdf.mjs" as string).then(
    (module) => module as unknown as PdfjsModule,
    (error: unknown) => {
      log.error("analysis.pdf.parser_unavailable", "PDF.js could not be loaded in main", error, {});
      throw error;
    },
  );
  return loaded;
}

/**
 * Read one page's own content.
 *
 * Returns the extractor's page, or throws — the caller turns a throw into a typed,
 * retryable page failure (`native_extraction_failed`). A page that cannot be read is
 * never silently treated as empty.
 */
export async function extractNativePage(input: {
  readonly path: string;
  readonly pageNumber: number;
  readonly config: NativeExtractionConfig;
}): Promise<NativePage> {
  const pdfjs = await loadPdfjs();
  const bytes = new Uint8Array(await readFile(input.path));
  const task = pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    disableFontFace: true,
    disableAutoFetch: true,
    disableStream: true,
    useSystemFonts: true,
    fontExtraProperties: true,
  });

  let document: PdfDocument | null = null;
  try {
    document = await task.promise;
    if (input.pageNumber < 1 || input.pageNumber > document.numPages) {
      throw new Error(`page ${input.pageNumber} does not exist in this document`);
    }
    const page = await document.getPage(input.pageNumber);
    try {
      return await readPage(pdfjs, page, input.pageNumber, input.config);
    } finally {
      await Promise.resolve(page.cleanup()).catch(() => undefined);
    }
  } finally {
    // Destroy the loading task so its worker and buffers go with it; a failure to release
    // must not mask the result that was already obtained.
    await Promise.resolve(task.destroy?.()).catch(() => undefined);
  }
}

async function readPage(
  pdfjs: PdfjsModule,
  page: PdfPage,
  pageNumber: number,
  config: NativeExtractionConfig,
): Promise<NativePage> {
  const ops = pdfjs.OPS;
  const viewport = page.getViewport({ scale: 1 });
  const text = await page.getTextContent({ disableNormalization: true });
  const operatorList = await page.getOperatorList();

  // --- text items, with the font property that makes an item bold -------------
  const items: {
    index: number;
    text: string;
    bold: boolean;
    x: number;
    baselineY: number;
    width: number;
    height: number;
    stream: string;
  }[] = [];

  for (const [index, item] of text.items.entries()) {
    if (typeof item.str !== "string") continue;
    const transform = item.transform;
    if (!transform || transform.length < 6) continue;
    // A font the page cannot resolve is NOT assumed bold: unknown is not bold.
    const font = item.fontName ? (page.commonObjs.get(item.fontName) as Parameters<typeof isBoldFont>[0]) : null;
    const fontSize = Math.hypot(transform[2]!, transform[3]!);
    items.push({
      index,
      text: item.str,
      bold: isBoldFont(font),
      x: transform[4]!,
      baselineY: transform[5]!,
      width: item.width ?? 0,
      height: fontSize > 0 ? fontSize : (item.height ?? 0),
      stream: "page",
    });
  }

  // --- ruled-line candidates and picture placements, under the live CTM -------
  const rules: RuleCandidate[] = [];
  const pictures: { x: number; y: number; width: number; height: number }[] = [];
  let ctm: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  const stack: [number, number, number, number, number, number][] = [];

  for (const [index, fn] of operatorList.fnArray.entries()) {
    const args = operatorList.argsArray[index] as unknown;
    if (fn === ops.save) {
      stack.push([...ctm]);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    } else if (fn === ops.transform) {
      const [a, b, c, d, e, f] = args as number[];
      ctm = multiply(ctm, [a!, b!, c!, d!, e!, f!]);
    } else if (fn === ops.constructPath) {
      const [, , bbox] = args as [number, unknown, number[] | null];
      if (!bbox || bbox.length < 4) continue;
      const [x0, y0, x1, y1] = bbox as [number, number, number, number];
      const width = x1 - x0;
      const height = Math.abs(y1 - y0);
      if (
        isRuleCandidate({
          widthPt: width,
          heightPt: height,
          fill: true,
          stroke: false,
          rules: config,
        })
      ) {
        rules.push({ x: x0, y: y0, width, height, kind: "paint" });
      }
    } else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject) {
      // The unit square under the current CTM is the image's placement rectangle.
      const corners = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([u, v]) => [
        ctm[0] * u! + ctm[2] * v! + ctm[4],
        ctm[1] * u! + ctm[3] * v! + ctm[5],
      ]) as [number, number][];
      const xs = corners.map((corner) => corner[0]);
      const ys = corners.map((corner) => corner[1]);
      pictures.push({
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      });
    }
  }

  return buildNativePage({
    pageNumber,
    widthPt: viewport.width,
    heightPt: viewport.height,
    items,
    rules,
    pictures,
    figureMinSidePt: config.figureMinSidePt,
    rules_: config,
  });
}

/** PDF matrix composition, row-vector form (`a b c d e f`), as PDF.js applies it. */
function multiply(
  m: readonly [number, number, number, number, number, number],
  n: readonly [number, number, number, number, number, number],
): [number, number, number, number, number, number] {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** The extraction config, read from the one config module by the caller. */
export function nativeExtractionConfigFrom(config: {
  readonly nativeRuleMaxHeightPt: number;
  readonly nativeRuleMinWidthPt: number;
  readonly nativeUnderlineBaselineMinPt: number;
  readonly nativeUnderlineBaselineMaxPt: number;
  readonly nativeUnderlineWidthRatioMin: number;
  readonly nativeUnderlineWidthRatioMax: number;
  readonly nativeFigureMinSidePt: number;
}): NativeExtractionConfig {
  return {
    ruleMaxHeightPt: config.nativeRuleMaxHeightPt,
    ruleMinWidthPt: config.nativeRuleMinWidthPt,
    baselineMinPt: config.nativeUnderlineBaselineMinPt,
    baselineMaxPt: config.nativeUnderlineBaselineMaxPt,
    widthRatioMin: config.nativeUnderlineWidthRatioMin,
    widthRatioMax: config.nativeUnderlineWidthRatioMax,
    figureMinSidePt: config.nativeFigureMinSidePt,
  };
}
