/**
 * Compatibility shim over the one app-language module (`i18n.ts`, spec §12).
 *
 * Phase 2 put its viewer copy here before a project-wide language module
 * existed. The strings now live in `i18n.ts` and this file only re-expresses
 * them in the Phase 2 shape so the viewer call sites stay readable. New code
 * should use `i18n.ts` directly.
 */

import {
  APP_STRINGS,
  APP_LANGUAGE_FALLBACK,
  currentAppLanguage,
  translate,
  type AppLanguage,
} from "../i18n.js";

export type PdfViewerLanguage = AppLanguage;

export interface PdfViewerStrings {
  readonly pageOf: (page: number, total: number | null) => string;
  readonly focus: string;
  readonly zoom: string;
  readonly loadingDocument: string;
  readonly loadingPage: string;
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
  readonly resizeControls: string;
}

function viewerStrings(language: PdfViewerLanguage): PdfViewerStrings {
  return {
    pageOf: translate(language, "viewer.pageOf"),
    focus: language === "ms" ? "Fokus" : "Focus",
    zoom: translate(language, "viewer.zoom"),
    loadingDocument: translate(language, "viewer.loadingDocument"),
    loadingPage: translate(language, "viewer.loadingPage"),
    retryPage: translate(language, "viewer.retryPage"),
    unsupportedPassword: translate(language, "viewer.unsupportedPassword"),
    missingFile: translate(language, "viewer.missingFile"),
    invalidPdf: translate(language, "viewer.invalidPdf"),
    workerFailure: translate(language, "viewer.workerFailure"),
    pageFailure: translate(language, "viewer.pageFailure"),
    unknownFailure: translate(language, "viewer.unknownFailure"),
    questionPaper: translate(language, "viewer.questionPaper"),
    markingScheme: translate(language, "viewer.markingScheme"),
    openScheme: translate(language, "viewer.openScheme"),
    closeScheme: translate(language, "viewer.closeScheme"),
    resizeScheme: translate(language, "viewer.resizeScheme"),
    resizeControls: translate(language, "viewer.resizeControls"),
  };
}

export const PDF_VIEWER_STRINGS: Record<PdfViewerLanguage, PdfViewerStrings> = {
  en: viewerStrings("en"),
  ms: viewerStrings("ms"),
};

/** The persisted UI language. Kept for the Phase 2 call sites. */
export function currentPdfViewerLanguage(): PdfViewerLanguage {
  return currentAppLanguage();
}

export { APP_STRINGS, APP_LANGUAGE_FALLBACK };
