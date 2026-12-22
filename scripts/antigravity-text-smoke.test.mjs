// Offline only. These tests never look up the installed agy or use the desktop keyring.
import { describe, expect, it } from "vitest";
import { chmod, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { trackTempDir } from "../src/app/main/test-support/temp-dirs.ts";
import { oneTurn, production } from "./antigravity-text-smoke.mjs";

describe.skipIf(process.platform !== "linux")("manual ACP smoke admission (fixture executable)", () => {
  it("uses one catalog, one non-default model turn, role-only marker, both receipts, and refuses a replay", async () => {
    const home = await trackTempDir("acp-smoke-proof-"), exe = join(home, "agy"), journal = join(home, "count");
    // Only synthetic protocol/shape: neither user HOME nor real login/profile are read. No fetch, network or real provider.
    const fixture = await readFile(new URL("../src/app/main/test-support/antigravity-cli-fixture.cjs", import.meta.url), "utf8");
    const fake = fixture.replace('const { behavior, journal, answer } = JSON.parse(readFileSync(join(__dirname, "fixture.json")));',
      'const behavior = "ok", journal = ' + JSON.stringify(journal) + '; const marker = readFileSync(".agents/agents/yapexam-role.md","utf8").match(/yap-[0-9a-f-]{36}/)?.[0]; ' +
      'const answer = JSON.stringify({status:"graded",items:[{id:"P1",scope:null,availableMarks:1,awardedMarks:1,reason:marker}],totalAward:1,confidence:1});');
    expect(fake).not.toBe(fixture);
    await writeFile(exe, "#!" + process.execPath + "\n" + fake); await chmod(exe, 0o700);
    const runtime = await production(), messages = [], args = { runtime, home, executable:exe,
      ask: q => Promise.resolve(q.startsWith("This may") ? "ONE SYNTHETIC TEXT TURN" : "second"),
      print: x => messages.push(x), signal:AbortSignal.timeout(10_000) };
    expect(await oneTurn(args)).toContain("TEXT CHECK PASSED for second");
    expect(messages.join("\n")).toMatch(/Binary SHA-256: [a-f0-9]{64}/);
    await expect(oneTurn(args)).rejects.toMatchObject({code:"EEXIST"});
    const events = (await readFile(journal, "utf8")).trim().split("\n").map(JSON.parse);
    expect(events.filter(e => e.method === "session/new")).toHaveLength(2); // fresh process per operation
    expect(events.filter(e => e.method === "session/prompt")).toHaveLength(1);
    expect(JSON.stringify(events.find(e => e.method === "session/prompt"))).not.toMatch(/yap-[0-9a-f-]{36}/);
    expect(events.find(e => e.method === "session/set_config_option")?.params.value).toBe("second");
    expect((await readdir(home)).sort()).toEqual([".yapexam-acp-smoke-admitted",".yapexam-acp-smoke-started","agy","count"]);
  });
  it("does not resolve or launch anything without exact consent", async () => {
    expect(await oneTurn({ runtime:{}, ask:async () => "no" })).toMatch(/no session opened/);
  });
});
