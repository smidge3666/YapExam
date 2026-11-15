/** Phase 2 question-paper transport contract. */
export const QUESTION_PDF_PROTOCOL = "question" as const;
export const QUESTION_PDF_ALLOWLIST = ["question"] as const;

export interface QuestionPdfAddress {
  readonly subjectId: string;
  readonly sessionId: string;
}

export function questionPdfUrl(address: QuestionPdfAddress): string {
  return `${QUESTION_PDF_PROTOCOL}://${address.subjectId}/${address.sessionId}`;
}

export type PdfViewerErrorKind =
  | "missing_file"
  | "invalid_pdf"
  | "password_protected"
  | "worker_failure"
  | "page_render_failure"
  | "cancelled";

