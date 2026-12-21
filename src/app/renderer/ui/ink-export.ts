import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "../analysis-renderer-config.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import { admitsStoredInk } from "../pdf/overlay-evidence.js";
import { exportInk, isAnswerSheetFragment, type BatchInkExporter } from "./handwriting.js";
import type { DetectedPaperInk, Selection } from "./paper-handwriting.js";

export function validateInk(selection: Selection | null, { unitId, strokes }: DetectedPaperInk) {
  const boxes = selection?.boxes;
  if (!boxes || ![...boxes.values()].some(list => list.some(b => b.unitId === unitId && !b.isChoice && !b.reviewRegion)) ||
      !strokes.every(({ fragment }) => fragment.unitId === unitId && (isAnswerSheetFragment(fragment) ||
        boxes.get(fragment.pageNumber)?.some(box => admitsStoredInk(box, fragment))))) {
    throw new Error("Handwriting source is no longer current");
  }
}

export function paperExporter(documentKey: string, url: string, current: () => Selection | null): BatchInkExporter {
  return async (entries, onExported, signal) => {
    signal.throwIfAborted();
    const raster = new AnalysisRasteriser({
      maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
      canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
    });
    const close = pdfSlotReaders.register(documentKey, () => raster.dispose());
    if (!close) throw new Error("Question source unavailable");
    const cancel = () => { void close().catch(() => {}); };
    signal.addEventListener("abort", cancel);
    try {
      const count = await raster.open(url);
      for (const entry of entries) {
        const { unitId, strokes } = entry;
        const validate = () => {
          signal.throwIfAborted();
          validateInk(current(), entry);
        };
        validate();
        const bytes = await exportInk(strokes, unitId, async (pageNumber, longEdge) => {
          validate();
          if (pageNumber < 1 || pageNumber > count) throw new Error("Handwriting source unavailable");
          const page = await raster.renderPage(`q:${pageNumber}`, pageNumber, longEdge);
          signal.throwIfAborted();
          const image = await createImageBitmap(new Blob([new Uint8Array(page.bytes)], { type: page.mimeType }));
          return { image, width: image.width, height: image.height, dispose: () => image.close() };
        });
        validate();
        await onExported(unitId, bytes);
        signal.throwIfAborted();
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      await close();
    }
  };
}
