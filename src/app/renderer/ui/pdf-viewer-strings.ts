/** New Phase 2 UI copy is kept in one module until a project-wide i18n catalog exists. */
export const PDF_VIEWER_STRINGS = {
  pageOf: (page: number, total: number | null) => `Page ${page} of ${total ?? "…"}`,
  zoom: "Zoom",
  retryPage: (page: number) => `Retry page ${page}`,
  unsupportedPassword: "Password-protected PDFs are unsupported in v1.",
  missingFile: "The question-paper PDF is missing.",
  invalidPdf: "The PDF is invalid or corrupt.",
  workerFailure: "The PDF worker failed.",
  pageFailure: (page: number) => `Page ${page} could not be rendered.`,
  unknownFailure: "The PDF could not be opened.",
} as const;
