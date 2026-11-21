import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { log } from "../logger.js";
import { agentLogPath, openSessionLog } from "./session-log.js";

const SUBJECT = "0123456789abcdef0123456789abcdef";
const SESSION = "fedcba9876543210fedcba9876543210";

async function readLines(path: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(path, "utf8");
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("agent-log.jsonl — path (decisions §20.1)", () => {
  it("derives the path inside the session folder via paths.ts", () => {
    const paths = appPaths("/tmp/ud");
    expect(agentLogPath(paths, SUBJECT, SESSION)).toBe(
      join("/tmp/ud", "subjects", SUBJECT, "sessions", SESSION, "agent-log.jsonl"),
    );
  });

  it("rejects a path-traversal session id (inherited assertId guard)", () => {
    const paths = appPaths("/tmp/ud");
    expect(() => agentLogPath(paths, SUBJECT, "../../etc")).toThrow(/Invalid/);
  });
});

describe("openSessionLog — records are written, redacted, and detachable", () => {
  it("writes a JSONL line and detaches on close", async () => {
    const paths = appPaths(join(await mkdtemp(join(tmpdir(), "spm-log-")), "ud"));
    const handle = await openSessionLog(paths, SUBJECT, SESSION);

    log.info("analysis.task.start", "page task start", {
      sessionId: SESSION,
      pageKey: "q:07",
      imageCount: 1,
      imageBytes: 742113,
      model: "asai/gpt-6.1-sol",
      thinking: "medium",
    });

    const path = agentLogPath(paths, SUBJECT, SESSION);
    const lines = await readLines(path);

    const start = lines.find((l) => l["scope"] === "analysis.task.start");
    expect(start).toBeDefined();
    expect(start!["ts"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const context = start!["context"] as Record<string, unknown>;
    expect(context["pageKey"]).toBe("q:07");
    expect(context["imageBytes"]).toBe(742113);

    handle.close();

    // After close, further lines do not reach this session's file.
    const before = (await readLines(path)).length;
    log.info("analysis.task.start", "after close", { pageKey: "q:08" });
    const after = (await readLines(path)).length;
    expect(after).toBe(before);
  });

  it("redacts a credential even if a caller passes one (rules 13/16)", async () => {
    const paths = appPaths(join(await mkdtemp(join(tmpdir(), "spm-log-")), "ud"));
    const handle = await openSessionLog(paths, SUBJECT, SESSION);

    log.info("analysis.task.start", "leaky caller", {
      apiKey: "sk-abcdefghijklmnop",
      authorization: "Bearer supersecrettoken123",
      model: "asai/gpt-6.1-sol",
    });

    const path = agentLogPath(paths, SUBJECT, SESSION);
    const text = await readFile(path, "utf8");
    handle.close();

    expect(text).not.toContain("sk-abcdefghijklmnop");
    expect(text).not.toContain("supersecrettoken123");
    expect(text).toContain("[REDACTED]");
    // The non-secret field survives, so the log stays useful.
    expect(text).toContain("asai/gpt-6.1-sol");
  });

  it("records identity and timing but never prompt/image/raw-output fields", async () => {
    const paths = appPaths(join(await mkdtemp(join(tmpdir(), "spm-log-")), "ud"));
    const handle = await openSessionLog(paths, SUBJECT, SESSION);

    log.info("analysis.task.commit", "page committed", {
      sessionId: SESSION,
      runId: "r-3",
      pageKey: "q:07",
      ms: 45475,
      promptHash: "a1b2c3",
      promptSource: "bundled",
      usage: { inputTokens: 6898, outputTokens: 1305, reasoningTokens: 412, cost: null },
      status: "committed",
    });

    const path = agentLogPath(paths, SUBJECT, SESSION);
    const lines = await readLines(path);
    handle.close();

    const commit = lines.find((l) => l["scope"] === "analysis.task.commit");
    const context = commit!["context"] as Record<string, unknown>;
    expect(context["promptHash"]).toBe("a1b2c3");
    expect(context["ms"]).toBe(45475);
    const usage = context["usage"] as Record<string, unknown>;
    expect(usage["cost"]).toBeNull();
    // No forbidden field names anywhere in the record.
    const serialised = JSON.stringify(commit);
    for (const forbidden of ["promptText", "imageBase64", "rawResponse", "reasoningText"]) {
      expect(serialised).not.toContain(forbidden);
    }
  });
});
