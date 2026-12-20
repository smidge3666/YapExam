import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { appPaths } from "../paths.js";
import { log } from "../logger.js";
import { agentLogPath, openSessionLog } from "./session-log.js";
import { SessionAnalysisService } from "./session-analysis.js";
import { registerAnalysisIpc } from "./analysis-ipc.js";
import type { AgentLogPage } from "@shared/analysis.js";
import { sessionDir } from "../paths.js";
import { SUBJECT, SESSION_A, SESSION_B, readLines, freshPaths, identity } from "../test-support/session-log-fixture.js";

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
