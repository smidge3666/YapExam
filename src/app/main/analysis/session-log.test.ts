import { readFile, appendFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { appPaths } from "../paths.js";
import { log } from "../logger.js";
import {
  agentLogPath,
  APPROVED_LOG_FIELDS,
  FORBIDDEN_LOG_FIELDS,
  openSessionLog,
  projectLogContext,
  validateAgentLogRequest,
} from "./session-log.js";
import { SessionAnalysisService } from "./session-analysis.js";
import { recordAnalysisPageEvent, registerAnalysisIpc } from "./analysis-ipc.js";
import type { AgentLogPage } from "@shared/analysis.js";
import { sessionDir } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "0123456789abcdef0123456789abcdef";
const SESSION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async function readLines(path: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(path, "utf8");
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function freshPaths() {
  return appPaths(join(await trackTempDir("spm-log-"), "ud"));
}

describe("path — derived through paths.ts so assertId covers it (§20.1)", () => {
  it("is inside the session folder", () => {
    const paths = appPaths("/tmp/ud");
    expect(agentLogPath(paths, SUBJECT, SESSION_A)).toBe(
      join("/tmp/ud", "subjects", SUBJECT, "sessions", SESSION_A, "agent-log.jsonl"),
    );
  });

  it("rejects a traversal session id", () => {
    const paths = appPaths("/tmp/ud");
    expect(() => agentLogPath(paths, SUBJECT, "../../etc")).toThrow(/Invalid/);
  });
});

describe("projectLogContext — the allowlist is the privacy boundary (finding 2)", () => {
  it("keeps approved identity and timing fields", () => {
    const out = projectLogContext({
      sessionId: SESSION_A,
      pageKey: "q:07",
      ms: 45475,
      rasterMs: 11.5,
      firstDispatchMs: 20,
      backoffMs: 1000,
      scanToFormatterMs: 12,
      verifyMs: 1.2,
      commitMs: 0.5,
      imageBytes: 742113,
      inputBytes: 471,
      model: "asai/gpt-6.1-sol",
      promptHash: "a1b2",
    });
    expect(out).toEqual({
      pageKey: "q:07",
      ms: 45475,
      rasterMs: 11.5,
      firstDispatchMs: 20,
      backoffMs: 1000,
      scanToFormatterMs: 12,
      verifyMs: 1.2,
      commitMs: 0.5,
      imageBytes: 742113,
      inputBytes: 471,
      model: "asai/gpt-6.1-sol",
    });
    expect(projectLogContext({ rasterMs: -1, firstDispatchMs: NaN, commitMs: Infinity, inputBytes: 0.5,
      backoffMs: "raw string", verifyMs: {}, scanToFormatterMs: null })).toEqual({});
  });

  it("DROPS every forbidden field even when a caller passes it", () => {
    const context: Record<string, unknown> = { sessionId: SESSION_A, pageKey: "q:07" };
    for (const field of FORBIDDEN_LOG_FIELDS) context[field] = "sensitive-value";

    const out = projectLogContext(context) ?? {};
    for (const field of FORBIDDEN_LOG_FIELDS) {
      expect(out).not.toHaveProperty(field);
    }
    // The allowed identity survived, so the log still says which page it was.
    expect(out["pageKey"]).toBe("q:07");
  });

  it("keeps only approved nested usage fields", () => {
    const out = projectLogContext({
      sessionId: SESSION_A,
      usage: { inputTokens: 1, outputTokens: 2, reasoningTokens: 3, cost: null, rawBody: "x" },
    });
    expect(out?.["usage"]).toEqual({
      inputTokens: 1,
      outputTokens: 2,
      reasoningTokens: 3,
      cost: null,
    });
    expect(JSON.stringify(out)).not.toContain("rawBody");
  });

  it("returns an empty projection when nothing survives", () => {
    expect(projectLogContext({ promptText: "secret" })).toEqual({});
    expect(projectLogContext(undefined)).toEqual({});
  });

  it("the approved list and the forbidden list do not overlap", () => {
    const approved = new Set<string>(APPROVED_LOG_FIELDS);
    for (const field of FORBIDDEN_LOG_FIELDS) {
      expect(approved.has(field)).toBe(false);
    }
  });
});

describe("session scoping — two logs stay separate (finding 2)", () => {
  it("records only its own session's events when both logs are open", async () => {
    const paths = await freshPaths();
    const logA = await openSessionLog(paths, SUBJECT, SESSION_A);
    const logB = await openSessionLog(paths, SUBJECT, SESSION_B);

    log.info("analysis.task.start", "A page", { sessionId: SESSION_A, subjectId: SUBJECT, pageKey: "q:01" });
    log.info("analysis.task.start", "B page", { sessionId: SESSION_B, subjectId: SUBJECT, pageKey: "q:02" });

    await Promise.all([logA.flush(), logB.flush()]);

    const a = await readLines(logA.path);
    const b = await readLines(logB.path);

    const aPages = a.map((l) => (l["context"] as Record<string, unknown>)?.["pageKey"]);
    const bPages = b.map((l) => (l["context"] as Record<string, unknown>)?.["pageKey"]);

    expect(aPages).toContain("q:01");
    expect(aPages).not.toContain("q:02");
    expect(bPages).toContain("q:02");
    expect(bPages).not.toContain("q:01");

    await logA.close();
    await logB.close();
  });

  it("an app-level record with no sessionId reaches neither log", async () => {
    const paths = await freshPaths();
    const logA = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("app.startup", "no session here", { something: 1 });
    await logA.flush();
    const a = await readLines(logA.path);
    expect(a.some((l) => l["scope"] === "app.startup")).toBe(false);
    await logA.close();
  });

  it("forbidden fields never reach either log even when logged to both", async () => {
    const paths = await freshPaths();
    const logA = await openSessionLog(paths, SUBJECT, SESSION_A);
    const logB = await openSessionLog(paths, SUBJECT, SESSION_B);

    for (const sessionId of [SESSION_A, SESSION_B]) {
      log.info("analysis.task.start", "leaky", {
        sessionId,
        subjectId: SUBJECT,
        pageKey: "q:09",
        promptText: "FULL PROMPT TEXT SHOULD NOT APPEAR",
        imageBase64: "BASE64IMAGEDATA",
        rawResponse: "RAW MODEL OUTPUT",
        reasoningText: "CHAIN OF THOUGHT",
      });
    }
    await Promise.all([logA.flush(), logB.flush()]);

    for (const path of [logA.path, logB.path]) {
      const text = await readFile(path, "utf8");
      for (const needle of [
        "FULL PROMPT TEXT",
        "BASE64IMAGEDATA",
        "RAW MODEL OUTPUT",
        "CHAIN OF THOUGHT",
      ]) {
        expect(text).not.toContain(needle);
      }
      // The approved identity is present, proving the record was not simply dropped.
      expect(text).toContain("q:09");
    }

    await logA.close();
    await logB.close();
  });
});

describe("Round 2: subject+session routing and nested value validation", () => {
  it("same session ID under DIFFERENT subjects does not cross-record", async () => {
    const paths = await freshPaths();
    const OTHER_SUBJECT = "11111111111111111111111111111111";
    // Same SESSION_A under both subjects — the exact case the reviewer ran.
    const logA = await openSessionLog(paths, SUBJECT, SESSION_A);
    const logB = await openSessionLog(paths, OTHER_SUBJECT, SESSION_A);

    log.info("analysis.task.start", "belongs to subject A", {
      sessionId: SESSION_A,
      subjectId: SUBJECT,
      pageKey: "q:91",
    });
    await Promise.all([logA.flush(), logB.flush()]);

    const a = await readFile(logA.path, "utf8");
    const b = await readFile(logB.path, "utf8");

    expect(a).toContain("q:91");
    // The critical assertion: B must NOT receive A's record.
    expect(b).not.toContain("q:91");

    await logA.close();
    await logB.close();
  });

  it("a synthetic forbidden marker nested under an approved key does not reach disk", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    const MARKER = "NESTED-SYNTHETIC-FORBIDDEN-MARKER";

    // `checkpoint` is an approved key, but its value must be a safe summary —
    // an object must not be copied through with nested text inside it.
    log.info("analysis.task.checkpoint", "checkpoint advanced", {
      sessionId: SESSION_A,
      subjectId: SUBJECT,
      checkpoint: { nested: MARKER, deeper: { promptText: MARKER } },
      usage: { inputTokens: 1, outputTokens: 2, rawBody: MARKER },
      message: { text: MARKER },
    });
    await handle.flush();

    const text = await readFile(handle.path, "utf8");
    expect(text).not.toContain(MARKER);
    // The approved scalar identity still landed, so the record was not dropped.
    expect(text).toContain("analysis.task.checkpoint");

    await handle.close();
  });

  it("a nested marker in an approved STRING field is dropped, not smuggled", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    // A very long string under an approved key is capped, and control characters
    // are stripped, so it cannot carry structured content into one JSONL line.
    log.info("analysis.task.start", "long value", {
      sessionId: SESSION_A,
      subjectId: SUBJECT,
      pageKey: "q:01\n{\"promptText\":\"injected\"}",
    });
    await handle.flush();
    const text = await readFile(handle.path, "utf8");
    const record = JSON.parse(text.trim().split("\n").pop()!) as Record<string, unknown>;
    const ctx = record["context"] as Record<string, unknown>;
    // The newline was replaced, so no injected second line exists.
    expect(ctx).not.toHaveProperty("pageKey");
    expect(text).not.toContain("injected");
    expect(text.split("\n").filter((l) => l.length > 0)).toHaveLength(1); // substantive event only
    await handle.close();
  });

  it("close() drains queued writes before resolving", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    for (let i = 0; i < 10; i += 1) {
      log.info("analysis.task.commit", `p${i}`, {
        sessionId: SESSION_A,
        subjectId: SUBJECT,
        pageKey: `q:${i}`,
      });
    }
    // No explicit flush: close() alone must drain.
    await handle.close();
    const lines = await readLines(handle.path);
    const commits = lines.filter((l) => l["scope"] === "analysis.task.commit");
    expect(commits).toHaveLength(10);
  });
});

describe("redaction still applies on top of projection (rules 13/16)", () => {
  it("a secret in an approved field is still scrubbed by the existing redactor", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    // `model` is approved, so it is written — and the redactor must still catch a
    // key-shaped value there without the allowlist being weakened.
    log.info("analysis.task.start", "secret in an approved field", {
      sessionId: SESSION_A,
      subjectId: SUBJECT,
      model: "sk-abcdefghijklmnopqrstuvwxyz",
    });
    await handle.flush();
    const text = await readFile(handle.path, "utf8");
    expect(text).not.toContain("sk-abcdefghijklmnopqrstuvwxyz");
    expect(text).not.toContain("[REDACTED]");
    expect((await readLines(handle.path)).at(-1)?.context).toEqual({});
    await handle.close();
  });
});

describe("close / reopen / flush behaviour", () => {
  it("after close, further events do not reach the file", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("analysis.task.start", "before close", { sessionId: SESSION_A, subjectId: SUBJECT, pageKey: "q:01" });
    await handle.flush();
    const before = (await readLines(handle.path)).length;

    await handle.close();
    log.info("analysis.task.start", "after close", { sessionId: SESSION_A, subjectId: SUBJECT, pageKey: "q:02" });
    const after = (await readLines(handle.path)).length;
    expect(after).toBe(before);
  });

  it("flush() guarantees queued writes are on disk before it resolves", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    for (let i = 0; i < 25; i += 1) {
      log.info("analysis.task.commit", `page ${i}`, { sessionId: SESSION_A, subjectId: SUBJECT, pageKey: `q:${i}` });
    }
    await handle.flush();
    // Everything logged before flush must be present when flush resolves.
    const lines = await readLines(handle.path);
    const attached = lines.filter((l) => l["scope"] === "analysis.log.attached").length;
    const commits = lines.filter((l) => l["scope"] === "analysis.task.commit").length;
    expect(attached).toBe(0);
    expect(commits).toBe(25);
    await handle.close();
  });

  it("reopening appends rather than truncating", async () => {
    const paths = await freshPaths();
    const first = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("analysis.run.stop", "stop", { sessionId: SESSION_A, subjectId: SUBJECT, runId: "r-1" });
    await first.flush();
    await first.close();
    const afterFirst = (await readLines(first.path)).length;

    const second = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("analysis.run.resume", "resume", { sessionId: SESSION_A, subjectId: SUBJECT, runId: "r-1" });
    await second.flush();
    await second.close();

    const total = (await readLines(first.path)).length;
    expect(total).toBeGreaterThan(afterFirst);
    const scopes = (await readLines(first.path)).map((l) => l["scope"]);
    expect(scopes).toContain("analysis.run.stop");
    expect(scopes).toContain("analysis.run.resume");
  });
});

const identity = { subjectId: SUBJECT, sessionId: SESSION_A };
const ts = "2026-12-03T00:00:00.000Z";
const marker = "PRIVATE OFFLINE MARKER";
const legacy = (scope: string, context: Record<string,unknown> = {}, extra: Record<string,unknown> = {}) =>
  JSON.stringify({ ts, scope, sid: SESSION_A, sub: SUBJECT, context: { ...identity, ...context }, ...extra }) + "\n";
async function allPages(handle: Awaited<ReturnType<typeof openSessionLog>>, limit = 2) {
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
describe("5c strict write/read projection", () => {
  it("logs warnings and intermediate retries without toasts; only terminal page failures notify", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    const notify = vi.fn();
    const common = { runId:"run", pageKey:"q:02", attempt:1 };
    try {
      for (const event of ["analysis.page.zero_anchor", "analysis.page.low_confidence", "analysis.model.slow"] as const)
        recordAnalysisPageEvent({notify}, SUBJECT, SESSION_A, { ...common, event });
      recordAnalysisPageEvent({notify}, SUBJECT, SESSION_A, { ...common, event:"analysis.task.retry", code:"timeout" });
      recordAnalysisPageEvent({notify}, SUBJECT, SESSION_A, { ...common, event:"analysis.task.commit", status:"committed" });
      expect(notify).not.toHaveBeenCalled();
      recordAnalysisPageEvent({notify}, SUBJECT, SESSION_A, { ...common, event:"analysis.task.commit", status:"failed", code:"timeout" });
      expect(notify).toHaveBeenCalledExactlyOnceWith("Page analysis failed","q:02: timeout","error");
      recordAnalysisPageEvent({notify}, SUBJECT, SESSION_A, { ...common, event:"analysis.task.commit", status:"failed", code:"page_failed", validationCheck:"encode_format" });
      expect(notify).toHaveBeenLastCalledWith("Page analysis failed","q:02: The requested image format could not be encoded.","error");
      const rows = await allPages(handle);
      expect(rows.map(r => [r.scope,r.status])).toEqual([
        ["analysis.page.zero_anchor","warning"],["analysis.page.low_confidence","warning"],
        ["analysis.model.slow","warning"],["analysis.task.retry","retrying"],
        ["analysis.task.commit","committed"],["analysis.task.commit","failed"],["analysis.task.commit","failed"],
      ]);
    } finally { await handle.close(); }
  });
  it("reads a bounded newest-first safe tail without changing chronological detail", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    try {
      await handle.flush();
      await appendFile(handle.path, legacy("analysis.task.start",{pageKey:"q:01"}) +
        "x".repeat(800_000)+"\n" +
        legacy("analysis.page.zero_anchor",{pageKey:"s:42",answer:marker}) +
        legacy("analysis.task.retry",{pageKey:"q:43",code:"timeout"},{message:marker}) +
        legacy("analysis.task.start",{pageKey:"q:98"},{sid:SESSION_B}) +
        legacy("analysis.task.start",{pageKey:"q:97"},{message:"x".repeat(17_000)}) +
        "{malformed}\n" +
        legacy("analysis.task.commit",{pageKey:"q:44",code:"timeout"}) +
        legacy("analysis.task.start",{pageKey:"q:99"}).trimEnd());
      const recent = await handle.read(undefined,5,true);
      expect(recent.nextCursor).toBeNull();
      expect(recent.rows.map(r=>[r.context.pageKey,r.status])).toEqual([
        ["q:44","failed"],["q:43","retrying"],["s:42","warning"]
      ]);
      expect(JSON.stringify(recent)).not.toContain(marker);
      expect((await handle.read(undefined,2,true)).rows).toEqual(recent.rows.slice(0,2));
      expect((await handle.read(undefined,2)).rows.map(r=>r.context.pageKey)).toEqual(["q:01"]);
      expect((await allPages(handle,100)).map(r=>r.context.pageKey)).toEqual(["q:01","s:42","q:43","q:44"]);
    } finally { await handle.close(); }
  });
  it("preserves a zero-image local commit through write, read and JSON export without fabricated model metadata", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    const destination = join(await trackTempDir("spm-blank-log-export-"), "agent-log.json");
    try {
      log.info("analysis.task.commit", "local blank", { ...identity, pageKey: "q:01", attempt: 2, status: "committed", imageCount: 0 });
      await handle.flush();
      const expected = { worker: "vision", status: "committed", context: { pageKey: "q:01", attempt: 2, imageCount: 0 } };
      expect((await readLines(handle.path)).find(r => r.scope === "analysis.task.commit")).toMatchObject(expected);
      const row = (await allPages(handle)).find(r => r.scope === "analysis.task.commit");
      expect(row).toMatchObject(expected);
      expect(row?.context).toEqual(expected.context);
      await handle.exportTo(destination, () => {});
      expect(JSON.parse(await readFile(destination, "utf8")).find((r: {scope: string}) => r.scope === "analysis.task.commit")).toEqual(row);
    } finally { await handle.close(); }
  });

  it("drops messages, errors, arbitrary enum values, prompt data, nested usage and custom JSON at write", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    try {
      log.error("analysis.task.commit", marker, new Error(marker), { ...identity,
        code: "server_error", status: "failed", model: "vendor/model", thinking: { kind:"custom", json: marker },
        usage: { inputTokens: 8, outputTokens: 2, reasoningTokens: { marker }, cost: null, raw: marker },
        promptHash: marker, promptSource: marker, providerId: marker, taskId: marker, runId: marker,
        imageBytes: -1, attempt: 2, pageKey: "q:08", rawResponse: marker, response: marker, message: marker,
        details: marker, path: "/private/" + marker, apiKey: marker, answer: marker });
      log.info("grading.settle", marker, { ...identity, status:"committed", confidence: { source:"grader_estimate",value:0.7, raw:marker },
        anchorCount:3, hitCount:2, missCount:1, markCount:2, probabilities:[0.9], code: marker });
      log.info("analysis.task.start", marker, { ...identity, thinking: marker, model:"/private/" + marker, pageKey:marker });
      log.info("voice.transcript", marker, { ...identity, transcript:marker });
      log.info("unlisted." + marker, marker, identity);
      await handle.flush();
      const raw = await readFile(handle.path,"utf8");
      expect(raw).not.toContain(marker);
      expect(raw).not.toContain("probabilities");
      expect(raw).not.toContain("message");
      expect(raw).not.toContain("detail");
      const rows = await allPages(handle);
      expect(rows.find(r => r.scope === "analysis.task.commit")).toMatchObject({ worker:"vision",status:"failed",
        context:{ code:"server_error", model:"vendor/model",thinking:"custom",usage:{inputTokens:8,outputTokens:2,cost:null},attempt:2,pageKey:"q:08" } });
      expect(rows.find(r => r.scope === "grading.settle")?.context).toEqual({ confidence:{source:"grader_estimate",value:0.7},anchorCount:3,hitCount:2,missCount:1,markCount:2 });
      expect(rows.find(r => r.scope === "analysis.task.start")?.context).toEqual({});
      expect(rows.some(r => r.scope.startsWith("voice."))).toBe(false);
      expect(JSON.stringify(rows)).not.toContain(marker);
    } finally { await handle.close(); }
  });

  it("re-projects legacy rows instead of returning their text, rejects wrong identities and invalid timestamps/scopes", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    try {
      await handle.flush();
      await appendFile(handle.path,
        legacy("analysis.log.attached", {}) +
        legacy("analysis.task.start", {model:"vendor/old-model", thinking:{kind:"custom",json:marker}, usage:{inputTokens:5,outputTokens:marker,cost:{marker}}, code:marker}, {message:marker,detail:marker}) +
        legacy("grading.settle", {confidence:{source:"grader_estimate",value:0.4,proof:marker},hitCount:1}, {worker:marker,status:marker}) +
        legacy("analysis.task.commit",{pageKey:"q:77"},{sub:SESSION_B}) +
        legacy("analysis.task.commit",{pageKey:"q:78",sessionId:SESSION_B}) +
        legacy("analysis.task.commit",{pageKey:"q:79"},{ts:marker}) +
        legacy("voice.transcript",{pageKey:"q:80"},{message:marker}) +
        "{malformed}\n" +
        legacy("analysis.task.commit",{pageKey:"q:81",code:"timeout"}));
      const rows = await allPages(handle,1);
      expect(rows.map(r=>r.scope)).toEqual(["analysis.task.start","grading.settle","analysis.task.commit"]);
      expect(rows[0]?.context).toEqual({model:"vendor/old-model",thinking:"custom",usage:{inputTokens:5}});
      expect(rows[1]).toMatchObject({worker:"grader",status:"committed",context:{confidence:{source:"grader_estimate",value:0.4},hitCount:1}});
      expect(rows[2]).toMatchObject({status:"failed",context:{pageKey:"q:81",code:"timeout"}});
      expect(JSON.stringify(rows)).not.toContain(marker);
      expect(JSON.stringify(rows)).not.toContain("subjectId");
      // Append-only history is not rewritten by the reader.
      expect(await readFile(handle.path,"utf8")).toContain(marker);
    } finally { await handle.close(); }
  });
  it("skips a torn last line, including valid JSON without newline; reopening preserves and isolates it", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    await handle.flush();
    const torn = legacy("analysis.task.start",{pageKey:"q:99"},{message:marker}).trimEnd();
    await appendFile(handle.path,torn);
    expect((await allPages(handle)).map(r=>r.context.pageKey)).not.toContain("q:99");
    await handle.close();
    const next = await openSessionLog(paths,SUBJECT,SESSION_A);
    try {
      log.info("analysis.task.commit","committed",{...identity,pageKey:"q:01"});
      expect((await allPages(next)).map(r=>r.context.pageKey)).toEqual(["q:01"]);
      expect(await readFile(next.path,"utf8")).toContain(torn+"!\n");
    } finally { await next.close(); }
  });
  it("uses a bounded scan, progressing through oversized rows and preserving byte boundaries", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    try {
      await handle.flush();
      await appendFile(handle.path, "x".repeat(800_000)+"\n" +
        legacy("analysis.task.start",{pageKey:"q:42"},{message:"é".repeat(6000)}) +
        legacy("analysis.task.commit",{pageKey:"q:43"}));
      const first = await handle.read(undefined,100);
      expect(first.rows).toHaveLength(0);
      expect(first.nextCursor).toBeTruthy();
      const second = await handle.read(first.nextCursor!,100);
      expect(second.rows).toHaveLength(0);
      expect(second.nextCursor).toBeTruthy();
      const rows = await allPages(handle,100);
      expect(rows.map(r=>r.context.pageKey)).toEqual(["q:42","q:43"]);
    } finally { await handle.close(); }
  });
  it("exports only projected rows across pages; failed export preserves the old destination", async () => {
    const paths = await freshPaths(), handle = await openSessionLog(paths,SUBJECT,SESSION_A);
    const dir = await trackTempDir("spm-export-"), dest = join(dir,"report.json");
    try {
      await handle.flush();
      await appendFile(handle.path,legacy("analysis.task.commit",{code:"timeout",answer:marker}).repeat(130) +
        legacy("analysis.task.start",{pageKey:"q:99"},{sid:SESSION_B}) + "{torn");
      const rows = await allPages(handle,100);
      expect(rows).toHaveLength(130);
      await writeFile(dest,"original");
      let checks = 0;
      await expect(handle.exportTo(dest, () => { if (++checks === 3) throw Error("visit ended"); })).rejects.toThrow("visit ended");
      expect(await readFile(dest,"utf8")).toBe("original");
      expect(await readdir(dir)).toEqual(["report.json"]);
      await expect(handle.exportTo(paths.settingsFile, () => {})).rejects.toMatchObject({code:"E_INVALID"});
      // The old Android picker staged JSON inside the workspace, so even a
      // legitimate export failed desktop's private-destination guard.
      const staged = join(paths.userData, ".exports");
      await mkdir(staged);
      await expect(handle.exportTo(join(staged, "agent-log.json"), () => {})).rejects.toMatchObject({code:"E_INVALID"});
      expect(await readdir(staged)).toEqual([]);
      const chunks: string[] = [];
      await handle.writeSnapshot(async chunk => { chunks.push(chunk); }, () => {});
      expect(chunks.length).toBeGreaterThan(3);
      expect(JSON.parse(chunks.join(""))).toEqual(rows);
      expect(chunks.join("")).not.toContain(marker);
      await handle.exportTo(dest, () => {});
      const data = await readFile(dest,"utf8");
      expect(JSON.parse(data)).toEqual(rows);
      expect(data).not.toContain(marker);
    } finally { await handle.close(); }
  });
  it("rejects forged and cross-session cursors and request bounds", async () => {
    const paths = await freshPaths(), a = await openSessionLog(paths,SUBJECT,SESSION_A), b = await openSessionLog(paths,SUBJECT,SESSION_B);
    try {
      log.info("analysis.task.start","start",{...identity,pageKey:"q:42"});
      log.info("analysis.task.commit","commit",{...identity,pageKey:"q:42"});
      const first = await a.read(undefined,1);
      expect(first.nextCursor).toBeTruthy();
      await expect(b.read(first.nextCursor!,1)).rejects.toMatchObject({code:"E_INVALID"});
      await expect(a.read("forged",1)).rejects.toMatchObject({code:"E_INVALID"});
      for (const bad of [0,101,-1,1.5,NaN,"3",null]) expect(()=>validateAgentLogRequest({...identity,limit:bad})).toThrow();
      for (const bad of [null,"../x","x".repeat(129),8]) expect(()=>validateAgentLogRequest({...identity,cursor:bad})).toThrow();
      expect(()=>validateAgentLogRequest({...identity,path:"/private"})).toThrow();
      expect(()=>validateAgentLogRequest({...identity,subjectId:"../x"})).toThrow();
      expect(validateAgentLogRequest({...identity,limit:1,cursor:first.nextCursor})).toMatchObject(identity);
      expect(validateAgentLogRequest({...identity,limit:5,recent:true})).toEqual({...identity,limit:5,recent:true});
      for (const bad of [false,null,"true",1]) expect(()=>validateAgentLogRequest({...identity,recent:bad})).toThrow();
      expect(()=>validateAgentLogRequest({...identity,recent:true,cursor:first.nextCursor})).toThrow();
    } finally { await Promise.all([a.close(),b.close()]); }
  });
});

describe("5c registered IPC, foreground selection and lifecycle", () => {
  it("only reads the sender's selected session, rejects background/foreign requests and stale in-flight replies", async () => {
    const paths = await freshPaths(), service = new SessionAnalysisService(paths);
    const b = {...identity,sessionId:SESSION_B};
    const handlers = new Map<string,(request:unknown,peer:unknown)=>Promise<unknown>>();
    registerAnalysisIpc(((channel:string,fn:never)=>handlers.set(channel,fn)) as never,{
      paths, resourcesDir:join(paths.userData,"resources"),clerk:{notify:()=>{}},
      resolveVisionTarget:async()=>{throw Error("model dispatch forbidden")}, resolveVisionModelId:()=>null,
      resolveApiKey:async()=>{throw Error("credential lookup forbidden")},hasProvider:()=>false,activeSchemaId:async()=>null,sessionService:service,
      activeAnalysisPeer:()=>null,broadcast:()=>{},
    });
    const peer = (id:number) => ({isLive:()=>true,id});
    const invoke = (channel:string,req:unknown,sender:unknown=peer(7)) => handlers.get(channel)!(req,sender);
    const read = (req:unknown,sender?:unknown) => invoke("agentLog:read",req,sender) as Promise<AgentLogPage>;
    try {
      for (const a of [identity,b]) await mkdir(sessionDir(paths,a.subjectId,a.sessionId),{recursive:true});
      await expect(read(identity)).rejects.toMatchObject({code:"E_INVALID"});
      expect(service.isOpen(SUBJECT,SESSION_A)).toBe(false);
      await invoke("analysis:state",identity);
      log.info("analysis.task.start","A",{...identity,pageKey:"q:11"});
      await service.ensureOpenForRead(SUBJECT,SESSION_B,true);
      log.info("analysis.task.start","B",{...b,pageKey:"q:22"});
      await invoke("analysis:state",{...b,background:true});
      const a = await read(identity);
      expect(a.rows.map(r=>r.context.pageKey)).toContain("q:11");
      expect(a.rows.map(r=>r.context.pageKey)).not.toContain("q:22");
      expect((await read({...identity,recent:true,limit:1})).rows.map(r=>r.context.pageKey)).toEqual(["q:11"]);
      await expect(read({...b,recent:true})).rejects.toMatchObject({code:"E_INVALID"});
      await expect(read({...identity,recent:true},peer(8))).rejects.toMatchObject({code:"E_INVALID"});
      await expect(read(b)).rejects.toMatchObject({code:"E_INVALID"});
      await expect(read(identity,peer(8))).rejects.toMatchObject({code:"E_INVALID"});
      await expect(read(identity,null)).rejects.toMatchObject({code:"E_INVALID"});
      await expect(read(identity,{...peer(7),isLive:()=>false})).rejects.toMatchObject({code:"E_INVALID"});
      const choose = vi.fn(async () => null);
      await expect(service.exportAgentLog(b,7,choose,()=>{})).rejects.toMatchObject({code:"E_INVALID"});
      await expect(service.exportAgentLog({...identity,path:"/unused"},7,choose,()=>{})).rejects.toMatchObject({code:"E_INVALID"});
      expect(choose).not.toHaveBeenCalled();
      expect(await service.exportAgentLog(identity,7,choose,()=>{})).toBe("canceled");
      let finishDialog!: (path:string)=>void;
      const stale = service.exportAgentLog(identity,7,()=>new Promise(resolve=>{finishDialog=resolve}),()=>{});
      await invoke("analysis:state",b);
      await invoke("analysis:state",identity);
      finishDialog(join(paths.userData,"..","stale.json"));
      await expect(stale).rejects.toMatchObject({code:"E_INVALID"});
      const chunks: string[] = [];
      const sink = {
        write: vi.fn(async (chunk: string) => { chunks.push(chunk); }),
        publish: vi.fn(async () => {}),
        finish: vi.fn(async (): Promise<"shared" | "canceled"> => "shared"),
        abort: vi.fn(async () => {}),
      };
      const begin = vi.fn(async () => sink);
      await expect(service.shareAgentLog(b,7,begin,()=>{},()=>true)).rejects.toMatchObject({code:"E_INVALID"});
      await expect(service.shareAgentLog(identity,8,begin,()=>{},()=>true)).rejects.toMatchObject({code:"E_INVALID"});
      expect(begin).not.toHaveBeenCalled();
      expect(await service.shareAgentLog(identity,7,begin,()=>{},()=>true)).toBe("shared");
      expect(JSON.parse(chunks.join("")).map((row: {context: {pageKey: string}}) => row.context.pageKey)).toEqual(["q:11"]);
      expect(sink.abort).not.toHaveBeenCalled();
      sink.finish.mockResolvedValueOnce("canceled");
      expect(await service.shareAgentLog(identity,7,begin,()=>{},()=>true)).toBe("canceled");
      expect(sink.abort).toHaveBeenCalledTimes(1);
      sink.finish.mockRejectedValueOnce(new Error("launch failed"));
      sink.abort.mockRejectedValueOnce(new Error("cleanup failed"));
      await expect(service.shareAgentLog(identity,7,begin,()=>{},()=>true)).rejects.toThrow("launch failed");
      expect(sink.abort).toHaveBeenCalledTimes(2);
      // Change the foreground visit during publish, before the chooser opens.
      sink.finish.mockClear();
      expect(await service.shareAgentLog(identity,7,begin,()=>{},()=>false)).toBe("canceled");
      expect(sink.finish).not.toHaveBeenCalled();
      expect(sink.abort).toHaveBeenCalledTimes(3);
      let publishEntered!: () => void, publishRelease!: () => void;
      const publishing = new Promise<void>(resolve => { publishEntered = resolve; });
      const publishGate = new Promise<void>(resolve => { publishRelease = resolve; });
      sink.publish.mockImplementationOnce(async () => { publishEntered(); await publishGate; });
      const sharing = service.shareAgentLog(identity,7,begin,()=>{},()=>true);
      const rejectedShare = expect(sharing).rejects.toMatchObject({code:"E_INVALID"});
      await publishing;
      await invoke("analysis:state",b);
      publishRelease();
      await rejectedShare;
      expect(sink.finish).not.toHaveBeenCalled();
      expect(sink.abort).toHaveBeenCalledTimes(4);
      await invoke("analysis:state",identity);
      const old = service.sessionLogForTest(SUBJECT,SESSION_A)!;
      const originalRead = old.read.bind(old);
      let entered!:()=>void, release!:()=>void;
      const started = new Promise<void>(resolve=>{entered=resolve});
      const gate = new Promise<void>(resolve=>{release=resolve});
      const spy = vi.spyOn(old,"read").mockImplementation(async(...args)=>{entered();await gate;return originalRead(...args)});
      const pending = read(identity);
      const rejected = expect(pending).rejects.toMatchObject({code:"E_INVALID"});
      await started;
      await invoke("analysis:state",b);
      release();
      await rejected;
      spy.mockRestore();
      const current = await read(b);
      expect(current.rows.map(r=>r.context.pageKey)).toContain("q:22");
      expect(current.rows.map(r=>r.context.pageKey)).not.toContain("q:11");
      await expect(read(identity)).rejects.toMatchObject({code:"E_INVALID"});
      await invoke("analysis:closeHarness",b);
      await expect(read(b)).rejects.toMatchObject({code:"E_INVALID"});
      expect(service.isOpen(SUBJECT,SESSION_B)).toBe(false);

      // The explorer's temporary background open can already hold the lifecycle
      // queue when the actual paper's foreground visit arrives. Its close must
      // preserve that pending visit, without admitting a log read prematurely.
      const originalState = service.state.bind(service);
      let backgroundEntered!:()=>void, releaseBackground!:()=>void;
      const backgroundStarted = new Promise<void>(resolve=>{backgroundEntered=resolve});
      const backgroundGate = new Promise<void>(resolve=>{releaseBackground=resolve});
      const stateSpy = vi.spyOn(service,"state").mockImplementationOnce(async(...args)=>{
        backgroundEntered(); await backgroundGate; return originalState(...args);
      });
      const background = invoke("analysis:state",{...b,background:true});
      await backgroundStarted;
      const foreground = invoke("analysis:state",b);
      try { await expect(read(b)).rejects.toMatchObject({code:"E_INVALID"}); }
      finally { releaseBackground(); }
      await Promise.all([background,foreground]);
      stateSpy.mockRestore();
      expect((await read(b)).rows.map(r=>r.context.pageKey)).toContain("q:22");
      await expect(read(identity)).rejects.toMatchObject({code:"E_INVALID"});
      await invoke("analysis:closeHarness",b);
      await expect(read(b)).rejects.toMatchObject({code:"E_INVALID"});
    } finally { await service.closeAll(); }
  });
});
