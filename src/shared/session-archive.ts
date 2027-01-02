/**
 * Shared contract types and constants for portable `.yapexam` session and subject archives.
 *
 * Renderer-safe: no Node, runtime, or host imports.
 */

import type { PaperType, PdfPairingStatus, PdfRef, SessionStatusDot, SessionSummary, Subject } from "./types.js";

export const SESSION_ARCHIVE_FORMAT = "yapexam-session" as const;
export const SESSION_ARCHIVE_FORMAT_VERSION = 1 as const;

export const SUBJECT_ARCHIVE_FORMAT = "yapexam-subject" as const;
export const SUBJECT_ARCHIVE_FORMAT_VERSION = 1 as const;

export const SESSION_ARCHIVE_ENTRIES = [
  "manifest.json",
  "session.json",
  "question.pdf",
  "scheme.pdf",
  "cover-ink.json",
  "analysis.json",
] as const;

export type SessionArchiveEntryName = (typeof SESSION_ARCHIVE_ENTRIES)[number];
export type SessionArchivePayloadEntryName = Exclude<SessionArchiveEntryName, "manifest.json">;

export const SESSION_ARCHIVE_MAX_COMPRESSED_BYTES = 450 * 1024 * 1024;
export const SESSION_ARCHIVE_MAX_UNCOMPRESSED_BYTES = 500 * 1024 * 1024;
export const SESSION_ARCHIVE_MAX_MANIFEST_BYTES = 64 * 1024;
export const SESSION_ARCHIVE_MAX_SESSION_BYTES = 64 * 1024;
export const SESSION_ARCHIVE_MAX_PDF_BYTES = 200 * 1024 * 1024;
export const SESSION_ARCHIVE_MAX_COVER_INK_BYTES = 24 * 1024 * 1024;
export const SESSION_ARCHIVE_MAX_ANALYSIS_BYTES = 64 * 1024 * 1024;
export const SESSION_ARCHIVE_MAX_EXPANSION_RATIO = 200;
export const SESSION_ARCHIVE_RATIO_THRESHOLD_BYTES = 64 * 1024;

export const SUBJECT_ARCHIVE_MAX_SESSIONS = 200;
export const SUBJECT_ARCHIVE_MAX_COMPRESSED_BYTES = 2000 * 1024 * 1024;
export const SUBJECT_ARCHIVE_MAX_UNCOMPRESSED_BYTES = 4000 * 1024 * 1024;
export const SUBJECT_ARCHIVE_MAX_MANIFEST_BYTES = 512 * 1024;
export const SUBJECT_ARCHIVE_MAX_SUBJECT_BYTES = 64 * 1024;
export const SUBJECT_ARCHIVE_MAX_SCHEMA_BYTES = 512 * 1024;
export const SUBJECT_ARCHIVE_MAX_ENTRIES = 3 + SUBJECT_ARCHIVE_MAX_SESSIONS * 5;

const SUBJECT_SESSION_ENTRY_RE =
  /^sessions\/([0-9]{4})\/(session\.json|question\.pdf|scheme\.pdf|cover-ink\.json|analysis\.json)$/;

/**
 * Returns the maximum allowed uncompressed byte size for a valid `.yapexam` ZIP entry name
 * (either single-session or subject archive), or `null` if the entry name is forbidden.
 */
export function archiveEntryMaxBytes(name: string): number | null {
  switch (name) {
    case "manifest.json":
      return SUBJECT_ARCHIVE_MAX_MANIFEST_BYTES;
    case "session.json":
      return SESSION_ARCHIVE_MAX_SESSION_BYTES;
    case "question.pdf":
    case "scheme.pdf":
      return SESSION_ARCHIVE_MAX_PDF_BYTES;
    case "cover-ink.json":
      return SESSION_ARCHIVE_MAX_COVER_INK_BYTES;
    case "analysis.json":
      return SESSION_ARCHIVE_MAX_ANALYSIS_BYTES;
    case "subject.json":
      return SUBJECT_ARCHIVE_MAX_SUBJECT_BYTES;
    case "schema.md":
      return SUBJECT_ARCHIVE_MAX_SCHEMA_BYTES;
    default: {
      const match = SUBJECT_SESSION_ENTRY_RE.exec(name);
      if (!match) return null;
      const slotIndex = Number(match[1]);
      if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= SUBJECT_ARCHIVE_MAX_SESSIONS) return null;
      switch (match[2]) {
        case "session.json":
          return SESSION_ARCHIVE_MAX_SESSION_BYTES;
        case "question.pdf":
        case "scheme.pdf":
          return SESSION_ARCHIVE_MAX_PDF_BYTES;
        case "cover-ink.json":
          return SESSION_ARCHIVE_MAX_COVER_INK_BYTES;
        case "analysis.json":
          return SESSION_ARCHIVE_MAX_ANALYSIS_BYTES;
        default:
          return null;
      }
    }
  }
}

export function formatSubjectSessionSlot(index: number): string {
  return String(index).padStart(4, "0");
}

export interface SessionArchiveIncludes {
  readonly questionPdf: boolean;
  readonly schemePdf: boolean;
  readonly coverInk: boolean;
  readonly analysis: boolean;
  readonly answersAndGrades: boolean;
}

export interface SessionArchiveFileDigest {
  readonly bytes: number;
  readonly sha256: string;
}

export interface SessionArchiveManifest {
  readonly format: typeof SESSION_ARCHIVE_FORMAT;
  readonly formatVersion: typeof SESSION_ARCHIVE_FORMAT_VERSION;
  readonly appVersion: string;
  readonly exportedAt: string;
  readonly includes: SessionArchiveIncludes;
  readonly files: Partial<Record<SessionArchivePayloadEntryName, SessionArchiveFileDigest>>;
}

export interface SubjectArchiveIncludes {
  readonly schemaFile: boolean;
  readonly analysis: boolean;
  readonly answersAndGrades: boolean;
  readonly coverInk: boolean;
}

export interface SubjectArchiveSessionManifestEntry {
  readonly slot: string;
  readonly includes: SessionArchiveIncludes;
}

export interface SubjectArchiveManifest {
  readonly format: typeof SUBJECT_ARCHIVE_FORMAT;
  readonly formatVersion: typeof SUBJECT_ARCHIVE_FORMAT_VERSION;
  readonly appVersion: string;
  readonly exportedAt: string;
  readonly includes: SubjectArchiveIncludes;
  readonly sessions: readonly SubjectArchiveSessionManifestEntry[];
  readonly files: Readonly<Record<string, SessionArchiveFileDigest>>;
}

/** Portable subject metadata stored inside `subject.json` (never carries local id or provider routing). */
export interface PortableSubjectMetadata {
  readonly version: 1;
  readonly name: string;
  readonly createdAt: string;
  readonly schemaId: string | null;
}

/** Portable session metadata stored inside `session.json` (never carries local id or subjectId). */
export interface PortableSessionMetadata {
  readonly version: 1;
  readonly name: string;
  readonly paperType?: PaperType;
  readonly createdAt: string;
  readonly questionPdf: PdfRef | null;
  readonly schemePdf: PdfRef | null;
  readonly pairing: PdfPairingStatus;
  readonly pairingNote: string | null;
  readonly pageRanges?: { readonly question: string | null; readonly scheme: string | null };
  readonly done?: boolean;
  readonly statusDot?: SessionStatusDot;
}

export interface SessionExportPreview {
  readonly sessionName: string;
  readonly busy: boolean;
  readonly hasQuestionPdf: boolean;
  readonly hasSchemePdf: boolean;
  readonly hasAnalysis: boolean;
  readonly hasAnswersOrGrades: boolean;
  readonly hasCoverInk: boolean;
}

export interface SessionExportRequest {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly includeAnalysis: boolean;
  readonly includeAnswersAndGrades: boolean;
  readonly includeCoverInk: boolean;
}

export interface SubjectExportPreview {
  readonly subjectName: string;
  readonly schemaId: string | null;
  readonly hasCustomSchema: boolean;
  readonly totalSessions: number;
  readonly exportableSessions: number;
  readonly skippedNoPdfSessions: number;
  readonly busySessionCount: number;
  readonly analyzedSessionCount: number;
  readonly answersOrGradesSessionCount: number;
  readonly coverInkSessionCount: number;
}

export interface SubjectExportRequest {
  readonly subjectId: string;
  readonly includeAnalysis: boolean;
  readonly includeAnswersAndGrades: boolean;
  readonly includeCoverInk: boolean;
  readonly includeSchema: boolean;
}

export interface SessionExportResult {
  readonly status: "saved" | "shared" | "canceled";
}

export interface InspectedSessionArchive {
  readonly kind: "session";
  readonly importToken: string;
  readonly fileName: string;
  readonly suggestedName: string;
  readonly paperType: PaperType;
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly includes: SessionArchiveIncludes;
  readonly analysisStatus: string | null;
}

export interface InspectedSubjectArchive {
  readonly kind: "subject";
  readonly importToken: string;
  readonly fileName: string;
  readonly suggestedSubjectName: string;
  readonly schemaId: string | null;
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly includes: SubjectArchiveIncludes;
  readonly sessionCount: number;
  readonly analyzedCount: number;
  readonly answersOrGradesCount: number;
  readonly coverInkCount: number;
  readonly sessionNames: readonly string[];
}

export type InspectedArchive = InspectedSessionArchive | InspectedSubjectArchive;

export interface SessionImportRequest {
  readonly importToken: string;
  readonly subjectId: string;
  readonly name: string;
}

export interface SubjectImportRequest {
  readonly importToken: string;
  readonly mode: "new" | "existing";
  readonly subjectId?: string;
  readonly subjectName?: string;
}

export interface SubjectImportResult {
  readonly subject: Subject;
  readonly sessions: readonly SessionSummary[];
}
