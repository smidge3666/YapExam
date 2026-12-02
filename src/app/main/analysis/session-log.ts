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

/** Field groups, so each approved key is validated by SHAPE, not just by name. */
const STRING_FIELDS = new Set([
  "sessionId",
  "subjectId",
  "runId",
  "pageKey",
  "slot",
  "taskId",
  "operation",
  "model",
  "providerId",
  "promptHash",
  "promptSource",
  "status",
  "code",
  "kind",
  "checkpoint",
]);
const NUMBER_FIELDS = new Set([
  "pageNumber",
  "ms",
  "latencyMs",
  "attempt",
  "attempts",
  "backoffMs",
  "deltasSinceBase",
  "pagesDone",
  "pagesTotal",
  "imageCount",
  "imageBytes",
  "markCount",
  "anchorCount",
  "temperature",
  "maxOutputTokens",
]);

/** Longest string kept. A "safe summary" is short by definition. */
const MAX_STRING_LEN = 256;

/** A value that is a primitive string, truncated to a safe summary. */
function safeString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  // Control characters would let a caller smuggle structured content into a
  // single-line JSONL file; drop them rather than escape them.
  const cleaned = trimmed.replace(/[\u0000-\u001f\u007f]/g, " ");
  return cleaned.length > MAX_STRING_LEN ? `${cleaned.slice(0, MAX_STRING_LEN)}\u2026` : cleaned;
}

/** A finite number, or undefined. Rejects NaN/Infinity so the JSON stays valid. */
function safeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Project a context object onto the approved allowlist.
 *
 * Round 2's finding: matching a key name is not enough — the previous version
 * copied ANY value stored under an approved key, so a `checkpoint` object could
 * carry forbidden text onto disk. Each field is now validated by **shape**:
 *
 * - string fields take a trimmed, length-capped, control-character-free string;
 * - number fields take a finite number only;
 * - `thinking` takes a preset level string or a custom json string, nothing else;
 * - `usage` is rebuilt from approved numeric leaves only.
 *
 * Values that fail shape validation are dropped, never coerced. Applied to nested
 * objects structurally (there are no approved nested objects other than `usage`
 * and `thinking`), so a nested marker cannot survive.
 */
export function projectLogContext(
  context: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!context) return undefined;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(context)) {
    if (!APPROVED.has(key)) continue; // unknown/forbidden: dropped

    if (NUMBER_FIELDS.has(key)) {
      const n = safeNumber(value);
      if (n !== undefined) out[key] = n;
      continue;
    }

    if (key === "usage") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const usage: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (!APPROVED_USAGE.has(k)) continue;
        if (k === "cost") {
          // null unless the endpoint reports pricing; a number if it does.
          usage[k] = v === null ? null : safeNumber(v);
        } else {
          const n = safeNumber(v);
          if (n !== undefined) usage[k] = n;
        }
      }
      if (Object.keys(usage).length > 0) out[key] = usage;
      continue;
    }

    if (key === "thinking") {
      // Only the two documented thinking shapes; never a free-form object.
      if (typeof value === "string") {
        const t = safeString(value);
        if (t !== undefined) out[key] = t;
        continue;
      }
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const entry = value as Record<string, unknown>;
        if (entry["kind"] === "preset" && typeof entry["level"] === "string") {
          const level = safeString(entry["level"]);
          if (level !== undefined) out[key] = { kind: "preset", level };
        } else if (entry["kind"] === "custom" && typeof entry["json"] === "string") {
          const json = safeString(entry["json"]);
          if (json !== undefined) out[key] = { kind: "custom", json };
        }
      }
      continue;
    }

    if (STRING_FIELDS.has(key)) {
      const t = safeString(value);
      if (t !== undefined) out[key] = t;
      continue;
    }

    // Approved key with no shape rule: drop rather than copy blindly.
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
  /**
   * Detach the sink and drain every write queued so far.
   *
   * Draining on close matters before a delete: without it a delete could run while
   * an append is still pending. Resolves only when the queue is empty.
   */
  close(): Promise<void>;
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
  onVoiceWriteFailure?: () => void,
): Promise<SessionLog> {
  const path = agentLogPath(paths, subjectId, sessionId);
  await mkdir(dirname(path), { recursive: true });
  // Create the file as part of attaching the log.
  //
  // "The log is attached" is only observable through the file, and a file created lazily by
  // the first queued write makes that observation depend on scheduling: a session opened and
  // closed before any record was projected left no file at all, so a caller could not tell an
  // attached-but-idle log from a missing one (found as an intermittent failure in the
  // lifecycle suite, and a real ambiguity for anyone diagnosing a session).
  await appendFile(path, "", "utf8");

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
      // The filesystem and the Harness key sessions by (subjectId, sessionId).
      // Matching sessionId alone let two subjects that happened to share a
      // session id cross-record (round 2 finding), so both must match.
      const context = record["context"] as Record<string, unknown> | undefined;
      if (context?.["sessionId"] !== sessionId) return;
      if (context?.["subjectId"] !== subjectId) return;

      // --- field projection ------------------------------------------------
      // `message` and `detail` are caller-supplied too, so they are reduced to
      // bounded safe summaries rather than copied. A multi-kilobyte `detail` is
      // exactly where a raw model output would end up if a caller passed one.
      const voice = typeof record.scope === "string" && record.scope.startsWith("voice.");
      const voiceFields = ["sessionId", "subjectId", "runId", "taskId", "operation", "status", "kind", "code", "ms",
        "attempt", "model", "providerId", "thinking", "promptHash", "promptSource", "usage"] as const;
      const projected = projectLogContext(voice ? Object.fromEntries(voiceFields.map(name => [name, context[name]])) : context);
      const projectedRecord: Record<string, unknown> = {
        ts: safeString(record["ts"]),
        level: safeString(record["level"]),
        scope: safeString(record["scope"]),
        message: safeString(record["message"]) ?? "",
        ...(projected ? { context: projected } : {}),
        ...(!voice && safeString(record["detail"]) !== undefined
          ? { detail: safeString(record["detail"]) }
          : {}),
        // The filesystem/Harness key, written explicitly so every line is
        // unambiguously attributable even if a caller omits it from context.
        sid: sessionId,
        sub: subjectId,
      };

      const lineOut = `${JSON.stringify(projectedRecord)}\n`;
      pending = pending
        .then(() => appendFile(voice ? join(dirname(path), "session-log.jsonl") : path, lineOut, { encoding: "utf8", mode: 0o600 }))
        .catch(() => {
          if (voice) {
            log.warn("logging.failure", "Could not write session voice log");
            onVoiceWriteFailure?.();
          } else console.error("[agent-log] failed to write line");
        });
    },
  });

  // Note the attachment itself; it carries this session's id so it is kept.
  log.info("analysis.log.attached", "session agent log attached", { sessionId, subjectId });

  return {
    path,
    close() {
      detach();
      return pending;
    },
    async flush() {
      await pending;
    },
  };
}
