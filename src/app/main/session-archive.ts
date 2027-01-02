import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { E, appError } from "@shared/errors.js";
import {
  formatSubjectSessionSlot,
  SESSION_ARCHIVE_ENTRIES,
  SESSION_ARCHIVE_FORMAT,
  SESSION_ARCHIVE_FORMAT_VERSION,
  SESSION_ARCHIVE_MAX_ANALYSIS_BYTES,
  SESSION_ARCHIVE_MAX_COVER_INK_BYTES,
  SESSION_ARCHIVE_MAX_MANIFEST_BYTES,
  SESSION_ARCHIVE_MAX_PDF_BYTES,
  SESSION_ARCHIVE_MAX_SESSION_BYTES,
  SESSION_ARCHIVE_MAX_UNCOMPRESSED_BYTES,
  SUBJECT_ARCHIVE_FORMAT,
  SUBJECT_ARCHIVE_FORMAT_VERSION,
  SUBJECT_ARCHIVE_MAX_MANIFEST_BYTES,
  SUBJECT_ARCHIVE_MAX_SCHEMA_BYTES,
  SUBJECT_ARCHIVE_MAX_SESSIONS,
  SUBJECT_ARCHIVE_MAX_SUBJECT_BYTES,
  type InspectedArchive,
  type PortableSessionMetadata,
  type PortableSubjectMetadata,
  type SessionArchiveEntryName,
  type SessionArchiveFileDigest,
  type SessionArchiveIncludes,
  type SessionArchiveManifest,
  type SessionArchivePayloadEntryName,
  type SessionExportPreview,
  type SessionExportRequest,
  type SessionExportResult,
  type SessionImportRequest,
  type SubjectArchiveIncludes,
  type SubjectArchiveManifest,
  type SubjectArchiveSessionManifestEntry,
  type SubjectExportPreview,
  type SubjectExportRequest,
  type SubjectImportRequest,
  type SubjectImportResult,
} from "@shared/session-archive.js";
import { isPaperType, type PaperType, type PdfPairingStatus, type PdfRef, type SessionStatusDot, type SessionSummary, type Subject } from "@shared/types.js";
import type { CoverInk } from "@shared/cover-preview.js";
import { parsePageRange } from "./analysis/page-range.js";
import { countPdfPages } from "./analysis/pdf-page-count.js";
import { decodeSchemaSource, parseSchemaText, readSchemaSource, SCHEMA_ID } from "./analysis/schema-parser.js";
import type { SessionAnalysisService } from "./analysis/session-analysis.js";
import { MAX_INK_FILE_BYTES, validateCoverInkDocument } from "./cover-preview-store.js";
import {
  inspectDurableSnapshot,
  normalizeDurableSnapshotForArchive,
  stripStudentWorkFromSnapshot,
  validateSessionArchiveDurableSnapshot,
  type DurableSnapshot,
} from "./durable-snapshot.js";
import { ensureDir, newId, readJson, sha256File, writeJsonAtomic } from "./fs.js";
import { log } from "./logger.js";
import {
  assertId,
  coverInkFile,
  sessionDir,
  sessionExportStageDir,
  sessionFile,
  sessionImportStageDir,
  sessionPdfFile,
  sessionPublishStageDir,
  sessionsDir,
  subjectDir,
  subjectPublishStageDir,
  type AppPaths,
} from "./paths.js";
import type { ClientPeer, SessionArchiveExportEntry, SessionArchiveExtractedEntry, SessionArchiveHost } from "./router-host.js";
import { listSchemas, writeSchema } from "./schema-service.js";
import type { SessionStore } from "./session-store.js";
import type { SubjectStore } from "./subject-store.js";

const HASH = /^[0-9a-f]{64}$/;
const PICK_TTL_MS = 10 * 60 * 1000;
const STAGING_DIR_PATTERN = /^\.(?:session-(?:import|export|publish)|subject-publish)-[0-9a-f]{32}$/;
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

interface StoredSubject extends Subject {
  version: 1;
}

interface PendingSessionImport {
  readonly kind: "session";
  readonly token: string;
  readonly stageDir: string;
  readonly fileName: string;
  readonly manifest: SessionArchiveManifest;
  readonly portable: PortableSessionMetadata;
  readonly extracted: ReadonlyMap<string, SessionArchiveExtractedEntry>;
  readonly analysisStatus: string | null;
  readonly createdAt: number;
}

interface PendingSubjectSession {
  readonly slot: string;
  readonly includes: SessionArchiveIncludes;
  readonly portable: PortableSessionMetadata;
}

interface PendingSubjectImport {
  readonly kind: "subject";
  readonly token: string;
  readonly stageDir: string;
  readonly fileName: string;
  readonly manifest: SubjectArchiveManifest;
  readonly subject: PortableSubjectMetadata;
  readonly schemaText: string | null;
  readonly sessions: readonly PendingSubjectSession[];
  readonly extracted: ReadonlyMap<string, SessionArchiveExtractedEntry>;
  readonly createdAt: number;
}

type PendingImport = PendingSessionImport | PendingSubjectImport;

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function invalidArchive(message = "This file is not a valid YapExam archive."): never {
  throw appError(E.INVALID, message);
}

export function sanitizeArchiveStem(name: string, fallback = "session"): string {
  const safe = name
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/gu, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.yapexam$/i, "")
    .replace(/^[.\s]+|[.\s]+$/gu, "");
  const limited = Array.from(safe).slice(0, 80).join("").replace(/[.\s]+$/gu, "");
  return limited || fallback;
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

function parseSessionIncludes(raw: unknown): SessionArchiveIncludes {
  if (!isPlainObject(raw)) invalidArchive();
  const incKeys = ["questionPdf", "schemePdf", "coverInk", "analysis", "answersAndGrades"] as const;
  if (Object.keys(raw).length !== incKeys.length || incKeys.some(k => typeof raw[k] !== "boolean")) {
    invalidArchive();
  }
  const includes: SessionArchiveIncludes = {
    questionPdf: raw.questionPdf as boolean,
    schemePdf: raw.schemePdf as boolean,
    coverInk: raw.coverInk as boolean,
    analysis: raw.analysis as boolean,
    answersAndGrades: raw.answersAndGrades as boolean,
  };
  if (!includes.questionPdf && !includes.schemePdf) {
    invalidArchive("This archive contains a session without a question paper or marking scheme PDF.");
  }
  if (includes.coverInk && !includes.questionPdf) invalidArchive();
  if (includes.answersAndGrades && !includes.analysis) invalidArchive();
  return includes;
}

function verifyFileDigest(
  rawFiles: Record<string, unknown>,
  entryName: string,
  extracted: ReadonlyMap<string, SessionArchiveExtractedEntry>,
): SessionArchiveFileDigest {
  if (!Object.hasOwn(rawFiles, entryName)) invalidArchive();
  const digest = rawFiles[entryName];
  const actual = extracted.get(entryName);
  if (!actual || !isPlainObject(digest) || Object.keys(digest).length !== 2) invalidArchive();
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
  return { bytes: digest.bytes, sha256: digest.sha256 };
}

function parseSessionManifest(raw: unknown, extracted: ReadonlyMap<string, SessionArchiveExtractedEntry>): SessionArchiveManifest {
  if (!isPlainObject(raw)) invalidArchive();
  const allowedTopKeys = new Set(["format", "formatVersion", "appVersion", "exportedAt", "includes", "files"]);
  if (Object.keys(raw).some(k => !allowedTopKeys.has(k))) invalidArchive();
  if (raw.format !== SESSION_ARCHIVE_FORMAT) invalidArchive();
  if (raw.formatVersion !== SESSION_ARCHIVE_FORMAT_VERSION) {
    invalidArchive("This session archive uses an unsupported format version. Update YapExam and try again.");
  }
  if (typeof raw.appVersion !== "string" || !raw.appVersion.trim() || raw.appVersion.length > 64) invalidArchive();
  const exportedAt = validateIsoTimestamp(raw.exportedAt);
  const includes = parseSessionIncludes(raw.includes);

  if (!isPlainObject(raw.files)) invalidArchive();
  const expectedFiles = new Set<SessionArchivePayloadEntryName>(["session.json"]);
  if (includes.questionPdf) expectedFiles.add("question.pdf");
  if (includes.schemePdf) expectedFiles.add("scheme.pdf");
  if (includes.coverInk) expectedFiles.add("cover-ink.json");
  if (includes.analysis) expectedFiles.add("analysis.json");

  if (Object.keys(raw.files).length !== expectedFiles.size) invalidArchive();
  if (extracted.size !== expectedFiles.size + 1 || !extracted.has("manifest.json")) invalidArchive();

  const files: Partial<Record<SessionArchivePayloadEntryName, SessionArchiveFileDigest>> = {};
  for (const name of expectedFiles) {
    files[name] = verifyFileDigest(raw.files, name, extracted);
  }
  for (const key of extracted.keys()) {
    if (key !== "manifest.json" && !expectedFiles.has(key as SessionArchivePayloadEntryName)) invalidArchive();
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

function parseSubjectManifest(raw: unknown, extracted: ReadonlyMap<string, SessionArchiveExtractedEntry>): SubjectArchiveManifest {
  if (!isPlainObject(raw)) invalidArchive();
  const allowedTopKeys = new Set(["format", "formatVersion", "appVersion", "exportedAt", "includes", "sessions", "files"]);
  if (Object.keys(raw).some(k => !allowedTopKeys.has(k))) invalidArchive();
  if (raw.format !== SUBJECT_ARCHIVE_FORMAT) invalidArchive();
  if (raw.formatVersion !== SUBJECT_ARCHIVE_FORMAT_VERSION) {
    invalidArchive("This subject archive uses an unsupported format version. Update YapExam and try again.");
  }
  if (typeof raw.appVersion !== "string" || !raw.appVersion.trim() || raw.appVersion.length > 64) invalidArchive();
  const exportedAt = validateIsoTimestamp(raw.exportedAt);

  if (!isPlainObject(raw.includes)) invalidArchive();
  const incKeys = ["schemaFile", "analysis", "answersAndGrades", "coverInk"] as const;
  if (Object.keys(raw.includes).length !== incKeys.length || incKeys.some(k => typeof (raw.includes as Record<string, unknown>)[k] !== "boolean")) {
    invalidArchive();
  }
  const includes: SubjectArchiveIncludes = {
    schemaFile: raw.includes.schemaFile as boolean,
    analysis: raw.includes.analysis as boolean,
    answersAndGrades: raw.includes.answersAndGrades as boolean,
    coverInk: raw.includes.coverInk as boolean,
  };
  if (includes.answersAndGrades && !includes.analysis) invalidArchive();

  if (!Array.isArray(raw.sessions) || raw.sessions.length < 1 || raw.sessions.length > SUBJECT_ARCHIVE_MAX_SESSIONS) {
    invalidArchive("This subject archive has no valid sessions.");
  }

  const sessions: SubjectArchiveSessionManifestEntry[] = [];
  const expectedFiles = new Set<string>(["subject.json"]);
  if (includes.schemaFile) expectedFiles.add("schema.md");

  for (let i = 0; i < raw.sessions.length; i++) {
    const item = raw.sessions[i];
    if (!isPlainObject(item)) invalidArchive();
    if (Object.keys(item).length !== 2 || !("slot" in item) || !("includes" in item)) invalidArchive();
    const expectedSlot = formatSubjectSessionSlot(i);
    if (item.slot !== expectedSlot) invalidArchive();
    const sessionIncludes = parseSessionIncludes(item.includes);
    if (sessionIncludes.analysis && !includes.analysis) invalidArchive();
    if (sessionIncludes.answersAndGrades && !includes.answersAndGrades) invalidArchive();
    if (sessionIncludes.coverInk && !includes.coverInk) invalidArchive();

    const prefix = `sessions/${expectedSlot}/`;
    expectedFiles.add(`${prefix}session.json`);
    if (sessionIncludes.questionPdf) expectedFiles.add(`${prefix}question.pdf`);
    if (sessionIncludes.schemePdf) expectedFiles.add(`${prefix}scheme.pdf`);
    if (sessionIncludes.coverInk) expectedFiles.add(`${prefix}cover-ink.json`);
    if (sessionIncludes.analysis) expectedFiles.add(`${prefix}analysis.json`);

    sessions.push({ slot: expectedSlot, includes: sessionIncludes });
  }

  if (!isPlainObject(raw.files)) invalidArchive();
  if (Object.keys(raw.files).length !== expectedFiles.size) invalidArchive();
  if (extracted.size !== expectedFiles.size + 1 || !extracted.has("manifest.json")) invalidArchive();

  const files: Record<string, SessionArchiveFileDigest> = {};
  for (const name of expectedFiles) {
    files[name] = verifyFileDigest(raw.files, name, extracted);
  }
  for (const key of extracted.keys()) {
    if (key !== "manifest.json" && !expectedFiles.has(key)) invalidArchive();
  }

  return {
    format: SUBJECT_ARCHIVE_FORMAT,
    formatVersion: SUBJECT_ARCHIVE_FORMAT_VERSION,
    appVersion: raw.appVersion.trim(),
    exportedAt,
    includes,
    sessions,
    files,
  };
}

function parsePortableSubject(raw: unknown): PortableSubjectMetadata {
  if (!isPlainObject(raw)) invalidArchive();
  if ("id" in raw || "settings" in raw || "sessionCount" in raw) invalidArchive();
  const allowedKeys = new Set(["version", "name", "createdAt", "schemaId"]);
  if (Object.keys(raw).some(k => !allowedKeys.has(k))) invalidArchive();
  if (raw.version !== 1) invalidArchive();
  if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 200) invalidArchive();
  const createdAt = validateIsoTimestamp(raw.createdAt);
  let schemaId: string | null = null;
  if (raw.schemaId !== null) {
    if (typeof raw.schemaId !== "string" || raw.schemaId.length > 128 || !SCHEMA_ID.test(raw.schemaId)) {
      invalidArchive();
    }
    schemaId = raw.schemaId;
  }
  return {
    version: 1,
    name: raw.name.trim(),
    createdAt,
    schemaId,
  };
}

function parsePortableSession(
  raw: unknown,
  includes: SessionArchiveIncludes,
  extracted: ReadonlyMap<string, SessionArchiveExtractedEntry>,
  entryPrefix = "",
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
  if ((questionPdf !== null) !== includes.questionPdf) invalidArchive();
  if ((schemePdf !== null) !== includes.schemePdf) invalidArchive();

  if (questionPdf) {
    const actual = extracted.get(`${entryPrefix}question.pdf`);
    if (!actual || actual.bytes !== questionPdf.bytes || actual.sha256 !== questionPdf.sha256) invalidArchive();
  }
  if (schemePdf) {
    const actual = extracted.get(`${entryPrefix}scheme.pdf`);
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

async function readBoundedText(path: string, maxBytes: number): Promise<string> {
  const info = await stat(path);
  if (!info.isFile() || info.size > maxBytes) invalidArchive();
  const bytes = await readFile(path);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    invalidArchive();
  }
}

async function readBoundedJson(path: string, maxBytes: number): Promise<unknown> {
  const raw = await readBoundedText(path, maxBytes);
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
  readonly resourcesDir?: string;
  readonly appVersion: string;
  readonly subjects: SubjectStore;
  readonly sessions: SessionStore;
  readonly analysis: SessionAnalysisService;
  readonly host: SessionArchiveHost;
  readonly mutateSchema?: <T>(work: () => Promise<T>) => Promise<T>;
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

  async #readCustomUserSchema(schemaId: string | null): Promise<string | null> {
    if (!schemaId || !this.deps.resourcesDir || !SCHEMA_ID.test(schemaId)) return null;
    try {
      const found = await readSchemaSource(this.deps.paths, this.deps.resourcesDir, schemaId);
      if (found.source !== "user") return null;
      const text = decodeSchemaSource(found.bytes, schemaId);
      parseSchemaText(text, schemaId, "user");
      return text;
    } catch {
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

  async exportSubjectPreview(request: { readonly subjectId: string }): Promise<SubjectExportPreview> {
    const subjectId = assertId(request?.subjectId, "subjectId");
    const subject = await this.deps.subjects.get(subjectId);
    if (!subject) throw appError(E.NOT_FOUND, "Subject not found.");

    const sessions = await this.deps.sessions.list(subjectId);
    const customSchema = await this.#readCustomUserSchema(subject.settings.schemaId);

    let exportableSessions = 0;
    let skippedNoPdfSessions = 0;
    let busySessionCount = 0;
    let analyzedSessionCount = 0;
    let answersOrGradesSessionCount = 0;
    let coverInkSessionCount = 0;

    for (const session of sessions) {
      const hasAnyPdf = session.questionPdf !== null || session.schemePdf !== null;
      if (!hasAnyPdf) {
        skippedNoPdfSessions++;
        continue;
      }
      exportableSessions++;
      const busy = this.deps.analysis.isSessionBusy(subjectId, session.id);
      if (busy) {
        busySessionCount++;
        if (await this.deps.analysis.hasStoredAnalysis(subjectId, session.id)) {
          analyzedSessionCount++;
        }
        continue;
      }
      const hasStored = await this.deps.analysis.hasStoredAnalysis(subjectId, session.id);
      const [durableSummary, coverInk] = await Promise.all([
        hasStored
          ? this.deps.host.inspectDurableSummary(subjectId, session.id, this.deps.analysis.storagePathFor(subjectId, session.id))
          : Promise.resolve({ hasAnalysis: false, hasAnswersOrGrades: false }),
        session.questionPdf
          ? this.deps.sessions.covers.mutate(() => this.#readValidCoverInk(subjectId, session.id, session.questionPdf!.sha256))
          : Promise.resolve(null),
      ]);
      if (durableSummary.hasAnalysis) {
        analyzedSessionCount++;
        if (durableSummary.hasAnswersOrGrades) answersOrGradesSessionCount++;
      }
      if (coverInk !== null) coverInkSessionCount++;
    }

    return {
      subjectName: subject.name,
      schemaId: subject.settings.schemaId,
      hasCustomSchema: customSchema !== null,
      totalSessions: sessions.length,
      exportableSessions,
      skippedNoPdfSessions,
      busySessionCount,
      analyzedSessionCount,
      answersOrGradesSessionCount,
      coverInkSessionCount,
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

    const defaultName = `${sanitizeArchiveStem(initialSession.name, "session")}.yapexam`;
    // Open native save dialog / allocate share slot BEFORE acquiring the session lifecycle lock.
    const handle = await this.deps.host.prepareExport(defaultName, peer, "session");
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

  async exportSubject(request: SubjectExportRequest, peer: ClientPeer): Promise<SessionExportResult> {
    if (
      !request ||
      typeof request !== "object" ||
      typeof request.includeAnalysis !== "boolean" ||
      typeof request.includeAnswersAndGrades !== "boolean" ||
      typeof request.includeCoverInk !== "boolean" ||
      typeof request.includeSchema !== "boolean"
    ) {
      throw appError(E.INVALID, "Invalid subject export options.");
    }
    const subjectId = assertId(request.subjectId, "subjectId");
    const initialSubject = await this.deps.subjects.get(subjectId);
    if (!initialSubject) throw appError(E.NOT_FOUND, "Subject not found.");

    const initialSessions = await this.deps.sessions.list(subjectId);
    const exportable = initialSessions.filter(s => s.questionPdf !== null || s.schemePdf !== null);
    if (exportable.length === 0) {
      throw appError(E.INVALID, "This subject has no sessions with PDFs to export.");
    }
    if (exportable.length > SUBJECT_ARCHIVE_MAX_SESSIONS) {
      throw appError(E.INVALID, `A subject archive can include at most ${SUBJECT_ARCHIVE_MAX_SESSIONS} sessions.`);
    }
    for (const s of initialSessions) {
      if (this.deps.analysis.isSessionBusy(subjectId, s.id)) {
        throw appError(E.ANSWER_BUSY, "Finish the current analysis, voice, grading, or paper operation before exporting this subject.");
      }
    }

    const defaultName = `${sanitizeArchiveStem(initialSubject.name, "subject")}.yapexam`;
    // Open native save dialog / allocate share slot BEFORE acquiring session locks.
    const handle = await this.deps.host.prepareExport(defaultName, peer, "subject");
    if (!handle) return { status: "canceled" };

    let finished = false;
    const ensureLive = () => {
      if (this.#disposed || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    };

    const exportStage = sessionExportStageDir(this.deps.paths, newId());
    let stageIndex = 0;

    try {
      ensureLive();
      await mkdir(exportStage, { mode: 0o700 });

      const stageBytesEntry = async (
        entryName: string,
        bytes: Uint8Array,
        maxBytes: number,
        filesDigest: Record<string, SessionArchiveFileDigest>,
        entries: SessionArchiveExportEntry[],
      ): Promise<void> => {
        if (bytes.byteLength > maxBytes) {
          throw appError(E.INVALID, `Archive entry ${entryName} exceeds the size limit.`);
        }
        const sha256 = sha256Bytes(bytes);
        const stagedPath = join(exportStage, `${String(stageIndex++).padStart(4, "0")}.bin`);
        await writeFile(stagedPath, bytes, { flag: "wx", mode: 0o600 });
        filesDigest[entryName] = { bytes: bytes.byteLength, sha256 };
        entries.push({
          name: entryName,
          compression: "deflate",
          source: {
            kind: "file",
            path: stagedPath,
            maxBytes,
            expectedBytes: bytes.byteLength,
            expectedSha256: sha256,
          },
        });
      };

      await this.deps.analysis.withIdleSessionsRead(subjectId, exportable.map(s => s.id), async () => {
        ensureLive();
        const currentSubject = await this.deps.subjects.get(subjectId);
        if (!currentSubject) throw appError(E.NOT_FOUND, "Subject not found.");

        const filesDigest: Record<string, SessionArchiveFileDigest> = {};
        const payloadEntries: SessionArchiveExportEntry[] = [];
        const sessionManifestEntries: SubjectArchiveSessionManifestEntry[] = [];

        let schemaIncluded = false;
        let anyAnalysis = false;
        let anyAnswersAndGrades = false;
        let anyCoverInk = false;

        if (request.includeSchema && currentSubject.settings.schemaId) {
          const schemaText = await this.#readCustomUserSchema(currentSubject.settings.schemaId);
          if (schemaText !== null) {
            const schemaBytes = Buffer.from(schemaText, "utf8");
            await stageBytesEntry("schema.md", schemaBytes, SUBJECT_ARCHIVE_MAX_SCHEMA_BYTES, filesDigest, payloadEntries);
            schemaIncluded = true;
          }
        }

        const portableSubject: PortableSubjectMetadata = {
          version: 1,
          name: currentSubject.name,
          createdAt: currentSubject.createdAt,
          schemaId: currentSubject.settings.schemaId,
        };
        const subjectBytes = Buffer.from(`${JSON.stringify(portableSubject, null, 2)}\n`, "utf8");
        await stageBytesEntry("subject.json", subjectBytes, SUBJECT_ARCHIVE_MAX_SUBJECT_BYTES, filesDigest, payloadEntries);

        let slotCounter = 0;
        for (const candidate of exportable) {
          ensureLive();
          const snapshotMeta = await this.deps.sessions.covers.mutate(async () => {
            const current = await readJson<StoredSession | null>(sessionFile(this.deps.paths, subjectId, candidate.id), null);
            if (!current || current.id !== candidate.id || current.subjectId !== subjectId) {
              throw appError(E.NOT_FOUND, "One of the subject's sessions is no longer available.");
            }
            if (!current.questionPdf && !current.schemePdf) {
              return null;
            }
            const ink = request.includeCoverInk && current.questionPdf
              ? await this.#readValidCoverInk(subjectId, candidate.id, current.questionPdf.sha256)
              : null;
            return { current, ink };
          });
          if (!snapshotMeta) continue;

          ensureLive();
          const { current, ink } = snapshotMeta;
          const slot = formatSubjectSessionSlot(slotCounter++);
          const prefix = `sessions/${slot}/`;

          const verifyPdf = async (pdfSlot: "question" | "scheme", ref: PdfRef): Promise<PdfRef> => {
            const path = sessionPdfFile(this.deps.paths, subjectId, candidate.id, pdfSlot);
            const info = await stat(path);
            if (!info.isFile() || info.size < 5 || info.size > SESSION_ARCHIVE_MAX_PDF_BYTES) {
              throw appError(E.INVALID, `The ${pdfSlot} PDF in "${current.name}" could not be read for export.`);
            }
            const sha256 = info.size === ref.bytes && HASH.test(ref.sha256) ? ref.sha256 : await sha256File(path);
            const baseName = pdfSlot === "question" ? "question.pdf" : "scheme.pdf";
            const entryName = `${prefix}${baseName}`;
            filesDigest[entryName] = { bytes: info.size, sha256 };
            payloadEntries.push({
              name: entryName,
              compression: "store",
              source: {
                kind: "file",
                path,
                maxBytes: SESSION_ARCHIVE_MAX_PDF_BYTES,
                expectedBytes: info.size,
                expectedSha256: sha256,
              },
            });
            return { fileName: baseName, bytes: info.size, sha256 };
          };

          const questionPdf = current.questionPdf ? await verifyPdf("question", current.questionPdf) : null;
          const schemePdf = current.schemePdf ? await verifyPdf("scheme", current.schemePdf) : null;

          let coverInkIncluded = false;
          if (ink && questionPdf && ink.sha256 === questionPdf.sha256) {
            const inkBytes = Buffer.from(JSON.stringify(ink), "utf8");
            await stageBytesEntry(`${prefix}cover-ink.json`, inkBytes, SESSION_ARCHIVE_MAX_COVER_INK_BYTES, filesDigest, payloadEntries);
            coverInkIncluded = true;
            anyCoverInk = true;
          }

          let analysisIncluded = false;
          let answersAndGradesIncluded = false;
          if (request.includeAnalysis && (await this.deps.analysis.hasStoredAnalysis(subjectId, candidate.id))) {
            const storagePath = this.deps.analysis.storagePathFor(subjectId, candidate.id);
            const rawSnapshot = await this.deps.host.exportDurable(subjectId, candidate.id, storagePath);
            const normalized = normalizeDurableSnapshotForArchive(rawSnapshot);
            const summary = inspectDurableSnapshot(normalized);
            if (summary.hasAnalysis) {
              const includeAnswers = request.includeAnswersAndGrades && summary.hasAnswersOrGrades;
              const finalSnapshot: DurableSnapshot = includeAnswers
                ? normalized
                : stripStudentWorkFromSnapshot(normalized);
              validateSessionArchiveDurableSnapshot(finalSnapshot, { allowStudentWork: includeAnswers });
              const analysisBytes = Buffer.from(JSON.stringify(finalSnapshot), "utf8");
              await stageBytesEntry(`${prefix}analysis.json`, analysisBytes, SESSION_ARCHIVE_MAX_ANALYSIS_BYTES, filesDigest, payloadEntries);
              analysisIncluded = true;
              answersAndGradesIncluded = includeAnswers;
              anyAnalysis = true;
              if (includeAnswers) anyAnswersAndGrades = true;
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
            ...(analysisIncluded && request.includeAnswersAndGrades
              ? {
                  ...(current.done !== undefined ? { done: current.done } : {}),
                  ...(current.statusDot !== undefined ? { statusDot: current.statusDot } : {}),
                }
              : { done: false }),
          };
          const sessionBytes = Buffer.from(`${JSON.stringify(portableSession, null, 2)}\n`, "utf8");
          await stageBytesEntry(`${prefix}session.json`, sessionBytes, SESSION_ARCHIVE_MAX_SESSION_BYTES, filesDigest, payloadEntries);

          sessionManifestEntries.push({
            slot,
            includes: {
              questionPdf: questionPdf !== null,
              schemePdf: schemePdf !== null,
              coverInk: coverInkIncluded,
              analysis: analysisIncluded,
              answersAndGrades: answersAndGradesIncluded,
            },
          });
        }

        if (sessionManifestEntries.length === 0) {
          throw appError(E.INVALID, "This subject has no sessions with PDFs to export.");
        }

        const manifest: SubjectArchiveManifest = {
          format: SUBJECT_ARCHIVE_FORMAT,
          formatVersion: SUBJECT_ARCHIVE_FORMAT_VERSION,
          appVersion: this.deps.appVersion,
          exportedAt: new Date().toISOString(),
          includes: {
            schemaFile: schemaIncluded,
            analysis: anyAnalysis,
            answersAndGrades: anyAnswersAndGrades,
            coverInk: anyCoverInk,
          },
          sessions: sessionManifestEntries,
          files: filesDigest,
        };
        const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
        if (manifestBytes.byteLength > SUBJECT_ARCHIVE_MAX_MANIFEST_BYTES) {
          throw appError(E.INVALID, "Subject archive manifest exceeds the size limit.");
        }

        const allEntries: SessionArchiveExportEntry[] = [
          { name: "manifest.json", compression: "deflate", source: { kind: "bytes", bytes: manifestBytes } },
          ...payloadEntries,
        ];

        await handle.write(allEntries, ensureLive);
      });

      if (this.#disposed || !peer.isLive()) return { status: "canceled" };
      const outcome = await handle.finish(() => !this.#disposed && peer.isLive() && peer.isFocused());
      finished = outcome === "saved" || outcome === "shared";
      log.info("subject.archive.export", "Subject archive export settled", {
        subjectId,
        sessionCount: exportable.length,
        status: outcome,
      });
      return { status: outcome };
    } finally {
      await rm(exportStage, { recursive: true, force: true }).catch(() => undefined);
      if (!finished) {
        await handle.abort().catch(() => log.warn("subject.archive.export.abort", "Could not clean up aborted subject export"));
      }
    }
  }

  async inspectArchive(peer: ClientPeer): Promise<InspectedArchive | null> {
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

      const manifestEntry = extracted.get("manifest.json");
      if (!manifestEntry) invalidArchive();

      const rawManifest = await readBoundedJson(manifestEntry.path, SUBJECT_ARCHIVE_MAX_MANIFEST_BYTES);
      if (!isPlainObject(rawManifest)) invalidArchive();

      if (rawManifest.format === SESSION_ARCHIVE_FORMAT) {
        if (manifestEntry.bytes > SESSION_ARCHIVE_MAX_MANIFEST_BYTES) invalidArchive();
        let totalBytes = 0;
        for (const [name, entry] of extracted) {
          if (!(SESSION_ARCHIVE_ENTRIES as readonly string[]).includes(name)) invalidArchive();
          totalBytes += entry.bytes;
        }
        if (totalBytes > SESSION_ARCHIVE_MAX_UNCOMPRESSED_BYTES) {
          invalidArchive("Session archive exceeds the 500 MiB uncompressed size limit.");
        }

        const sessionEntry = extracted.get("session.json");
        if (!sessionEntry) invalidArchive();

        const manifest = parseSessionManifest(rawManifest, extracted);
        const rawSession = await readBoundedJson(sessionEntry.path, SESSION_ARCHIVE_MAX_SESSION_BYTES);
        const portable = parsePortableSession(rawSession, manifest.includes, extracted);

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
          kind: "session",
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
          kind: "session",
          importToken: token,
          fileName: picked.fileName,
          suggestedName: portable.name,
          paperType: portable.paperType ?? "auto",
          exportedAt: manifest.exportedAt,
          appVersion: manifest.appVersion,
          includes: manifest.includes,
          analysisStatus,
        };
      }

      if (rawManifest.format === SUBJECT_ARCHIVE_FORMAT) {
        const manifest = parseSubjectManifest(rawManifest, extracted);
        const subjectEntry = extracted.get("subject.json");
        if (!subjectEntry) invalidArchive();
        const rawSubject = await readBoundedJson(subjectEntry.path, SUBJECT_ARCHIVE_MAX_SUBJECT_BYTES);
        const portableSubject = parsePortableSubject(rawSubject);

        let schemaText: string | null = null;
        if (manifest.includes.schemaFile) {
          if (!portableSubject.schemaId) invalidArchive();
          const schemaEntry = extracted.get("schema.md");
          if (!schemaEntry) invalidArchive();
          schemaText = await readBoundedText(schemaEntry.path, SUBJECT_ARCHIVE_MAX_SCHEMA_BYTES);
          try {
            parseSchemaText(schemaText, portableSubject.schemaId, "user");
          } catch {
            invalidArchive("This subject archive contains an invalid grading schema.");
          }
        }

        const pendingSessions: PendingSubjectSession[] = [];
        let analyzedCount = 0;
        let answersOrGradesCount = 0;
        let coverInkCount = 0;

        for (const item of manifest.sessions) {
          const prefix = `sessions/${item.slot}/`;
          const sessionEntry = extracted.get(`${prefix}session.json`);
          if (!sessionEntry) invalidArchive();
          const rawSession = await readBoundedJson(sessionEntry.path, SESSION_ARCHIVE_MAX_SESSION_BYTES);
          const portable = parsePortableSession(rawSession, item.includes, extracted, prefix);

          if (item.includes.questionPdf) {
            await verifyPdfHeader(extracted.get(`${prefix}question.pdf`)!.path);
          }
          if (item.includes.schemePdf) {
            await verifyPdfHeader(extracted.get(`${prefix}scheme.pdf`)!.path);
          }
          if (item.includes.coverInk) {
            const inkEntry = extracted.get(`${prefix}cover-ink.json`);
            if (!inkEntry || !portable.questionPdf) invalidArchive();
            const rawInk = await readBoundedJson(inkEntry.path, SESSION_ARCHIVE_MAX_COVER_INK_BYTES);
            validateCoverInkDocument(rawInk, portable.questionPdf.sha256);
            coverInkCount++;
          }
          if (item.includes.analysis) {
            const analysisEntry = extracted.get(`${prefix}analysis.json`);
            if (!analysisEntry) invalidArchive();
            const rawAnalysis = await readBoundedJson(analysisEntry.path, SESSION_ARCHIVE_MAX_ANALYSIS_BYTES);
            validateSessionArchiveDurableSnapshot(rawAnalysis, {
              allowStudentWork: item.includes.answersAndGrades,
            });
            analyzedCount++;
            if (item.includes.answersAndGrades) answersOrGradesCount++;
          }

          pendingSessions.push({ slot: item.slot, includes: item.includes, portable });
        }

        if (this.#disposed || !peer.isLive()) throw appError(E.INVALID, "Request denied.");

        this.#pending.set(token, {
          kind: "subject",
          token,
          stageDir,
          fileName: picked.fileName,
          manifest,
          subject: portableSubject,
          schemaText,
          sessions: pendingSessions,
          extracted,
          createdAt: Date.now(),
        });
        kept = true;

        return {
          kind: "subject",
          importToken: token,
          fileName: picked.fileName,
          suggestedSubjectName: portableSubject.name,
          schemaId: portableSubject.schemaId,
          exportedAt: manifest.exportedAt,
          appVersion: manifest.appVersion,
          includes: manifest.includes,
          sessionCount: pendingSessions.length,
          analyzedCount,
          answersOrGradesCount,
          coverInkCount,
          sessionNames: pendingSessions.map(s => s.portable.name),
        };
      }

      return invalidArchive();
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
      throw appError(E.INVALID, "The selected archive expired. Choose the file again.");
    }
    if (pending.kind !== "session") {
      throw appError(E.INVALID, "This archive contains an entire subject. Use subject import instead.");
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

  async importSubjectArchive(request: SubjectImportRequest): Promise<SubjectImportResult> {
    if (!request || typeof request !== "object") throw appError(E.INVALID, "Invalid subject import request.");
    const token = assertId(request.importToken, "importToken");
    const mode = request.mode;
    if (mode !== "new" && mode !== "existing") throw appError(E.INVALID, "Invalid subject import mode.");

    let targetSubjectId = "";
    let newSubjectName = "";
    if (mode === "new") {
      newSubjectName = typeof request.subjectName === "string" ? request.subjectName.trim() : "";
      if (!newSubjectName || newSubjectName.length > 200) {
        throw appError(E.INVALID, "Subject name is required.");
      }
    } else {
      targetSubjectId = assertId(request.subjectId ?? "", "subjectId");
    }

    if (this.#inUse.has(token)) throw appError(E.ANSWER_BUSY, "This subject archive is already being imported.");
    const pending = this.#pending.get(token);
    if (!pending || Date.now() - pending.createdAt > PICK_TTL_MS) {
      if (pending) await this.discardArchivePick(token);
      throw appError(E.INVALID, "The selected archive expired. Choose the file again.");
    }
    if (pending.kind !== "subject") {
      throw appError(E.INVALID, "This archive contains a single session, not a subject.");
    }

    this.#inUse.add(token);
    let consumed = false;
    const stagingDirs: string[] = [];
    const publishedSessionDirs: string[] = [];
    let publishedSubjectDir: string | null = null;
    const importedDurables: { subjectId: string; sessionId: string; storagePath: string }[] = [];
    let installedSchemaId: string | null = null;

    try {
      if (mode === "existing") {
        const existing = await this.deps.subjects.get(targetSubjectId);
        if (!existing) throw appError(E.NOT_FOUND, "Subject not found.");
      }

      // Pre-validate every session's PDFs & page ranges BEFORE consuming token or mutating workspace.
      const normalizedRangesBySlot = new Map<string, { question: string | null; scheme: string | null }>();
      for (const item of pending.sessions) {
        const prefix = `sessions/${item.slot}/`;
        const normalizedRanges: { question: string | null; scheme: string | null } = { question: null, scheme: null };
        for (const pdfSlot of ["question", "scheme"] as const) {
          const pdfEntry = pending.extracted.get(`${prefix}${pdfSlot}.pdf`);
          if (!pdfEntry) continue;
          const pageCount = await countPdfPages(pdfEntry.path, { requireFirstPage: true });
          if (pageCount === null) {
            throw appError(
              E.INVALID,
              `The ${pdfSlot} PDF in "${item.portable.name}" could not be opened. Choose a readable, unlocked archive.`,
            );
          }
          const spec = item.portable.pageRanges?.[pdfSlot] ?? null;
          const parsed = parsePageRange(spec, pageCount);
          if (!parsed.ok) {
            throw appError(E.INVALID, `Invalid ${pdfSlot} page range in "${item.portable.name}": ${parsed.message}`);
          }
          normalizedRanges[pdfSlot] = spec;
        }
        normalizedRangesBySlot.set(item.slot, normalizedRanges);
      }

      // Begin transactional publish: claim token now that pre-validation passed.
      this.#pending.delete(token);
      consumed = true;

      const populateSessionDir = async (
        subjectId: string,
        sessionId: string,
        destDir: string,
        item: PendingSubjectSession,
      ): Promise<StoredSession> => {
        const prefix = `sessions/${item.slot}/`;
        for (const pdfName of ["question.pdf", "scheme.pdf"] as const) {
          const pdfEntry = pending.extracted.get(`${prefix}${pdfName}`);
          if (!pdfEntry) continue;
          await rename(pdfEntry.path, join(destDir, pdfName));
        }

        if (item.includes.coverInk && item.portable.questionPdf) {
          const inkEntry = pending.extracted.get(`${prefix}cover-ink.json`);
          if (!inkEntry) invalidArchive();
          const rawInk = await readBoundedJson(inkEntry.path, SESSION_ARCHIVE_MAX_COVER_INK_BYTES);
          const coverInk = validateCoverInkDocument(rawInk, item.portable.questionPdf.sha256);
          await writeFile(join(destDir, "cover-ink.json"), JSON.stringify(coverInk), { encoding: "utf8", mode: 0o600 });
        }

        if (item.includes.analysis) {
          const analysisEntry = pending.extracted.get(`${prefix}analysis.json`);
          if (!analysisEntry) invalidArchive();
          const rawAnalysis = await readBoundedJson(analysisEntry.path, SESSION_ARCHIVE_MAX_ANALYSIS_BYTES);
          const snapshot = validateSessionArchiveDurableSnapshot(rawAnalysis, {
            allowStudentWork: item.includes.answersAndGrades,
          });
          const stagedStoragePath = join(destDir, "analysis-v5.sqlite");
          const finalStoragePath = this.deps.analysis.storagePathFor(subjectId, sessionId);
          importedDurables.push({ subjectId, sessionId, storagePath: finalStoragePath });
          await this.deps.host.importDurable(subjectId, sessionId, stagedStoragePath, snapshot);
        }

        const session: StoredSession = {
          version: 1,
          id: sessionId,
          subjectId,
          name: item.portable.name,
          paperType: item.portable.paperType ?? "auto",
          createdAt: item.portable.createdAt,
          questionPdf: item.portable.questionPdf,
          schemePdf: item.portable.schemePdf,
          pairing: item.portable.pairing,
          pairingNote: item.portable.pairingNote,
          pageRanges: normalizedRangesBySlot.get(item.slot) ?? { question: null, scheme: null },
          ...(item.portable.done !== undefined ? { done: item.portable.done } : {}),
          ...(item.portable.statusDot !== undefined ? { statusDot: item.portable.statusDot } : {}),
        };
        await writeJsonAtomic(join(destDir, "session.json"), session);
        return session;
      };

      if (mode === "new") {
        const subjectId = newId();
        const publishDir = subjectPublishStageDir(this.deps.paths, subjectId);
        stagingDirs.push(publishDir);
        await mkdir(publishDir, { mode: 0o700 });
        const stagedSessionsRoot = join(publishDir, "sessions");
        await mkdir(stagedSessionsRoot, { mode: 0o700 });

        let assignedSchemaId: string | null = null;
        if (pending.subject.schemaId && this.deps.resourcesDir) {
          const mutate = this.deps.mutateSchema ?? (work => work());
          assignedSchemaId = await mutate(async () => {
            const existing = await listSchemas(this.deps.paths, this.deps.resourcesDir!);
            const match = existing.find(s => s.id.toLowerCase() === pending.subject.schemaId!.toLowerCase());
            if (match) return match.id;
            if (pending.schemaText !== null) {
              await writeSchema(this.deps.paths, this.deps.resourcesDir!, pending.subject.schemaId!, pending.schemaText);
              installedSchemaId = pending.subject.schemaId!;
              return pending.subject.schemaId!;
            }
            return null;
          });
        }

        const importedSessions: StoredSession[] = [];
        for (const item of pending.sessions) {
          const sessionId = newId();
          const destDir = join(stagedSessionsRoot, sessionId);
          await mkdir(destDir, { mode: 0o700 });
          const session = await populateSessionDir(subjectId, sessionId, destDir, item);
          importedSessions.push(session);
        }

        const subject: StoredSubject = {
          version: 1,
          id: subjectId,
          name: newSubjectName,
          createdAt: pending.subject.createdAt,
          settings: {
            schemaId: assignedSchemaId,
            customModels: [],
            roleOverrides: {},
          },
          sessionCount: importedSessions.length,
        };
        await writeJsonAtomic(join(publishDir, "subject.json"), subject);

        await ensureDir(this.deps.paths.subjectsDir);
        const finalSubjectDir = subjectDir(this.deps.paths, subjectId);
        await rename(publishDir, finalSubjectDir);
        publishedSubjectDir = finalSubjectDir;

        await rm(pending.stageDir, { recursive: true, force: true }).catch(() => undefined);
        log.info("subject.archive.import", "Subject archive imported as new subject", {
          subjectId,
          sessionCount: importedSessions.length,
        });
        return { subject, sessions: importedSessions };
      }

      // mode === "existing": stage every session outside subjects/ first, then publish all together.
      const stagedBatch: { sessionId: string; stagePath: string; finalPath: string; session: StoredSession }[] = [];
      for (const item of pending.sessions) {
        const sessionId = newId();
        const publishDir = sessionPublishStageDir(this.deps.paths, sessionId);
        stagingDirs.push(publishDir);
        await mkdir(publishDir, { mode: 0o700 });
        const session = await populateSessionDir(targetSubjectId, sessionId, publishDir, item);
        stagedBatch.push({
          sessionId,
          stagePath: publishDir,
          finalPath: sessionDir(this.deps.paths, targetSubjectId, sessionId),
          session,
        });
      }

      // Verify subject still exists right before moving into it (never resurrect a deleted subject).
      const stillExists = await this.deps.subjects.get(targetSubjectId);
      if (!stillExists) throw appError(E.NOT_FOUND, "Subject not found.");
      await ensureDir(sessionsDir(this.deps.paths, targetSubjectId));

      for (const entry of stagedBatch) {
        await rename(entry.stagePath, entry.finalPath);
        publishedSessionDirs.push(entry.finalPath);
      }

      const updatedSubject = await this.deps.subjects.adjustSessionCount(targetSubjectId, stagedBatch.length);
      if (!updatedSubject) throw appError(E.NOT_FOUND, "Subject not found.");

      await rm(pending.stageDir, { recursive: true, force: true }).catch(() => undefined);
      log.info("subject.archive.import", "Subject archive merged into existing subject", {
        subjectId: targetSubjectId,
        sessionCount: stagedBatch.length,
      });
      return { subject: updatedSubject, sessions: stagedBatch.map(b => b.session) };
    } catch (error) {
      for (const dir of stagingDirs) {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
      for (const durable of importedDurables) {
        await this.deps.host.deleteDurable(durable.subjectId, durable.sessionId, durable.storagePath).catch(() => undefined);
      }
      for (const dir of publishedSessionDirs) {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
      if (publishedSubjectDir) {
        await rm(publishedSubjectDir, { recursive: true, force: true }).catch(() => undefined);
      }
      if (installedSchemaId) {
        await rm(join(this.deps.paths.userSchemasDir, `${installedSchemaId}.md`), { force: true }).catch(() => undefined);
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
