// Use the same browser PDF.js build and local worker asset as the PDF viewer.
// Page counting must also work before the viewer or rasteriser has initialized.
import { GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export { getDocument, PDFDataRangeTransport } from "pdfjs-dist";
export const mobile = true;
