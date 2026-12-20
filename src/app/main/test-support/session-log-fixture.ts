import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { appPaths } from "../paths.js";
import { openSessionLog } from "../analysis/session-log.js";
import type { AgentLogPage } from "@shared/analysis.js";
import { trackTempDir } from "./temp-dirs.js";

export const SUBJECT = "0123456789abcdef0123456789abcdef";
export const SESSION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const SESSION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

export async function readLines(path: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(path, "utf8");
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

export async function freshPaths() {
  return appPaths(join(await trackTempDir("spm-log-"), "ud"));
}

export const identity = { subjectId: SUBJECT, sessionId: SESSION_A };
export const ts = "2026-12-03T00:00:00.000Z";
export const marker = "PRIVATE OFFLINE MARKER";
export const legacy = (scope: string, context: Record<string,unknown> = {}, extra: Record<string,unknown> = {}) =>
  JSON.stringify({ ts, scope, sid: SESSION_A, sub: SUBJECT, context: { ...identity, ...context }, ...extra }) + "\n";
export async function allPages(handle: Awaited<ReturnType<typeof openSessionLog>>, limit = 2) {
  let cursor: string | undefined;
  const rows: AgentLogPage["rows"] = [];
  for (let n = 0; n < 100; n++) {
    const page = await handle.read(cursor,limit);
    expect(page.rows.length).toBeLessThanOrEqual(limit);
    rows.push(...page.rows);
    if (!page.nextCursor) return rows;
    expect(page.nextCursor).not.toBe(cursor);
    cursor = page.nextCursor;
  }
  throw Error("pagination did not progress");
}
