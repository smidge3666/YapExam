/** Phase 2 PDF transport contract. */
export const QUESTION_PDF_PROTOCOL = "question" as const;
export const QUESTION_PDF_ALLOWLIST = ["question", "scheme"] as const;

export interface QuestionPdfAddress {
  readonly subjectId: string;
  readonly sessionId: string;
}

export type PdfDocumentSlot = "question" | "scheme";

type PdfUrlResolver = (slot: PdfDocumentSlot, address: QuestionPdfAddress) => string;
let pdfUrlResolver: PdfUrlResolver | null = null;

export function setPdfUrlResolver(resolver: PdfUrlResolver | null): void {
  pdfUrlResolver = resolver;
}

export function pdfUrl(slot: PdfDocumentSlot, address: QuestionPdfAddress): string {
  if (pdfUrlResolver) return pdfUrlResolver(slot, address);
  // `standard: true` requires a real host, so the slot travels as a query
  // parameter; a scheme://a/b/c URL makes `b` the path root and breaks parsing.
  return `${QUESTION_PDF_PROTOCOL}://id-${address.subjectId}/${address.sessionId}?slot=${slot}`;
}

export function questionPdfUrl(address: QuestionPdfAddress): string {
  return pdfUrl("question", address);
}

export function schemePdfUrl(address: QuestionPdfAddress): string {
  return pdfUrl("scheme", address);
}

export type PdfViewerErrorKind =
  | "missing_file"
  | "invalid_pdf"
  | "password_protected"
  | "worker_failure"
  | "page_render_failure"
  | "cancelled";

