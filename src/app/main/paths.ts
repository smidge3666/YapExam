/**
 * The userData layout, in one place (docs/architecture.md).
 *
 * Nothing outside this module may join paths into userData. Keeping the layout
 * in one file is what makes the invariants auditable: IDs are validated here,
 * and every path is derived from a validated ID.
 */

import { join } from "node:path";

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
  readonly providersFile: string;
  readonly settingsFile: string;
  readonly keysDir: string;
  readonly subjectsDir: string;
  readonly userSchemasDir: string;
  readonly logsDir: string;
  readonly mainLogFile: string;
  readonly lockFile: string;
}

export function appPaths(userData: string): AppPaths {
  return {
    userData,
    providersFile: join(userData, "providers.json"),
    settingsFile: join(userData, "settings.json"),
    keysDir: join(userData, "keys"),
    subjectsDir: join(userData, "subjects"),
    userSchemasDir: join(userData, "schemas"),
    logsDir: join(userData, "logs"),
    mainLogFile: join(userData, "logs", "main.log"),
    lockFile: join(userData, ".lock"),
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

/** `<userData>/keys/<providerId>.bin` */
export function keyFile(paths: AppPaths, providerId: string): string {
  return join(paths.keysDir, `${assertId(providerId, "providerId")}.bin`);
}

/** Account-bound, non-secret model metadata; no OAuth credentials here. */
export function chatGPTPlanCatalogFile(paths: AppPaths): string {
  return join(paths.userData, "chatgpt-plan-catalog.json");
}

/** Protected OAuth record and independent installation identifier. */
export function chatGPTPlanAuthFile(paths: AppPaths): string {
  return join(paths.userData, "chatgpt-plan-auth.json");
}

export function chatGPTPlanHostFile(paths: AppPaths): string {
  return join(paths.userData, "chatgpt-plan-host.json");
}

/** Native connections are separate from legacy keys and ChatGPT Plan. */
export function piNativeAuthDir(paths: AppPaths): string {
  return join(paths.userData, "pi-native-auth");
}

export function piNativeAuthFile(paths: AppPaths, upstreamId: string): string {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(upstreamId)) throw new Error("Invalid native provider ID");
  return join(piNativeAuthDir(paths), `${upstreamId}.json`);
}
