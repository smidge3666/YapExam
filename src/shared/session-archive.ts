/**
 * Shared contract types and constants for portable `.yapexam` session archives (Issue #226).
 *
 * Renderer-safe: no Node, runtime, or host imports.
 */

import type { PaperType, PdfPairingStatus, PdfRef, SessionStatusDot } from "./types.js";

export const SESSION_ARCHIVE_FORMAT = "yapexam-session" as const;
export const SESSION_ARCHIVE_FORMAT_VERSION = 1 as const;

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

export interface SessionExportResult {
  readonly status: "saved" | "shared" | "canceled";
}

export interface InspectedSessionArchive {
  readonly importToken: string;
  readonly fileName: string;
  readonly suggestedName: string;
  readonly paperType: PaperType;
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly includes: SessionArchiveIncludes;
  readonly analysisStatus: string | null;
}

export interface SessionImportRequest {
  readonly importToken: string;
  readonly subjectId: string;
  readonly name: string;
}
