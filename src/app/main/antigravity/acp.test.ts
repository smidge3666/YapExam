import { describe, expect, it, vi } from "vitest";
import { chmod, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { prepareGrade, validateGrade } from "../grading/grader.js";
import { answer, flatReply, flatUnit, schema } from "../test-support/grading-fixture.js";
import { runAcp, type AcpTurn } from "./acp.js";
import { launchAntigravity } from "./process.js";

const sample: AcpTurn = { model: "second", content: [{ type: "text", text: "Grade this synthetic answer" }], maxOutputBytes: 300 };
async function fixture(behavior = "ok", answer = '{"mark":1}') {
  const base = await trackTempDir("acp-fixture-"), dir = join(base, "temps"), exe = join(base, "agy"), journal = join(base, "journal");
  await mkdir(dir);
  await writeFile(join(base, "fixture.json"), JSON.stringify({ behavior, journal, answer }));
  const body = await readFile(join(process.cwd(), "src/app/main/test-support/antigravity-cli-fixture.cjs"), "utf8");
  await writeFile(exe, "#!" + process.execPath + "\n" + body); await chmod(exe, 0o700);
  const launch = () => launchAntigravity(exe, "Synthetic rubric only.", dir);
  return { run: (turn?: AcpTurn, signal = AbortSignal.timeout(4000)) => runAcp(launch, signal, turn),
    rows: async () => (await readFile(journal, "utf8")).trim().split("\n").map(s => JSON.parse(s)), cleanup: () => readdir(dir) };
}
describe.skipIf(process.platform === "win32")("Antigravity ACP v1, fake stdio executable; no account or network", () => {
  it("discovers the account-shaped catalog without a model turn and removes the profile", async () => {
    const f = await fixture();
    vi.stubEnv("GEMINI_API_KEY","fixture-only");
    try {
      const { catalog } = await f.run();
      expect(catalog.models.map(m => m.id)).toEqual(["first","second"]);
      const rows = await f.rows();
      expect(rows.filter(r => r.method).map(r => r.method)).toEqual(["initialize","session/new"]);
      expect(rows[0]).toMatchObject({ambientKey:false, denied:true, prompt:expect.stringContaining("excludeDefaultComponents: true")});
      expect(rows[0].args).toContain("--sandbox");
      expect(rows[0].args).not.toContain("--dangerously-skip-permissions");
      expect(rows[1].params.clientCapabilities).toEqual({});
      expect(rows[2].params.mcpServers).toEqual([]);
      expect(await f.cleanup()).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });
  it("selects the non-default model, durably admits once, preserves ordered content and accepts only answer text", async () => {
    const f = await fixture(), beforeSend = vi.fn(async () => {});
    const content: AcpTurn["content"] = [{ type:"text",text:"A" },{ type:"image", mimeType:"image/png",data:"AAAA" },{ type:"text",text:"B" }];
    expect((await f.run({ ...sample, content, beforeSend })).text).toBe('{"mark":1}');
    const rows = await f.rows();
    expect(rows.filter(r=>r.method==="session/prompt").map(r=>r.params.prompt)).toEqual([content]);
    expect(rows.find(r=>r.method==="session/set_config_option").params.value).toBe("second");
    expect(beforeSend).toHaveBeenCalledTimes(1);
    expect(await f.cleanup()).toEqual([]);
  });
  it("feeds an unmodified structured answer through YapExam’s existing grading validator", async () => {
    const expected = flatReply();
    const f = await fixture("ok", JSON.stringify(expected));
    const returned = await f.run({ ...sample, maxOutputBytes:4096 });
    expect(validateGrade(prepareGrade(flatUnit(),answer("normalized equivalent"),schema),JSON.parse(returned.text!)).finalMarks).toBe(1);
  });
  it.each([["bad-version","unsupported",0],["no-models","model",0],["auth","authentication",0],["stale","model",0],["tool","response",1],["permission","response",1],["switch","response",1],["short","response",1],["drop","response",1]])(
    "fails closed on %s without replay", async (mode, kind, count) => {
      const f = await fixture(String(mode));
      await expect(f.run(sample)).rejects.toMatchObject({kind,message:kind});
      expect((await f.rows()).filter(r=>r.method==="session/prompt")).toHaveLength(Number(count));
      expect(await f.cleanup()).toEqual([]);
    });
  it("holds the boundary against failed durable admission", async () => {
    const f = await fixture(), fault = new Error("admission");
    await expect(f.run({ ...sample, beforeSend:async () => { throw fault; } })).rejects.toBe(fault);
    expect((await f.rows()).some(r=>r.method==="session/prompt")).toBe(false);
  });
  it("bounds output bytes even after partial text", async () => {
    const f = await fixture();
    await expect(f.run({ ...sample, maxOutputBytes:5 })).rejects.toMatchObject({kind:"response"});
    expect(await f.cleanup()).toEqual([]);
  });
  it("cancels a hanging turn and cleans up its process/profile", async () => {
    const f = await fixture("hang"), stop = new AbortController();
    await expect(f.run({...sample,beforeSend:async () => { setTimeout(()=>stop.abort(),100); }},stop.signal)).rejects.toMatchObject({kind:"interrupted"});
    expect(await f.cleanup()).toEqual([]);
  });
  it("distinguishes an elapsed deadline from user cancellation", async () => {
    const f = await fixture("hang");
    await expect(f.run(sample, AbortSignal.timeout(300))).rejects.toMatchObject({kind:"timeout"});
    expect(await f.cleanup()).toEqual([]);
  });
  it("prevents even a subprocess launch under a QA budget or prior abort", async () => {
    const launch = vi.fn(); vi.stubEnv("YAPEXAM_QA_BUDGET_FILE","test");
    try { await expect(runAcp(launch, new AbortController().signal, sample)).rejects.toMatchObject({kind:"unsupported"}); }
    finally { vi.unstubAllEnvs(); }
    await expect(runAcp(launch, AbortSignal.abort(), sample)).rejects.toMatchObject({kind:"interrupted"});
    expect(launch).not.toHaveBeenCalled();
  });
});
