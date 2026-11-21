import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { log } from "../logger.js";
import {
  agentLogPath,
  APPROVED_LOG_FIELDS,
  FORBIDDEN_LOG_FIELDS,
  openSessionLog,
  projectLogContext,
} from "./session-log.js";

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
  return appPaths(join(await mkdtemp(join(tmpdir(), "spm-log-")), "ud"));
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
      imageBytes: 742113,
      model: "asai/gpt-6.1-sol",
      promptHash: "a1b2",
    });
    expect(out).toEqual({
      sessionId: SESSION_A,
      pageKey: "q:07",
      ms: 45475,
      imageBytes: 742113,
      model: "asai/gpt-6.1-sol",
      promptHash: "a1b2",
    });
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

  it("returns undefined when nothing survives", () => {
    expect(projectLogContext({ promptText: "secret" })).toBeUndefined();
    expect(projectLogContext(undefined)).toBeUndefined();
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

    log.info("analysis.task.start", "A page", { sessionId: SESSION_A, pageKey: "q:01" });
    log.info("analysis.task.start", "B page", { sessionId: SESSION_B, pageKey: "q:02" });

    await Promise.all([logA.flush(), logB.flush()]);

    const a = await readLines(logA.path);
    const b = await readLines(logB.path);

    const aPages = a.map((l) => (l["context"] as Record<string, unknown>)?.["pageKey"]);
    const bPages = b.map((l) => (l["context"] as Record<string, unknown>)?.["pageKey"]);

    expect(aPages).toContain("q:01");
    expect(aPages).not.toContain("q:02");
    expect(bPages).toContain("q:02");
    expect(bPages).not.toContain("q:01");

    logA.close();
    logB.close();
  });

  it("an app-level record with no sessionId reaches neither log", async () => {
    const paths = await freshPaths();
    const logA = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("app.startup", "no session here", { something: 1 });
    await logA.flush();
    const a = await readLines(logA.path);
    expect(a.some((l) => l["scope"] === "app.startup")).toBe(false);
    logA.close();
  });

  it("forbidden fields never reach either log even when logged to both", async () => {
    const paths = await freshPaths();
    const logA = await openSessionLog(paths, SUBJECT, SESSION_A);
    const logB = await openSessionLog(paths, SUBJECT, SESSION_B);

    for (const sessionId of [SESSION_A, SESSION_B]) {
      log.info("analysis.task.start", "leaky", {
        sessionId,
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

    logA.close();
    logB.close();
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
      model: "sk-abcdefghijklmnopqrstuvwxyz",
    });
    await handle.flush();
    const text = await readFile(handle.path, "utf8");
    expect(text).not.toContain("sk-abcdefghijklmnopqrstuvwxyz");
    expect(text).toContain("[REDACTED]");
    handle.close();
  });
});

describe("close / reopen / flush behaviour", () => {
  it("after close, further events do not reach the file", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("analysis.task.start", "before close", { sessionId: SESSION_A, pageKey: "q:01" });
    await handle.flush();
    const before = (await readLines(handle.path)).length;

    handle.close();
    log.info("analysis.task.start", "after close", { sessionId: SESSION_A, pageKey: "q:02" });
    const after = (await readLines(handle.path)).length;
    expect(after).toBe(before);
  });

  it("flush() guarantees queued writes are on disk before it resolves", async () => {
    const paths = await freshPaths();
    const handle = await openSessionLog(paths, SUBJECT, SESSION_A);
    for (let i = 0; i < 25; i += 1) {
      log.info("analysis.task.commit", `page ${i}`, { sessionId: SESSION_A, pageKey: `q:${i}` });
    }
    await handle.flush();
    // Everything logged before flush must be present when flush resolves.
    const lines = await readLines(handle.path);
    const attached = lines.filter((l) => l["scope"] === "analysis.log.attached").length;
    const commits = lines.filter((l) => l["scope"] === "analysis.task.commit").length;
    expect(attached).toBe(1);
    expect(commits).toBe(25);
    handle.close();
  });

  it("reopening appends rather than truncating", async () => {
    const paths = await freshPaths();
    const first = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("analysis.run.stop", "stop", { sessionId: SESSION_A, runId: "r-1" });
    await first.flush();
    first.close();
    const afterFirst = (await readLines(first.path)).length;

    const second = await openSessionLog(paths, SUBJECT, SESSION_A);
    log.info("analysis.run.resume", "resume", { sessionId: SESSION_A, runId: "r-1" });
    await second.flush();
    second.close();

    const total = (await readLines(first.path)).length;
    expect(total).toBeGreaterThan(afterFirst);
    const scopes = (await readLines(first.path)).map((l) => l["scope"]);
    expect(scopes).toContain("analysis.run.stop");
    expect(scopes).toContain("analysis.run.resume");
  });
});
