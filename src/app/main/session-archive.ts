import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { E, appError } from "@shared/errors.js";
import {
  SESSION_ARCHIVE_ENTRIES,
  SESSION_ARCHIVE_FORMAT,
  SESSION_ARCHIVE_FORMAT_VERSION,
  SESSION_ARCHIVE_MAX_ANALYSIS_BYTES,
  SESSION_ARCHIVE_MAX_COVER_INK_BYTES,
  SESSION_ARCHIVE_MAX_MANIFEST_BYTES,
  SESSION_ARCHIVE_MAX_PDF_BYTES,
  SESSION_ARCHIVE_MAX_SESSION_BYTES,
  type InspectedSessionArchive,
  type PortableSessionMetadata,
  type SessionArchiveEntryName,
  type SessionArchiveFileDigest,
  type SessionArchiveIncludes,
  type SessionArchiveManifest,
  type SessionArchivePayloadEntryName,
  type SessionExportPreview,
  type SessionExportRequest,
  type SessionExportResult,
  type SessionImportRequest,
} from "@shared/session-archive.js";
import { isPaperType, type PaperType, type PdfPairingStatus, type PdfRef, type SessionStatusDot, type SessionSummary } from "@shared/types.js";
import type { CoverInk } from "@shared/cover-preview.js";
import { parsePageRange } from "./analysis/page-range.js";
import { countPdfPages } from "./analysis/pdf-page-count.js";
import type { SessionAnalysisService } from "./analysis/session-analysis.js";
import { MAX_INK_FILE_BYTES, validateCoverInkDocument } from "./cover-preview-store.js";
import {
  inspectDurableSnapshot,
  normalizeDurableSnapshotForArchive,
  stripStudentWorkFromSnapshot,
  validateSessionArchiveDurableSnapshot,
  type DurableSnapshot,
} from "./durable-snapshot.js";
import { newId, readJson, sha256File, writeJsonAtomic } from "./fs.js";
import { log } from "./logger.js";
import {
  assertId,
  coverInkFile,
  sessionDir,
  sessionFile,
  sessionImportStageDir,
  sessionPdfFile,
  sessionPublishStageDir,
  type AppPaths,
} from "./paths.js";
import type { ClientPeer, SessionArchiveExportEntry, SessionArchiveExtractedEntry, SessionArchiveHost } from "./router-host.js";
import type { SessionStore } from "./session-store.js";
import type { SubjectStore } from "./subject-store.js";

const HASH = /^[0-9a-f]{64}$/;
const PICK_TTL_MS = 10 * 60 * 1000;
const STAGING_DIR_PATTERN = /^\.session-(?:import|export|publish)-[0-9a-f]{32}$/;
const PAYLOAD_ENTRIES: readonly SessionArchivePayloadEntryName[] = [
  "session.json",
  "question.pdf",
  "scheme.pdf",
  "cover-ink.json",
  "analysis.json",
];
const VALID_PAIRINGS = new Set<PdfPairingStatus>(["paired", "suspicious", "unknown"]);
const VALID_STATUS_DOTS = new Set<SessionStatusDot>(["grey", "red", "done"]);

interface StoredSession extends SessionSummary {
  version: 1;
}

interface PendingImport {
  readonly token: string;
  readonly stageDir: string;
  readonly fileName: string;
  readonly manifest: SessionArchiveManifest;
  readonly portable: PortableSessionMetadata;
  readonly extracted: ReadonlyMap<SessionArchiveEntryName, SessionArchiveExtractedEntry>;
  readonly analysisStatus: string | null;
  readonly createdAt: number;
}

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function invalidArchive(message = "This file is not a valid YapExam session archive."): never {
  throw appError(E.INVALID, message);
}

export function sanitizeArchiveStem(name: string): string {
  const safe = name
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/gu, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.yapexam$/i, "")
    .replace(/^[.\s]+|[.\s]+$/gu, "");
  const limited = Array.from(safe).slice(0, 80).join("").replace(/[.\s]+$/gu, "");
  return limited || "session";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateIsoTimestamp(value: unknown): string {
  if (typeof value !== "string" || value.length < 10 || value.length > 64 || Number.isNaN(Date.parse(value))) {
    invalidArchive();
  }
  return value;
}

function validatePdfRef(value: unknown, expectedFileName: "question.pdf" | "scheme.pdf"): PdfRef | null {
  if (value === null) return null;
  if (!isPlainObject(value)) invalidArchive();
  const keys = Object.keys(value);
  if (keys.some(k => k !== "fileName" && k !== "bytes" && k !== "sha256")) invalidArchive();
  if (
    value.fileName !== expectedFileName ||
    typeof value.bytes !== "number" ||
    !Number.isSafeInteger(value.bytes) ||
    value.bytes < 5 ||
    value.bytes > SESSION_ARCHIVE_MAX_PDF_BYTES ||
    typeof value.sha256 !== "string" ||
    !HASH.test(value.sha256)
  ) {
    invalidArchive();
  }
  return { fileName: expectedFileName, bytes: value.bytes, sha256: value.sha256 };
}

function parseManifest(raw: unknown, extracted: ReadonlyMap<SessionArchiveEntryName, SessionArchiveExtractedEntry>): SessionArchiveManifest {
  if (!isPlainObject(raw)) invalidArchive();
  const allowedTopKeys = new Set(["format", "formatVersion", "appVersion", "exportedAt", "includes", "files"]);
  if (Object.keys(raw).some(k => !allowedTopKeys.has(k))) invalidArchive();
  if (raw.format !== SESSION_ARCHIVE_FORMAT) invalidArchive();
  if (raw.formatVersion !== SESSION_ARCHIVE_FORMAT_VERSION) {
    invalidArchive("This session archive uses an unsupported format version. Update YapExam and try again.");
  }
  if (typeof raw.appVersion !== "string" || !raw.appVersion.trim() || raw.appVersion.length > 64) invalidArchive();
  const exportedAt = validateIsoTimestamp(raw.exportedAt);

  if (!isPlainObject(raw.includes)) invalidArchive();
  const incKeys = ["questionPdf", "schemePdf", "coverInk", "analysis", "answersAndGrades"] as const;
  if (Object.keys(raw.includes).length !== incKeys.length || incKeys.some(k => typeof (raw.includes as Record<string, unknown>)[k] !== "boolean")) {
    invalidArchive();
  }
  const includes: SessionArchiveIncludes = {
    questionPdf: raw.includes.questionPdf as boolean,
    schemePdf: raw.includes.schemePdf as boolean,
    coverInk: raw.includes.coverInk as boolean,
    analysis: raw.includes.analysis as boolean,
    answersAndGrades: raw.includes.answersAndGrades as boolean,
  };
  if (!includes.questionPdf && !includes.schemePdf) invalidArchive("This archive does not contain a question paper or marking scheme PDF.");
  if (includes.coverInk && !includes.questionPdf) invalidArchive();
  if (includes.answersAndGrades && !includes.analysis) invalidArchive();

  if (!isPlainObject(raw.files)) invalidArchive();
  const expectedFiles = new Set<SessionArchivePayloadEntryName>(["session.json"]);
  if (includes.questionPdf) expectedFiles.add("question.pdf");
  if (includes.schemePdf) expectedFiles.add("scheme.pdf");
  if (includes.coverInk) expectedFiles.add("cover-ink.json");
  if (includes.analysis) expectedFiles.add("analysis.json");

  const manifestFileKeys = Object.keys(raw.files);
  if (manifestFileKeys.length !== expectedFiles.size) invalidArchive();

  // Extracted set must contain manifest.json + exact expected payload files.
  if (extracted.size !== expectedFiles.size + 1 || !extracted.has("manifest.json")) invalidArchive();

  const files: Partial<Record<SessionArchivePayloadEntryName, SessionArchiveFileDigest>> = {};
  for (const name of expectedFiles) {
    if (!Object.hasOwn(raw.files, name)) invalidArchive();
    const digest = raw.files[name];
    const actual = extracted.get(name);
    if (!actual || !isPlainObject(digest)) invalidArchive();
    if (Object.keys(digest).length !== 2) invalidArchive();
    if (
      typeof digest.bytes !== "number" ||
      !Number.isSafeInteger(digest.bytes) ||
      digest.bytes !== actual.bytes ||
      typeof digest.sha256 !== "string" ||
      !HASH.test(digest.sha256) ||
      digest.sha256 !== actual.sha256
    ) {
      invalidArchive("This archive failed integrity verification and may be damaged.");
    }
    files[name] = { bytes: digest.bytes, sha256: digest.sha256 };
  }
  for (const key of extracted.keys()) {
    if (key !== "manifest.json" && !expectedFiles.has(key)) invalidArchive();
  }

  return {
    format: SESSION_ARCHIVE_FORMAT,
    formatVersion: SESSION_ARCHIVE_FORMAT_VERSION,
    appVersion: raw.appVersion.trim(),
    exportedAt,
    includes,
    files,
  };
}

function parsePortableSession(
  raw: unknown,
  manifest: SessionArchiveManifest,
  extracted: ReadonlyMap<SessionArchiveEntryName, SessionArchiveExtractedEntry>,
): PortableSessionMetadata {
  if (!isPlainObject(raw)) invalidArchive();
  if ("id" in raw || "subjectId" in raw) invalidArchive();
  const allowedKeys = new Set([
    "version",
    "name",
    "paperType",
    "createdAt",
    "questionPdf",
    "schemePdf",
    "pairing",
    "pairingNote",
    "pageRanges",
    "done",
    "statusDot",
  ]);
  if (Object.keys(raw).some(k => !allowedKeys.has(k))) invalidArchive();
  if (raw.version !== 1) invalidArchive();
  if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 200) invalidArchive();
  let paperType: PaperType = "auto";
  if (raw.paperType !== undefined) {
    if (!isPaperType(raw.paperType)) invalidArchive();
    paperType = raw.paperType;
  }
  const createdAt = validateIsoTimestamp(raw.createdAt);
  const questionPdf = validatePdfRef(raw.questionPdf, "question.pdf");
  const schemePdf = validatePdfRef(raw.schemePdf, "scheme.pdf");
  if ((questionPdf !== null) !== manifest.includes.questionPdf) invalidArchive();
  if ((schemePdf !== null) !== manifest.includes.schemePdf) invalidArchive();

  if (questionPdf) {
    const actual = extracted.get("question.pdf");
    if (!actual || actual.bytes !== questionPdf.bytes || actual.sha256 !== questionPdf.sha256) invalidArchive();
  }
  if (schemePdf) {
    const actual = extracted.get("scheme.pdf");
    if (!actual || actual.bytes !== schemePdf.bytes || actual.sha256 !== schemePdf.sha256) invalidArchive();
  }

  if (typeof raw.pairing !== "string" || !VALID_PAIRINGS.has(raw.pairing as PdfPairingStatus)) invalidArchive();
  const pairing = raw.pairing as PdfPairingStatus;
  if (raw.pairingNote !== null && (typeof raw.pairingNote !== "string" || raw.pairingNote.length > 2000)) invalidArchive();
  const pairingNote = raw.pairingNote as string | null;

  let pageRanges: { question: string | null; scheme: string | null } = { question: null, scheme: null };
  if (raw.pageRanges !== undefined) {
    if (!isPlainObject(raw.pageRanges)) invalidArchive();
    if (Object.keys(raw.pageRanges).some(k => k !== "question" && k !== "scheme")) invalidArchive();
    const qRange = raw.pageRanges.question ?? null;
    const sRange = raw.pageRanges.scheme ?? null;
    if (qRange !== null && (typeof qRange !== "string" || qRange.length > 512)) invalidArchive();
    if (sRange !== null && (typeof sRange !== "string" || sRange.length > 512)) invalidArchive();
    pageRanges = {
      question: questionPdf ? qRange : null,
      scheme: schemePdf ? sRange : null,
    };
  }

  if (raw.done !== undefined && typeof raw.done !== "boolean") invalidArchive();
  if (raw.statusDot !== undefined && (typeof raw.statusDot !== "string" || !VALID_STATUS_DOTS.has(raw.statusDot as SessionStatusDot))) {
    invalidArchive();
  }

  return {
    version: 1,
    name: raw.name.trim(),
    paperType,
    createdAt,
    questionPdf,
    schemePdf,
    pairing,
    pairingNote,
    pageRanges,
    ...(raw.done !== undefined ? { done: raw.done } : {}),
    ...(raw.statusDot !== undefined ? { statusDot: raw.statusDot as SessionStatusDot } : {}),
  };
}

async function verifyPdfHeader(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 5 || info.size > SESSION_ARCHIVE_MAX_PDF_BYTES) {
      invalidArchive("This archive contains an invalid PDF file.");
    }
    const header = Buffer.alloc(5);
    const { bytesRead } = await handle.read(header, 0, 5, 0);
    if (bytesRead !== 5 || header.toString("latin1") !== "%PDF-") {
      invalidArchive("This archive contains a file that is not a valid PDF.");
    }
  } finally {
    await handle.close();
  }
}

async function readBoundedJson(path: string, maxBytes: number): Promise<unknown> {
  const info = await stat(path);
  if (!info.isFile() || info.size > maxBytes) invalidArchive();
  const raw = await readFile(path, "utf8");
  try {
    return JSON.parse(raw);
  } catch {
    invalidArchive();
  }
}

/** Sweep abandoned staging directories under `userData` without following symlinks. */
export async function cleanupAbandonedSessionArchiveStaging(paths: AppPaths): Promise<void> {
  const entries = await readdir(paths.userData, { withFileTypes: true }).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!STAGING_DIR_PATTERN.test(entry.name)) continue;
    const full = join(paths.userData, entry.name);
    const info = await lstat(full).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) continue;
    await rm(full, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface SessionArchiveServiceDeps {
  readonly paths: AppPaths;
  readonly appVersion: string;
  readonly subjects: SubjectStore;
  readonly sessions: SessionStore;
  readonly analysis: SessionAnalysisService;
  readonly host: SessionArchiveHost;
}

export class SessionArchiveService {
  readonly #pending = new Map<string, PendingImport>();
  readonly #inUse = new Set<string>();
  #disposed = false;

  constructor(private readonly deps: SessionArchiveServiceDeps) {}

  async #readValidCoverInk(subjectId: string, sessionId: string, questionSha256: string): Promise<CoverInk | null> {
    const path = coverInkFile(this.deps.paths, subjectId, sessionId);
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > MAX_INK_FILE_BYTES) return null;
      const raw = await readJson<unknown>(path, null);
      if (!raw) return null;
      const doc = validateCoverInkDocument(raw, questionSha256);
      return doc.strokes.length > 0 ? doc : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      return null;
    }
  }

  async exportPreview(request: { readonly subjectId: string; readonly sessionId: string }): Promise<SessionExportPreview> {
    const subjectId = assertId(request?.subjectId, "subjectId");
    const sessionId = assertId(request?.sessionId, "sessionId");
    const session = await readJson<StoredSession | null>(sessionFile(this.deps.paths, subjectId, sessionId), null);
    if (!session || session.id !== sessionId || session.subjectId !== subjectId) {
      throw appError(E.NOT_FOUND, "Session not found.");
    }

    const busy = this.deps.analysis.isSessionBusy(subjectId, sessionId);
    const hasQuestionPdf = session.questionPdf !== null;
    const hasSchemePdf = session.schemePdf !== null;
    const hasStored = await this.deps.analysis.hasStoredAnalysis(subjectId, sessionId);
    if (busy) {
      return {
        sessionName: session.name,
        busy: true,
        hasQuestionPdf,
        hasSchemePdf,
        hasAnalysis: hasStored,
        hasAnswersOrGrades: false,
        hasCoverInk: false,
      };
    }

    const [durableSummary, coverInk] = await Promise.all([
      hasStored
        ? this.deps.host.inspectDurableSummary(subjectId, sessionId, this.deps.analysis.storagePathFor(subjectId, sessionId))
        : Promise.resolve({ hasAnalysis: false, hasAnswersOrGrades: false }),
      session.questionPdf
        ? this.deps.sessions.covers.mutate(() => this.#readValidCoverInk(subjectId, sessionId, session.questionPdf!.sha256))
        : Promise.resolve(null),
    ]);

    return {
      sessionName: session.name,
      busy: false,
      hasQuestionPdf,
      hasSchemePdf,
      hasAnalysis: durableSummary.hasAnalysis,
      hasAnswersOrGrades: durableSummary.hasAnalysis && durableSummary.hasAnswersOrGrades,
      hasCoverInk: coverInk !== null,
    };
  }

  async exportSession(request: SessionExportRequest, peer: ClientPeer): Promise<SessionExportResult> {
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.includeAnalysis !== "boolean" ||
      typeof request.includeAnswersAndGrades !== "boolean" ||
      typeof request.includeCoverInk !== "boolean"
    ) {
      throw appError(E.INVALID, "Invalid export options.");
    }
    const subjectId = assertId(request.subjectId, "subjectId");
    const sessionId = assertId(request.sessionId, "sessionId");

    const initialSession = await readJson<StoredSession | null>(sessionFile(this.deps.paths, subjectId, sessionId), null);
    if (!initialSession || initialSession.id !== sessionId || initialSession.subjectId !== subjectId) {
      throw appError(E.NOT_FOUND, "Session not found.");
    }
    if (!initialSession.questionPdf && !initialSession.schemePdf) {
      throw appError(E.INVALID, "This session has no PDFs to export.");
    }
    if (this.deps.analysis.isSessionBusy(subjectId, sessionId)) {
      throw appError(E.ANSWER_BUSY, "Finish the current analysis, voice, grading, or paper operation before exporting this session.");
    }

    const defaultName = `${sanitizeArchiveStem(initialSession.name)}.yapexam`;
    // Open native save dialog / allocate share slot BEFORE acquiring the session lifecycle lock.
    const handle = await this.deps.host.prepareExport(defaultName, peer);
    if (!handle) return { status: "canceled" };

    let finished = false;
    const ensureLive = () => {
      if (this.#disposed || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    };

    try {
      ensureLive();
      await this.deps.analysis.withIdleSessionRead(subjectId, sessionId, async () => {
        ensureLive();

        // Hold CoverPreviewStore queue only long enough to snapshot session.json + cover-ink.json.
        const snapshotMeta = await this.deps.sessions.covers.mutate(async () => {
          const current = await readJson<StoredSession | null>(sessionFile(this.deps.paths, subjectId, sessionId), null);
          if (!current || current.id !== sessionId || current.subjectId !== subjectId) {
            throw appError(E.NOT_FOUND, "Session not found.");
          }
          if (!current.questionPdf && !current.schemePdf) {
            throw appError(E.INVALID, "This session has no PDFs to export.");
          }
          const ink = request.includeCoverInk && current.questionPdf
            ? await this.#readValidCoverInk(subjectId, sessionId, current.questionPdf.sha256)
            : null;
          return { current, ink };
        });

        ensureLive();
        const { current, ink } = snapshotMeta;
        const filesDigest: Partial<Record<SessionArchivePayloadEntryName, SessionArchiveFileDigest>> = {};
        const payloadEntries: SessionArchiveExportEntry[] = [];

        const verifyPdf = async (slot: "question" | "scheme", ref: PdfRef): Promise<PdfRef> => {
          const path = sessionPdfFile(this.deps.paths, subjectId, sessionId, slot);
          const info = await stat(path);
          if (!info.isFile() || info.size < 5 || info.size > SESSION_ARCHIVE_MAX_PDF_BYTES) {
            throw appError(E.INVALID, `The ${slot} PDF could not be read for export.`);
          }
          const sha256 = info.size === ref.bytes && HASH.test(ref.sha256) ? ref.sha256 : await sha256File(path);
          const name = slot === "question" ? "question.pdf" : "scheme.pdf";
          filesDigest[name] = { bytes: info.size, sha256 };
          payloadEntries.push({
            name,
            compression: "store",
            source: {
              kind: "file",
              path,
              maxBytes: SESSION_ARCHIVE_MAX_PDF_BYTES,
              expectedBytes: info.size,
              expectedSha256: sha256,
            },
          });
          return { fileName: name, bytes: info.size, sha256 };
        };

        const questionPdf = current.questionPdf ? await verifyPdf("question", current.questionPdf) : null;
        const schemePdf = current.schemePdf ? await verifyPdf("scheme", current.schemePdf) : null;

        let coverInkBytes: Uint8Array | null = null;
        if (ink && questionPdf && ink.sha256 === questionPdf.sha256) {
          coverInkBytes = Buffer.from(JSON.stringify(ink), "utf8");
          if (coverInkBytes.byteLength > SESSION_ARCHIVE_MAX_COVER_INK_BYTES) {
            throw appError(E.INVALID, "Paper drawings exceed the archive size limit.");
          }
          filesDigest["cover-ink.json"] = { bytes: coverInkBytes.byteLength, sha256: sha256Bytes(coverInkBytes) };
          payloadEntries.push({
            name: "cover-ink.json",
            compression: "deflate",
            source: { kind: "bytes", bytes: coverInkBytes },
          });
        }

        let analysisIncluded = false;
        let answersAndGradesIncluded = false;
        if (request.includeAnalysis && (await this.deps.analysis.hasStoredAnalysis(subjectId, sessionId))) {
          const storagePath = this.deps.analysis.storagePathFor(subjectId, sessionId);
          const rawSnapshot = await this.deps.host.exportDurable(subjectId, sessionId, storagePath);
          const normalized = normalizeDurableSnapshotForArchive(rawSnapshot);
          const summary = inspectDurableSnapshot(normalized);
          if (summary.hasAnalysis) {
            const finalSnapshot: DurableSnapshot = request.includeAnswersAndGrades
              ? normalized
              : stripStudentWorkFromSnapshot(normalized);
            validateSessionArchiveDurableSnapshot(finalSnapshot, { allowStudentWork: request.includeAnswersAndGrades });
            const analysisBytes = Buffer.from(JSON.stringify(finalSnapshot), "utf8");
            if (analysisBytes.byteLength > SESSION_ARCHIVE_MAX_ANALYSIS_BYTES) {
              throw appError(E.INVALID, "Session analysis exceeds the 64 MiB archive limit.");
            }
            analysisIncluded = true;
            answersAndGradesIncluded = request.includeAnswersAndGrades;
            filesDigest["analysis.json"] = { bytes: analysisBytes.byteLength, sha256: sha256Bytes(analysisBytes) };
            payloadEntries.push({
              name: "analysis.json",
              compression: "deflate",
              source: { kind: "bytes", bytes: analysisBytes },
            });
          }
        }

        const portableSession: PortableSessionMetadata = {
          version: 1,
          name: current.name,
          paperType: current.paperType ?? "auto",
          createdAt: current.createdAt,
          questionPdf,
          schemePdf,
          pairing: analysisIncluded ? current.pairing : "unknown",
          pairingNote: analysisIncluded ? current.pairingNote : null,
          pageRanges: {
            question: questionPdf ? (current.pageRanges?.question ?? null) : null,
            scheme: schemePdf ? (current.pageRanges?.scheme ?? null) : null,
          },
          ...(analysisIncluded && answersAndGradesIncluded
            ? {
                ...(current.done !== undefined ? { done: current.done } : {}),
                ...(current.statusDot !== undefined ? { statusDot: current.statusDot } : {}),
              }
            : { done: false }),
        };

        const sessionBytes = Buffer.from(`${JSON.stringify(portableSession, null, 2)}\n`, "utf8");
        if (sessionBytes.byteLength > SESSION_ARCHIVE_MAX_SESSION_BYTES) {
          throw appError(E.INVALID, "Session metadata exceeds the archive size limit.");
        }
        filesDigest["session.json"] = { bytes: sessionBytes.byteLength, sha256: sha256Bytes(sessionBytes) };

        const manifest: SessionArchiveManifest = {
          format: SESSION_ARCHIVE_FORMAT,
          formatVersion: SESSION_ARCHIVE_FORMAT_VERSION,
          appVersion: this.deps.appVersion,
          exportedAt: new Date().toISOString(),
          includes: {
            questionPdf: questionPdf !== null,
            schemePdf: schemePdf !== null,
            coverInk: coverInkBytes !== null,
            analysis: analysisIncluded,
            answersAndGrades: answersAndGradesIncluded,
          },
          files: filesDigest,
        };
        const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
        if (manifestBytes.byteLength > SESSION_ARCHIVE_MAX_MANIFEST_BYTES) {
          throw appError(E.INVALID, "Archive manifest exceeds the size limit.");
        }

        const allEntries: SessionArchiveExportEntry[] = [
          { name: "manifest.json", compression: "deflate", source: { kind: "bytes", bytes: manifestBytes } },
          { name: "session.json", compression: "deflate", source: { kind: "bytes", bytes: sessionBytes } },
          ...payloadEntries,
        ];

        await handle.write(allEntries, ensureLive);
      });

      // Outside lock: finish (Desktop already saved atomically; Android opens ACTION_SEND chooser).
      if (this.#disposed || !peer.isLive()) return { status: "canceled" };
      const outcome = await handle.finish(() => !this.#disposed && peer.isLive() && peer.isFocused());
      finished = outcome === "saved" || outcome === "shared";
      log.info("session.archive.export", "Session archive export settled", { subjectId, sessionId, status: outcome });
      return { status: outcome };
    } finally {
      if (!finished) {
        await handle.abort().catch(() => log.warn("session.archive.export.abort", "Could not clean up aborted session export"));
      }
    }
  }

  async inspectArchive(peer: ClientPeer): Promise<InspectedSessionArchive | null> {
    this.#prune();
    const picked = await this.deps.host.pickArchive(peer);
    if (!picked) return null;

    const token = newId();
    const stageDir = sessionImportStageDir(this.deps.paths, token);
    let kept = false;
    try {
      if (this.#disposed || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
      await mkdir(stageDir, { mode: 0o700 });
      const extracted = await this.deps.host.extractArchive(picked.path, stageDir);

      // Verify only allowlisted entries were returned.
      for (const name of extracted.keys()) {
        if (!SESSION_ARCHIVE_ENTRIES.includes(name)) invalidArchive();
      }
      const manifestEntry = extracted.get("manifest.json");
      const sessionEntry = extracted.get("session.json");
      if (!manifestEntry || !sessionEntry) invalidArchive();

      const rawManifest = await readBoundedJson(manifestEntry.path, SESSION_ARCHIVE_MAX_MANIFEST_BYTES);
      const manifest = parseManifest(rawManifest, extracted);

      const rawSession = await readBoundedJson(sessionEntry.path, SESSION_ARCHIVE_MAX_SESSION_BYTES);
      const portable = parsePortableSession(rawSession, manifest, extracted);

      // Verify PDF magic headers early during inspect.
      if (manifest.includes.questionPdf) {
        await verifyPdfHeader(extracted.get("question.pdf")!.path);
      }
      if (manifest.includes.schemePdf) {
        await verifyPdfHeader(extracted.get("scheme.pdf")!.path);
      }

      if (manifest.includes.coverInk) {
        const inkEntry = extracted.get("cover-ink.json");
        if (!inkEntry || !portable.questionPdf) invalidArchive();
        const rawInk = await readBoundedJson(inkEntry.path, SESSION_ARCHIVE_MAX_COVER_INK_BYTES);
        validateCoverInkDocument(rawInk, portable.questionPdf.sha256);
      }

      let analysisStatus: string | null = null;
      if (manifest.includes.analysis) {
        const analysisEntry = extracted.get("analysis.json");
        if (!analysisEntry) invalidArchive();
        const rawAnalysis = await readBoundedJson(analysisEntry.path, SESSION_ARCHIVE_MAX_ANALYSIS_BYTES);
        const validated = validateSessionArchiveDurableSnapshot(rawAnalysis, {
          allowStudentWork: manifest.includes.answersAndGrades,
        });
        analysisStatus = inspectDurableSnapshot(validated).status;
      }

      if (this.#disposed || !peer.isLive()) throw appError(E.INVALID, "Request denied.");

      this.#pending.set(token, {
        token,
        stageDir,
        fileName: picked.fileName,
        manifest,
        portable,
        extracted,
        analysisStatus,
        createdAt: Date.now(),
      });
      kept = true;

      return {
        importToken: token,
        fileName: picked.fileName,
        suggestedName: portable.name,
        paperType: portable.paperType ?? "auto",
        exportedAt: manifest.exportedAt,
        appVersion: manifest.appVersion,
        includes: manifest.includes,
        analysisStatus,
      };
    } catch (error) {
      if (!kept) await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    } finally {
      await picked.release?.().catch(() => undefined);
    }
  }

  async discardArchivePick(importToken: string): Promise<void> {
    if (typeof importToken !== "string" || !/^[0-9a-f]{32}$/.test(importToken)) return;
    if (this.#inUse.has(importToken)) return;
    const pending = this.#pending.get(importToken);
    if (!pending) return;
    this.#pending.delete(importToken);
    await rm(pending.stageDir, { recursive: true, force: true }).catch(() => undefined);
  }

  async importArchive(request: SessionImportRequest): Promise<SessionSummary> {
    if (!request || typeof request !== "object") throw appError(E.INVALID, "Invalid import request.");
    const token = assertId(request.importToken, "importToken");
    const subjectId = assertId(request.subjectId, "subjectId");
    const name = typeof request.name === "string" ? request.name.trim() : "";
    if (!name || name.length > 200) throw appError(E.INVALID, "Session name is required.");

    if (this.#inUse.has(token)) throw appError(E.ANSWER_BUSY, "This session archive is already being imported.");
    const pending = this.#pending.get(token);
    if (!pending || Date.now() - pending.createdAt > PICK_TTL_MS) {
      if (pending) await this.discardArchivePick(token);
      throw appError(E.INVALID, "The selected session archive expired. Choose the file again.");
    }

    this.#inUse.add(token);
    let consumed = false;
    const sessionId = newId();
    const publishDir = sessionPublishStageDir(this.deps.paths, sessionId);
    const finalDir = sessionDir(this.deps.paths, subjectId, sessionId);
    const finalStoragePath = this.deps.analysis.storagePathFor(subjectId, sessionId);
    let durableImported = false;
    let published = false;

    try {
      const subject = await this.deps.subjects.get(subjectId);
      if (!subject) throw appError(E.NOT_FOUND, "Subject not found.");

      // Verify every present PDF with PDF.js and check pageRanges against real page counts.
      const normalizedRanges: { question: string | null; scheme: string | null } = { question: null, scheme: null };
      for (const slot of ["question", "scheme"] as const) {
        const entryName = slot === "question" ? "question.pdf" : "scheme.pdf";
        const pdfEntry = pending.extracted.get(entryName);
        if (!pdfEntry) continue;
        const pageCount = await countPdfPages(pdfEntry.path, { requireFirstPage: true });
        if (pageCount === null) {
          throw appError(E.INVALID, `This archive's ${slot} PDF could not be opened. Choose a readable, unlocked archive.`);
        }
        const spec = pending.portable.pageRanges?.[slot] ?? null;
        const parsed = parsePageRange(spec, pageCount);
        if (!parsed.ok) {
          throw appError(E.INVALID, `Invalid ${slot} page range in archive: ${parsed.message}`);
        }
        normalizedRanges[slot] = spec;
      }

      // Parse & re-validate cover ink and durable snapshot before consuming the token.
      let coverInk: CoverInk | null = null;
      if (pending.manifest.includes.coverInk && pending.portable.questionPdf) {
        const inkEntry = pending.extracted.get("cover-ink.json");
        if (!inkEntry) invalidArchive();
        const rawInk = await readBoundedJson(inkEntry.path, SESSION_ARCHIVE_MAX_COVER_INK_BYTES);
        coverInk = validateCoverInkDocument(rawInk, pending.portable.questionPdf.sha256);
      }

      let durableSnapshot: DurableSnapshot | null = null;
      if (pending.manifest.includes.analysis) {
        const analysisEntry = pending.extracted.get("analysis.json");
        if (!analysisEntry) invalidArchive();
        const rawAnalysis = await readBoundedJson(analysisEntry.path, SESSION_ARCHIVE_MAX_ANALYSIS_BYTES);
        durableSnapshot = validateSessionArchiveDurableSnapshot(rawAnalysis, {
          allowStudentWork: pending.manifest.includes.answersAndGrades,
        });
      }

      // Begin publish: claim token so retries cannot use moved files.
      this.#pending.delete(token);
      consumed = true;

      await mkdir(publishDir, { mode: 0o700 });

      for (const entryName of ["question.pdf", "scheme.pdf"] as const) {
        const pdfEntry = pending.extracted.get(entryName);
        if (!pdfEntry) continue;
        await rename(pdfEntry.path, join(publishDir, entryName));
      }

      if (coverInk) {
        await writeFile(join(publishDir, "cover-ink.json"), JSON.stringify(coverInk), { encoding: "utf8", mode: 0o600 });
      }

      if (durableSnapshot) {
        const stagedStoragePath = join(publishDir, "analysis-v5.sqlite");
        durableImported = true;
        await this.deps.host.importDurable(subjectId, sessionId, stagedStoragePath, durableSnapshot);
      }

      const session: StoredSession = {
        version: 1,
        id: sessionId,
        subjectId,
        name,
        paperType: pending.portable.paperType ?? "auto",
        createdAt: new Date().toISOString(),
        questionPdf: pending.portable.questionPdf,
        schemePdf: pending.portable.schemePdf,
        pairing: pending.portable.pairing,
        pairingNote: pending.portable.pairingNote,
        pageRanges: normalizedRanges,
        ...(pending.portable.done !== undefined ? { done: pending.portable.done } : {}),
        ...(pending.portable.statusDot !== undefined ? { statusDot: pending.portable.statusDot } : {}),
      };
      await writeJsonAtomic(join(publishDir, "session.json"), session);

      // Atomic publish into existing subject's sessions/ directory (never resurrects a deleted subject).
      await rename(publishDir, finalDir);
      published = true;
      await this.deps.subjects.adjustSessionCount(subjectId, 1);

      await rm(pending.stageDir, { recursive: true, force: true }).catch(() => undefined);
      log.info("session.archive.import", "Session archive imported", { subjectId, sessionId });
      return session;
    } catch (error) {
      await rm(publishDir, { recursive: true, force: true }).catch(() => undefined);
      if (durableImported) {
        await this.deps.host.deleteDurable(subjectId, sessionId, finalStoragePath).catch(() => undefined);
      }
      if (published) {
        await rm(finalDir, { recursive: true, force: true }).catch(() => undefined);
      }
      if (consumed) {
        await rm(pending.stageDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw error;
    } finally {
      this.#inUse.delete(token);
    }
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    const dirs = [...this.#pending.values()].map(item => item.stageDir);
    this.#pending.clear();
    await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }).catch(() => undefined)));
  }

  #prune(): void {
    const now = Date.now();
    for (const [token, pending] of this.#pending) {
      if (!this.#inUse.has(token) && now - pending.createdAt > PICK_TTL_MS) {
        void this.discardArchivePick(token);
      }
    }
  }
}

export { PAYLOAD_ENTRIES };
