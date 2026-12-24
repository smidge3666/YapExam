import { describe, expect, it, vi } from "vitest";
import { appendFile } from "node:fs/promises";
import { acpFixture as fixture } from "../test-support/acp-fixture.js";
import { AntigravityProvider } from "./provider.js";
import { extractStatusEmail, readAntigravityAccountEmail } from "./process.js";
import { prepareGrade, validateGrade } from "../grading/grader.js";
import { answer, flatReply, flatUnit, schema } from "../test-support/grading-fixture.js";
import { runAcp, type AcpTurn } from "./acp.js";

const sample: AcpTurn = { model: "second", content: [{ type: "text", text: "Grade this synthetic answer" }], maxOutputBytes: 300 };
describe.skipIf(process.platform === "win32")("Antigravity ACP v1, fake stdio executable; no account or network", () => {
  it("does not launch a CLI on unsupported platforms", async () => {
    const verify = vi.fn(), provider = new AntigravityProvider("unavailable", verify), signal = new AbortController().signal;
    expect(await provider.discover(signal)).toMatchObject({ connectionState: "unavailable", models: [] });
    await expect(provider.dispatch({ model: "second", instructions: "", content: [{ type: "text", text: "synthetic" }], signal, maxOutputBytes: 50 })).rejects.toMatchObject({ kind: "route" });
    await expect(provider.startLogin(vi.fn())).rejects.toMatchObject({ kind: "unavailable" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("won't restore a removed catalog when discovery completes late", async () => {
    let done!: () => void;
    const verify = vi.fn(async () => {
      await new Promise<void>(resolve => { done = resolve; });
      throw Error("synthetic discovery failure");
    });
    const p = new AntigravityProvider("disconnected", verify);
    const discovering = p.discover(new AbortController().signal);
    p.reset(); done();
    expect(await discovering).toMatchObject({ connectionState: "disconnected", models: [], lastDiscovery: null });
  });

  it("removal interrupts a pending turn and does not allow it to replay", async () => {
    const f = await fixture("hang"), signal = AbortSignal.timeout(4000);
    await f.provider.discover(signal);
    const input = { model: "second", instructions: "synthetic", content: [{ type: "text" as const, text: "hello" }], signal, maxOutputBytes: 80 };
    await expect(f.provider.dispatch(input, async () => { setTimeout(() => f.provider.reset(), 50); })).rejects.toMatchObject({ kind: "interrupted" });
    await expect(f.provider.dispatch(input)).rejects.toMatchObject({ kind: "route" });
    expect((await f.rows()).filter(row => row.method === "session/prompt")).toHaveLength(1);
    expect(await f.cleanup()).toEqual([]);
  });

  it("advertises server image capability, blocks images on text-only servers, and catches mid-session binary changes", async () => {
    const f = await fixture("text-only"), signal = new AbortController().signal;
    const discovered = await f.provider.discover(signal);
    expect(discovered.models).toMatchObject([
      { id: "first", inputModalities: ["text"] },
      { id: "second", inputModalities: ["text"] },
    ]);
    const input = { model: "second", instructions: "synthetic", content: [{ type: "text" as const, text: "hello" }], signal, maxOutputBytes: 80 };
    await expect(f.provider.dispatch({ ...input, model: "missing" })).rejects.toMatchObject({ kind: "model" });
    await expect(f.provider.dispatch({ ...input, content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] })).rejects.toMatchObject({ kind: "unsupported" });
    const beforeSend = vi.fn();
    await appendFile(f.exe, "\n// changed executable");
    await expect(f.provider.dispatch(input, beforeSend)).rejects.toMatchObject({ kind: "route" });
    expect(beforeSend).not.toHaveBeenCalled();
    expect((await f.rows()).filter(r => r.method === "session/prompt")).toHaveLength(0);
    expect(await f.cleanup()).toEqual([]);
  });

  it("opens Google sign-in URL safely, auto-discovers models after login exits 0, and cleans up temp dirs", async () => {
    const f = await fixture("login-ok");
    const opened: string[] = [];
    const seenStates: string[] = [];
    let releaseConnected!: () => void;
    const connectedStarted = new Promise<void>(resolve => {
      releaseConnected = resolve;
    });
    let allowConnected!: () => void;
    const connectedGate = new Promise<void>(resolve => { allowConnected = resolve; });
    const onConnected = vi.fn(async () => {
      // Provider must stay connecting until onConnected finishes persisting antigravityAdded.
      seenStates.push(f.provider.summary().connectionState);
      releaseConnected();
      await connectedGate;
    });
    await f.provider.startLogin(async url => {
      opened.push(url);
      await f.setBehavior("ok");
    }, onConnected);
    await connectedStarted;
    expect(seenStates).toEqual(["connecting"]);
    expect(f.provider.summary().connectionState).toBe("connecting");
    allowConnected();
    const deadline = Date.now() + 4000;
    while (f.provider.summary().connectionState !== "connected" && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 20));
    }
    expect(opened).toEqual(["https://accounts.google.com/o/oauth2/auth?client_id=fixture&state=synthetic"]);
    expect(f.provider.summary()).toMatchObject({
      connectionState: "connected",
      models: [
        { id: "first", inputModalities: ["text", "image"] },
        { id: "second", inputModalities: ["text", "image"] },
      ],
    });
    expect(onConnected).toHaveBeenCalledTimes(1);
    const rows = await f.rows();
    expect(rows.find(r => r.login)).toMatchObject({ args: ["login"], hasOpenerShim: true });
    expect(rows.find(r => r.spawn && !r.login)).toMatchObject({ unifiedSession: true });
    expect(await f.cleanup()).toEqual([]);
  });

  it("supports cancelling an active login and classifies keyring failures without exposing stderr", async () => {
    const f = await fixture("login-hang");
    const opened: string[] = [];
    await f.provider.startLogin(async url => { opened.push(url); });
    const deadline = Date.now() + 3000;
    while (!f.provider.loginStatus().canOpenBrowser && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 20));
    }
    expect(f.provider.loginStatus()).toMatchObject({ summary: { connectionState: "connecting" }, canOpenBrowser: true, error: null });
    expect(f.provider.loginUrl()).toBe("https://accounts.google.com/o/oauth2/auth?client_id=fixture&state=synthetic");
    await f.provider.cancelLogin();
    expect(f.provider.loginStatus()).toMatchObject({ summary: { connectionState: "disconnected" }, canOpenBrowser: false, error: null });
    expect(await f.cleanup()).toEqual([]);

    const k = await fixture("login-keyring");
    await k.provider.startLogin(vi.fn());
    const kDeadline = Date.now() + 3000;
    while (k.provider.summary().connectionState === "connecting" && Date.now() < kDeadline) {
      await new Promise(r => setTimeout(r, 20));
    }
    expect(k.provider.loginStatus()).toMatchObject({ summary: { connectionState: "authentication" }, error: "keyring" });
    expect(await k.cleanup()).toEqual([]);
  });

  it("discovers the account-shaped catalog without a model turn and removes the profile", async () => {
    const f = await fixture();
    vi.stubEnv("GEMINI_API_KEY", "fixture-only");
    try {
      const { catalog } = await f.run();
      expect(catalog.models.map(m => m.id)).toEqual(["first", "second"]);
      const rows = await f.rows();
      expect(rows.filter(r => r.method).map(r => r.method)).toEqual(["initialize", "session/new"]);
      expect(rows[0]).toMatchObject({ ambientKey: false, denied: true, unifiedSession: true, prompt: expect.stringContaining("excludeDefaultComponents: true") });
      expect(rows[0].args).toContain("--sandbox");
      expect(rows[0].args).toContain("--include-default-customizations=false");
      expect(rows[0].args).not.toContain("--dangerously-skip-permissions");
      expect(rows[1].params.clientCapabilities).toEqual({});
      expect(rows[2].params.mcpServers).toEqual([]);
      expect(await f.cleanup()).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("selects the non-default model, durably admits once, preserves ordered content and accepts only answer text", async () => {
    const f = await fixture(), beforeSend = vi.fn(async () => {});
    const content: AcpTurn["content"] = [{ type: "text", text: "A" }, { type: "image", mimeType: "image/png", data: "AAAA" }, { type: "text", text: "B" }];
    expect((await f.run({ ...sample, content, beforeSend })).text).toBe('{"mark":1}');
    const rows = await f.rows();
    expect(rows.filter(r => r.method === "session/prompt").map(r => r.params.prompt)).toEqual([content]);
    expect(rows.find(r => r.method === "session/set_config_option").params.value).toBe("second");
    expect(beforeSend).toHaveBeenCalledTimes(1);
    expect(await f.cleanup()).toEqual([]);
  });

  it("feeds an unmodified structured answer through YapExam’s existing grading validator", async () => {
    const expected = flatReply();
    const f = await fixture("ok", JSON.stringify(expected));
    const returned = await f.run({ ...sample, maxOutputBytes: 4096 });
    expect(validateGrade(prepareGrade(flatUnit(), answer("normalized equivalent"), schema), JSON.parse(returned.text!)).finalMarks).toBe(1);
  });

  it.each([["bad-version", "unsupported", 0], ["no-models", "model", 0], ["auth", "authentication", 0], ["stale", "model", 0], ["tool", "response", 1], ["permission", "response", 1], ["switch", "response", 1], ["short", "response", 1], ["drop", "response", 1]])(
    "fails closed on %s without replay", async (mode, kind, count) => {
      const f = await fixture(String(mode));
      await expect(f.run(sample)).rejects.toMatchObject({ kind, message: kind });
      expect((await f.rows()).filter(r => r.method === "session/prompt")).toHaveLength(Number(count));
      expect(await f.cleanup()).toEqual([]);
    });

  it("holds the boundary against failed durable admission", async () => {
    const f = await fixture(), fault = new Error("admission");
    await expect(f.run({ ...sample, beforeSend: async () => { throw fault; } })).rejects.toBe(fault);
    expect((await f.rows()).some(r => r.method === "session/prompt")).toBe(false);
  });

  it("bounds output bytes even after partial text", async () => {
    const f = await fixture();
    await expect(f.run({ ...sample, maxOutputBytes: 5 })).rejects.toMatchObject({ kind: "response" });
    expect(await f.cleanup()).toEqual([]);
  });

  it("cancels a hanging turn and cleans up its process/profile", async () => {
    const f = await fixture("hang"), stop = new AbortController();
    await expect(f.run({ ...sample, beforeSend: async () => { setTimeout(() => stop.abort(), 100); } }, stop.signal)).rejects.toMatchObject({ kind: "interrupted" });
    expect(await f.cleanup()).toEqual([]);
  });

  it("distinguishes an elapsed deadline from user cancellation", async () => {
    const f = await fixture("hang");
    await expect(f.run(sample, AbortSignal.timeout(300))).rejects.toMatchObject({ kind: "timeout" });
    expect(await f.cleanup()).toEqual([]);
  });

  it("prevents even a subprocess launch under a QA budget or prior abort", async () => {
    const launch = vi.fn(); vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", "test");
    try { await expect(runAcp(launch, new AbortController().signal, sample)).rejects.toMatchObject({ kind: "unsupported" }); }
    finally { vi.unstubAllEnvs(); }
    await expect(runAcp(launch, AbortSignal.abort(), sample)).rejects.toMatchObject({ kind: "interrupted" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("extracts signed-in email safely and does not misreport non-missing discovery faults as unavailable", async () => {
    expect(extractStatusEmail("Signed in (student@example.com).")).toBe("student@example.com");
    expect(extractStatusEmail("Signed in as alice.smith@school.edu.my\n")).toBe("alice.smith@school.edu.my");
    expect(extractStatusEmail("\u001b[32mSigned in as ansi.user@example.edu\u001b[0m\n")).toBe("ansi.user@example.edu");
    expect(extractStatusEmail("Error: not signed in")).toBeNull();
    expect(await readAntigravityAccountEmail("/nonexistent/agy", new AbortController().signal, undefined, "0".repeat(64))).toBeNull();

    const f = await fixture("no-models");
    const result = await f.provider.discover(new AbortController().signal);
    expect(result.connectionState).toBe("disconnected");
    expect(f.provider.loginStatus().error).toBe("discovery");
    expect(await f.cleanup()).toEqual([]);

    const provider = new AntigravityProvider("disconnected", async () => ({
      exe: "/usr/bin/agy",
      digest: "0".repeat(64),
      launch: () => async () => { throw new Error("unexpected"); },
      readAccountEmail: async () => "user@example.com",
    }));
    expect(provider.summary().accountEmail).toBeUndefined();
  });
});
