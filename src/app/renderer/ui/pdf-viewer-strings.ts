/**
 * New Phase 2 copy is centralized here until a project-wide i18n catalog exists.
 * The shell's current language is persisted as `spm-harness-language`; English
 * remains the fallback for old Phase 1 profiles.
 */
export type PdfViewerLanguage = "en" | "ms";

export interface PdfViewerStrings {
  readonly pageOf: (page: number, total: number | null) => string;
  readonly zoom: string;
  readonly retryPage: (page: number) => string;
  readonly unsupportedPassword: string;
  readonly missingFile: string;
  readonly invalidPdf: string;
  readonly workerFailure: string;
  readonly pageFailure: (page: number) => string;
  readonly unknownFailure: string;
  readonly questionPaper: string;
  readonly markingScheme: string;
  readonly openScheme: string;
  readonly closeScheme: string;
  readonly resizeScheme: string;
}

export const PDF_VIEWER_STRINGS: Record<PdfViewerLanguage, PdfViewerStrings> = {
  en: {
    pageOf: (page, total) => `Page ${page} of ${total ?? "…"}`,
    zoom: "Zoom",
    retryPage: (page) => `Retry page ${page}`,
    unsupportedPassword: "Password-protected PDFs are unsupported in v1.",
    missingFile: "The question-paper PDF is missing.",
    invalidPdf: "The PDF is invalid or corrupt.",
    workerFailure: "The PDF worker failed.",
    pageFailure: (page) => `Page ${page} could not be rendered.`,
    unknownFailure: "The PDF could not be opened.",
    questionPaper: "Question paper",
    markingScheme: "Marking scheme",
    openScheme: "Open marking scheme",
    closeScheme: "Close marking scheme",
    resizeScheme: "Resize marking scheme panel",
  },
  ms: {
    pageOf: (page, total) => `Halaman ${page} daripada ${total ?? "…"}`,
    zoom: "Zum",
    retryPage: (page) => `Cuba semula halaman ${page}`,
    unsupportedPassword: "PDF berkata laluan tidak disokong dalam v1.",
    missingFile: "PDF soalan tiada.",
    invalidPdf: "PDF tidak sah atau rosak.",
    workerFailure: "Pekerja PDF gagal.",
    pageFailure: (page) => `Halaman ${page} tidak dapat dipaparkan.`,
    unknownFailure: "PDF tidak dapat dibuka.",
    questionPaper: "Kertas soalan",
    markingScheme: "Skema pemarkahan",
    openScheme: "Buka skema pemarkahan",
    closeScheme: "Tutup skema pemarkahan",
    resizeScheme: "Ubah saiz panel skema pemarkahan",
  },
};

export function currentPdfViewerLanguage(): PdfViewerLanguage {
  try {
    return localStorage.getItem("spm-harness-language") === "ms" ? "ms" : "en";
  } catch {
    return "en";
  }
}
