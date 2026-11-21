/**
 * The one application-language module (spec §12 sibling: UI language, not
 * answer medium).
 *
 * Contract
 * --------
 * - A **key** is a dotted string (`session.analyze.start`); it is stable and is
 *   never shown to a user.
 * - **Values** are per-language strings held in `APP_STRINGS`. A value may be a
 *   function of typed parameters, which keeps interpolation out of components.
 * - **Fallback** is English. A key missing in `ms` falls back to `en`; a key
 *   missing in both returns the key itself in development and the English text
 *   in production, so a gap is visible without throwing.
 *
 * This module is **separate from the BM/DLP answer medium** (spec §7, §12).
 * The medium decides the language a student's answer is normalised into and is
 * Grading state; this decides the language of buttons, labels and tooltips and
 * is a UI preference. A DLP subject can have a Malay UI; they are orthogonal by
 * design and must never be merged into one setting.
 *
 * Viewer strings and Phase 3 strings both live here. `pdf-viewer-strings.ts` is
 * a thin compatibility re-export so existing call sites keep working.
 */

import { readStored, STORAGE_KEYS, writeStored } from "./storage.js";

export type AppLanguage = "en" | "ms";

export const APP_LANGUAGES: readonly AppLanguage[] = ["en", "ms"];
export const APP_LANGUAGE_FALLBACK: AppLanguage = "en";

/** Every user-visible string in the app, per language. */
export interface AppStrings {
  // ── window chrome ─────────────────────────────────────────────────────────
  readonly "chrome.home": string;
  readonly "chrome.minimise": string;
  readonly "chrome.fullScreen": string;
  readonly "chrome.close": string;

  // ── viewer ────────────────────────────────────────────────────────────────
  readonly "viewer.pageOf": (page: number, total: number | null) => string;
  readonly "viewer.zoom": string;
  readonly "viewer.retryPage": (page: number) => string;
  readonly "viewer.unsupportedPassword": string;
  readonly "viewer.missingFile": string;
  readonly "viewer.invalidPdf": string;
  readonly "viewer.workerFailure": string;
  readonly "viewer.pageFailure": (page: number) => string;
  readonly "viewer.unknownFailure": string;
  readonly "viewer.questionPaper": string;
  readonly "viewer.markingScheme": string;
  readonly "viewer.openScheme": string;
  readonly "viewer.closeScheme": string;
  readonly "viewer.resizeScheme": string;

  // ── explorer session analysis status (spec §7, Phase 3) ───────────────────
  /** Accessible label + tooltip; never colour alone. */
  readonly "analysis.status.notAnalyzed": string;
  readonly "analysis.status.inProgress": string;
  readonly "analysis.status.complete": string;
  readonly "analysis.status.stale": string;
  readonly "analysis.status.failed": string;
  readonly "analysis.openSessionScreen": string;

  // ── session screen ────────────────────────────────────────────────────────
  readonly "session.screen.title": string;
  readonly "session.slot.question": string;
  readonly "session.slot.scheme": string;
  readonly "session.slot.empty": string;
  readonly "session.slot.remove": string;
  readonly "session.slot.removeHint": string;
  readonly "session.slot.import": string;
  readonly "session.slot.replace": string;
  readonly "analysis.estimate.pages": (pages: number) => string;
  readonly "analysis.estimate.digital": (pages: number) => string;
  readonly "analysis.estimate.scanned": (pages: number) => string;
  readonly "analysis.estimate.modelCalls": (calls: number) => string;
  readonly "analysis.estimate.tokens": (low: number, high: number) => string;
  readonly "analysis.estimate.cost": (amount: string) => string;
  readonly "analysis.estimate.costUnknown": string;
  readonly "analysis.start": string;
  readonly "analysis.stop": string;
  readonly "analysis.rerun": string;
  readonly "analysis.progress": (done: number, total: number) => string;
  readonly "analysis.resume": string;
  readonly "analysis.disabled.noProvider": string;
  readonly "analysis.disabled.noVisionModel": string;
  readonly "analysis.disabled.missingPdf": (slot: string) => string;
  readonly "analysis.disabled.invalidSchema": string;
  readonly "analysis.page.tooComplex": string;
  readonly "analysis.page.unreadable": string;
  readonly "analysis.unreliableEstimates": string;

  // ── overlay ───────────────────────────────────────────────────────────────
  readonly "overlay.questionBox": (number: string, marks: string) => string;
  readonly "overlay.select": string;
  readonly "overlay.selected": string;
  readonly "overlay.unspecifiedSection": string;
}

const EN: AppStrings = {
  "chrome.home": "Home",
  "chrome.minimise": "Minimise window",
  "chrome.fullScreen": "Toggle full screen",
  "chrome.close": "Close window",

  "viewer.pageOf": (page, total) => `Page ${page} of ${total ?? "…"}`,
  "viewer.zoom": "Zoom",
  "viewer.retryPage": (page) => `Retry page ${page}`,
  "viewer.unsupportedPassword": "Password-protected PDFs are unsupported in v1.",
  "viewer.missingFile": "The question-paper PDF is missing.",
  "viewer.invalidPdf": "The PDF is invalid or corrupt.",
  "viewer.workerFailure": "The PDF worker failed.",
  "viewer.pageFailure": (page) => `Page ${page} could not be rendered.`,
  "viewer.unknownFailure": "The PDF could not be opened.",
  "viewer.questionPaper": "Question paper",
  "viewer.markingScheme": "Marking scheme",
  "viewer.openScheme": "Open marking scheme",
  "viewer.closeScheme": "Close marking scheme",
  "viewer.resizeScheme": "Resize marking scheme panel",

  "analysis.status.notAnalyzed": "Not analysed",
  "analysis.status.inProgress": "Analysis in progress",
  "analysis.status.complete": "Analysis complete",
  "analysis.status.stale": "Analysis out of date",
  "analysis.status.failed": "Analysis failed",
  "analysis.openSessionScreen": "Open session screen",

  "session.screen.title": "Session",
  "session.slot.question": "Question paper",
  "session.slot.scheme": "Marking scheme",
  "session.slot.empty": "No file in this slot",
  "session.slot.remove": "Remove",
  "session.slot.removeHint": "Removes this session's copy only. Your original file is untouched. Analysis will need re-running.",
  "session.slot.import": "Choose file",
  "session.slot.replace": "Replace file",

  "analysis.estimate.pages": (pages) => `${pages} page${pages === 1 ? "" : "s"}`,
  "analysis.estimate.digital": (pages) => `${pages} digital`,
  "analysis.estimate.scanned": (pages) => `${pages} scanned — model vision required`,
  "analysis.estimate.modelCalls": (calls) => `${calls} model call${calls === 1 ? "" : "s"}`,
  "analysis.estimate.tokens": (low, high) =>
    `≈${low.toLocaleString()}–${high.toLocaleString()} tokens`,
  "analysis.estimate.cost": (amount) => `≈${amount}`,
  "analysis.estimate.costUnknown": "Cost unknown — this endpoint reports no pricing.",
  "analysis.start": "Start analysis",
  "analysis.stop": "Stop",
  "analysis.rerun": "Run new analysis",
  "analysis.progress": (done, total) => `${done} of ${total} pages done`,
  "analysis.resume": "Continue analysis",
  "analysis.disabled.noProvider": "Add a provider in Settings first.",
  "analysis.disabled.noVisionModel": "Assign a vision model for this subject.",
  "analysis.disabled.missingPdf": (slot) => `Import the ${slot} first.`,
  "analysis.disabled.invalidSchema": "The active schema could not be read.",
  "analysis.page.tooComplex": "This page has too much text for one structure pass; it can be retried later.",
  "analysis.page.unreadable": "This page's own text could not be read.",
  "analysis.unreliableEstimates": "Estimate only — token counts are refined after the first page.",

  "overlay.questionBox": (number, marks) => `Question ${number}, ${marks}`,
  "overlay.select": "Select question",
  "overlay.selected": "Selected",
  "overlay.unspecifiedSection": "Unspecified section",
};

const MS: AppStrings = {
  "chrome.home": "Utama",
  "chrome.minimise": "Kecilkan tetingkap",
  "chrome.fullScreen": "Tukar skrin penuh",
  "chrome.close": "Tutup tetingkap",

  "viewer.pageOf": (page, total) => `Halaman ${page} daripada ${total ?? "…"}`,
  "viewer.zoom": "Zum",
  "viewer.retryPage": (page) => `Cuba semula halaman ${page}`,
  "viewer.unsupportedPassword": "PDF berkata laluan tidak disokong dalam v1.",
  "viewer.missingFile": "PDF soalan tiada.",
  "viewer.invalidPdf": "PDF tidak sah atau rosak.",
  "viewer.workerFailure": "Pekerja PDF gagal.",
  "viewer.pageFailure": (page) => `Halaman ${page} tidak dapat dipaparkan.`,
  "viewer.unknownFailure": "PDF tidak dapat dibuka.",
  "viewer.questionPaper": "Kertas soalan",
  "viewer.markingScheme": "Skema pemarkahan",
  "viewer.openScheme": "Buka skema pemarkahan",
  "viewer.closeScheme": "Tutup skema pemarkahan",
  "viewer.resizeScheme": "Ubah saiz panel skema pemarkahan",

  "analysis.status.notAnalyzed": "Belum dianalisis",
  "analysis.status.inProgress": "Analisis sedang berjalan",
  "analysis.status.complete": "Analisis selesai",
  "analysis.status.stale": "Analisis sudah lapuk",
  "analysis.status.failed": "Analisis gagal",
  "analysis.openSessionScreen": "Buka skrin sesi",

  "session.screen.title": "Sesi",
  "session.slot.question": "Kertas soalan",
  "session.slot.scheme": "Skema pemarkahan",
  "session.slot.empty": "Tiada fail dalam slot ini",
  "session.slot.remove": "Buang",
  "session.slot.removeHint": "Membuang salinan sesi ini sahaja. Fail asal anda tidak diusik. Analisis perlu dijalankan semula.",
  "session.slot.import": "Pilih fail",
  "session.slot.replace": "Ganti fail",

  "analysis.estimate.pages": (pages) => `${pages} halaman`,
  "analysis.estimate.digital": (pages) => `${pages} digital`,
  "analysis.estimate.scanned": (pages) => `${pages} imbasan — memerlukan model visual`,
  "analysis.estimate.modelCalls": (calls) => `${calls} panggilan model`,
  "analysis.estimate.tokens": (low, high) =>
    `≈${low.toLocaleString()}–${high.toLocaleString()} token`,
  "analysis.estimate.cost": (amount) => `≈${amount}`,
  "analysis.estimate.costUnknown": "Kos tidak diketahui — titik akhir ini tidak melaporkan harga.",
  "analysis.start": "Mulakan analisis",
  "analysis.stop": "Henti",
  "analysis.rerun": "Jalankan analisis baharu",
  "analysis.progress": (done, total) => `${done} daripada ${total} halaman selesai`,
  "analysis.resume": "Teruskan analisis",
  "analysis.disabled.noProvider": "Tambah pembekal dalam Tetapan dahulu.",
  "analysis.disabled.noVisionModel": "Tetapkan model visual untuk subjek ini.",
  "analysis.disabled.missingPdf": (slot) => `Import ${slot} dahulu.`,
  "analysis.disabled.invalidSchema": "Skema aktif tidak dapat dibaca.",
  "analysis.page.tooComplex": "Halaman ini mempunyai teks terlalu banyak untuk satu proses struktur; ia boleh dicuba semula kemudian.",
  "analysis.page.unreadable": "Teks halaman ini tidak dapat dibaca.",
  "analysis.unreliableEstimates": "Anggaran sahaja — kiraan token diperhalusi selepas halaman pertama.",

  "overlay.questionBox": (number, marks) => `Soalan ${number}, ${marks}`,
  "overlay.select": "Pilih soalan",
  "overlay.selected": "Dipilih",
  "overlay.unspecifiedSection": "Bahagian tidak dinyatakan",
};

export const APP_STRINGS: Readonly<Record<AppLanguage, AppStrings>> = { en: EN, ms: MS };

/**
 * Resolve one key for one language, falling back to English when the language
 * lacks it. Never throws, never shows a raw key in production.
 */
export function translate<K extends keyof AppStrings>(
  language: AppLanguage,
  key: K,
): AppStrings[K] {
  const value = APP_STRINGS[language]?.[key] ?? APP_STRINGS[APP_LANGUAGE_FALLBACK][key];
  return value;
}

/** The persisted UI language; English is the fallback for old profiles. */
export function currentAppLanguage(): AppLanguage {
  const stored = readStored(STORAGE_KEYS.appLanguage);
  return stored === "ms" ? "ms" : APP_LANGUAGE_FALLBACK;
}

export function setAppLanguage(language: AppLanguage): void {
  writeStored(STORAGE_KEYS.appLanguage, language);
}

/**
 * A bound translator. Components call this once per render:
 * `const t = useTranslator(); t("session.slot.remove")`.
 */
export function translator(language: AppLanguage) {
  return <K extends keyof AppStrings>(key: K): AppStrings[K] => translate(language, key);
}
