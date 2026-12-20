import { readFile, appendFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { log } from "../logger.js";
import { openSessionLog, validateAgentLogRequest } from "./session-log.js";
import { recordAnalysisPageEvent } from "./analysis-ipc.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { SUBJECT, SESSION_A, SESSION_B, readLines, freshPaths, identity, ts, marker, legacy, allPages } from "../test-support/session-log-fixture.js";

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
