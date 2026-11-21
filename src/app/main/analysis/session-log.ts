/**
 * Per-session agent log (owner decision §20; contract §7; spec §18, rules 13, 16).
 *
 * The Gate 3a review found two defects in the first version, both fixed here:
 *
 * 1. **It was not session-scoped.** It attached a global sink, and `logger.ts`
 *    broadcasts every record to every sink — so one session's log would have
 *    recorded another session's events and unrelated app events. The sink now
 *    **filters by `sessionId`** and drops anything that is not this session's.
 *
 * 2. **It relied on the credential redactor to remove prompt/image/raw-output
 *    fields, which it does not do.** The redactor removes secrets; it does not know
 *    what a prompt is. Records are now **projected onto an approved field
 *    allowlist** before they are written. Unknown fields are dropped, so a caller
 *    that passes `promptText` or `imageBase64` mistakes gets nothing written —
 *    without weakening the existing redactor by adding keys to it.
 *
 * Redaction still happens too (the sink is an ordinary logger sink), so a secret
 * that reaches an approved field is still scrubbed. Two independent barriers:
 * projection, then redaction.
 */

import { appendFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { addSink, log } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { sessionDir } from "../paths.js";

/**
 * The approved context fields (§20.2). Identity, timings, sizes, counts, model id,
 * thinking level, prompt hash/source, token usage, cost.
 *
 * Anything not listed here is **not written**. Additions require an owner decision,
 * because this list is the log's privacy boundary.
 */
export const APPROVED_LOG_FIELDS = [
  // identity
  "sessionId",
  "subjectId",
  "runId",
  "pageKey",
  "slot",
  "pageNumber",
  "taskId",
  "operation",
  // model / request settings
  "model",
  "providerId",
  "thinking",
  "maxOutputTokens",
  "temperature",
  "promptHash",
  "promptSource",
  // timings and sizes
  "ms",
  "latencyMs",
  "attempt",
  "attempts",
  "backoffMs",
  "deltasSinceBase",
  "checkpoint",
  "pagesDone",
  "pagesTotal",
  "imageCount",
  "imageBytes",
  "status",
  "code",
  "kind",
  "markCount",
  "anchorCount",
  "usage",
] as const;

const APPROVED = new Set<string>(APPROVED_LOG_FIELDS);

/**
 * Fields that are explicitly forbidden even though a caller might think they are
 * useful. Kept as a named list so the intent is reviewable and testable.
 */
export const FORBIDDEN_LOG_FIELDS = [
  "prompt",
  "promptText",
  "systemPrompt",
  "image",
  "imageBase64",
  "imageBytesData",
  "rawResponse",
  "modelOutput",
  "response",
  "reasoning",
  "reasoningText",
  "thinkingText",
  "apiKey",
  "authorization",
  "password",
  "secret",
  "token",
] as const;

/** Nested usage fields that may be kept. `cost` is null unless reported. */
const APPROVED_USAGE = new Set([
  "inputTokens",
  "outputTokens",
  "reasoningTokens",
  "cost",
]);

/** Project a context object onto the approved allowlist. Pure, for testing. */
export function projectLogContext(
  context: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!context) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (!APPROVED.has(key)) continue; // unknown/forbidden: dropped silently
    if (key === "usage" && value && typeof value === "object" && !Array.isArray(value)) {
      const usage: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (APPROVED_USAGE.has(k)) usage[k] = v;
      }
      out[key] = usage;
      continue;
    }
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The approved event vocabulary (§20.3). */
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
  /** Detach the sink. Call when the session's Harness closes. */
  close(): void;
  /** Resolves once every write queued so far has been handed to the file. */
  flush(): Promise<void>;
}

/**
 * Attach a session-scoped, projected JSONL sink for one session.
 *
 * Writes are serialised through a single promise chain so `flush()` (and `close()`)
 * can guarantee ordering. A write failure is reported to the console and dropped: a
 * broken log must never take down the app.
 */
export async function openSessionLog(
  paths: AppPaths,
  subjectId: string,
  sessionId: string,
): Promise<SessionLog> {
  const path = agentLogPath(paths, subjectId, sessionId);
  await mkdir(dirname(path), { recursive: true });

  let pending: Promise<void> = Promise.resolve();

  const detach = addSink({
    write(line: string) {
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return; // never forward a line we cannot reason about
      }

      // --- session scoping -------------------------------------------------
      const context = record["context"] as Record<string, unknown> | undefined;
      const recordSession = context?.["sessionId"];
      // A record with no sessionId is an app-level event, not this session's.
      if (recordSession !== sessionId) return;

      // --- field projection ------------------------------------------------
      const projected = projectLogContext(context);
      const projectedRecord: Record<string, unknown> = {
        ts: record["ts"],
        level: record["level"],
        scope: record["scope"],
        message: record["message"],
        ...(projected ? { context: projected } : {}),
        // `detail` may carry a stack trace; it is redacted by the logger and kept
        // because a fault line without a cause is useless.
        ...(typeof record["detail"] === "string" ? { detail: record["detail"] } : {}),
      };

      const lineOut = `${JSON.stringify(projectedRecord)}\n`;
      pending = pending
        .then(() => appendFile(path, lineOut, "utf8"))
        .catch((error: unknown) => {
          console.error("[agent-log] failed to write line:", error);
        });
    },
  });

  // Note the attachment itself; it carries this session's id so it is kept.
  log.info("analysis.log.attached", "session agent log attached", { sessionId, subjectId });

  return {
    path,
    close() {
      detach();
    },
    async flush() {
      await pending;
    },
  };
}
