/**
 * Structured logger (spec §19, §22.14, §22.16).
 *
 * Every error surfaces as a toast *and* is logged; no swallowed exceptions.
 * Secrets are redacted at write time, so a key cannot reach the log even if a
 * caller passes one by mistake (spec §22.16).
 *
 * Two sinks are supported. Phase 1 wrote one file: `<userData>/logs/main.log` as
 * JSONL. `agent-log.jsonl` per session is **Phase 3 scope** (spec §18, rule 13):
 * it is attached per session via `addSink` and removed when that session's Harness
 * closes. The panel that reads it is not part of Phase 3.
 */

import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  readonly level: LogLevel;
  /** Dotted source, e.g. `provider.discovery`. Stable enough to grep. */
  readonly scope: string;
  readonly message: string;
  /** Structured context. Redacted before it is written. */
  readonly context?: Record<string, unknown>;
  /** Stack or diagnostic text. Redacted before it is written. */
  readonly detail?: string;
}

// --- redaction -------------------------------------------------------------

/**
 * Field names whose value is always a secret, at any depth.
 *
 * NOTE: `key` is deliberately included and must stay. If an analysis payload names
 * a field `key` (a JSON object key, a box key), its VALUE is redacted while the
 * property name survives. Do not weaken this list to suit a payload; rename the
 * field instead (e.g. `boxId`, `unitId`, `sectionId`, `observationId`).
 */
const SECRET_KEYS = new Set([
  "apikey",
  "api_key",
  "authorization",
  "key",
  "password",
  "secret",
  "token",
  "bearer",
]);

/**
 * Value shapes that are secrets regardless of the field name.
 *
 * Deliberately narrow: over-redacting makes logs useless for debugging a
 * provider failure, which is exactly when they matter.
 */
const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g, // OpenAI-style
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g, // Anthropic
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, // Authorization headers
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
];

const REDACTED = "[REDACTED]";

export function redactString(value: string): string {
  let out = value;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  return out;
}

/**
 * Deep-redact a value for logging.
 *
 * Cycle-safe: a provider object that references itself must not hang the logger.
 */
export function redact(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;

  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, seen));
  }

  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEYS.has(key.toLowerCase())) {
      out[key] = REDACTED;
      continue;
    }
    out[key] = redact(item, seen);
  }
  return out;
}

// --- sink ------------------------------------------------------------------

export interface LogSink {
  write(line: string): void | Promise<void>;
}

const sinks: LogSink[] = [];

/** Add a sink. Returns a function that removes it. */
export function addSink(sink: LogSink): () => void {
  sinks.push(sink);
  return () => {
    const index = sinks.indexOf(sink);
    if (index >= 0) sinks.splice(index, 1);
  };
}

/**
 * Attach a JSONL file sink, creating the directory if needed.
 *
 * Failures to write are reported to the console and then dropped: a broken log
 * must never take down the app it is supposed to observe.
 */
export async function attachFileSink(filePath: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  addSink({
    async write(line) {
      try {
        await appendFile(filePath, `${line}\n`, "utf8");
      } catch (error) {
        console.error("[logger] failed to write log line:", error);
      }
    },
  });
}

// --- emission --------------------------------------------------------------

function emit(entry: LogEntry): void {
  const record = {
    ts: new Date().toISOString(),
    level: entry.level,
    scope: entry.scope,
    message: redactString(entry.message),
    ...(entry.context ? { context: redact(entry.context) } : {}),
    ...(entry.detail ? { detail: redactString(entry.detail) } : {}),
  };

  const line = JSON.stringify(record);

  // Console: warnings and errors only, so the desktop console stays readable.
  if (entry.level === "error") console.error(line);
  else if (entry.level === "warn") console.warn(line);

  for (const sink of sinks) {
    try {
      void sink.write(line);
    } catch (error) {
      console.error("[logger] sink threw:", error);
    }
  }
}

export interface Logger {
  debug(scope: string, message: string, context?: Record<string, unknown>): void;
  info(scope: string, message: string, context?: Record<string, unknown>): void;
  warn(scope: string, message: string, context?: Record<string, unknown>): void;
  error(
    scope: string,
    message: string,
    error?: unknown,
    context?: Record<string, unknown>,
  ): void;
}

export const log: Logger = {
  debug(scope, message, context) {
    emit({ level: "debug", scope, message, ...(context ? { context } : {}) });
  },
  info(scope, message, context) {
    emit({ level: "info", scope, message, ...(context ? { context } : {}) });
  },
  warn(scope, message, context) {
    emit({ level: "warn", scope, message, ...(context ? { context } : {}) });
  },
  error(scope, message, cause, context) {
    const detail =
      cause instanceof Error
        ? (cause.stack ?? `${cause.name}: ${cause.message}`)
        : cause === undefined
          ? undefined
          : String(cause);
    emit({
      level: "error",
      scope,
      message,
      ...(context ? { context } : {}),
      ...(detail ? { detail } : {}),
    });
  },
};
