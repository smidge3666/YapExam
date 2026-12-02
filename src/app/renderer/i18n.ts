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
  readonly "providers.deepgram.label": string;
  readonly "providers.deepgram.set": string;
  readonly "providers.deepgram.replace": string;
  readonly "providers.deepgram.delete": string;
  readonly "providers.deepgram.test": string;
  readonly "providers.deepgram.tested": string;
  readonly "providers.deepgram.configured": string;
  readonly "providers.deepgram.missing": string;
  readonly "providers.deepgram.weak": string;
  readonly "providers.deepgram.unavailable": string;
  readonly "providers.deepgram.profile": string;
  readonly "providers.deepgram.select": string;
  readonly "providers.deepgram.password": string;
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
  /** Partially done: committed pages exist and some failed. Its own string, never "failed". */
  readonly "analysis.status.completeWithFailures": (failed: number) => string;
  readonly "analysis.status.stopped": (done: number) => string;
  readonly "analysis.status.notStarted": string;
  readonly "analysis.openSessionScreen": string;

  // ── session screen ────────────────────────────────────────────────────────
  readonly "session.screen.title": string;
  readonly "session.screen.explorerStatus": string;
  readonly "session.slot.question": string;
  readonly "session.slot.scheme": string;
  readonly "session.slot.empty": string;
  readonly "session.slot.remove": string;
  readonly "session.slot.removing": string;
  readonly "session.slot.teardownError": string;
  readonly "session.close.teardownError": string;
  readonly "session.slot.removeHint": string;
  readonly "session.slot.import": string;
  readonly "session.slot.replace": string;
  readonly "session.pages.label": (slot: string) => string;
  readonly "session.pages.hint": string;
  readonly "session.pages.invalid": (message: string) => string;
  readonly "session.pages.save": string;
  readonly "session.pages.saved": string;
  readonly "analysis.estimate.title": string;
  readonly "analysis.estimate.pages": (selected: number, total: number) => string;
  readonly "analysis.estimate.modelCalls": (calls: number) => string;
  readonly "analysis.estimate.time": (p50: string, p95: string) => string;
  readonly "analysis.estimate.tokens": (low: number, high: number) => string;
  readonly "analysis.estimate.cost": (amount: string) => string;
  readonly "analysis.estimate.costUnknown": string;
  readonly "analysis.estimate.livePace": (p50: string) => string;
  readonly "analysis.start": string;
  readonly "analysis.stop": string;
  readonly "analysis.stopping": string;
  readonly "analysis.rerun": string;
  readonly "analysis.retryFailed": (failed: number) => string;
  readonly "analysis.progress": (done: number, total: number) => string;
  readonly "analysis.resume": string;
  readonly "analysis.confirm.title": string;
  readonly "analysis.confirm.body": string;
  readonly "analysis.confirm.notNow": string;
  readonly "analysis.confirm.model": (model: string) => string;
  readonly "analysis.disabled.noProvider": string;
  readonly "analysis.disabled.noVisionModel": string;
  readonly "analysis.disabled.missingPdf": (slot: string) => string;
  readonly "analysis.disabled.invalidSchema": string;
  readonly "analysis.disabled.running": string;
  readonly "analysis.disabled.estimatePending": string;
  readonly "analysis.disabled.estimateUnavailable": string;
  readonly "analysis.page.tooComplex": string;
  readonly "analysis.page.unreadable": string;
  readonly "analysis.unreliableEstimates": string;
  readonly "analysis.pairing.paired": string;
  readonly "analysis.pairing.suspicious": string;
  readonly "analysis.pairing.unknown": string;
  readonly "analysis.failures": (failed: number, total: number) => string;
  readonly "analysis.driftFlags": (units: number) => string;
  readonly "analysis.promptChanged": string;

  // ── overlay ───────────────────────────────────────────────────────────────
  readonly "overlay.questionBox": (number: string, marks: string) => string;
  readonly "overlay.questionBoxNoMarks": (number: string) => string;
  readonly "overlay.select": string;
  readonly "overlay.selected": string;
  readonly "overlay.unspecifiedSection": string;
  readonly "overlay.markMismatch": (question: number, scheme: number) => string;
  readonly "overlay.markMismatchUnknown": string;
  readonly "overlay.questionOnly": string;
  readonly "overlay.schemeOnly": string;
  readonly "overlay.sectionMismatch": string;
  readonly "overlay.hiddenStale": string;
  readonly "overlay.hiddenNotAnalysed": string;
}

const EN: AppStrings = {
  "providers.deepgram.label": "Deepgram speech-to-text",
  "providers.deepgram.set": "Save credential",
  "providers.deepgram.replace": "Replace credential",
  "providers.deepgram.delete": "Remove credential",
  "providers.deepgram.test": "Test saved credential",
  "providers.deepgram.tested": "Credential authenticated",
  "providers.deepgram.configured": "Credential configured",
  "providers.deepgram.missing": "No credential saved",
  "providers.deepgram.weak": "OS key storage is weak (basic_text); this is not secure encryption.",
  "providers.deepgram.unavailable": "OS encryption is unavailable.",
  "providers.deepgram.profile": "Transcription profile",
  "providers.deepgram.select": "Select a profile",
  "providers.deepgram.password": "New API credential",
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
  "analysis.status.completeWithFailures": (failed) => `Analysis complete with ${failed} failed page${failed === 1 ? "" : "s"}`,
  "analysis.status.stopped": (done) => `Stopped at page ${done}`,
  "analysis.status.notStarted": "Not started",
  "analysis.openSessionScreen": "Open session screen",

  "session.screen.title": "Session",
  "session.screen.explorerStatus": "Analysis status",
  "session.slot.question": "Question paper",
  "session.slot.scheme": "Marking scheme",
  "session.slot.empty": "No file in this slot",
  "session.slot.remove": "Remove",
  "session.slot.removing": "Removing PDF…",
  "session.slot.teardownError": "The PDF did not close. The session copy was not removed.",
  "session.close.teardownError": "The PDF did not close. The session was not closed or deleted.",
  "session.slot.removeHint": "Removes this session's copy only. Your original file is untouched. Analysis will need re-running.",
  "session.slot.import": "Choose file",
  "session.slot.replace": "Replace file",
  "session.pages.label": (slot) => `${slot} pages`,
  "session.pages.hint": "All pages by default. Use 5-12 or 3, 7, 9-11. Pages outside the selection are never analysed.",
  "session.pages.invalid": (message) => message,
  "session.pages.save": "Save selection",
  "session.pages.saved": "Selection saved",

  "analysis.estimate.title": "What this will do",
  "analysis.estimate.pages": (selected, total) => `${selected} of ${total} pages`,
  "analysis.estimate.modelCalls": (calls) => `${calls} model call${calls === 1 ? "" : "s"}`,
  "analysis.estimate.time": (p50, p95) => `${p50} (p50) to ${p95} (p95)`,
  "analysis.estimate.tokens": (low, high) => `≈${low.toLocaleString()}–${high.toLocaleString()} tokens`,
  "analysis.estimate.cost": (amount) => `≈${amount}`,
  "analysis.estimate.costUnknown": "Cost unknown — this endpoint reports no pricing.",
  "analysis.estimate.livePace": (p50) => `This run is pacing at about ${p50}`,
  "analysis.start": "Start analysis",
  "analysis.stop": "Stop",
  "analysis.stopping": "Stopping after this page…",
  "analysis.rerun": "Analyze again",
  "analysis.retryFailed": (failed) => `Retry ${failed} failed page${failed === 1 ? "" : "s"}`,
  "analysis.progress": (done, total) => `${done} of ${total} pages done`,
  "analysis.resume": "Continue analysis",
  "analysis.confirm.title": "Analyse this paper now?",
  "analysis.confirm.body": "Analysis sends page images to the configured model and may cost money. Nothing is sent until you start.",
  "analysis.confirm.notNow": "Not now",
  "analysis.confirm.model": (model) => `Model: ${model}`,
  "analysis.disabled.noProvider": "Add a provider in Settings first.",
  "analysis.disabled.noVisionModel": "Assign a vision model for this subject.",
  "analysis.disabled.missingPdf": (slot) => `Import the ${slot} first.`,
  "analysis.disabled.invalidSchema": "The active schema could not be read.",
  "analysis.disabled.running": "This session is already analysing.",
  "analysis.disabled.estimatePending": "Checking page counts for this selection…",
  "analysis.disabled.estimateUnavailable": "Page counts could not be verified for this selection.",
  "analysis.page.tooComplex": "This page has too much text for one structure pass; it can be retried later.",
  "analysis.page.unreadable": "This page's own text could not be read.",
  "analysis.unreliableEstimates": "Estimate only — token counts are refined after the first page.",
  "analysis.pairing.paired": "Question paper and scheme agree",
  "analysis.pairing.suspicious": "Question paper and scheme do not fully agree",
  "analysis.pairing.unknown": "Pairing not verified",
  "analysis.failures": (failed, total) => `${failed} of ${total} pages failed`,
  "analysis.driftFlags": (units) => `${units} question${units === 1 ? "" : "s"} flagged for review`,
  "analysis.promptChanged": "A role prompt changed since these pages were analysed. Re-run to apply it.",

  "overlay.questionBox": (number, marks) => `Question ${number}, ${marks}`,
  "overlay.questionBoxNoMarks": (number) => `Question ${number}`,
  "overlay.select": "Select question",
  "overlay.selected": "Selected",
  "overlay.unspecifiedSection": "Unspecified section",
  "overlay.markMismatch": (question, scheme) => `Question: ${question} ${question === 1 ? "mark" : "marks"} · Scheme: ${scheme} ${scheme === 1 ? "mark" : "marks"}`,
  "overlay.markMismatchUnknown": "Marks differ between question paper and scheme",
  "overlay.questionOnly": "This question has no matching entry in the marking scheme",
  "overlay.schemeOnly": "This marking scheme entry has no matching question",
  "overlay.sectionMismatch": "Section tags differ between the two papers",
  "overlay.hiddenStale": "The analysis no longer matches these files. The overlay is hidden until a new analysis completes.",
  "overlay.hiddenNotAnalysed": "No analysis yet, so there are no boxes to show.",
};

const MS: AppStrings = {
  "providers.deepgram.label": "Pertuturan kepada teks Deepgram",
  "providers.deepgram.set": "Simpan kelayakan",
  "providers.deepgram.replace": "Ganti kelayakan",
  "providers.deepgram.delete": "Buang kelayakan",
  "providers.deepgram.test": "Uji kelayakan tersimpan",
  "providers.deepgram.tested": "Kelayakan disahkan",
  "providers.deepgram.configured": "Kelayakan ditetapkan",
  "providers.deepgram.missing": "Tiada kelayakan tersimpan",
  "providers.deepgram.weak": "Storan kunci OS lemah (basic_text); ini bukan penyulitan selamat.",
  "providers.deepgram.unavailable": "Penyulitan OS tidak tersedia.",
  "providers.deepgram.profile": "Profil transkripsi",
  "providers.deepgram.select": "Pilih profil",
  "providers.deepgram.password": "Kelayakan API baharu",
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
  "analysis.status.completeWithFailures": (failed) => `Analisis selesai dengan ${failed} halaman gagal`,
  "analysis.status.stopped": (done) => `Berhenti pada halaman ${done}`,
  "analysis.status.notStarted": "Belum bermula",
  "analysis.openSessionScreen": "Buka skrin sesi",

  "session.screen.title": "Sesi",
  "session.screen.explorerStatus": "Status analisis",
  "session.slot.question": "Kertas soalan",
  "session.slot.scheme": "Skema pemarkahan",
  "session.slot.empty": "Tiada fail dalam slot ini",
  "session.slot.remove": "Buang",
  "session.slot.removing": "Membuang PDF…",
  "session.slot.teardownError": "PDF tidak dapat ditutup. Salinan sesi tidak dibuang.",
  "session.close.teardownError": "PDF tidak dapat ditutup. Sesi tidak ditutup atau dipadamkan.",
  "session.slot.removeHint": "Membuang salinan sesi ini sahaja. Fail asal anda tidak diusik. Analisis perlu dijalankan semula.",
  "session.slot.import": "Pilih fail",
  "session.slot.replace": "Ganti fail",
  "session.pages.label": (slot) => `Halaman ${slot}`,
  "session.pages.hint": "Semua halaman secara lalai. Guna 5-12 atau 3, 7, 9-11. Halaman di luar pilihan tidak akan dianalisis.",
  "session.pages.invalid": (message) => message,
  "session.pages.save": "Simpan pilihan",
  "session.pages.saved": "Pilihan disimpan",

  "analysis.estimate.title": "Apa yang akan berlaku",
  "analysis.estimate.pages": (selected, total) => `${selected} daripada ${total} halaman`,
  "analysis.estimate.modelCalls": (calls) => `${calls} panggilan model`,
  "analysis.estimate.time": (p50, p95) => `${p50} (p50) hingga ${p95} (p95)`,
  "analysis.estimate.tokens": (low, high) =>
    `≈${low.toLocaleString()}–${high.toLocaleString()} token`,
  "analysis.estimate.cost": (amount) => `≈${amount}`,
  "analysis.estimate.costUnknown": "Kos tidak diketahui — titik akhir ini tidak melaporkan harga.",
  "analysis.estimate.livePace": (p50) => `Larian ini mengambil masa kira-kira ${p50}`,
  "analysis.start": "Mulakan analisis",
  "analysis.stop": "Henti",
  "analysis.stopping": "Berhenti selepas halaman ini…",
  "analysis.rerun": "Analisis semula",
  "analysis.retryFailed": (failed) => `Cuba semula ${failed} halaman gagal`,
  "analysis.progress": (done, total) => `${done} daripada ${total} halaman selesai`,
  "analysis.resume": "Teruskan analisis",
  "analysis.confirm.title": "Analisis kertas ini sekarang?",
  "analysis.confirm.body": "Analisis menghantar imej halaman kepada model yang dikonfigurasikan dan mungkin mengenakan kos. Tiada apa dihantar sehingga anda mulakan.",
  "analysis.confirm.notNow": "Bukan sekarang",
  "analysis.confirm.model": (model) => `Model: ${model}`,
  "analysis.disabled.noProvider": "Tambah pembekal dalam Tetapan dahulu.",
  "analysis.disabled.noVisionModel": "Tetapkan model visual untuk subjek ini.",
  "analysis.disabled.missingPdf": (slot) => `Import ${slot} dahulu.`,
  "analysis.disabled.invalidSchema": "Skema aktif tidak dapat dibaca.",
  "analysis.disabled.running": "Sesi ini sedang dianalisis.",
  "analysis.disabled.estimatePending": "Menyemak bilangan halaman bagi pilihan ini…",
  "analysis.disabled.estimateUnavailable": "Bilangan halaman bagi pilihan ini tidak dapat disahkan.",
  "analysis.page.tooComplex": "Halaman ini mempunyai teks terlalu banyak untuk satu proses struktur; ia boleh dicuba semula kemudian.",
  "analysis.page.unreadable": "Teks halaman ini tidak dapat dibaca.",
  "analysis.unreliableEstimates": "Anggaran sahaja — kiraan token diperhalusi selepas halaman pertama.",
  "analysis.pairing.paired": "Kertas soalan dan skema sepadan",
  "analysis.pairing.suspicious": "Kertas soalan dan skema tidak sepenuhnya sepadan",
  "analysis.pairing.unknown": "Pasangan belum disahkan",
  "analysis.failures": (failed, total) => `${failed} daripada ${total} halaman gagal`,
  "analysis.driftFlags": (units) => `${units} soalan ditandakan untuk semakan`,
  "analysis.promptChanged": "Prompt peranan berubah sejak halaman ini dianalisis. Jalankan semula untuk menerapkannya.",

  "overlay.questionBox": (number, marks) => `Soalan ${number}, ${marks}`,
  "overlay.questionBoxNoMarks": (number) => `Soalan ${number}`,
  "overlay.select": "Pilih soalan",
  "overlay.selected": "Dipilih",
  "overlay.unspecifiedSection": "Bahagian tidak dinyatakan",
  "overlay.markMismatch": (question, scheme) => `Soalan: ${question} markah · Skema: ${scheme} markah`,
  "overlay.markMismatchUnknown": "Markah berbeza antara kertas soalan dan skema",
  "overlay.questionOnly": "Soalan ini tiada padanan dalam skema pemarkahan",
  "overlay.schemeOnly": "Entri skema pemarkahan ini tiada soalan yang sepadan",
  "overlay.sectionMismatch": "Tag bahagian berbeza antara kedua kertas",
  "overlay.hiddenStale": "Analisis tidak lagi sepadan dengan fail ini. Lapisan disembunyikan sehingga analisis baharu selesai.",
  "overlay.hiddenNotAnalysed": "Belum ada analisis, jadi tiada kotak untuk dipaparkan.",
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
