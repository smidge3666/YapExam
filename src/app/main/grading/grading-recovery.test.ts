import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { SessionAnalysisService } from "../analysis/session-analysis.js";
import { sessionDir } from "../paths.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { appPaths } from "../paths.js";
import { createGrader } from "./grader.js";
import { cleanup, ids, durableSetup } from "../test-support/grading-fixture.js";

// Bundle a disposable entry in memory using the existing Vite toolchain. The child
// is a real Node process with the pinned Pi/Chord packages and native SQLite, not a fake task runner.
let childCode: string | undefined;
async function crashChildCode() {
  if (childCode) return childCode;
  const result = await build({ stdin: { resolveDir: process.cwd(), sourcefile: "spm5b-crash-entry.ts", loader: "ts", contents: `
    import { DatabaseSync } from "node:sqlite";
    import { writeSync } from "node:fs";
    import { join } from "node:path";
    import { appPaths, sessionDir } from "./src/app/main/paths.ts";
    import { SessionAnalysisService } from "./src/app/main/analysis/session-analysis.ts";
    import { createGrader } from "./src/app/main/grading/grader.ts";
    const [userData, url, cut] = process.argv.slice(2);
    const ids = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run" };
    const paths = appPaths(userData);
    const dbPath = join(sessionDir(paths, ids.subjectId, ids.sessionId), "analysis-v5.sqlite");
    if (cut === "post") {
      const exec = DatabaseSync.prototype.exec;
      DatabaseSync.prototype.exec = function (sql) {
        if (sql.trim().toUpperCase() === "COMMIT" && this.location() === dbPath) {
          const row = this.prepare(\`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
            WHERE d.kind='spm.grading.grade' ORDER BY r.seq DESC LIMIT 1\`).get();
          const cell = JSON.parse(row?.content ?? "null");
          if (cell?.state === "committed" && cell.unitId === "1(a)") {
            exec.call(this, sql);
            writeSync(1, "POST_GRADE_COMMIT_BEFORE_ACK\\n");
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
            process.exit(91);
          }
        }
        return exec.call(this, sql);
      };
    }
    const grader = createGrader({ paths, resourcesDir: join(process.cwd(), "resources"),
      global: () => ({ grader: { model: { providerId: "local", modelId: "override" }, thinking: { kind: "preset", level: "low" }, temperature: 0.2, maxOutputTokens: 512 } }),
      subject: async () => ({ roleOverrides: {} }),
      provider: () => ({ id: "local", baseUrl: url, thinkingLevelMap: { low: "medium" }, models: [{ id: "override", contextLength: 4096, inputModalities: ["text", "image"] }] }),
      credential: async () => "PRIVATE_KEY",
      timeoutMs: 12000, fetch: (input, init) => {
        if (!String(input instanceof Request ? input.url : input).startsWith(url + "/")) throw new Error("external fetch forbidden");
        return fetch(input, init);
      } });
    const service = new SessionAnalysisService(paths, undefined, { grader, schemaId: async () => "spm-science-en" });
    await service.ensureOpenForRead(ids.subjectId, ids.sessionId);
    await service.grading(ids.subjectId, ids.sessionId).start(ids.runId);
    writeSync(1, "UNEXPECTED_GRADE_ACK\\n");
    await service.closeAll();
  ` }, bundle: true, write: false, platform: "node", format: "esm", packages: "external", target: "node22",
    tsconfig: "tsconfig.node.json", logLevel: "silent" });
  childCode = result.outputFiles[0]!.text;
  return childCode;
}
function readGradeCells(dir: string) {
  const db = new DatabaseSync(join(dir, "analysis-v5.sqlite"), { readOnly: true });
  try {
    return db.prepare(`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
      WHERE d.kind='spm.grading.grade' ORDER BY r.seq DESC`).all().map(row => JSON.parse(String(row.content)));
  } finally { db.close(); }
}
async function startCrashChild(f: Awaited<ReturnType<typeof durableSetup>>, cut: "mid" | "post") {
  const code = await crashChildCode();
  const child = spawn(process.execPath, ["--input-type=module", "-", f.paths.userData, f.url, cut], {
    cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", data => { output += String(data); });
  child.stderr.on("data", data => { output += String(data); });
  child.stdin.on("error", () => {});
  child.stdin.end(code);
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
  const kill = async () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); return exit; };
  cleanup.push(async () => { await kill(); });
  return { kill, output: () => output, child };
}
describe.skipIf(process.platform !== "linux")("Actual process interruption", () => {
  it("SIGKILL in the second outbound call: committed first survives, no replay before explicit Retry", async () => {
    const f = await durableSetup();
    await f.service().closeAll();
    const release = f.hold(1);
    const p = await startCrashChild(f, "mid");
    try {
      await vi.waitFor(() => {
        if (p.child.exitCode !== null) throw new Error(p.output());
        expect(f.requests).toHaveLength(2);
        const cells = readGradeCells(f.dir);
        expect(cells.some(c => c.unitId === "1(a)" && c.state === "committed")).toBe(true);
        expect(cells.some(c => c.unitId === "1(b)" && c.state === "dispatched")).toBe(true);
      }, { timeout: 9000 });
      expect((await p.kill()).signal).toBe("SIGKILL");
      expect(p.output()).not.toContain("UNEXPECTED_GRADE_ACK");
    } finally { await p.kill(); release(); }
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "uncertain"]);
    const harness = await f.service().harnessForTest(ids.subjectId, ids.sessionId);
    // Simulate another feature enabling the shared scheduler: abandonOnRestart must
    // settle the old task without calling the provider or losing its dispatch marker.
    await harness.waitForIdle(ctx);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId, "1(b)");
    expect(f.requests).toHaveLength(3);
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "committed"]);
  }, 20000);
  it("SIGKILL after the atomic SQLite grade COMMIT but before ACK: no duplicate grade or charge", async () => {
    const f = await durableSetup();
    await f.service().closeAll();
    const p = await startCrashChild(f, "post");
    try {
      await vi.waitFor(() => {
        if (p.child.exitCode !== null) throw new Error(p.output());
        expect(p.output()).toContain("POST_GRADE_COMMIT_BEFORE_ACK");
        expect(readGradeCells(f.dir).some(c => c.unitId === "1(a)" && c.state === "committed")).toBe(true);
      }, { timeout: 9000 });
      expect((await p.kill()).signal).toBe("SIGKILL");
      expect(p.output()).not.toContain("UNEXPECTED_GRADE_ACK");
    } finally { await p.kill(); }
    expect(f.requests).toHaveLength(1);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "ungraded"]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
    const committed = readGradeCells(f.dir).filter(c => c.unitId === "1(a)" && c.state === "committed");
    expect(new Set(committed.map(c => c.attempt.attemptId)).size).toBe(1);
  }, 20000);
});

it("projects real committed grader metadata and failed loopback responses without evidence or provider text", async () => {
  const f = await durableSetup();
  const release = f.hold(1);
  const start = f.grading().start(ids.runId);
  await vi.waitFor(()=>expect(f.requests).toHaveLength(2));
  f.setStatus(429);
  release();
  await start;
  const handle = f.service().sessionLogForTest(ids.subjectId,ids.sessionId)!;
  const page = await handle.read();
  const rows = page.rows.filter(r=>r.worker==="grader");
  expect(rows.find(r=>r.scope==="grading.settle"&&r.status==="committed")?.context).toMatchObject({
    confidence:{source:"grader_estimate",value:0.8},markCount:2,
  });
  expect(rows.find(r=>r.scope==="grading.settle"&&r.status==="uncertain")?.context.code).toBe(E.GRADE_RESPONSE);
  const disk = await readFile(handle.path,"utf8");
  for (const privateValue of ["PRIVATE_PROVIDER_ERROR","PRIVATE_RAW","PRIVATE_NORMALIZED","PRIVATE_KEY","chlorophyll","LIGHT   ENERGY",f.dir]) expect(disk+JSON.stringify(page)).not.toContain(privateValue);
  expect(rows.some(r=>r.scope==="grading.response"&&r.context.usage?.inputTokens===4)).toBe(true);
});
