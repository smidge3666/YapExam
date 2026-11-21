/**
 * Per-session agent log (owner decision, decisions.md §20; contract §7; spec §18,
 * rules 13 and 16).
 *
 * One append-only JSONL file per session:
 *
 *   <userData>/subjects/<subjectId>/sessions/<sessionId>/agent-log.jsonl
 *
 * The path is derived through `paths.ts` — the only module permitted to join
 * `userData` paths — so the existing `assertId` traversal guard covers it.
 *
 * **Redaction is the existing logger's, unchanged.** No key is added to or
 * removed from `SECRET_KEYS`. The log is never written into a Task checkpoint
 * (contract §7): durable intent lives here, append-only, so a SIGKILL loses at
 * most the in-flight line and never a committed record.
 *
 * **Never written to this file, under any circumstance:** prompt text, page image
 * bytes, the model's raw response, reasoning/thinking text, or credentials. Only
 * identity, timings, sizes, counts, model id, thinking level, prompt hash/source,
 * token usage and `cost` (null unless the endpoint reports pricing).
 */

import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { addSink, log } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { sessionDir } from "../paths.js";

/** The approved event vocabulary (decisions §20.3). */
export const AGENT_EVENTS = [
  "analysis.task.admit",
  "analysis.task.start",
  "analysis.task.checkpoint",
  "analysis.task.commit",
  "analysis.task.retry",
  "analysis.page.zero_anchor",
  "analysis.run.stop",
  "analysis.run.resume",
  "analysis.harness.fault",
  "analysis.harness.already_open",
  "analysis.harness.close_failed",
] as const;

export type AgentEvent = (typeof AGENT_EVENTS)[number];

/** `<userData>/subjects/<subjectId>/sessions/<sessionId>/agent-log.jsonl` */
export function agentLogPath(paths: AppPaths, subjectId: string, sessionId: string): string {
  return join(sessionDir(paths, subjectId, sessionId), "agent-log.jsonl");
}

export interface SessionLog {
  readonly path: string;
  /** Detach the sink. Call this when the session's Harness closes. */
  close(): void;
}

/**
 * Attach a redacted JSONL sink for one session.
 *
 * Returns a handle whose `close()` removes the sink, so a closed session stops
 * writing. Writes go through `log.*`, which redacts via the existing redactor.
 *
 * A write failure is reported to the console and dropped: a broken log must never
 * take down the app it observes (same policy as `attachFileSink`).
 */
export async function openSessionLog(
  paths: AppPaths,
  subjectId: string,
  sessionId: string,
): Promise<SessionLog> {
  const path = agentLogPath(paths, subjectId, sessionId);
  await mkdir(dirname(path), { recursive: true });

  const detach = addSink({
    async write(line: string) {
      try {
        await appendFile(path, `${line}\n`, "utf8");
      } catch (error) {
        console.error("[agent-log] failed to write line:", error);
      }
    },
  });

  // Note the attachment itself, so a restart is visible in the file's own history.
  log.info("analysis.log.attached", "session agent log attached", { sessionId });

  return { path, close: detach };
}
