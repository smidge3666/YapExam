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

import { E } from "@shared/errors.js";
import type { VoiceCode } from "@shared/voice.js";
import type { NotificationAction } from "@shared/types.js";
import { readStored, STORAGE_KEYS, writeStored } from "./storage.js";

export type AppLanguage = "en" | "ms";

export const ANTIGRAVITY_STRINGS = {
  en: {
    unverified: "Not yet verified", disconnected: "Not connected", connecting: "Waiting for sign-in…", authentication: "Sign-in required", unavailable: "CLI unavailable", connected: "Connected",
    android: {
      missing: "The bundled Antigravity CLI could not start. Check that you installed the ARM64 build with AGY.",
      signingIn: "Complete Google sign-in in your browser, then return to YapExam to see your models.",
      loginFailed: "Google sign-in did not finish. Return to YapExam and try again.",
      keyringFailed: "Could not save the sign-in with Android Keystore. Unlock your device and try again.",
    },
    signIn: "Sign in with Google", openBrowser: "Open browser", cancel: "Cancel",
    refresh: "Refresh models", models: "Catalog models",
    remove: "Disconnect", removeHint: "Disconnecting removes Antigravity from YapExam and keeps your CLI sign-in and saved model assignments.",
    changeFailed: "Could not update the provider list. Reopen Providers and try again.",
    gate: "This build has not verified isolated access to Antigravity. Model discovery and requests are disabled.",
    setup: "Sign in with Google to authorize the local Antigravity CLI (agy), or discover models directly if you are already signed in. No API key is needed.",
    signingIn: "Complete Google sign-in in your browser. Models will be discovered automatically once sign-in finishes.",
    missing: "The Google Antigravity CLI (agy) was not found. Install it on this computer, then try again.",
    loginFailed: "Could not complete Google sign-in. Check that the Antigravity CLI is installed and try again.",
    keyringFailed: "Could not save credentials because the OS keyring is unavailable or locked. Unlock your keyring and try again.",
    timeout: "The Antigravity CLI timed out while starting or discovering models. Check your network connection and try again.",
    about: "Discovery verifies the CLI and lists models available to your account without sending a prompt or any exam content.",
    discover: "Discover models", discovering: "Discovering models…", failed: "Could not discover models. Check the CLI and your sign-in, then try again.",
    empty: "No models were returned by the CLI.", choose: "Assign a model in Settings → Models.",
    defaults: "CLI default", tuning: "Antigravity uses the CLI defaults. Selecting a model clears custom thinking, temperature and token overrides for that assignment.",
    noImage: "Image input not verified", vision: "This Antigravity model does not report image input support. Choose a model with image support for Vision.",
    inheritedLimits: "This subject inherits temperature or token overrides that Antigravity cannot apply. Use another model or clear those global overrides.",
  },
  ms: {
    unverified: "Belum disahkan", disconnected: "Tidak disambungkan", connecting: "Menunggu log masuk…", authentication: "Log masuk diperlukan", unavailable: "CLI tidak tersedia", connected: "Disambungkan",
    android: {
      missing: "CLI Antigravity tidak dapat dimulakan. Pastikan versi ARM64 dengan AGY telah dipasang.",
      signingIn: "Lengkapkan log masuk Google dalam pelayar, kemudian kembali ke YapExam untuk melihat model anda.",
      loginFailed: "Log masuk Google tidak selesai. Kembali ke YapExam dan cuba lagi.",
      keyringFailed: "Android Keystore tidak dapat menyimpan log masuk. Buka kunci peranti dan cuba lagi.",
    },
    signIn: "Log masuk dengan Google", openBrowser: "Buka pelayar", cancel: "Batal",
    refresh: "Muat semula model", models: "Model katalog",
    remove: "Putuskan sambungan", removeHint: "Memutuskan sambungan mengalih keluar Antigravity daripada YapExam dan mengekalkan log masuk CLI serta pemilihan model anda.",
    changeFailed: "Senarai penyedia tidak dapat dikemas kini. Buka semula Penyedia dan cuba lagi.",
    gate: "Versi ini belum mengesahkan akses terasing kepada Antigravity. Carian model dan permintaan dinyahdayakan.",
    setup: "Log masuk dengan Google untuk membenarkan CLI Antigravity (agy), atau cari model terus jika anda sudah log masuk. Tiada kunci API diperlukan.",
    signingIn: "Lengkapkan log masuk Google dalam pelayar anda. Model akan ditemui secara automatik selepas log masuk selesai.",
    missing: "CLI Google Antigravity (agy) tidak ditemui. Pasang pada komputer ini, kemudian cuba lagi.",
    loginFailed: "Log masuk Google tidak dapat diselesaikan. Semak pemasangan CLI Antigravity dan cuba lagi.",
    keyringFailed: "Kelayakan tidak dapat disimpan kerana stor kunci OS tidak tersedia atau terkunci. Buka kunci stor kunci anda dan cuba lagi.",
    timeout: "CLI Antigravity tamat masa semasa memulakan atau mencari model. Semak sambungan rangkaian anda dan cuba lagi.",
    about: "Carian mengesahkan CLI dan menyenaraikan model untuk akaun anda tanpa menghantar arahan atau kandungan peperiksaan.",
    discover: "Cari model", discovering: "Sedang mencari model…", failed: "Model tidak dapat ditemui. Semak CLI dan status log masuk, kemudian cuba lagi.",
    empty: "Tiada model dikembalikan oleh CLI.", choose: "Pilih model di Tetapan → Model.",
    defaults: "Lalai CLI", tuning: "Antigravity menggunakan tetapan lalai CLI. Pemilihan model memadamkan tetapan pemikiran, suhu dan had token tersuai untuk tugasan itu.",
    noImage: "Input imej belum disahkan", vision: "Model Antigravity ini tidak melaporkan sokongan input imej. Pilih model yang menyokong imej bagi peranan Vision.",
    inheritedLimits: "Subjek ini mewarisi tetapan suhu atau token yang tidak disokong oleh Antigravity. Pilih model lain atau kosongkan tetapan global tersebut.",
  },
} as const;

export const COVER_PREVIEW_STRINGS = {
  en: { preview: "Paper preview", loading: "Loading preview…", unavailable: "No preview", saveFailed: "Paper drawings could not be saved.",
    checkFailed: "Could not check for paper drawings. Try again before changing the question paper.",
    replaceTitle: "Replace question paper?", removeTitle: "Remove question paper?",
    clearWarning: "This clears your saved drawings on all pages. Your original PDF is unchanged.",
    cancel: "Cancel", replace: "Replace and clear notes", remove: "Remove and clear notes" },
  ms: { preview: "Pratonton kertas", loading: "Memuatkan pratonton…", unavailable: "Tiada pratonton", saveFailed: "Lukisan pada kertas soalan tidak dapat disimpan.",
    checkFailed: "Lukisan pada kertas soalan tidak dapat disemak. Cuba lagi sebelum menukar kertas soalan.",
    replaceTitle: "Gantikan kertas soalan?", removeTitle: "Buang kertas soalan?",
    clearWarning: "Ini memadamkan lukisan anda yang tersimpan pada semua halaman. PDF asal tidak berubah.",
    cancel: "Batal", replace: "Gantikan dan padam nota", remove: "Buang dan padam nota" },
} as const;

export const SESSION_ARCHIVE_STRINGS = {
  en: {
    exportMenu: "Export…",
    exportSubjectButton: "Export subject…",
    importButton: "Import archive",
    exportSection: "EXPORT SESSION",
    exportTitle: "Export session archive",
    exportSubjectSection: "EXPORT SUBJECT",
    exportSubjectTitle: "Export entire subject",
    importSection: "IMPORT ARCHIVE",
    importTitle: "Import YapExam archive",
    close: "Close",
    cancel: "Cancel",
    choose: "Choose",
    change: "Change",
    checkingSession: "Checking session contents…",
    checkingSubject: "Checking subject contents…",
    busyWarning: "Finish the current analysis, dictation, grading, or paper operation before exporting.",
    subjectBusyWarning: (count: number) =>
      `${count} session${count === 1 ? " is" : "s are"} currently busy. Finish active analysis, dictation, grading, or paper operations before exporting this subject.`,
    noPdfsWarning: "This session has no PDFs to export.",
    subjectNoSessionsWarning: "This subject has no sessions with PDFs to export.",
    subjectSessionCount: (count: number) => `${count} session${count === 1 ? "" : "s"}`,
    subjectSkippedNoPdfNote: (count: number) =>
      `${count} session${count === 1 ? "" : "s"} without PDFs will be skipped.`,
    includeAnalysis: "Include analysis",
    includeAnalysisHint: "Questions, marking schemes, page structure, and manual repairs.",
    subjectIncludeAnalysisHint: (count: number, total: number) =>
      `Questions, marking schemes, page structure, and manual repairs (${count} of ${total} sessions).`,
    unanalyzedHint: "This session has not been analyzed yet.",
    subjectUnanalyzedHint: "No sessions in this subject have been analyzed yet.",
    includeAnswersAndGrades: "Include answers and grades",
    includeAnswersAndGradesHint: "Saved answers, drafts, handwriting answers, and marks.",
    subjectIncludeAnswersAndGradesHint: (count: number) =>
      `Saved answers, drafts, handwriting answers, and marks (${count} session${count === 1 ? "" : "s"}).`,
    noAnswersHint: "No saved answers, drafts, or grades in this session.",
    subjectNoAnswersHint: "No saved answers, drafts, or grades in this subject.",
    includeCoverInk: "Include paper drawings",
    includeCoverInkHint: "Freehand notes and drawings on the question paper.",
    subjectIncludeCoverInkHint: (count: number) =>
      `Freehand notes and drawings on question papers (${count} session${count === 1 ? "" : "s"}).`,
    noCoverInkHint: "No paper drawings saved on this session.",
    subjectNoCoverInkHint: "No paper drawings saved in this subject.",
    includeSchema: (schemaId: string) => `Include custom schema (${schemaId}.md)`,
    includeSchemaHint: "Bundles this subject's custom grading guide so the other device can use it automatically.",
    privacyNote: "Exports to a portable .yapexam file offline. API keys, provider settings, plugins, Practice cards, and diagnostic logs are never included.",
    exportAction: "Export session",
    shareAction: "Share session",
    exportSubjectAction: "Export subject",
    shareSubjectAction: "Share subject",
    exporting: "Exporting…",
    previewFailed: "Could not inspect this session for export.",
    subjectPreviewFailed: "Could not inspect this subject for export.",
    flushFailed: "Could not save pending drafts or paper drawings. Try again before exporting.",
    exportFailed: "Could not export this session.",
    subjectExportFailed: "Could not export this subject.",
    archiveLabel: "YapExam archive (.yapexam)",
    chooseArchivePrompt: "Choose a session or subject .yapexam file…",
    inspecting: "Checking archive…",
    inspectFailed: "Could not read this archive.",
    archiveContents: "Archive contents",
    badgeQuestionPdf: "Question PDF",
    badgeSchemePdf: "Marking scheme PDF",
    badgeAnalysis: "Analysis",
    badgeAnswersAndGrades: "Answers & grades",
    badgeCoverInk: "Paper drawings",
    badgeCustomSchema: (schemaId: string) => `Schema: ${schemaId}`,
    badgeAnalysisCount: (count: number) => `Analysis (${count})`,
    badgeAnswersAndGradesCount: (count: number) => `Answers & grades (${count})`,
    badgeCoverInkCount: (count: number) => `Paper drawings (${count})`,
    moreSessions: (count: number) => `+${count} more`,
    archiveMeta: (appVersion: string, date: string) => `Exported ${date} · YapExam ${appVersion}`,
    subjectLabel: "Subject",
    newSubject: "+ New subject",
    newSubjectPlaceholder: "e.g. Biology",
    createSubject: "Create",
    creatingSubject: "Creating…",
    createSubjectFailed: "Could not create subject.",
    sessionNameLabel: "Session name",
    sessionNamePlaceholder: "Session name",
    importDestinationLabel: "Import destination",
    importAsNewSubject: "Create a new subject",
    importIntoExistingSubject: "Add sessions to an existing subject",
    newSubjectNameLabel: "New subject name",
    noOverwriteNote: "Imports as a brand-new offline session. Existing sessions with the same name are never overwritten.",
    subjectNoOverwriteNote: "Imports all sessions offline with fresh IDs. Existing subjects and sessions are never overwritten.",
    importAction: "Import session",
    importSubjectAction: "Import subject",
    importSessionsIntoSubjectAction: (count: number) => `Import ${count} session${count === 1 ? "" : "s"}`,
    importing: "Importing…",
    importFailed: "Could not import this archive.",
  },
  ms: {
    exportMenu: "Eksport…",
    exportSubjectButton: "Eksport subjek…",
    importButton: "Import arkib",
    exportSection: "EKSPORT SESI",
    exportTitle: "Eksport arkib sesi",
    exportSubjectSection: "EKSPORT SUBJEK",
    exportSubjectTitle: "Eksport keseluruhan subjek",
    importSection: "IMPORT ARKIB",
    importTitle: "Import arkib YapExam",
    close: "Tutup",
    cancel: "Batal",
    choose: "Pilih",
    change: "Tukar",
    checkingSession: "Menyemak kandungan sesi…",
    checkingSubject: "Menyemak kandungan subjek…",
    busyWarning: "Selesaikan analisis, rakaman suara, pemarkahan atau operasi kertas semasa sebelum mengeksport.",
    subjectBusyWarning: (count: number) =>
      `${count} sesi sedang sibuk. Selesaikan analisis, rakaman suara, pemarkahan atau operasi kertas aktif sebelum mengeksport subjek ini.`,
    noPdfsWarning: "Sesi ini tiada PDF untuk dieksport.",
    subjectNoSessionsWarning: "Subjek ini tiada sesi dengan PDF untuk dieksport.",
    subjectSessionCount: (count: number) => `${count} sesi`,
    subjectSkippedNoPdfNote: (count: number) =>
      `${count} sesi tanpa PDF akan dilangkau.`,
    includeAnalysis: "Sertakan analisis",
    includeAnalysisHint: "Soalan, skema pemarkahan, struktur kertas dan pembaikan manual.",
    subjectIncludeAnalysisHint: (count: number, total: number) =>
      `Soalan, skema pemarkahan, struktur kertas dan pembaikan manual (${count} daripada ${total} sesi).`,
    unanalyzedHint: "Sesi ini belum dianalisis lagi.",
    subjectUnanalyzedHint: "Tiada sesi dalam subjek ini yang telah dianalisis lagi.",
    includeAnswersAndGrades: "Sertakan jawapan dan markah",
    includeAnswersAndGradesHint: "Jawapan disimpan, draf, jawapan tulisan tangan dan markah.",
    subjectIncludeAnswersAndGradesHint: (count: number) =>
      `Jawapan disimpan, draf, jawapan tulisan tangan dan markah (${count} sesi).`,
    noAnswersHint: "Tiada jawapan, draf atau markah disimpan dalam sesi ini.",
    subjectNoAnswersHint: "Tiada jawapan, draf atau markah disimpan dalam subjek ini.",
    includeCoverInk: "Sertakan lukisan kertas",
    includeCoverInkHint: "Nota dan lukisan bebas pada kertas soalan.",
    subjectIncludeCoverInkHint: (count: number) =>
      `Nota dan lukisan bebas pada kertas soalan (${count} sesi).`,
    noCoverInkHint: "Tiada lukisan kertas disimpan pada sesi ini.",
    subjectNoCoverInkHint: "Tiada lukisan kertas disimpan dalam subjek ini.",
    includeSchema: (schemaId: string) => `Sertakan skema tersuai (${schemaId}.md)`,
    includeSchemaHint: "Menyertakan panduan pemarkahan tersuai subjek ini supaya peranti lain dapat menggunakannya secara automatik.",
    privacyNote: "Dieksport ke fail .yapexam mudah alih secara luar talian. Kunci API, tetapan penyedia, pemalam, kad Latihan dan log diagnostik tidak pernah disertakan.",
    exportAction: "Eksport sesi",
    shareAction: "Kongsi sesi",
    exportSubjectAction: "Eksport subjek",
    shareSubjectAction: "Kongsi subjek",
    exporting: "Mengeksport…",
    previewFailed: "Kandungan sesi tidak dapat disemak untuk eksport.",
    subjectPreviewFailed: "Kandungan subjek tidak dapat disemak untuk eksport.",
    flushFailed: "Draf atau lukisan kertas yang belum disimpan gagal disimpan. Cuba lagi sebelum mengeksport.",
    exportFailed: "Sesi ini tidak dapat dieksport.",
    subjectExportFailed: "Subjek ini tidak dapat dieksport.",
    archiveLabel: "Arkib YapExam (.yapexam)",
    chooseArchivePrompt: "Pilih fail .yapexam sesi atau subjek…",
    inspecting: "Menyemak arkib…",
    inspectFailed: "Arkib ini tidak dapat dibaca.",
    archiveContents: "Kandungan arkib",
    badgeQuestionPdf: "PDF soalan",
    badgeSchemePdf: "PDF skema",
    badgeAnalysis: "Analisis",
    badgeAnswersAndGrades: "Jawapan & markah",
    badgeCoverInk: "Lukisan kertas",
    badgeCustomSchema: (schemaId: string) => `Skema: ${schemaId}`,
    badgeAnalysisCount: (count: number) => `Analisis (${count})`,
    badgeAnswersAndGradesCount: (count: number) => `Jawapan & markah (${count})`,
    badgeCoverInkCount: (count: number) => `Lukisan kertas (${count})`,
    moreSessions: (count: number) => `+${count} lagi`,
    archiveMeta: (appVersion: string, date: string) => `Dieksport ${date} · YapExam ${appVersion}`,
    subjectLabel: "Subjek",
    newSubject: "+ Subjek baharu",
    newSubjectPlaceholder: "cth. Biologi",
    createSubject: "Cipta",
    creatingSubject: "Mencipta…",
    createSubjectFailed: "Subjek tidak dapat dicipta.",
    sessionNameLabel: "Nama sesi",
    sessionNamePlaceholder: "Nama sesi",
    importDestinationLabel: "Destinasi import",
    importAsNewSubject: "Cipta subjek baharu",
    importIntoExistingSubject: "Tambah sesi ke subjek sedia ada",
    newSubjectNameLabel: "Nama subjek baharu",
    noOverwriteNote: "Diimport sebagai sesi luar talian baharu. Sesi sedia ada dengan nama sama tidak akan ditulis ganti.",
    subjectNoOverwriteNote: "Mengimport semua sesi secara luar talian dengan ID baharu. Subjek dan sesi sedia ada tidak akan ditulis ganti.",
    importAction: "Import sesi",
    importSubjectAction: "Import subjek",
    importSessionsIntoSubjectAction: (count: number) => `Import ${count} sesi`,
    importing: "Mengimport…",
    importFailed: "Arkib ini tidak dapat diimport.",
  },
} as const;

export const DEBUG_STRINGS = {
  en: {
    title: "Debug", marking: "Show marking-scheme debug", speed: "Animation speed",
    normal: " (normal)", suppress: "Suppress toast notifications", suppressHint: "Hides pop-ups only, including toast-only warnings.",
    metrics: "Show PDF rendering metrics", reset: "Reset debug settings", metricsLabel: "PDF viewer metrics",
  },
  ms: {
    title: "Nyahpepijat", marking: "Papar nyahpepijat skema pemarkahan", speed: "Kelajuan animasi",
    normal: " (biasa)", suppress: "Senyapkan pemberitahuan timbul", suppressHint: "Sembunyikan pop timbul sahaja, termasuk amaran pop timbul.",
    metrics: "Papar metrik pemaparan PDF", reset: "Tetapkan semula tetapan nyahpepijat", metricsLabel: "Metrik pemapar PDF",
  },
} as const;

export const PRACTICE_STRINGS = {
  en: {
    nav: "PRACTICE", title: "Practice", description: "Review saved questions at your own pace.", subject: "Subject", allSubjects: "All subjects", archived: "Archived", search: "Search questions", filter: "Filter questions",
    filters: { all: "All", wrong: "Wrong", unpractised: "Unpractised" }, statuses: { unpractised: "Unpractised", correct: "Correct", "needs-practice": "Needs practice" },
    loading: "Loading saved questions…", empty: "No matching saved questions. Bookmark a question in a session to save it here.", choose: "Choose a saved question to review.", review: "Review question", figure: "Source image", scheme: "Marking scheme", noScheme: "No resolved marking scheme. You can still self-check.", marks: "marks",
    groups: { joint: "Joint marks", alternatives: "Alternatives", capped: "Shared cap", unresolved: "Unresolved marks" },
    previous: "Previous", next: "Next", shuffle: "Shuffle", skip: "Skip", skipped: "Skipped", answer: "Your practice answer", saveDraft: "Save draft", reveal: "Reveal scheme", hide: "Hide scheme", grade: "Grade", grading: "Grading…", known: "Known", again: "Try again", recent: "Latest review", attempts: "Attempts", best: "Best score", original: "Original exam grade",
    captured: "Captured context", reviewedContext: "Manually reviewed context", selfReviewOnly: "Self-review only:", openOriginal: "Open original", sourceMissing: "The original paper is no longer available.", missing: "Saved question not found.", failed: "Practice operation failed.", remove: "Remove saved question", removeShort: "Remove", confirmRemove: "Confirm remove", removeWarning: "Permanently remove this saved question and its practice results?", cancel: "Cancel",
    startSession: "Start session", finishSession: "Finish session", backToPractice: "Back to Practice", sessionComplete: "Session complete", practiceAgain: "Practice again", retryMissed: "Retry missed & skipped",
    allDeck: "All", browseCards: "Browse cards", close: "Close", card: "card", cards: "cards", selectCard: "Select", selectAll: "Select all", selectedCount: "selected", deleteSelected: "Delete selected", confirmDelete: "Confirm delete",
    reviewed: "Reviewed", unanswered: "Not answered", pageView: "Page view", textView: "Text view", cardOptions: "Card options", flagForAnki: "Flag for Anki", allRemoved: "All cards from this session have been removed.",
    bookmark: "Save to Practice", saved: "Saved in Practice", update: "Update saved card", keepVersion: "Keep existing version", resetWarning: "Changing the question or scheme may reset the card's current review results.", oldVersion: "Saved version", newVersion: "New version", notReady: "Wait for settled question context before saving.", subjectDelete: "Delete subject?", keepCards: "Keep in Practice", deleteCards: "Delete practice cards too", subjectDeleteBody: "This subject has saved questions. Keep an independent archived copy in Practice or delete its cards too.", conflict: "Confirm whether this is the same saved question.",
    context: "Review context", contextBody: "Select all required source regions, including shared stimuli, and confirm they are complete.", contextSave: "Confirm and save", region: "Region", addRegion: "Add region", removeRegion: "Remove region", moveUp: "Move up", moveDown: "Move down", noRegions: "Select a rectangular region on the question paper.",
    record: "Record answer", stopRecording: "Stop recording", normalize: "Format answer", recording: "Recording…", distinct: "Save as distinct question", formatting: "Formatting…", noPolicy: "A compatible live subject and schema are required for automatic grading.",
    chooseMatch: "Choose a matching saved card", previewRegions: "Preview selected regions", contextFailed: "Could not preview these regions. Choose smaller, valid areas from the original question paper.",
    due: "due", dueTitle: "Due", newLabel: "new", inPractice: "In practice", dueNow: "Due now", newCard: "New", inTime: "In", allCaughtUp: "All caught up", nextReviewIn: "Next review in", practiceAll: "Practice all", dailyNewCapReached: "Daily new card limit reached", requeuedHint: "Will reappear in this session",
    fsrsRatings: { again: "Again", hard: "Hard", good: "Good", easy: "Easy" },
    fsrsStates: { new: "New", learning: "Learning", review: "Review", relearning: "Relearning" },
    scheduledNext: "Next review", rated: "Scheduled as", incorrect: "Incorrect", schemeKey: "Key"
  },
  ms: {
    nav: "LATIHAN", title: "Latihan", description: "Ulang kaji soalan yang disimpan mengikut keselesaan anda.", subject: "Subjek", allSubjects: "Semua subjek", archived: "Diarkib", search: "Cari soalan", filter: "Tapis soalan",
    filters: { all: "Semua", wrong: "Salah", unpractised: "Belum dilatih" }, statuses: { unpractised: "Belum dilatih", correct: "Betul", "needs-practice": "Perlu latihan" },
    loading: "Memuatkan soalan…", empty: "Tiada soalan sepadan. Simpan soalan daripada sesi untuk latihan di sini.", choose: "Pilih soalan untuk ulang kaji.", review: "Ulang kaji soalan", figure: "Imej sumber", scheme: "Skema pemarkahan", noScheme: "Tiada skema pemarkahan yang sah. Anda masih boleh menyemak sendiri.", marks: "markah",
    groups: { joint: "Markah bersama", alternatives: "Pilihan", capped: "Had bersama", unresolved: "Markah belum diselesaikan" },
    previous: "Sebelumnya", next: "Seterusnya", shuffle: "Rawak", skip: "Langkau", skipped: "Dilangkau", answer: "Jawapan latihan anda", saveDraft: "Simpan draf", reveal: "Papar skema", hide: "Sembunyi skema", grade: "Markah", grading: "Memarkah…", known: "Tahu", again: "Cuba lagi", recent: "Ulasan terkini", attempts: "Percubaan", best: "Markah terbaik", original: "Markah peperiksaan asal",
    captured: "Konteks disalin", reviewedContext: "Konteks disemak secara manual", selfReviewOnly: "Semakan sendiri sahaja:", openOriginal: "Buka asal", sourceMissing: "Kertas asal tidak lagi tersedia.", missing: "Soalan disimpan tidak dijumpai.", failed: "Operasi latihan gagal.", remove: "Buang soalan disimpan", removeShort: "Buang", confirmRemove: "Sahkan buang", removeWarning: "Buang soalan ini dan semua keputusan latihannya secara kekal?", cancel: "Batal",
    startSession: "Mula sesi", finishSession: "Tamat sesi", backToPractice: "Kembali ke Latihan", sessionComplete: "Sesi selesai", practiceAgain: "Latih semula", retryMissed: "Ulang salah & dilangkau",
    allDeck: "Semua", browseCards: "Semak imbas kad", close: "Tutup", card: "kad", cards: "kad", selectCard: "Pilih", selectAll: "Pilih semua", selectedCount: "dipilih", deleteSelected: "Padam pilihan", confirmDelete: "Sahkan padam",
    reviewed: "Disemak", unanswered: "Belum dijawab", pageView: "Paparan halaman", textView: "Paparan teks", cardOptions: "Tetapan kad", flagForAnki: "Simpan ke Anki", allRemoved: "Semua kad daripada sesi ini telah dibuang.",
    bookmark: "Simpan ke Latihan", saved: "Disimpan dalam Latihan", update: "Kemas kini kad", keepVersion: "Kekalkan versi sedia ada", resetWarning: "Perubahan soalan atau skema mungkin menetapkan semula keputusan latihan semasa.", oldVersion: "Versi disimpan", newVersion: "Versi baharu", notReady: "Tunggu konteks soalan lengkap sebelum menyimpan.", subjectDelete: "Padam subjek?", keepCards: "Kekalkan dalam Latihan", deleteCards: "Padam kad latihan juga", subjectDeleteBody: "Subjek ini mempunyai soalan disimpan. Kekalkan salinan arkib bebas dalam Latihan atau padam kadnya juga.", conflict: "Sahkan sama ada ini soalan disimpan yang sama.",
    context: "Semak konteks", contextBody: "Pilih semua kawasan sumber yang diperlukan, termasuk rangsangan bersama, dan sahkan ia lengkap.", contextSave: "Sahkan dan simpan", region: "Kawasan", addRegion: "Tambah kawasan", removeRegion: "Buang kawasan", moveUp: "Ke atas", moveDown: "Ke bawah", noRegions: "Pilih kawasan segi empat pada kertas soalan.",
    record: "Rakam jawapan", stopRecording: "Hentikan rakaman", normalize: "Format jawapan", recording: "Merakam…", distinct: "Simpan sebagai soalan berasingan", formatting: "Memformat…", noPolicy: "Subjek aktif dan skema yang serasi diperlukan untuk pemarkahan automatik.",
    chooseMatch: "Pilih kad simpanan yang sepadan", previewRegions: "Pratonton kawasan dipilih", contextFailed: "Kawasan tidak dapat dipratonton. Pilih kawasan yang lebih kecil dan sah daripada kertas soalan asal.",
    due: "perlu diulang", dueTitle: "Perlu diulang", newLabel: "baharu", inPractice: "Dalam latihan", dueNow: "Perlu diulang", newCard: "Baharu", inTime: "Dalam", allCaughtUp: "Semua selesai", nextReviewIn: "Ulang kaji seterusnya dalam", practiceAll: "Latih semua", dailyNewCapReached: "Had kad baharu harian dicapai", requeuedHint: "Akan muncul semula dalam sesi ini",
    fsrsRatings: { again: "Ulang", hard: "Sukar", good: "Baik", easy: "Mudah" },
    fsrsStates: { new: "Baharu", learning: "Belajar", review: "Ulang kaji", relearning: "Belajar semula" },
    scheduledNext: "Ulang kaji seterusnya", rated: "Dijadualkan sebagai", incorrect: "Salah", schemeKey: "Skema"
  }
} as const;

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
  readonly "viewer.filter": string;
  readonly "viewer.invert": string;
  readonly "viewer.saturation": string;
  readonly "viewer.contrast": string;
  readonly "viewer.loadingDocument": string;
  readonly "viewer.loadingPage": string;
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
  readonly "viewer.resizeControls": string;

  // ── explorer session analysis status (spec §7, Phase 3) ───────────────────
  /** Accessible label + tooltip; never colour alone. */
  readonly "analysis.status.notAnalyzed": string;
  readonly "analysis.status.inProgress": string;
  readonly "analysis.status.structuring": string;
  readonly "analysis.status.settling": string;
  readonly "analysis.status.complete": string;
  readonly "analysis.status.needsReview": string;
  readonly "analysis.status.stale": string;
  readonly "analysis.status.failed": string;
  /** Partially done: committed pages exist and some failed. Its own string, never "failed". */
  readonly "analysis.status.completeWithFailures": (failed: number) => string;
  readonly "analysis.status.stoppedShort": string;
  readonly "analysis.status.stopped": (done: number) => string;
  readonly "analysis.status.notStarted": string;
  readonly "analysis.openSessionScreen": string;

  // ── session screen ────────────────────────────────────────────────────────
  readonly "session.screen.title": string;
  readonly "session.tabs.label": string;
  readonly "session.tabs.analysis": string;
  readonly "session.tabs.grading": string;
  readonly "session.screen.explorerStatus": string;
  readonly "session.slot.question": string;
  readonly "session.slot.scheme": string;
  readonly "session.slot.empty": string;
  readonly "session.slot.remove": string;
  readonly "session.slot.removing": string;
  readonly "session.slot.teardownError": string;
  readonly "session.close.teardownError": string;
  readonly "session.close.warning": string;
  readonly "session.close.warningBody": string;
  readonly "session.close.stay": string;
  readonly "session.close.stopLeave": string;
  readonly "session.delete.title": string;
  readonly "session.delete.body": string;
  readonly "session.delete.confirm": string;
  readonly "session.markDone": string;
  readonly "session.unmarkDone": string;
  readonly "session.status.done": string;
  readonly "session.status.red": string;
  readonly "session.status.grey": string;
  readonly "session.status.cycle": string;
  readonly "session.close.deleteWarning": string;
  readonly "session.close.deleteBody": string;
  readonly "session.close.stopDelete": string;
  readonly "subject.delete.activeAnalysis": string;
  readonly "session.close.closing": string;
  readonly "session.slot.removeHint": string;
  readonly "session.slot.import": string;
  readonly "session.slot.replace": string;
  readonly "session.slot.importQuestion": string;
  readonly "session.slot.importScheme": string;
  readonly "session.slot.replaceQuestion": string;
  readonly "session.slot.replaceScheme": string;
  readonly "session.pages.label": (slot: string) => string;
  readonly "session.pages.scope": string;
  readonly "session.pages.cancel": string;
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
  readonly "analysis.retryNote": string;
  readonly "analysis.progress": (done: number, total: number) => string;
  readonly "analysis.activePage": (slot: string, page: number) => string;
  readonly "analysis.activePages": (slot: string, pages: string) => string;
  readonly "analysis.slow": string;
  readonly "analysis.remainingTime": (time: string, sample: boolean) => string;
  readonly "analysis.resume": string;
  readonly "analysis.confirm.title": string;
  readonly "analysis.confirm.body": string;
  readonly "analysis.confirm.fresh": string;
  readonly "analysis.confirm.notNow": string;
  readonly "analysis.confirm.model": (model: string) => string;
  readonly "analysis.disabled.noProvider": string;
  readonly "analysis.disabled.noVisionModel": string;
  readonly "analysis.disabled.noFormatterModel": string;
  readonly "analysis.disabled.formatterUnavailable": string;
  readonly "analysis.configureModel": string;
  readonly "analysis.open": string;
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
  readonly "overlay.mark": Readonly<Record<"full" | "partial" | "zero" | "unknownMax" | "review", string>>;
  readonly "overlay.select": string;
  readonly "overlay.selected": string;
  readonly "overlay.unspecifiedSection": string;
  readonly "overlay.markMismatch": (question: number, scheme: number) => string;
  readonly "overlay.markMismatchUnknown": string;
  readonly "overlay.questionOnly": string;
  readonly "overlay.schemeOnly": string;
  readonly "overlay.rubricUndercoverage": string;
  readonly "overlay.schemeIncomplete": string;
  readonly "overlay.groupUnresolved": string;
  readonly "overlay.identityCollision": string;
  readonly "overlay.sectionUncertain": string;
  readonly "overlay.familyUncertain": string;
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
  "viewer.filter": "Filter",
  "viewer.invert": "Invert",
  "viewer.saturation": "Saturation",
  "viewer.contrast": "Contrast",
  "viewer.loadingDocument": "Opening PDF…",
  "viewer.loadingPage": "Loading page…",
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
  "viewer.resizeControls": "Resize Analysis and Grading panel",

  "analysis.status.notAnalyzed": "Not analysed",
  "analysis.status.inProgress": "Analysis in progress",
  "analysis.status.structuring": "Structuring paper",
  "analysis.status.settling": "Finishing analysis…",
  "analysis.status.complete": "Analysis complete",
  "analysis.status.needsReview": "Needs review",
  "analysis.status.stale": "Analysis out of date",
  "analysis.status.failed": "Analysis failed",
  "analysis.status.completeWithFailures": (failed) => `Analysis complete with ${failed} failed page${failed === 1 ? "" : "s"}`,
  "analysis.status.stoppedShort": "Stopped",
  "analysis.status.stopped": (done) => `Stopped at page ${done}`,
  "analysis.status.notStarted": "Not started",
  "analysis.openSessionScreen": "Open session screen",

  "session.screen.title": "Session",
  "session.tabs.label": "Session panels",
  "session.tabs.analysis": "Analysis",
  "session.tabs.grading": "Grading",
  "session.screen.explorerStatus": "Analysis status",
  "session.slot.question": "Question paper",
  "session.slot.scheme": "Marking scheme",
  "session.slot.empty": "No file in this slot",
  "session.slot.remove": "Remove",
  "session.slot.removing": "Removing PDF…",
  "session.slot.teardownError": "The PDF did not close. The session copy was not removed.",
  "session.close.teardownError": "The PDF did not close. The session was not closed or deleted.",
  "session.close.warning": "Stop analysis and leave?",
  "session.close.warningBody": "Analysis is still running. Leaving will stop it. Completed pages are saved, and you can continue later. Requests already in progress may take a moment to finish.",
  "session.close.stay": "Stay here",
  "session.close.stopLeave": "Stop and leave",
  "session.delete.title": "Delete session?",
  "session.delete.body": "This permanently removes the session, its imported PDF copies, analysis and saved answers. Your original PDFs and saved Practice cards are not affected.",
  "session.delete.confirm": "Delete session",
  "session.markDone": "Mark as done",
  "session.unmarkDone": "Mark as not done",
  "session.status.done": "Done",
  "session.status.red": "Needs attention",
  "session.status.grey": "Unmarked",
  "session.status.cycle": "Click to cycle status",
  "session.close.deleteWarning": "Stop analysis and delete session?",
  "session.close.deleteBody": "Analysis is still running. Deleting will stop it and remove this session and its saved progress. Your original PDFs are not affected.",
  "session.close.stopDelete": "Stop and delete",
  "subject.delete.activeAnalysis": "Any active analysis in this subject will be stopped before the subject is deleted.",
  "session.close.closing": "Closing session… Saving progress and finishing outstanding work.",
  "session.slot.removeHint": "Removes this session's copy only. Your original file is untouched. Analysis will need re-running.",
  "session.slot.import": "Choose file",
  "session.slot.replace": "Replace file",
  "session.slot.importQuestion": "Import question paper",
  "session.slot.importScheme": "Import marking scheme",
  "session.slot.replaceQuestion": "Replace question paper",
  "session.slot.replaceScheme": "Replace marking scheme",
  "session.pages.label": (slot) => `${slot} pages`,
  "session.pages.scope": "Select pages",
  "session.pages.cancel": "Cancel",
  "session.pages.invalid": (message) => message,
  "session.pages.save": "Save selection",
  "session.pages.saved": "Selection saved",

  "analysis.estimate.title": "Analysis estimate",
  "analysis.estimate.pages": (selected, total) => `${selected} of ${total} pages`,
  "analysis.estimate.modelCalls": (calls) => `Up to ${calls} initial model call${calls === 1 ? "" : "s"}`,
  "analysis.estimate.time": (p50, p95) => `Estimated page scan time: ${p50} (p50) to ${p95} (p95)`,
  "analysis.estimate.tokens": (low, high) => `≈${low.toLocaleString()}–${high.toLocaleString()} tokens`,
  "analysis.estimate.cost": (amount) => `≈${amount}`,
  "analysis.estimate.costUnknown": "Cost unknown — this endpoint reports no pricing.",
  "analysis.estimate.livePace": (p50) => `This run is pacing at about ${p50}`,
  "analysis.start": "Start analysis",
  "analysis.stop": "Stop",
  "analysis.stopping": "Stopping after active pages…",
  "analysis.rerun": "Analyze all again",
  "analysis.retryFailed": (failed) => `Retry ${failed} failed page${failed === 1 ? "" : "s"}`,
  "analysis.retryNote": "Retry keeps successful pages and uses neighboring selected pages as context. New requests use your model allowance.",
  "analysis.progress": (done, total) => `${done} of ${total} pages done`,
  "analysis.activePage": (slot, page) => `${slot}: page ${page}`,
  "analysis.activePages": (slot, pages) => `${slot}: pages ${pages}`,
  "analysis.slow": "slow response",
  "analysis.remainingTime": (time, sample) => `Estimated page scan time remaining: ${time}${sample ? " (sample-based)" : ""}`,
  "analysis.resume": "Continue analysis",
  "analysis.confirm.title": "Analyse this paper now?",
  "analysis.confirm.body": "Analysis sends page images to the configured model and may cost money. Nothing is sent until you start.",
  "analysis.confirm.fresh": "This starts a new analysis of the selected pages and may incur new charges. Saved answers, scheme repairs and grades remain with the old run; they are not copied into the new run.",
  "analysis.confirm.notNow": "Not now",
  "analysis.confirm.model": (model) => `Model: ${model}`,
  "analysis.disabled.noProvider": "Add a provider in Settings first.",
  "analysis.disabled.noVisionModel": "Assign a vision model for this subject.",
  "analysis.disabled.noFormatterModel": "Assign a Formatter model for this subject.",
  "analysis.disabled.formatterUnavailable": "The Formatter model or provider is unavailable. Check Models and Providers.",
  "analysis.configureModel": "Configure model",
  "analysis.open": "Open analysis",
  "analysis.disabled.missingPdf": (slot) => `Import the ${slot} first.`,
  "analysis.disabled.invalidSchema": "The active schema could not be read.",
  "analysis.disabled.running": "This session is already analysing.",
  "analysis.disabled.estimatePending": "Checking page counts for this selection…",
  "analysis.disabled.estimateUnavailable": "Page counts could not be verified for this selection.",
  "analysis.page.tooComplex": "This page has too much text for one structure pass; it can be retried later.",
  "analysis.page.unreadable": "This page's own text could not be read.",
  "analysis.unreliableEstimates": "Estimate before scanning; fully white pages are skipped. Retries may add calls.",
  "analysis.pairing.paired": "Question paper and scheme agree",
  "analysis.pairing.suspicious": "Question paper and scheme do not fully agree",
  "analysis.pairing.unknown": "Pairing not verified",
  "analysis.failures": (failed, total) => `${failed} of ${total} pages failed`,
  "analysis.driftFlags": (units) => `${units} question${units === 1 ? "" : "s"} flagged for review`,
  "analysis.promptChanged": "A role prompt changed since these pages were analysed. Re-run to apply it.",

  "overlay.questionBox": (number, marks) => `Question ${number}, ${marks}`,
  "overlay.questionBoxNoMarks": (number) => `Question ${number}`,
  "overlay.mark": { full: "Full marks", partial: "Partial marks", zero: "Zero marks", unknownMax: "Maximum unknown", review: "Needs review" },
  "overlay.select": "Select question",
  "overlay.selected": "Selected",
  "overlay.unspecifiedSection": "Unspecified section",
  "overlay.markMismatch": (question, scheme) => `Question: ${question} ${question === 1 ? "mark" : "marks"} · Scheme: ${scheme} ${scheme === 1 ? "mark" : "marks"}`,
  "overlay.markMismatchUnknown": "Marks differ between question paper and scheme",
  "overlay.questionOnly": "This question has no matching entry in the marking scheme",
  "overlay.schemeOnly": "This marking scheme entry has no matching question",
  "overlay.rubricUndercoverage": "Rubric cannot award the printed allocation",
  "overlay.schemeIncomplete": "Marking scheme transcription is incomplete",
  "overlay.groupUnresolved": "Grouped marking evidence needs review",
  "overlay.identityCollision": "Distinct tasks repeat a printed label",
  "overlay.sectionUncertain": "Section not confirmed after a gap",
  "overlay.familyUncertain": "Question family after failed page needs review",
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
  "viewer.filter": "Penapis",
  "viewer.invert": "Songsangkan warna",
  "viewer.saturation": "Ketepuan",
  "viewer.contrast": "Kontras",
  "viewer.loadingDocument": "Membuka PDF…",
  "viewer.loadingPage": "Memuatkan halaman…",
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
  "viewer.resizeControls": "Ubah saiz panel Analisis dan Pemarkahan",

  "analysis.status.notAnalyzed": "Belum dianalisis",
  "analysis.status.inProgress": "Analisis sedang berjalan",
  "analysis.status.structuring": "Menyusun kertas",
  "analysis.status.settling": "Menyelesaikan analisis…",
  "analysis.status.complete": "Analisis selesai",
  "analysis.status.needsReview": "Perlu semakan",
  "analysis.status.stale": "Analisis sudah lapuk",
  "analysis.status.failed": "Analisis gagal",
  "analysis.status.completeWithFailures": (failed) => `Analisis selesai dengan ${failed} halaman gagal`,
  "analysis.status.stoppedShort": "Terhenti",
  "analysis.status.stopped": (done) => `Berhenti pada halaman ${done}`,
  "analysis.status.notStarted": "Belum bermula",
  "analysis.openSessionScreen": "Buka skrin sesi",

  "session.screen.title": "Sesi",
  "session.tabs.label": "Panel sesi",
  "session.tabs.analysis": "Analisis",
  "session.tabs.grading": "Pemarkahan",
  "session.screen.explorerStatus": "Status analisis",
  "session.slot.question": "Kertas soalan",
  "session.slot.scheme": "Skema pemarkahan",
  "session.slot.empty": "Tiada fail dalam slot ini",
  "session.slot.remove": "Buang",
  "session.slot.removing": "Membuang PDF…",
  "session.slot.teardownError": "PDF tidak dapat ditutup. Salinan sesi tidak dibuang.",
  "session.close.teardownError": "PDF tidak dapat ditutup. Sesi tidak ditutup atau dipadamkan.",
  "session.close.warning": "Hentikan analisis dan keluar?",
  "session.close.warningBody": "Analisis masih berjalan. Keluar akan menghentikannya. Halaman yang telah siap disimpan dan anda boleh menyambung kemudian. Permintaan yang sedang berjalan mungkin mengambil sedikit masa untuk selesai.",
  "session.close.stay": "Kekal di sini",
  "session.close.stopLeave": "Henti dan keluar",
  "session.delete.title": "Padam sesi?",
  "session.delete.body": "Sesi, salinan PDF yang diimport, analisis dan jawapan tersimpan akan dipadam secara kekal. PDF asal dan kad Latihan tersimpan tidak terjejas.",
  "session.delete.confirm": "Padam sesi",
  "session.markDone": "Tandakan selesai",
  "session.unmarkDone": "Tanda belum selesai",
  "session.status.done": "Selesai",
  "session.status.red": "Perlu perhatian",
  "session.status.grey": "Tidak ditanda",
  "session.status.cycle": "Klik untuk tukar status",
  "session.close.deleteWarning": "Hentikan analisis dan padam sesi?",
  "session.close.deleteBody": "Analisis masih berjalan. Pemadaman akan menghentikan analisis dan membuang sesi serta kemajuannya. PDF asal anda tidak terjejas.",
  "session.close.stopDelete": "Henti dan padam",
  "subject.delete.activeAnalysis": "Sebarang analisis aktif dalam subjek ini akan dihentikan sebelum subjek dipadamkan.",
  "session.close.closing": "Menutup sesi… Menyimpan kemajuan dan menyelesaikan kerja yang sedang berjalan.",
  "session.slot.removeHint": "Membuang salinan sesi ini sahaja. Fail asal anda tidak diusik. Analisis perlu dijalankan semula.",
  "session.slot.import": "Pilih fail",
  "session.slot.replace": "Ganti fail",
  "session.slot.importQuestion": "Import kertas soalan",
  "session.slot.importScheme": "Import skema pemarkahan",
  "session.slot.replaceQuestion": "Ganti kertas soalan",
  "session.slot.replaceScheme": "Ganti skema pemarkahan",
  "session.pages.label": (slot) => `Halaman ${slot}`,
  "session.pages.scope": "Pilih halaman",
  "session.pages.cancel": "Batal",
  "session.pages.invalid": (message) => message,
  "session.pages.save": "Simpan pilihan",
  "session.pages.saved": "Pilihan disimpan",

  "analysis.estimate.title": "Anggaran analisis",
  "analysis.estimate.pages": (selected, total) => `${selected} daripada ${total} halaman`,
  "analysis.estimate.modelCalls": (calls) => `Sehingga ${calls} panggilan model awal`,
  "analysis.estimate.time": (p50, p95) => `Anggaran masa imbasan halaman: ${p50} (p50) hingga ${p95} (p95)`,
  "analysis.estimate.tokens": (low, high) =>
    `≈${low.toLocaleString()}–${high.toLocaleString()} token`,
  "analysis.estimate.cost": (amount) => `≈${amount}`,
  "analysis.estimate.costUnknown": "Kos tidak diketahui — titik akhir ini tidak melaporkan harga.",
  "analysis.estimate.livePace": (p50) => `Larian ini mengambil masa kira-kira ${p50}`,
  "analysis.start": "Mulakan analisis",
  "analysis.stop": "Henti",
  "analysis.stopping": "Berhenti selepas halaman aktif…",
  "analysis.rerun": "Analisis semua semula",
  "analysis.retryFailed": (failed) => `Cuba semula ${failed} halaman gagal`,
  "analysis.retryNote": "Cubaan semula mengekalkan halaman berjaya dan menggunakan halaman terpilih bersebelahan sebagai konteks. Permintaan baharu menggunakan kuota model anda.",
  "analysis.progress": (done, total) => `${done} daripada ${total} halaman selesai`,
  "analysis.activePage": (slot, page) => `${slot}: halaman ${page}`,
  "analysis.activePages": (slot, pages) => `${slot}: halaman ${pages}`,
  "analysis.slow": "respons perlahan",
  "analysis.remainingTime": (time, sample) => `Anggaran baki masa imbasan halaman: ${time}${sample ? " (berdasarkan sampel)" : ""}`,
  "analysis.resume": "Teruskan analisis",
  "analysis.confirm.title": "Analisis kertas ini sekarang?",
  "analysis.confirm.body": "Analisis menghantar imej halaman kepada model yang dikonfigurasikan dan mungkin mengenakan kos. Tiada apa dihantar sehingga anda mulakan.",
  "analysis.confirm.fresh": "Ini memulakan analisis baharu bagi halaman yang dipilih dan mungkin mengenakan caj baharu. Jawapan tersimpan, pembaikan skema dan markah kekal dalam analisis lama; semuanya tidak disalin ke analisis baharu.",
  "analysis.confirm.notNow": "Bukan sekarang",
  "analysis.confirm.model": (model) => `Model: ${model}`,
  "analysis.disabled.noProvider": "Tambah pembekal dalam Tetapan dahulu.",
  "analysis.disabled.noVisionModel": "Tetapkan model visual untuk subjek ini.",
  "analysis.disabled.noFormatterModel": "Tetapkan model Formatter untuk subjek ini.",
  "analysis.disabled.formatterUnavailable": "Model atau pembekal Formatter tidak tersedia. Semak Model dan Pembekal.",
  "analysis.configureModel": "Tetapkan model",
  "analysis.open": "Buka analisis",
  "analysis.disabled.missingPdf": (slot) => `Import ${slot} dahulu.`,
  "analysis.disabled.invalidSchema": "Skema aktif tidak dapat dibaca.",
  "analysis.disabled.running": "Sesi ini sedang dianalisis.",
  "analysis.disabled.estimatePending": "Menyemak bilangan halaman bagi pilihan ini…",
  "analysis.disabled.estimateUnavailable": "Bilangan halaman bagi pilihan ini tidak dapat disahkan.",
  "analysis.page.tooComplex": "Halaman ini mempunyai teks terlalu banyak untuk satu proses struktur; ia boleh dicuba semula kemudian.",
  "analysis.page.unreadable": "Teks halaman ini tidak dapat dibaca.",
  "analysis.unreliableEstimates": "Anggaran sebelum imbasan; halaman putih sepenuhnya dilangkau. Percubaan semula mungkin menambah panggilan.",
  "analysis.pairing.paired": "Kertas soalan dan skema sepadan",
  "analysis.pairing.suspicious": "Kertas soalan dan skema tidak sepenuhnya sepadan",
  "analysis.pairing.unknown": "Pasangan belum disahkan",
  "analysis.failures": (failed, total) => `${failed} daripada ${total} halaman gagal`,
  "analysis.driftFlags": (units) => `${units} soalan ditandakan untuk semakan`,
  "analysis.promptChanged": "Prompt peranan berubah sejak halaman ini dianalisis. Jalankan semula untuk menerapkannya.",

  "overlay.mark": { full: "Markah penuh", partial: "Markah separa", zero: "Sifar markah", unknownMax: "Markah maksimum tidak diketahui", review: "Perlu semakan" },
  "overlay.questionBox": (number, marks) => `Soalan ${number}, ${marks}`,
  "overlay.questionBoxNoMarks": (number) => `Soalan ${number}`,
  "overlay.select": "Pilih soalan",
  "overlay.selected": "Dipilih",
  "overlay.unspecifiedSection": "Bahagian tidak dinyatakan",
  "overlay.markMismatch": (question, scheme) => `Soalan: ${question} markah · Skema: ${scheme} markah`,
  "overlay.markMismatchUnknown": "Markah berbeza antara kertas soalan dan skema",
  "overlay.questionOnly": "Soalan ini tiada padanan dalam skema pemarkahan",
  "overlay.schemeOnly": "Entri skema pemarkahan ini tiada soalan yang sepadan",
  "overlay.rubricUndercoverage": "Kriteria tidak mencukupi untuk peruntukan markah bercetak",
  "overlay.schemeIncomplete": "Transkripsi skema pemarkahan tidak lengkap",
  "overlay.groupUnresolved": "Semak kumpulan markah dalam skema",
  "overlay.identityCollision": "Tugasan berbeza mempunyai label bercetak yang sama",
  "overlay.sectionUncertain": "Bahagian tidak dapat disahkan selepas jurang halaman",
  "overlay.familyUncertain": "Semak nombor soalan selepas halaman gagal",
  "overlay.sectionMismatch": "Tag bahagian berbeza antara kedua kertas",
  "overlay.hiddenStale": "Analisis tidak lagi sepadan dengan fail ini. Lapisan disembunyikan sehingga analisis baharu selesai.",
  "overlay.hiddenNotAnalysed": "Belum ada analisis, jadi tiada kotak untuk dipaparkan.",
};

export const APP_STRINGS: Readonly<Record<AppLanguage, AppStrings>> = { en: EN, ms: MS };

const VOICE_EN = {
  panel: "Answer panel", unit: (id: string) => `Question ${id}`, answered: "Answered", close: "Close answer panel",
  saved: "Last saved answer", savedShort: "Saved answer", loading: "Loading answer…", loadFailed: "Could not load the saved answer.", hold: "Hold to talk", idle: "Type or dictate an answer.",
  holdLabel: (shortcut: string) => `Start dictation (hold ${shortcut} to talk)`,
  stopMicLabel: (shortcut: string) => `Stop dictation (hold shortcut: ${shortcut})`,
  holdTooltip: (shortcut: string) => `Click to start or stop dictation. Hold ${shortcut} to talk; release to stop. Escape cancels.`,
  connecting: "Connecting…", recording: "Listening…", finishing: "Finishing recording…",
  warmReady: "Microphone ready", appending: "Appending…", resetVoice: "Clear / Reset", resetting: "Clearing draft…",
  pipeline: { queued: "Queued", formatting: "Formatting…", saving: "Saving…", saved: "Saved",
    handwriting_conflict: "Handwriting saved — click Send to replace", failed: "Format failed", cancelled: "Cancelled" },
  pipelineRetry: "Retry",
  edit: "Your answer", placeholder: "Type your answer…", preview: "Live transcript",
  questionPlaceholder: (id: string) => `Type your answer for Question ${id}…`, moreActions: "Answer tools",
  normalize: "Normalize", send: "Send", sendTooltip: "Enter to send and advance · Shift+Enter for a new line · Ctrl/Cmd+Enter to send and stay", reviewing: "Checking spoken language…",
  normalizeNeedsSchema: "Select a valid schema with an answer language to use Normalize.",
  normalizeNeedsRole: "Assign a Formatter model in Settings to use Normalize.",
  normalizeWaitsForVision: "Finish or continue the current analysis before using Normalize.",
  shortcutSetting: "Hold-to-Talk shortcut", changeShortcut: "Change shortcut", pressShortcut: "Press a key or combination…",
  shortcutCurrent: (shortcut: string) => `Current shortcut: ${shortcut}`,
  shortcutBound: (shortcut: string) => `Shortcut set to ${shortcut}.`, shortcutReset: "Reset to default",
  shortcutReserved: "Escape, Tab, Enter and Backspace are reserved. Choose another shortcut.",
  shortcutUnsupported: "This key cannot be used. Try a letter, function key or modifier combination.",
  shortcutHelp: "Keys like Space and letters only start voice outside text fields. System shortcuts may take priority.",
  shortcutKeys: { " ": "Space", Control: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Meta" },
  debugMode: "Debug mode", debugHelp: "Show linked marking-scheme evidence in the Answer Panel.",
  debugTitle: "Debug — Marking Scheme", debugUnitId: "Unit ID", debugSectionTag: "Section tag",
  debugQuestionMarks: "Question marks", debugSchemeMaxMarks: "Scheme maximum marks", debugScoringRule: "Scoring rule",
  debugSelection: "Selection instruction", debugDrift: "Drift flags", debugCriteria: "Scheme", debugMaximum: "Resolved maximum", debugProvenance: "Source fragments",
  debugCriterionMarks: (marks: number) => `${marks} marks`, debugNoCriteria: "No marking scheme linked.",
  normalizing: "Normalizing…", sending: "Saving…", reRecord: "Re-record", proceed: "Proceed anyway",
  minor_mix: "The recording mixed languages. You can still send this answer.",
  wrong: "Most of the recording was in a different language from the selected schema.",
  unassessed: "Spoken language could not be assessed from the available tags.",
  discard: "Discard the unsent take or edits? The last saved answer will stay.",
  discardCancel: "Keep editing", discardConfirm: "Discard",
  policyChanged: "The speech policy changed. Review the updated assessment before trying again.",
  toast: "Voice answer", dismiss: "Dismiss notification",
  actions: { "re-record": "Re-record", "open-providers": "Open Providers", "open-schemas": "Open subject settings", retry: "Retry" } satisfies Record<NotificationAction["kind"], string>,
  faults: {
    [E.VOICE_AUTH]: "Deepgram did not accept the credential. Check Providers.",
    [E.VOICE_PROFILE]: "Select a transcription profile in Providers.",
    [E.VOICE_QUOTA]: "The speech service reached a quota or rate limit. Try again later.",
    [E.VOICE_SERVER]: "The speech service is temporarily unavailable. Record again later.",
    [E.VOICE_NETWORK]: "The speech connection failed. Check your connection and record again.",
    [E.VOICE_TIMEOUT]: "The speech connection timed out. Record again.",
    [E.VOICE_PROTOCOL]: "The speech service returned an incomplete or invalid result. Record again.",
    [E.VOICE_PCM]: "The recording did not arrive intact. Record again.",
    [E.VOICE_BACKPRESSURE]: "The speech connection fell behind. Record again.",
    [E.VOICE_NO_SPEECH]: "No final speech was received. Record again.",
    [E.VOICE_PERMISSION]: "Microphone access was denied. Check permissions and record again.",
    [E.VOICE_DEVICE]: "The microphone is unavailable or disconnected. Check the device and record again.",
    [E.VOICE_INTERRUPTED]: "An unsaved voice operation was interrupted. Record again to make a new draft.",
    [E.ANSWER_BUSY]: "Another operation is active, or analysis needs Continue. Finish it and try again.",
    [E.ANSWER_STALE]: "This question or recording is no longer current. Open the current question.",
    [E.ANSWER_SCHEMA]: "The speech policy is missing or invalid. Check the subject schema.",
    [E.ANSWER_REVIEW]: "Review the current wording and spoken-language assessment before trying again.",
    [E.ANSWER_CONFLICT]: "The saved answer changed. Check the saved wording before sending again.",
    [E.ANSWER_ROUTE]: "Check the Formatter provider connection, account model access and thinking setting in Providers.",
    [E.ANSWER_PROMPT]: "The Formatter instructions are missing or invalid.",
    [E.ANSWER_FORMAT]: "Normalize did not finish. Check provider usage limits, then retry or edit the answer yourself.",
    [E.ANSWER_WRITE]: "The answer could not be saved or loaded. Try again, or reopen the session.",
  } satisfies Record<VoiceCode, string>,
};
const VOICE_MS: typeof VOICE_EN = {
  panel: "Panel jawapan", unit: id => `Soalan ${id}`, answered: "Dijawab", close: "Tutup panel jawapan",
  saved: "Jawapan terakhir yang disimpan", savedShort: "Jawapan tersimpan", loading: "Memuatkan jawapan…", loadFailed: "Jawapan tersimpan tidak dapat dimuatkan.", hold: "Tahan untuk bercakap", idle: "Taip atau imlak jawapan.",
  holdLabel: shortcut => `Mulakan imlak (tahan ${shortcut} untuk bercakap)`,
  stopMicLabel: shortcut => `Hentikan imlak (pintasan tahan: ${shortcut})`,
  holdTooltip: shortcut => `Klik untuk mula atau hentikan imlak. Tahan ${shortcut} untuk bercakap; lepaskan untuk berhenti. Escape untuk membatalkan.`,
  connecting: "Menyambung…", recording: "Sedang mendengar…", finishing: "Menamatkan rakaman…",
  warmReady: "Mikrofon sedia", appending: "Menambah jawapan…", resetVoice: "Kosongkan / Tetap semula", resetting: "Mengosongkan draf…",
  pipeline: { queued: "Dalam giliran", formatting: "Mengemaskan…", saving: "Menyimpan…", saved: "Disimpan",
    handwriting_conflict: "Tulisan tangan disimpan — klik Hantar untuk menggantikan", failed: "Gagal mengemaskan", cancelled: "Dibatalkan" },
  pipelineRetry: "Cuba lagi",
  edit: "Jawapan anda", placeholder: "Taip jawapan anda…", preview: "Transkrip langsung",
  questionPlaceholder: id => `Taip jawapan untuk Soalan ${id}…`, moreActions: "Alat jawapan",
  normalize: "Kemaskan", send: "Hantar", sendTooltip: "Enter untuk hantar dan maju · Shift+Enter untuk baris baharu · Ctrl/Cmd+Enter untuk hantar dan kekal", reviewing: "Menyemak bahasa pertuturan…",
  normalizeNeedsSchema: "Pilih skema sah dengan bahasa jawapan untuk mengemaskan jawapan.",
  normalizeNeedsRole: "Tetapkan model pengemas teks dalam Tetapan untuk mengemaskan jawapan.",
  normalizeWaitsForVision: "Selesaikan atau sambung analisis semasa sebelum mengemaskan jawapan.",
  shortcutSetting: "Pintasan tahan untuk bercakap", changeShortcut: "Tukar pintasan", pressShortcut: "Tekan kekunci atau gabungan kekunci…",
  shortcutCurrent: shortcut => `Pintasan semasa: ${shortcut}`,
  shortcutBound: shortcut => `Pintasan ditetapkan kepada ${shortcut}.`, shortcutReset: "Tetapkan semula kepada lalai",
  shortcutReserved: "Escape, Tab, Enter dan Backspace dikhaskan. Pilih pintasan lain.",
  shortcutUnsupported: "Kekunci ini tidak boleh digunakan. Cuba huruf, kekunci fungsi atau gabungan kekunci pengubah.",
  shortcutHelp: "Kekunci seperti Ruang dan huruf hanya memulakan rakaman di luar medan teks. Pintasan sistem mungkin diutamakan.",
  shortcutKeys: { " ": "Ruang", Control: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Meta" },
  debugMode: "Mod nyahpepijat", debugHelp: "Paparkan bukti skema pemarkahan yang dipautkan dalam Panel jawapan.",
  debugTitle: "Nyahpepijat — Skema Pemarkahan", debugUnitId: "ID unit", debugSectionTag: "Tag bahagian",
  debugQuestionMarks: "Markah soalan", debugSchemeMaxMarks: "Markah maksimum skema", debugScoringRule: "Peraturan pemarkahan",
  debugSelection: "Arahan pemilihan", debugDrift: "Penanda percanggahan", debugCriteria: "Skema", debugMaximum: "Markah maksimum disahkan", debugProvenance: "Bahagian sumber",
  debugCriterionMarks: marks => `${marks} markah`, debugNoCriteria: "Tiada skema pemarkahan dipautkan.",
  normalizing: "Mengemaskan teks…", sending: "Menyimpan…", reRecord: "Rakam semula", proceed: "Teruskan juga",
  minor_mix: "Rakaman ini mencampurkan bahasa. Anda masih boleh menghantar jawapan ini.",
  wrong: "Kebanyakan pertuturan dalam rakaman menggunakan bahasa yang berbeza daripada skema yang dipilih.",
  unassessed: "Bahasa pertuturan tidak dapat dinilai daripada tag yang tersedia.",
  discard: "Buang rakaman atau suntingan yang belum dihantar? Jawapan terakhir yang disimpan akan dikekalkan.",
  discardCancel: "Teruskan menyunting", discardConfirm: "Buang",
  policyChanged: "Dasar bahasa pertuturan telah berubah. Semak penilaian baharu sebelum mencuba lagi.",
  toast: "Jawapan suara", dismiss: "Tutup pemberitahuan",
  actions: { "re-record": "Rakam semula", "open-providers": "Buka Pembekal", "open-schemas": "Buka tetapan subjek", retry: "Cuba lagi" },
  faults: {
    [E.VOICE_AUTH]: "Deepgram tidak menerima kelayakan akses. Semak Pembekal.",
    [E.VOICE_PROFILE]: "Pilih profil transkripsi dalam Pembekal.",
    [E.VOICE_QUOTA]: "Perkhidmatan pertuturan mencapai had kuota atau kadar. Cuba lagi kemudian.",
    [E.VOICE_SERVER]: "Perkhidmatan pertuturan tidak tersedia buat sementara waktu. Rakam semula kemudian.",
    [E.VOICE_NETWORK]: "Sambungan pertuturan gagal. Semak sambungan anda dan rakam semula.",
    [E.VOICE_TIMEOUT]: "Sambungan pertuturan tamat masa. Rakam semula.",
    [E.VOICE_PROTOCOL]: "Perkhidmatan pertuturan memberikan hasil yang tidak lengkap atau tidak sah. Rakam semula.",
    [E.VOICE_PCM]: "Rakaman tidak diterima sepenuhnya. Rakam semula.",
    [E.VOICE_BACKPRESSURE]: "Sambungan pertuturan tidak dapat mengikuti rakaman. Rakam semula.",
    [E.VOICE_NO_SPEECH]: "Tiada transkrip akhir diterima. Rakam semula.",
    [E.VOICE_PERMISSION]: "Akses mikrofon ditolak. Semak kebenaran dan rakam semula.",
    [E.VOICE_DEVICE]: "Mikrofon tidak tersedia atau terputus. Semak peranti dan rakam semula.",
    [E.VOICE_INTERRUPTED]: "Operasi suara yang belum disimpan telah terganggu. Rakam semula untuk membuat draf baharu.",
    [E.ANSWER_BUSY]: "Operasi lain masih berjalan, atau analisis perlu disambung. Selesaikan dan cuba lagi.",
    [E.ANSWER_STALE]: "Soalan atau rakaman ini tidak lagi semasa. Buka soalan semasa.",
    [E.ANSWER_SCHEMA]: "Dasar bahasa pertuturan tiada atau tidak sah. Semak skema subjek.",
    [E.ANSWER_REVIEW]: "Semak teks semasa dan penilaian bahasa pertuturan sebelum mencuba lagi.",
    [E.ANSWER_CONFLICT]: "Jawapan tersimpan telah berubah. Semak teks tersimpan sebelum menghantar semula.",
    [E.ANSWER_ROUTE]: "Semak sambungan pembekal, akses model akaun dan tetapan pemikiran pengemas teks dalam Pembekal.",
    [E.ANSWER_PROMPT]: "Arahan untuk pengemas teks tiada atau tidak sah.",
    [E.ANSWER_FORMAT]: "Teks tidak berjaya dikemaskan. Semak had penggunaan pembekal, kemudian cuba lagi atau sunting jawapan sendiri.",
    [E.ANSWER_WRITE]: "Jawapan tidak dapat disimpan atau dimuatkan. Cuba lagi atau buka semula sesi.",
  },
};
export const VOICE_STRINGS: Readonly<Record<AppLanguage, typeof VOICE_EN>> = { en: VOICE_EN, ms: VOICE_MS };

const HANDWRITING_EN = {
  writeMode: "Write Mode", grade: "Grade", saveOnly: "Save without grading", reading: "Reading handwriting…",
  saving: "Saving answer…", grading: "Grading…", cancel: "Cancel", whatRead: "What we read",
  correct: "Correct & regrade", confirmGrade: "Confirm & grade", rewrite: "Rewrite", inkPreview: "Your handwriting",
  uncertain: "The reading is uncertain. Correct the text before continuing.", visualOnly: "This drawing cannot be graded as text.",
  failed: "Could not read or save handwriting. Your ink is retained.", savedNotGraded: "Answer saved; not graded",
  discard: "Discard unsaved handwriting for this paper?", discardConfirm: "Discard handwriting",
  replaceTitle: "Replace existing answer?", replaceNotice: "Submitting your handwriting will replace your saved answer.",
  replaceMessage: "This question already has a saved answer. Submitting your handwriting will replace it, not add to it. Your existing grade will no longer apply.",
  replaceGrade: "Replace & grade", replaceSave: "Replace answer",
};
export const HANDWRITING_STRINGS: Readonly<Record<AppLanguage, typeof HANDWRITING_EN>> = {
  en: HANDWRITING_EN,
  ms: {
    writeMode: "Mod tulisan", grade: "Markah", saveOnly: "Simpan tanpa pemarkahan", reading: "Membaca tulisan tangan…",
    saving: "Menyimpan jawapan…", grading: "Memarkah…", cancel: "Batal", whatRead: "Teks yang dibaca",
    correct: "Betulkan & markah semula", confirmGrade: "Sahkan & markah", rewrite: "Tulis semula", inkPreview: "Tulisan tangan anda",
    uncertain: "Bacaan tidak pasti. Betulkan teks sebelum meneruskan.", visualOnly: "Lukisan ini tidak boleh dinilai sebagai teks.",
    failed: "Tulisan tangan tidak dapat dibaca atau disimpan. Dakwat anda dikekalkan.", savedNotGraded: "Jawapan disimpan; belum dimarkah",
    discard: "Buang tulisan tangan yang belum disimpan untuk kertas ini?", discardConfirm: "Buang tulisan tangan",
    replaceTitle: "Gantikan jawapan sedia ada?", replaceNotice: "Penghantaran tulisan tangan akan menggantikan jawapan yang disimpan.",
    replaceMessage: "Soalan ini sudah mempunyai jawapan yang disimpan. Penghantaran tulisan tangan akan menggantikannya, bukan menambah kepadanya. Markah sedia ada tidak lagi terpakai.",
    replaceGrade: "Ganti & markah", replaceSave: "Gantikan jawapan",
  },
};

const DRAFT_EN = {
  loadFailed: "Could not load the answer draft.",
  saveFailed: "Answer drafts could not be saved. Your edits are still here; retry before leaving the session.",
  retry: "Retry",
  cancel: "Cancel",
  leaveTitle: "Unsaved answer drafts",
  leaveMessage: "Some answer drafts could not be saved. You can retry saving or leave without saving your latest edits.",
  leaveAnyway: "Leave without saving",
  invalidateTitle: "Discard unsaved answer drafts?",
  invalidateMessage: "Changing the PDF, page selection, or starting a fresh analysis starts a new run. Unsent typed and handwritten drafts from the current run will not carry over.",
  invalidateConfirm: "Continue",
  busySwitch: "Finish the current action before switching questions.",
};
export const DRAFT_STRINGS: Readonly<Record<AppLanguage, typeof DRAFT_EN>> = {
  en: DRAFT_EN,
  ms: {
    loadFailed: "Draf tidak dapat dimuatkan.",
    saveFailed: "Draf jawapan belum disimpan. Suntingan anda masih ada; cuba lagi sebelum meninggalkan sesi.",
    retry: "Cuba lagi",
    cancel: "Batal",
    leaveTitle: "Draf jawapan belum disimpan",
    leaveMessage: "Sesetengah draf jawapan tidak dapat disimpan. Anda boleh cuba simpan semula atau keluar tanpa menyimpan suntingan terkini.",
    leaveAnyway: "Keluar tanpa menyimpan",
    invalidateTitle: "Buang draf jawapan yang belum disimpan?",
    invalidateMessage: "Menukar PDF, julat halaman, atau memulakan analisis baharu akan memulakan larian baharu. Draf bertulis dan tulisan tangan yang belum dihantar daripada larian semasa tidak akan dibawa.",
    invalidateConfirm: "Teruskan",
    busySwitch: "Selesaikan tindakan semasa sebelum menukar soalan.",
  },
};

const GRADING_EN = {
  drawn: "Drawn", drawnTooltip: "Drawn — will be saved when grading", drawnCount: (n: number) => `${n} drawn`,
  preparingInk: (current: number, total: number) => `Preparing drawn answers (${current}/${total})…`,
  prepareInkFailed: "Could not prepare drawn answers. Grading did not start. Check your drawings and try again.",
  panel: "Saved answers", start: "Grade saved answers", resume: "Continue grading", stop: "Stop", retry: "Retry",
  clear: "Clear grade", clearTitle: "Clear grade?", clearMessage: (id: string) => `The grade for question ${id} will be removed. Your saved answer will remain unchanged.`,
  clearing: "Clearing grade…", clearCancel: "Cancel",
  stopping: "Stopping after the current answer…", loading: "Loading grading status…", noAnswers: "No saved answers to mark.",
  progress: (marked: number, total: number) => `${marked} of ${total} marked`,
  unit: (id: string) => `Question ${id}`, score: "Score", marks: (marks: number) => `${marks} marks awarded`,
  feedback: (id: string, score: string) => `Question ${id}: ${score}. Grading feedback`,
  keywordsHit: "Keywords hit", keywordsMissed: "Keywords missed", noKeywords: "None",
  modelAnswer: "Model answer", noModelAnswer: "No model answer provided.",
  ungraded: "Not marked", pending: "Marking…", unavailable: "Grading status unavailable.", refresh: "Refresh grading status",
  uncertain: "This attempt may already have been charged. Retry explicitly to mark it again.",
  failed: "Marking failed. Retry explicitly.", complete: "All saved answers marked.",
  blocked: "Grading is not available for the current analysis.",
  notStarted: "Run paper analysis first.",
  analysisActive: "Stop or finish paper analysis before grading.",
  noSubjectSchema: "Verified multiple-choice answers can be graded without a schema. Written answers require a grading schema.",
  invalidSubjectSchema: "The selected schema is missing or invalid. Select a valid schema and reanalyse before grading.",
  needsReview: "Needs review", allocation: (marks: number) => `${marks} ${marks === 1 ? "mark" : "marks"}`,
  allocationUnknown: "Maximum unknown", allocationConflict: "Maximum conflict", allocationManual: "Manually confirmed", childrenMaximum: "Required parts", markBreakdown: "Mark breakdown", shared: "shared", scopeParent: "Whole question",
  scopeUnknown: "Unresolved", scopeLegacy: "Not recorded",
  faults: {
    [E.GRADE_BUSY]: "Another task is running. Finish it before grading.",
    [E.GRADE_STALE]: "This paper or answer is no longer current.",
    [E.GRADE_SCHEMA]: "The grading schema is missing, invalid or changed. Analyse again using the current schema.",
    [E.GRADE_COVERAGE]: "The extracted rubric cannot award the printed marks. Review the scoring rows.",
    [E.GRADE_GROUP]: "The grouped scheme marks cannot be assigned reliably. Review the printed rubric.",
    [E.GRADE_IDENTITY]: "Distinct printed tasks share a label. Their scheme cannot be assigned safely.",
    [E.GRADE_FAMILY]: "The preceding page failed. Review the question family before grading.",
    [E.GRADE_UNCONFIRMED]: "Finish analysis of this question and its marking scheme before grading.",
    [E.GRADE_REVIEW]: "A reliable score could not be determined. Review the marking scheme and answer before grading again.",
    [E.GRADE_MAXIMUM]: "The maximum marks are unknown or conflicting. Review the printed allocations in View / fix the answer scheme.",
    [E.GRADE_RUBRIC]: "The marking scheme is missing, incomplete or unsupported. View / fix the answer scheme.",
    [E.GRADE_SCOPE]: "The scheme does not reliably identify which part each criterion marks. View / fix the answer scheme to select the complete printed rows and part headings.",
    [E.GRADE_CHOICE]: "This question allows a choice of parts that grading does not yet support.",
    [E.GRADE_IMAGE]: "A required source or answer image, or an image-capable Vision model, is unavailable.",
    [E.GRADE_ROUTE]: "Check the Grader provider connection, account model access and thinking settings in Providers.",
    [E.GRADE_PROMPT]: "The grader instructions are missing or invalid.",
    [E.GRADE_RESPONSE]: "Grading did not finish successfully. Check provider usage limits or try again.",
    [E.GRADE_TIMEOUT]: "The grading request timed out.",
    [E.GRADE_INTERRUPTED]: "The grading request was interrupted.",
  },
};
const GRADING_MS: typeof GRADING_EN = {
  drawn: "Dilukis", drawnTooltip: "Dilukis — akan disimpan semasa pemarkahan", drawnCount: n => `${n} dilukis`,
  preparingInk: (current, total) => `Menyediakan jawapan lukisan (${current}/${total})…`,
  prepareInkFailed: "Jawapan lukisan tidak dapat disediakan. Pemarkahan belum bermula. Semak lukisan dan cuba lagi.",
  panel: "Jawapan tersimpan", start: "Tanda jawapan tersimpan", resume: "Sambung pemarkahan", stop: "Henti", retry: "Cuba lagi",
  clear: "Padam markah", clearTitle: "Padam markah?", clearMessage: id => `Markah untuk soalan ${id} akan dipadam. Jawapan yang disimpan tidak akan berubah.`,
  clearing: "Memadam markah…", clearCancel: "Batal",
  stopping: "Berhenti selepas jawapan semasa…", loading: "Memuatkan status pemarkahan…", noAnswers: "Tiada jawapan tersimpan untuk ditanda.",
  progress: (marked, total) => `${marked} daripada ${total} ditanda`,
  unit: id => `Soalan ${id}`, score: "Markah", marks: marks => `${marks} markah diberikan`,
  feedback: (id, score) => `Soalan ${id}: ${score}. Maklum balas pemarkahan`,
  keywordsHit: "Kata kunci tepat", keywordsMissed: "Kata kunci terlepas", noKeywords: "Tiada",
  modelAnswer: "Jawapan model", noModelAnswer: "Tiada jawapan model disediakan.",
  ungraded: "Belum ditanda", pending: "Sedang menanda…", unavailable: "Status pemarkahan tidak tersedia.", refresh: "Muat semula status pemarkahan",
  uncertain: "Percubaan ini mungkin telah dikenakan caj. Pilih Cuba lagi untuk menandanya semula.",
  failed: "Pemarkahan gagal. Pilih Cuba lagi.", complete: "Semua jawapan tersimpan telah ditanda.",
  blocked: "Pemarkahan tidak tersedia untuk analisis semasa.",
  notStarted: "Jalankan analisis kertas dahulu.",
  analysisActive: "Hentikan atau selesaikan analisis kertas sebelum pemarkahan.",
  noSubjectSchema: "Jawapan aneka pilihan yang disahkan boleh ditanda tanpa skema. Jawapan bertulis memerlukan skema pemarkahan.",
  invalidSubjectSchema: "Skema yang dipilih tiada atau tidak sah. Pilih skema yang sah dan jalankan semula analisis sebelum pemarkahan.",
  needsReview: "Perlu semakan", allocation: marks => `${marks} markah`,
  allocationUnknown: "Markah maksimum tidak diketahui", allocationConflict: "Markah maksimum bercanggah", allocationManual: "Disahkan secara manual", childrenMaximum: "Bahagian wajib", markBreakdown: "Pecahan markah", shared: "dikongsi", scopeParent: "Seluruh soalan",
  scopeUnknown: "Belum dikenal pasti", scopeLegacy: "Tidak direkodkan",
  faults: {
    [E.GRADE_BUSY]: "Tugas lain sedang berjalan. Selesaikannya sebelum pemarkahan.",
    [E.GRADE_STALE]: "Kertas atau jawapan ini bukan lagi versi semasa.",
    [E.GRADE_SCHEMA]: "Skema pemarkahan tiada, tidak sah atau telah berubah. Analisis semula menggunakan skema semasa.",
    [E.GRADE_COVERAGE]: "Kriteria yang diekstrak tidak mencukupi. Semak peruntukan markah bercetak.",
    [E.GRADE_GROUP]: "Kumpulan markah tidak dapat dipastikan. Semak skema bercetak.",
    [E.GRADE_IDENTITY]: "Tugasan berlainan berkongsi label. Semak padanan skema.",
    [E.GRADE_FAMILY]: "Halaman sebelumnya gagal. Semak nombor soalan sebelum pemarkahan.",
    [E.GRADE_UNCONFIRMED]: "Selesaikan analisis soalan ini dan skema pemarkahannya sebelum menanda.",
    [E.GRADE_REVIEW]: "Markah tidak dapat ditentukan dengan yakin. Semak skema pemarkahan dan jawapan sebelum menanda semula.",
    [E.GRADE_MAXIMUM]: "Markah maksimum tidak diketahui atau bercanggah. Semak peruntukan bercetak dalam Lihat / baiki skema jawapan.",
    [E.GRADE_RUBRIC]: "Skema pemarkahan tiada, tidak lengkap atau tidak disokong. Lihat / baiki skema jawapan.",
    [E.GRADE_SCOPE]: "Bahagian yang ditanda oleh setiap kriteria dalam skema tidak dapat dikenal pasti dengan yakin. Lihat / baiki skema jawapan untuk memilih baris bercetak dan tajuk bahagian yang lengkap.",
    [E.GRADE_CHOICE]: "Soalan ini membenarkan pilihan bahagian yang belum disokong oleh pemarkahan.",
    [E.GRADE_IMAGE]: "Imej sumber atau jawapan yang diperlukan, atau model Vision yang menyokong imej, tidak tersedia.",
    [E.GRADE_ROUTE]: "Semak sambungan pembekal, akses model akaun dan tetapan pemikiran pemeriksa dalam Pembekal.",
    [E.GRADE_PROMPT]: "Arahan pemeriksa tiada atau tidak sah.",
    [E.GRADE_RESPONSE]: "Pemeriksaan tidak berjaya. Semak had penggunaan pembekal atau cuba lagi.",
    [E.GRADE_TIMEOUT]: "Permintaan pemarkahan tamat masa.",
    [E.GRADE_INTERRUPTED]: "Permintaan pemarkahan terganggu.",
  },
};
export const GRADING_STRINGS: Readonly<Record<AppLanguage, typeof GRADING_EN>> = { en: GRADING_EN, ms: GRADING_MS };

const OVERLAY_APPEARANCE_EN = {
  title: "Question box colours",
  states: { full: "Full marks", partial: "Partial marks", zero: "Zero marks", unknownMax: "Maximum unknown", ungraded: "Ungraded" },
  border: "Border colour", fill: "Fill colour", hex: "Hex value",
  borderOpacity: "Border opacity", fillOpacity: "Fill opacity",
  reset: "Reset this colour set", resetAll: "Reset all box appearance", preview: "Preview",
  sharedOpacity: "Shared opacity", mixedOpacity: "Values differ by state. Adjust to apply to all states.",
};
const OVERLAY_APPEARANCE_MS: typeof OVERLAY_APPEARANCE_EN = {
  title: "Warna kotak soalan",
  states: { full: "Markah penuh", partial: "Markah separa", zero: "Sifar markah", unknownMax: "Markah maksimum tidak diketahui", ungraded: "Belum ditanda" },
  border: "Warna sempadan", fill: "Warna isian", hex: "Nilai heksadesimal",
  borderOpacity: "Kelegapan sempadan", fillOpacity: "Kelegapan isian",
  reset: "Tetapkan semula set warna ini", resetAll: "Tetapkan semula rupa semua kotak", preview: "Pratonton",
  sharedOpacity: "Kelegapan bersama", mixedOpacity: "Nilai berbeza mengikut keadaan. Laraskan untuk semua keadaan.",
};
export const OVERLAY_APPEARANCE_STRINGS: Readonly<Record<AppLanguage, typeof OVERLAY_APPEARANCE_EN>> = {
  en: OVERLAY_APPEARANCE_EN, ms: OVERLAY_APPEARANCE_MS,
};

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

const SCHEMA_EDITOR_EN = {
  sectionLabel: "SCHEMAS", files: "Schema files", newFile: "New schema",
  intro: "Select a schema to edit its settings and marking instructions. Saved copies override bundled files without changing the originals.",
  bundled: "Bundled", yours: "Yours", bundledNote: "Saving creates your own copy.", yourFile: "Your file.",
  settings: "Settings", languages: "Languages", chooseLanguages: "Select languages", instructions: "Marking instructions", edit: "Edit Schema", finishEdit: "Finish Editing",
  fallback: "This schema needs repair before its settings can be edited.",
  unsafeEdit: "This value cannot be changed safely.",
  saveCopy: "Save as your copy", save: "Save", cancel: "Cancel", delete: "Delete Schema",
  deleteTitle: "Delete this schema?", deleteNote: "This removes your saved schema file. If it overrides a bundled schema, the bundled default returns. Schemas assigned to subjects cannot be deleted.",
  protectedSchema: "Bundled schemas cannot be deleted.", deleteDirty: "Save or cancel changes before deleting.",
  saved: "Saved", deleted: "Deleted", created: "Created", choose: "Choose a schema from the list.", empty: "No schema files.",
  discardTitle: "Discard unsaved schema changes?", discardNote: "Your settings and marking instructions have not been saved.",
  keepEditing: "Keep editing", discard: "Discard changes",
  answerLanguage: "Answer language", forceVisionGrading: "Force vision grading",
  languageNote: "Normalize uses the same language.",
  customLanguage: "Custom language tag…", customLanguageTag: "Language tag (BCP-47)",
  invalidLanguageTag: "Enter a valid language tag, such as zh-Hant-TW.", applyLanguageTag: "Apply language",
};
export const SCHEMA_EDITOR_STRINGS: Readonly<Record<AppLanguage, typeof SCHEMA_EDITOR_EN>> = {
  en: SCHEMA_EDITOR_EN,
  ms: {
    sectionLabel: "SKEMA", files: "Fail skema", newFile: "Skema baharu",
    intro: "Pilih skema untuk menyunting tetapan dan arahan pemarkahan. Salinan yang disimpan mengatasi fail asal tanpa mengubahnya.",
    bundled: "Asal", yours: "Salinan anda", bundledNote: "Penyimpanan menghasilkan salinan anda.", yourFile: "Fail anda.",
    settings: "Tetapan", languages: "Bahasa", chooseLanguages: "Pilih bahasa", instructions: "Arahan pemarkahan", edit: "Sunting skema", finishEdit: "Selesai menyunting",
    fallback: "Skema ini perlu dibaiki sebelum tetapannya boleh disunting.",
    unsafeEdit: "Nilai ini tidak boleh diubah dengan selamat.",
    saveCopy: "Simpan sebagai salinan anda", save: "Simpan", cancel: "Batal", delete: "Padam skema",
    deleteTitle: "Padam skema ini?", deleteNote: "Fail skema simpanan anda akan dipadam. Jika ia menggantikan skema asal, skema asal akan dipulihkan. Skema yang digunakan oleh subjek tidak boleh dipadam.",
    protectedSchema: "Skema asal tidak boleh dipadam.", deleteDirty: "Simpan atau batalkan perubahan sebelum memadam.",
    saved: "Disimpan", deleted: "Dipadam", created: "Dicipta", choose: "Pilih skema daripada senarai.", empty: "Tiada fail skema.",
    discardTitle: "Buang perubahan skema yang belum disimpan?", discardNote: "Tetapan dan arahan pemarkahan anda belum disimpan.",
    keepEditing: "Terus menyunting", discard: "Buang perubahan",
    answerLanguage: "Bahasa jawapan", forceVisionGrading: "Paksa pemarkahan visual",
    languageNote: "Normalisasi menggunakan bahasa yang sama.",
    customLanguage: "Tag bahasa tersuai…", customLanguageTag: "Tag bahasa (BCP-47)",
    invalidLanguageTag: "Masukkan tag bahasa yang sah, seperti zh-Hant-TW.", applyLanguageTag: "Gunakan bahasa",
  },
};


const AGENT_EDITOR_EN = {
  files: "Agent files", intro: "Edit the Markdown instructions used by each AI role. Saved copies override bundled prompts on subsequent tasks.",
  instructions: "Agent instructions", edit: "Edit agent", editSource: "Edit source", useSettings: "Use notebook", sourceNote: "Edit the complete Markdown prompt.",
  delete: "Restore default", deleted: "Default restored", choose: "Choose an agent from the list.", empty: "No agent files.",
  discardTitle: "Discard unsaved agent changes?", discardNote: "Your agent instructions have not been saved.",
};
export const AGENT_EDITOR_STRINGS: Readonly<Record<AppLanguage, typeof AGENT_EDITOR_EN>> = {
  en: AGENT_EDITOR_EN,
  ms: {
    files: "Fail ejen", intro: "Sunting arahan Markdown bagi setiap peranan AI. Salinan yang disimpan mengatasi arahan asal untuk tugas seterusnya.",
    instructions: "Arahan ejen", edit: "Sunting ejen", editSource: "Sunting sumber", useSettings: "Guna buku nota", sourceNote: "Sunting seluruh arahan Markdown.",
    delete: "Pulihkan asal", deleted: "Arahan asal dipulihkan", choose: "Pilih ejen daripada senarai.", empty: "Tiada fail ejen.",
    discardTitle: "Buang perubahan ejen yang belum disimpan?", discardNote: "Arahan ejen anda belum disimpan.",
  },
};

/** Manual scheme repair is an independent, explicitly confirmed action. */
export const SCHEME_REPAIR_STRINGS = {
  en: {
    menu: (id: string) => `Question ${id} actions`, open: "View / fix answer scheme",
    title: (id: string) => `Answer scheme · ${id}`,
    automatic: (pages: string) => `Automatically linked · scheme pp. ${pages}`,
    manual: (pages: string) => `Manually linked · scheme pp. ${pages}`,
    write: "Write manually", pick: "Set answer key", direct: "Manual entry",
    unlinked: "No linked page", select: "Select area", redraw: "Redraw area",
    guidance: "Drag from the start to the end of the printed answer. Hold near an edge to scroll.",
    keyboardGuidance: "With the keyboard, use arrows to move, Enter to set each corner, and Escape to cancel.",
    selection: "Selected areas", selectionPage: (page: number) => `Selected area · page ${page}`,
    read: "Read selected area", rendering: "Preparing selected areas…", reading: "Reading selected area…",
    readError: "Could not read the selected area.", renderError: "Could not prepare the selected area.",
    preview: "Review and edit proposed scheme", markdown: "Scheme Markdown", confirmConflict: "I confirm the selected maximum despite conflicting printed values.", criterion: "Criterion", criterionMarks: "Marks",
    optionsUnresolved: "Options or mandatory phrases need review. Read the selected area again before grading.",
    scope: "Part", scopeNote: "Extracted part labels are read-only. Editing a criterion clears its verified part.",
    add: "Add criterion", remove: "Remove criterion", rule: "Scoring rule",
    rules: { any_k_of_n: "Any K of N", sum_all: "Sum all", alternative_branches: "Alternative branches", banded_rubric: "Banded rubric", unknown: "Unknown" },
    instruction: "Selection instructions", maximum: "Printed maximum marks",
    apply: (id: string) => `Use for ${id}`, cancel: "Cancel", restore: "Restore automatic match",
    saving: "Saving…", failed: "Could not save the answer scheme.", current: "Current scheme",
    noCriteria: "No marking scheme found.", gradeAgain: "Grade again to use the changed answer scheme.",
    keyboard: "Scheme selection. Arrow keys move the cursor; Enter sets the start and end.",
    invalid: "Enter valid scheme text and marks before saving.",
    tooLarge: "The selection is too large to read in one request. Select a smaller area.",
    blocked: "Repair is unavailable until analysis and grading are idle.",
  },
  ms: {
    menu: (id: string) => `Tindakan soalan ${id}`, open: "Lihat / baiki skema jawapan",
    title: (id: string) => `Skema jawapan · ${id}`,
    automatic: (pages: string) => `Dipaut automatik · halaman skema ${pages}`,
    manual: (pages: string) => `Dipaut secara manual · halaman skema ${pages}`,
    write: "Tulis secara manual", pick: "Tetapkan jawapan betul", direct: "Entri manual",
    unlinked: "Tiada halaman dipautkan", select: "Pilih kawasan", redraw: "Pilih semula kawasan",
    guidance: "Seret dari awal hingga akhir jawapan bercetak. Tahan berhampiran tepi untuk menatal.",
    keyboardGuidance: "Gunakan kekunci anak panah, Enter untuk menetapkan setiap penjuru, dan Escape untuk batal.",
    selection: "Kawasan dipilih", selectionPage: (page: number) => `Kawasan dipilih · halaman ${page}`,
    read: "Baca kawasan dipilih", rendering: "Menyediakan kawasan dipilih…", reading: "Membaca kawasan dipilih…",
    readError: "Kawasan dipilih tidak dapat dibaca.", renderError: "Kawasan dipilih tidak dapat disediakan.",
    preview: "Semak dan sunting skema cadangan", markdown: "Markdown skema", confirmConflict: "Saya mengesahkan markah maksimum pilihan walaupun nilai bercetak bercanggah.", criterion: "Kriteria", criterionMarks: "Markah",
    optionsUnresolved: "Pilihan atau frasa wajib perlu disemak. Baca semula kawasan dipilih sebelum pemarkahan.",
    scope: "Bahagian", scopeNote: "Label bahagian yang diekstrak tidak boleh disunting. Menyunting kriteria akan membuang label bahagiannya yang disahkan.",
    add: "Tambah kriteria", remove: "Buang kriteria", rule: "Peraturan pemarkahan",
    rules: { any_k_of_n: "Mana-mana K daripada N", sum_all: "Jumlah semua", alternative_branches: "Pilihan alternatif", banded_rubric: "Rubrik berperingkat", unknown: "Tidak diketahui" },
    instruction: "Arahan pemilihan", maximum: "Markah maksimum bercetak",
    apply: (id: string) => `Guna untuk ${id}`, cancel: "Batal", restore: "Pulihkan padanan automatik",
    saving: "Menyimpan…", failed: "Skema jawapan tidak dapat disimpan.", current: "Skema semasa",
    noCriteria: "Tiada skema pemarkahan ditemui.", gradeAgain: "Tanda semula untuk menggunakan skema jawapan baharu.",
    keyboard: "Pemilihan skema. Kekunci anak panah menggerakkan kursor; Enter menetapkan permulaan dan akhir.",
    invalid: "Masukkan teks skema dan markah yang sah sebelum menyimpan.",
    tooLarge: "Kawasan dipilih terlalu besar untuk dibaca sekali gus. Pilih kawasan yang lebih kecil.",
    blocked: "Pembaikan tersedia selepas analisis dan pemarkahan selesai.",
  },
} as const;

// ChatGPT plan connection controls are separate from API-key configuration.
const PROVIDER_EN = {
  visionUnknown: "Image support is unknown. Select a model with verified image support for Vision.",
  visionUnsupported: "This model reports no image support. Vision and scheme repair need an image-capable model.",
  imageUnknownShort: "image support unknown", imageUnsupportedShort: "no image support",
  unavailableCatalog: "Unavailable — model no longer in catalog",
  loading: "Checking local connection…", disconnected: "Not connected", connecting: "Waiting for authorization…",
  connected: "Connected", "reconnect-required": "Reconnect required", disconnect: "Disconnect", cancel: "Cancel",
  reconnect: "Reconnect", unavailable: "Unavailable — select a replacement", storage: "Enable or unlock your OS keyring and try again.",
};
const PROVIDER_MS: typeof PROVIDER_EN = {
  visionUnknown: "Sokongan imej belum diketahui. Pilih model dengan sokongan imej yang disahkan untuk Visi.",
  visionUnsupported: "Model ini melaporkan tiada sokongan imej. Analisis Visi dan pembaikan skema memerlukan model yang menyokong imej.",
  imageUnknownShort: "sokongan imej belum diketahui", imageUnsupportedShort: "tiada sokongan imej",
  unavailableCatalog: "Tidak tersedia — model tiada lagi dalam katalog",
  loading: "Menyemak sambungan setempat…", disconnected: "Tidak disambungkan", connecting: "Menunggu kebenaran…",
  connected: "Disambungkan", "reconnect-required": "Perlu sambung semula", disconnect: "Putuskan sambungan", cancel: "Batal",
  reconnect: "Sambung semula", unavailable: "Tidak tersedia — pilih pengganti", storage: "Dayakan atau buka kunci stor kunci OS dan cuba lagi.",
};
export const PROVIDER_STRINGS: Readonly<Record<AppLanguage, typeof PROVIDER_EN>> = { en: PROVIDER_EN, ms: PROVIDER_MS };

const PI_CATALOG_EN = {
  browse: "Browse Pi models", hide: "Hide Pi models", loading: "Loading bundled catalog…",
  note: "Bundled suggestions only. Adding a model does not connect its upstream provider or confirm that your custom endpoint supports it.",
  error: "The bundled model catalog could not be loaded. Close and reopen the browser to retry.",
  provider: "Upstream provider", chooseProvider: "Select upstream provider…",
  search: "Filter models", model: "Pi model", chooseModel: "Select model…",
  upstream: "Upstream metadata (not verified for this endpoint)", empty: "No matching chat models.",
  add: "Add candidate ID", incompatible: "Unsupported thinking level — select a supported level.",
};
export const PI_CATALOG_STRINGS: Readonly<Record<AppLanguage, typeof PI_CATALOG_EN>> = {
  en: PI_CATALOG_EN,
  ms: {
    browse: "Layari model Pi", hide: "Sembunyikan model Pi", loading: "Memuatkan katalog terbina dalam…",
    note: "Cadangan katalog sahaja. Menambah model tidak menyambungkan penyedia asal atau mengesahkan sokongan pada endpoint tersuai anda.",
    error: "Katalog model tidak dapat dimuatkan. Tutup dan buka semula untuk mencuba lagi.",
    provider: "Penyedia asal", chooseProvider: "Pilih penyedia asal…",
    search: "Tapis model", model: "Model Pi", chooseModel: "Pilih model…",
    upstream: "Metadata asal (belum disahkan untuk endpoint ini)", empty: "Tiada model sembang yang sepadan.",
    add: "Tambah ID calon", incompatible: "Tahap pemikiran tidak disokong — pilih tahap yang disokong.",
  },
};

const PI_NATIVE_EN = {
  title: "Native Providers", close: "Close", back: "All providers", loading: "Loading provider inventory…",
  inventoryError: "The provider inventory could not be loaded. Reopen this dialog to retry.",
  inventoryNote: "Bundled provider inventory. Only audited connection methods are available; models are not automatically assigned.",
  missing: "This saved provider is no longer in the inventory.", filter: "Search providers", noMatches: "No matching providers.",
  oauth: "OAuth", apiKey: "API key", otherAuth: "Other authentication", canConnect: "Connection available", blocked: "Unavailable",
  connectionNote: "Selected models send exam content to this provider using your own account. Catalog entries do not guarantee account access.",
  connecting: "Waiting for authorization…", roles: "Supported roles", none: "None", connect: "Sign in", saveKey: "Save API key",
  disconnectNote: "Disconnect removes local credentials, keeps saved exam work and model assignments, and does not revoke access at the provider.",
  models: "Catalog models", empty: "No models in the connection catalog.", userCode: "User code", openBrowser: "Open browser", copyCode: "Copy code",
  choose: "Choose an option", enterCode: "Enter authorization response", enterText: "Response", enterSecret: "Secret", continue: "Continue", error: "The provider operation failed. Try again.",
  unavailableConnection: "Unavailable — reconnect provider", unavailableRole: "Unavailable — provider or role not enabled",
};
export const PI_NATIVE_STRINGS: Readonly<Record<AppLanguage, typeof PI_NATIVE_EN>> = {
  en: PI_NATIVE_EN,
  ms: {
    title: "Penyedia Asli", close: "Tutup", back: "Semua penyedia", loading: "Memuatkan senarai penyedia…",
    inventoryError: "Senarai penyedia tidak dapat dimuatkan. Buka semula dialog ini untuk mencuba lagi.",
    inventoryNote: "Senarai penyedia terbina dalam. Hanya kaedah sambungan yang telah diaudit tersedia; model tidak dipilih secara automatik.",
    missing: "Penyedia tersimpan ini tiada lagi dalam senarai.", filter: "Cari penyedia", noMatches: "Tiada penyedia yang sepadan.",
    oauth: "OAuth", apiKey: "Kunci API", otherAuth: "Pengesahan lain", canConnect: "Sambungan tersedia", blocked: "Tidak tersedia",
    connectionNote: "Model yang dipilih menghantar kandungan peperiksaan kepada penyedia melalui akaun anda. Entri katalog tidak menjamin akses akaun.",
    connecting: "Menunggu kebenaran…", roles: "Peranan disokong", none: "Tiada", connect: "Log masuk", saveKey: "Simpan kunci API",
    disconnectNote: "Putuskan sambungan untuk membuang kelayakan setempat dan mengekalkan kerja peperiksaan serta pilihan model. Akses di penyedia tidak ditarik balik.",
    models: "Model katalog", empty: "Tiada model dalam katalog sambungan.", userCode: "Kod pengguna", openBrowser: "Buka pelayar", copyCode: "Salin kod",
    choose: "Pilih pilihan", enterCode: "Masukkan respons kebenaran", enterText: "Respons", enterSecret: "Rahsia", continue: "Teruskan", error: "Operasi penyedia gagal. Cuba lagi.",
    unavailableConnection: "Tidak tersedia — sambung semula penyedia", unavailableRole: "Tidak tersedia — penyedia atau peranan tidak didayakan",
  },
};

const PAGE_MAP_EN = {
  title: "Page map", colors: "Page status colors", reset: "Reset to theme",
  unavailable: "Page count unavailable",
  page: (slot: string, number: number, status: string) => `${slot} page ${number}: ${status}`,
  states: { committed: "Vision successful", paired: "Paired for grading", failed: "Failed", active: "Scanning", pending: "Pending", unselected: "Unselected" },
};
export const PAGE_MAP_STRINGS: Readonly<Record<AppLanguage, typeof PAGE_MAP_EN>> = {
  en: PAGE_MAP_EN,
  ms: {
    title: "Peta halaman", colors: "Warna status halaman", reset: "Tetapkan semula kepada tema",
    unavailable: "Bilangan halaman tidak tersedia",
    page: (slot, number, status) => `${slot} halaman ${number}: ${status}`,
    states: { committed: "Vision berjaya", paired: "Dipasangkan untuk pemarkahan", failed: "Gagal", active: "Mengimbas", pending: "Menunggu", unselected: "Tidak dipilih" },
  },
};
