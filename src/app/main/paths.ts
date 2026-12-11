/**
 * The userData layout, in one place (docs/architecture.md).
 *
 * Nothing outside this module may join paths into userData. Keeping the layout
 * in one file is what makes the invariants auditable: IDs are validated here,
 * and every path is derived from a validated ID.
 */

import { join } from "node:path";
import type { PdfSlot } from "@shared/types.js";
import { PDF_RENDER_CACHE_SIGNATURE, type PdfRenderCacheKey } from "@shared/pdf-render-cache.js";

/** 32 lowercase hex chars, no dashes. Path-safe by construction. */
const ID_PATTERN = /^[0-9a-f]{32}$/;

/**
 * Validate an opaque ID before it is used in a path join.
 *
 * This is the only thing standing between a crafted ID and path traversal, so
 * it throws rather than sanitising: a bad ID is a programming error or an
 * attack, never something to repair silently.
 */
export function assertId(id: string, label = "id"): string {
  if (!ID_PATTERN.test(id)) {
    throw new Error(`Invalid ${label}: expected 32 hex chars, got ${JSON.stringify(id)}`);
  }
  return id;
}

export interface AppPaths {
  readonly userData: string;
  readonly workspaceVersionFile: string;
  readonly providersFile: string;
  readonly settingsFile: string;
  readonly keysDir: string;
  readonly subjectsDir: string;
  readonly userSchemasDir: string;
  readonly logsDir: string;
  readonly mainLogFile: string;
  readonly lockFile: string;
  readonly pdfRenderCacheDir: string;
}

export function appPaths(userData: string): AppPaths {
  return {
    userData,
    workspaceVersionFile: join(userData, "workspace-version"),
    providersFile: join(userData, "providers.json"),
    settingsFile: join(userData, "settings.json"),
    keysDir: join(userData, "keys"),
    subjectsDir: join(userData, "subjects"),
    userSchemasDir: join(userData, "schemas"),
    logsDir: join(userData, "logs"),
    mainLogFile: join(userData, "logs", "main.log"),
    lockFile: join(userData, ".lock"),
    pdfRenderCacheDir: join(userData, "pdf-render-cache"),
  };
}

/** `<userData>/subjects/<subjectId>` */
export function subjectDir(paths: AppPaths, subjectId: string): string {
  return join(paths.subjectsDir, assertId(subjectId, "subjectId"));
}

export function subjectFile(paths: AppPaths, subjectId: string): string {
  return join(subjectDir(paths, subjectId), "subject.json");
}

export function sessionsDir(paths: AppPaths, subjectId: string): string {
  return join(subjectDir(paths, subjectId), "sessions");
}

/** `<userData>/subjects/<subjectId>/sessions/<sessionId>` */
export function sessionDir(
  paths: AppPaths,
  subjectId: string,
  sessionId: string,
): string {
  return join(sessionsDir(paths, subjectId), assertId(sessionId, "sessionId"));
}

export function sessionFile(
  paths: AppPaths,
  subjectId: string,
  sessionId: string,
): string {
  return join(sessionDir(paths, subjectId, sessionId), "session.json");
}

export function sessionPdfFile(paths: AppPaths, subjectId: string, sessionId: string, slot: PdfSlot): string {
  if (slot !== "question" && slot !== "scheme") throw new Error("Invalid PDF slot");
  return join(sessionDir(paths, subjectId, sessionId), slot + ".pdf");
}

export function coverInkFile(paths: AppPaths, subjectId: string, sessionId: string): string {
  return join(sessionDir(paths, subjectId, sessionId), "cover-ink.json");
}

export function coverThumbFile(paths: AppPaths, subjectId: string, sessionId: string): string {
  return join(sessionDir(paths, subjectId, sessionId), "cover-thumb.png");
}

export function coverThumbIdentityFile(paths: AppPaths, subjectId: string, sessionId: string): string {
  return join(sessionDir(paths, subjectId, sessionId), "cover-thumb.json");
}

export function pdfRenderCacheFile(paths: AppPaths, key: PdfRenderCacheKey): string {
  if (key.slot !== "question" && key.slot !== "scheme" ||
      !/^[a-f0-9]{64}$/.test(key.sha256) || key.signature !== PDF_RENDER_CACHE_SIGNATURE ||
      ![key.pageNumber, key.rotation, key.pixelWidth, key.pixelHeight].every(Number.isSafeInteger)) {
    throw new Error("Invalid PDF cache key");
  }
  return join(paths.pdfRenderCacheDir, assertId(key.subjectId, "subjectId"),
    assertId(key.sessionId, "sessionId"), key.slot, key.sha256, key.signature,
    `${key.pageNumber}-${key.rotation}-${key.pixelWidth}-${key.pixelHeight}.png`);
}

/** Internal cache directory traversal only (names from readdir, never IPC). */
export function pdfRenderCacheChild(parent: string, name: string): string {
  if (!name || name === "." || name === ".." || /[/\\]/.test(name)) throw new Error("Invalid cache child");
  return join(parent, name);
}

/** `<userData>/keys/<providerId>.bin` */
export function keyFile(paths: AppPaths, providerId: string): string {
  return join(paths.keysDir, `${assertId(providerId, "providerId")}.bin`);
}

/** Legacy installation identity, read only during native UUID migration. */
export function chatGPTPlanHostFile(paths: AppPaths): string {
  return join(paths.userData, "chatgpt-plan-host.json");
}

/** Native connections are separate from legacy keys and ChatGPT Plan. */
export function piNativeAuthDir(paths: AppPaths): string {
  return join(paths.userData, "pi-native-auth");
}

export function piNativeDeviceIdFile(paths: AppPaths): string {
  return join(piNativeAuthDir(paths), "device-id");
}

export function piNativeAuthFile(paths: AppPaths, upstreamId: string): string {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(upstreamId)) throw new Error("Invalid native provider ID");
  return join(piNativeAuthDir(paths), `${upstreamId}.json`);
}

export function practiceDir(paths: AppPaths): string {
  return join(paths.userData, "practice");
}

export function practiceDatabaseFile(paths: AppPaths): string {
  return join(practiceDir(paths), "practice.sqlite");
}
