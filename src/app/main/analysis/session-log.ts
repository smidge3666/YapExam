/** Per-session log privacy boundary. Project on write AND on read, never forward raw JSONL. */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, open, rename, rm, realpath, type FileHandle } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { addSink, log, redactString } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { assertId, sessionDir } from "../paths.js";
import { THINKING_LEVELS } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import type { AgentLogCode, AgentLogMetadata, AgentLogPage, AgentLogRequest, AgentLogRow, AgentLogScope, AgentLogStatus, AgentWorker, AnalysisErrorCode } from "@shared/analysis.js";

const events = {
  "analysis.task.admit": ["vision", "admitted"],
  "analysis.task.start": ["vision", "running"],
  "analysis.task.checkpoint": ["vision", "running"],
  "analysis.task.commit": ["vision", "committed"],
  "analysis.task.retry": ["vision", "retrying"],
  "analysis.task.joined": ["vision", "reopened"],
  "analysis.task.join_failed": ["vision", "failed"],
  "analysis.task.faulted_on_resume": ["vision", "failed"],
  "analysis.page.zero_anchor": ["vision", "warning"],
  "analysis.page.low_confidence": ["vision", "warning"],
  "analysis.model.slow": ["vision", "warning"],
  "analysis.scan.settled": ["vision", "committed"],
  "analysis.structure.dispatch": ["formatter", "running"],
  "analysis.structure.response": ["formatter", "responded"],
  "analysis.structure.settle": ["formatter", "committed"],
  "analysis.run.start": ["vision", "running"],
  "analysis.run.finished": ["vision", "committed"],
  "analysis.run.failed": ["vision", "failed"],
  "analysis.run.stop": ["vision", "stopped"],
  "analysis.run.resume": ["vision", "reopened"],
  "analysis.harness.fault": ["vision", "failed"],
  "analysis.harness.already_open": ["vision", "reopened"],
  "analysis.harness.close_failed": ["vision", "failed"],
  "analysis.log.attached": ["vision", "reopened"], // Legacy scope; intentionally excluded from projection below.
  "voice.format.admit": ["formatter", "admitted"],
  "voice.format.start": ["formatter", "running"],
  "voice.format.response": ["formatter", "responded"],
  "voice.format.settle": ["formatter", "committed"],
  "voice.format.failure": ["formatter", "failed"],
  "grading.admit": ["grader", "admitted"],
  "grading.dispatch": ["grader", "running"],
  "grading.start": ["grader", "running"],
  "grading.response": ["grader", "responded"],
  "grading.settle": ["grader", "committed"],
  "grading.failure": ["grader", "failed"],
} as const satisfies Record<AgentLogScope, readonly [AgentWorker, AgentLogStatus]>;
export const AGENT_EVENTS = Object.keys(events) as (keyof typeof events)[];
export type AgentEvent = keyof typeof events;
const statuses = new Set<AgentLogStatus>(["admitted","running","responded","committed","failed","uncertain","aborted","retrying","stopped","reopened","warning"]);
const analysisCodes = ["unauthorized","plan_allowance","plan_entitlement","plan_unsupported","plan_interrupted","rate_limited","server_error","timeout","network","malformed_output","empty_model_result",
  "null_mark_value","image_too_large","page_failed","missing_provider","missing_model","missing_pdf","invalid_schema","missing_role_prompt","harness_fault"] as const satisfies readonly AnalysisErrorCode[];
const codes: ReadonlySet<string> = new Set<AgentLogCode>([...Object.values(E), ...analysisCodes]);
const counts = ["attempt","pagesDone","pagesTotal","imageCount","imageBytes","markCount","anchorCount","hitCount","missCount","inputBytes"] as const;
const durations = ["rasterMs","firstDispatchMs","backoffMs","scanToFormatterMs","verifyMs","commitMs"] as const;
const usageCounts = ["inputTokens","outputTokens","reasoningTokens"] as const;
export const APPROVED_LOG_FIELDS = ["model","thinking","pageKey","ms",...durations,...counts,"code","usage","confidence"] as const;
export const FORBIDDEN_LOG_FIELDS = ["message","detail","prompt","promptText","systemPrompt","image","imageBase64",
  "imageBytesData","rawResponse","modelOutput","response","reasoning","reasoningText","thinkingText","apiKey","authorization","password","secret","token","path","answer","transcript"] as const;
const object = (v: unknown): Record<string, unknown> | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const integer = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const nonnegative = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const thinking = (v: unknown): AgentLogMetadata["thinking"] => {
  const o = object(v);
  if (v === "custom" || o?.kind === "custom") return "custom";
  const p = o?.kind === "preset" ? o.level : v;
  return THINKING_LEVELS.find(level => level === p);
};
/** A model identifier, not a URL, absolute path, arbitrary text or a redacted credential. */
export function safeModelLabel(v: unknown): string | undefined {
  return typeof v === "string" && /^[a-z0-9][a-z0-9_.:+-]{0,62}(?:\/[a-z0-9][a-z0-9_.:+-]{0,62})?$/i.test(v) &&
    !v.includes("..") && !v.includes(":") && redactString(v) === v ? v : undefined;
}
export function projectLogContext(value: unknown, worker?: AgentWorker): AgentLogMetadata {
  const c = object(value) ?? {};
  const out: AgentLogMetadata = {};
  const model = safeModelLabel(c.model);
  if (model !== undefined) out.model = model;
  const level = thinking(c.thinking);
  if (level !== undefined) out.thinking = level;
  if (typeof c.pageKey === "string" && /^[qs]:\d{2,7}$/.test(c.pageKey)) out.pageKey = c.pageKey;
  const ms = c.ms ?? c.latencyMs;
  if (nonnegative(ms)) out.ms = ms;
  for (const k of durations) if (nonnegative(c[k])) out[k] = c[k];
  for (const k of counts) if (integer(c[k])) out[k] = c[k];
  if (typeof c.code === "string" && codes.has(c.code)) out.code = c.code as AgentLogCode;
  const u = object(c.usage);
  if (u) {
    const usage: NonNullable<AgentLogMetadata["usage"]> = {};
    for (const k of usageCounts) if (integer(u[k])) usage[k] = u[k];
    if (u.cost === null || nonnegative(u.cost)) usage.cost = u.cost;
    if (Object.keys(usage).length) out.usage = usage;
  }
  const confidence = object(c.confidence);
  if (worker === "grader" && confidence?.source === "grader_estimate" && nonnegative(confidence.value) && confidence.value <= 1)
    out.confidence = { source: "grader_estimate", value: confidence.value };
  return out;
}
function timestamp(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return false;
  const n = Date.parse(v);
  return Number.isFinite(n) && new Date(n).toISOString() === v;
}
type DiskRow = AgentLogRow & { sid: string; sub: string };
/** Same projection for logger records, persisted new rows, and historical rows. */
function projectRow(value: unknown, subjectId: string, sessionId: string, disk: boolean): DiskRow | undefined {
  const r = object(value), c = object(r?.context);
  if (!r || !c || !timestamp(r.ts) || typeof r.scope !== "string" || (!Object.hasOwn(events,r.scope) || r.scope === "analysis.log.attached")) return;
  if (disk ? r.sid !== sessionId || r.sub !== subjectId ||
    c.sessionId !== undefined && c.sessionId !== sessionId || c.subjectId !== undefined && c.subjectId !== subjectId
    : c.sessionId !== sessionId || c.subjectId !== subjectId) return;
  const scope = r.scope as AgentEvent;
  const [worker, fallback] = events[scope];
  const context = projectLogContext(c, worker);
  let status: AgentLogStatus = fallback;
  const declared = disk ? r.status ?? c.status : c.status;
  if (typeof declared === "string" && statuses.has(declared as AgentLogStatus)) status = declared as AgentLogStatus;
  else if (declared === "completed" || declared === "complete") status = "committed";
  else if (declared === "complete_with_failures") status = "failed";
  if (context.code && status === "committed") status = "failed";
  return { sid: sessionId, sub: subjectId, ts: r.ts, scope, worker, status, context };
}
export function agentLogPath(paths: AppPaths, subjectId: string, sessionId: string): string {
  return join(sessionDir(paths, subjectId, sessionId), "agent-log.jsonl");
}

const MAX_LIMIT = 100, DEFAULT_LIMIT = 50, MAX_SCAN = 256 * 1024, MAX_LINE = 16 * 1024;
const invalid = () => appError(E.INVALID, "Invalid agent log request.");
export function validateAgentLogRequest(value: unknown): AgentLogRequest {
  const r = object(value);
  if (!r || Object.keys(r).some(k => !["subjectId","sessionId","cursor","limit","recent"].includes(k)) ||
    typeof r.subjectId !== "string" || typeof r.sessionId !== "string" ||
    r.recent !== undefined && (r.recent !== true || r.cursor !== undefined) ||
    r.cursor !== undefined && (typeof r.cursor !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(r.cursor)) ||
    r.limit !== undefined && (!integer(r.limit) || r.limit < 1 || r.limit > MAX_LIMIT)) throw invalid();
  try { assertId(r.subjectId); assertId(r.sessionId); } catch { throw invalid(); }
  return { subjectId: r.subjectId, sessionId: r.sessionId, ...(r.cursor === undefined ? {} : { cursor: r.cursor as string }),
    ...(r.limit === undefined ? {} : { limit: r.limit as number }), ...(r.recent === true ? { recent: true as const } : {}) };
}
type Position = { offset: number; discarding: boolean };
function cursorCodec() {
  const secret = randomBytes(32);
  const encode = (p: Position) => {
    const payload = Buffer.from(JSON.stringify([p.offset,p.discarding])).toString("base64url");
    return Buffer.from(payload + "." + createHmac("sha256",secret).update(payload).digest("base64url")).toString("base64url");
  };
  const decode = (cursor?: string): Position => {
    if (cursor === undefined) return { offset: 0, discarding: false };
    try {
      const [payload, tag, extra] = Buffer.from(cursor,"base64url").toString("ascii").split(".");
      if (!payload || !tag || extra !== undefined) throw invalid();
      const actual = Buffer.from(tag,"base64url"), expected = createHmac("sha256",secret).update(payload).digest();
      if (actual.length !== expected.length || !timingSafeEqual(actual,expected)) throw invalid();
      const p: unknown = JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
      if (!Array.isArray(p) || p.length !== 2 || !integer(p[0]) || typeof p[1] !== "boolean") throw invalid();
      return { offset: p[0], discarding: p[1] };
    } catch { throw invalid(); }
  };
  return { encode, decode };
}

async function regularFileSize(file: FileHandle): Promise<number> {
  const stat = await file.stat();
  if (!stat.isFile()) throw invalid();
  return stat.size;
}

/** Read at most MAX_SCAN bytes plus a bounded line buffer; no whole-file load. */
async function readPage(path: string, subjectId: string, sessionId: string, codec: ReturnType<typeof cursorCodec>,
  cursor: string | undefined, limit: number, snapshot?: {file: FileHandle; size: number}): Promise<AgentLogPage> {
  const position = codec.decode(cursor);
  const file = snapshot?.file ?? await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const size = snapshot?.size ?? await regularFileSize(file);
    if (position.offset > size) throw invalid();
    const end = Math.min(size, position.offset + MAX_SCAN);
    let offset = position.offset, lineStart = offset, discarding = position.discarding;
    let line = Buffer.alloc(0);
    const rows: AgentLogRow[] = [];
    const buf = Buffer.alloc(16 * 1024);
    while (offset < end) {
      const { bytesRead } = await file.read(buf,0,Math.min(buf.length,end-offset),offset);
      if (!bytesRead) break;
      let start = 0;
      while (start < bytesRead) {
        const lf = buf.indexOf(10,start);
        const newline = lf >= 0 && lf < bytesRead;
        const stop = newline ? lf : bytesRead;
        if (!discarding) {
          if (line.length + stop - start > MAX_LINE) { discarding = true; line = Buffer.alloc(0); }
          else line = Buffer.concat([line,buf.subarray(start,stop)]);
        }
        if (!newline) break;
        if (!discarding && line.length) {
          try {
            const parsed = projectRow(JSON.parse(line.toString("utf8")),subjectId,sessionId,true);
            if (parsed) { const { sid: _sid, sub: _sub, ...row } = parsed; rows.push(row); }
          } catch { /* malformed legacy rows are not returned */ }
        }
        line = Buffer.alloc(0); discarding = false;
        lineStart = offset + stop + 1;
        start = stop + 1;
        if (rows.length === limit) return { rows, nextCursor: lineStart < size ? codec.encode({ offset: lineStart, discarding: false }) : null };
      }
      offset += bytesRead;
    }
    if (offset >= size) return { rows, nextCursor: null }; // never parse a torn final line
    return { rows, nextCursor: codec.encode(discarding ? { offset, discarding: true } : { offset: lineStart, discarding: false }) };
  } finally { if (!snapshot) await file.close(); }
}

/** Recent activity reads at most the final MAX_SCAN bytes (and one preceding
 * byte to establish a record boundary). Discard torn, oversized and malformed
 * records and use the same privacy projection as detailed reads/export. */
async function readRecent(path: string, subjectId: string, sessionId: string, limit: number): Promise<AgentLogPage> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const size = await regularFileSize(file);
    const start = Math.max(0, size - MAX_SCAN);
    const offset = Math.max(0, start - 1);
    const bytes = Buffer.alloc(size - offset);
    let filled = 0;
    while (filled < bytes.length) {
      const { bytesRead } = await file.read(bytes, filled, bytes.length - filled, offset + filled);
      if (!bytesRead) break;
      filled += bytesRead;
    }
    const data = bytes.subarray(0, filled);
    const rows: AgentLogRow[] = [];
    // The final LF is the end of the newest complete record. Never parse a
    // final record without LF, even when its JSON happens to be valid.
    let end = data.lastIndexOf(10);
    while (end >= 0 && rows.length < limit) {
      const before = end > 0 ? data.lastIndexOf(10, end - 1) : -1;
      const length = end - before - 1;
      if (length > 0 && length <= MAX_LINE && (before >= 0 || offset === 0)) {
        try {
          const parsed = projectRow(JSON.parse(data.toString("utf8", before + 1, end)), subjectId, sessionId, true);
          if (parsed) { const { sid: _sid, sub: _sub, ...row } = parsed; rows.push(row); }
        } catch { /* malformed legacy rows are not returned */ }
      }
      end = before;
    }
    return { rows, nextCursor: null };
  } finally { await file.close(); }
}

export interface SessionLog {
  readonly path: string;
  read(cursor?: string, limit?: number, recent?: true): Promise<AgentLogPage>;
  writeSnapshot(write: (chunk: string) => Promise<void>, ensureCurrent: () => void): Promise<void>;
  exportTo(destination: string, ensureCurrent: () => void): Promise<void>;
  close(): Promise<void>;
  flush(): Promise<void>;
}
/** A separate, fixed voice diagnostic stream remains for Phase 4 recovery. It is never read by agentLog:read. */
function voiceRow(r: Record<string, unknown>, c: Record<string, unknown>, subjectId: string, sessionId: string) {
  if (typeof r.scope !== "string" || !/^voice\.(?:format\.(?:admit|start|response|settle|failure)|failure|capture\.(?:start|stop|settle))$/.test(r.scope) || !timestamp(r.ts)) return;
  const operation = typeof c.operation === "string" && ["capture","format","close","answer:review","answer:normalize","answer:send","answer:get","answer:listAnswered","voice:start","voice:chunk","voice:stop"].includes(c.operation) ? c.operation : undefined;
  return { ts: r.ts, scope: r.scope, sid: sessionId, sub: subjectId, context: { ...projectLogContext(c,"formatter"), ...(operation ? {operation} : {}) } };
}
export async function openSessionLog(paths: AppPaths, subjectId: string, sessionId: string, onWriteFailure?: () => void): Promise<SessionLog> {
  const path = agentLogPath(paths,subjectId,sessionId);
  await mkdir(dirname(path),{recursive:true});
  // Preserve append-only history. Invalidate an unterminated final record before appending,
  // so even a complete-looking JSON object without its newline cannot become a valid row.
  const file = await open(path, constants.O_CREAT | constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK,0o600);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw invalid();
    const {size} = stat;
    if (size) { const last = Buffer.alloc(1); await file.read(last,0,1,size-1); if (last[0] !== 10) await file.write("!\n"); }
  } finally { await file.close(); }
  let pending: Promise<void> = Promise.resolve(), closed = false;
  const reads = new Set<Promise<AgentLogPage>>();
  const codec = cursorCodec();
  const enqueue = (target: string,row: object) => {
    pending = pending.then(async () => {
      const f = await open(target,constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK,0o600);
      try { if (!(await f.stat()).isFile()) throw invalid(); await f.writeFile(JSON.stringify(row)+"\n","utf8"); } finally { await f.close(); }
    }).catch(() => { log.warn("logging.failure", "Could not write session log"); onWriteFailure?.(); });
  };
  const detach = addSink({ write(line) {
    let r: Record<string, unknown> | undefined;
    try { r = object(JSON.parse(line)); } catch { return; }
    const c = object(r?.context);
    if (!r || !c || c.sessionId !== sessionId || c.subjectId !== subjectId) return;
    const row = projectRow(r,subjectId,sessionId,false);
    if (row) enqueue(path,row);
    const voice = voiceRow(r,c,subjectId,sessionId);
    if (voice) enqueue(join(dirname(path),"session-log.jsonl"),voice);
  }});
  async function writeSnapshot(write: (chunk: string) => Promise<void>, ensureCurrent: () => void) {
    await pending;
    ensureCurrent();
    if (closed) throw invalid();
    const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const snapshot = { file: input, size: await regularFileSize(input) };
      await write("[");
      let cursor: string | undefined, separator = "";
      do {
        ensureCurrent();
        const page = await readPage(path,subjectId,sessionId,codec,cursor,MAX_LIMIT,snapshot);
        if (page.rows.length) {
          ensureCurrent();
          await write(separator + page.rows.map(row => JSON.stringify(row)).join(",\n"));
          separator = ",\n";
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      ensureCurrent();
      await write("]\n");
      ensureCurrent();
    } finally { await input.close(); }
  }
  return {
    path,
    writeSnapshot,
    read(cursor,limit = DEFAULT_LIMIT,recent) {
      if (closed || !integer(limit) || limit < 1 || limit > MAX_LIMIT || recent && cursor !== undefined) return Promise.reject(invalid());
      const work = pending.then(() => recent ? readRecent(path,subjectId,sessionId,limit) : readPage(path,subjectId,sessionId,codec,cursor,limit));
      reads.add(work);
      return work.finally(() => reads.delete(work));
    },
    async exportTo(destination, ensureCurrent) {
      await pending;
      ensureCurrent();
      if (closed || !isAbsolute(destination) || extname(destination).toLowerCase() !== ".json") throw invalid();
      const dir = await realpath(dirname(destination));
      const rel = relative(await realpath(paths.userData), dir);
      if (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel)) throw invalid();
      const target = join(dir, basename(destination));
      const temp = join(dir, ".agent-log-" + randomBytes(16).toString("hex") + ".tmp");
      const out = await open(temp, "wx", 0o600);
      try {
        try { await writeSnapshot(chunk => out.writeFile(chunk), ensureCurrent); }
        finally { await out.close(); }
        ensureCurrent();
        await rename(temp, target);
      } catch (error) {
        await rm(temp, {force:true});
        throw error;
      }
    },
    async close() { closed = true; detach(); await pending; await Promise.allSettled([...reads]); },
    flush: () => pending,
  };
}
