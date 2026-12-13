import { describe, expect, it, vi } from "vitest";
import { PiNativeInteractionBroker, validatedNativeBrowserUrl } from "./pi-native-interaction.js";

const url = "https://auth.example.test/authorize?state=STATE_SENTINEL";
const owner = () => ({ identity: {}, live: () => true });

describe("native interactive authentication boundary", () => {
  it("allows HTTPS browser URLs and rejects invalid schemes, malformed URLs and embedded credentials", () => {
    expect(validatedNativeBrowserUrl(url)).toBe(url);
    expect(validatedNativeBrowserUrl("https://github.com/login/device")).toBe("https://github.com/login/device");
    for (const value of ["http://localhost:1455", "file:///tmp/example", "javascript:alert(1)", "https://user@auth.example.test", "https://user:pass@auth.example.test", "not a URL"]) {
      expect(() => validatedNativeBrowserUrl(value)).toThrow("cancelled");
    }
  });

  it("projects fixed browser/manual messages and binds actions to the live owner and current step", async () => {
    const b = new PiNativeInteractionBroker(), a = owner(), other = owner();
    const flow = b.begin("openai", a);
    flow.notify({ type: "progress", message: "SECRET_SENTINEL" });
    expect(JSON.stringify(b.prompt("openai", a))).not.toContain("SECRET_SENTINEL");
    flow.notify({ type: "auth_url", url, instructions: "SECRET_SENTINEL" });
    const browser = b.prompt("openai", a)!;
    expect(browser.kind).toBe("browser");
    const answer = flow.prompt({ type: "manual_code", message: "SECRET_SENTINEL", placeholder: "SECRET_SENTINEL" });
    const prompt = b.prompt("openai", a)!;
    expect(prompt.kind).toBe("manual");
    expect(prompt.canOpenBrowser).toBe(true);
    expect(JSON.stringify(prompt)).not.toMatch(/SECRET_SENTINEL|STATE_SENTINEL|https:/);
    expect(b.prompt("openai", other)).toBeNull();
    expect(() => b.browserUrl("openai", prompt.id, other)).toThrow();
    expect(() => b.respond("openai", prompt.id, other, "code")).toThrow();
    expect(() => b.cancel("openai", other)).toThrow();
    expect(() => b.browserUrl("openai", browser.id, a)).toThrow();
    expect(b.browserUrl("openai", prompt.id, a)).toBe(url);
    expect(() => b.respond("openai", prompt.id, a, "")).toThrow();
    b.respond("openai", prompt.id, a, "http://127.0.0.1:1455/auth/callback?code=example");
    await expect(answer).resolves.toContain("code=example");
    expect(() => b.respond("openai", prompt.id, a, "again")).toThrow();
    expect(() => b.browserUrl("openai", prompt.id, a)).toThrow();
    b.finish("openai", flow);
    expect(b.prompt("openai", a)).toBeNull();
  });

  it("bounds automatic browser and exchange waits and ignores a late failure after retry", async () => {
    vi.useFakeTimers();
    const b = new PiNativeInteractionBroker(), a = owner();
    try {
      let fail!: (error: unknown) => void;
      const first = b.begin("openai", a, () => new Promise((_, reject) => { fail = reject; }));
      first.notify({ type: "auth_url", url });
      const wait = expect(first.prompt({ type: "manual_code", message: "" })).rejects.toThrow("cancelled");
      vi.advanceTimersByTime(165_000);
      await wait;
      expect(first.signal?.reason).toBe("timeout");
      b.finish("openai", first);
      const retry = b.begin("openai", a, async () => {});
      fail({ code: "E_CANCELLED" });
      await Promise.resolve();
      expect(retry.signal?.aborted).toBe(false);
      retry.notify({ type: "progress", message: "" });
      vi.advanceTimersByTime(60_000);
      expect(retry.signal?.reason).toBe("timeout");
      b.finish("openai", retry);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      b.dispose();
      vi.useRealTimers();
    }
  });

  it("validates device verification URLs and only permits explicit owner-bound copying", () => {
    const b = new PiNativeInteractionBroker(), a = owner(), other = owner();
    const flow = b.begin("github-copilot", a);
    expect(() => flow.notify({ type: "device_code", userCode: "ABCD-EFGH", verificationUri: "file:///tmp/test" })).toThrow();
    flow.notify({ type: "device_code", userCode: "ABCD-EFGH", verificationUri: url });
    const prompt = b.prompt("github-copilot", a)!;
    expect(prompt).toMatchObject({ kind: "device", userCode: "ABCD-EFGH", canOpenBrowser: true, canCopyCode: true });
    expect(JSON.stringify(prompt)).not.toContain(url);
    expect(b.deviceCode("github-copilot", prompt.id, a)).toBe("ABCD-EFGH");
    expect(() => b.deviceCode("github-copilot", prompt.id, other)).toThrow();
    expect(b.browserUrl("github-copilot", prompt.id, a)).toBe(url);
    flow.notify({ type: "device_code", userCode: "IJKL-MNOP", verificationUri: url, openBrowserOnConfirm: false, copyCodeOnConfirm: false });
    const next = b.prompt("github-copilot", a)!;
    expect(() => b.deviceCode("github-copilot", prompt.id, a)).toThrow();
    expect(() => b.deviceCode("github-copilot", next.id, a)).toThrow();
    expect(() => b.browserUrl("github-copilot", next.id, a)).toThrow();
    b.dispose();
  });

  it("supports select, optional text and secret responses, rejecting invalid options and blank secrets", async () => {
    const b = new PiNativeInteractionBroker(), a = owner();
    const flow = b.begin("github-copilot", a);
    const choice = flow.prompt({ type: "select", message: "Choose a method", options: [{ id: "browser", label: "Browser" }, { id: "device", label: "Device" }] });
    const select = b.prompt("github-copilot", a)!;
    expect(select).toMatchObject({ kind: "select", options: [{ id: "browser", label: "Browser" }, { id: "device", label: "Device" }] });
    expect(() => b.respond("github-copilot", select.id, a, "invalid")).toThrow();
    b.respond("github-copilot", select.id, a, "device");
    await expect(choice).resolves.toBe("device");
    const domain = flow.prompt({ type: "text", message: "GitHub Enterprise URL/domain (blank for github.com)" });
    const text = b.prompt("github-copilot", a)!;
    expect(text).toMatchObject({ kind: "text", allowEmpty: true });
    expect(() => b.respond("github-copilot", select.id, a, "device")).toThrow();
    b.respond("github-copilot", text.id, a, "");
    await expect(domain).resolves.toBe("");
    const secret = flow.prompt({ type: "secret", message: "Enter secret" });
    const secretPrompt = b.prompt("github-copilot", a)!;
    expect(secretPrompt.kind).toBe("secret");
    expect(() => b.respond("github-copilot", secretPrompt.id, a, " ")).toThrow();
    expect(() => b.respond("github-copilot", secretPrompt.id, a, "bad\nkey")).toThrow();
    b.respond("github-copilot", secretPrompt.id, a, "synthetic-secret");
    await expect(secret).resolves.toBe("synthetic-secret");
    expect(b.prompt("github-copilot", a)).toBeNull();
    flow.notify({ type: "info", message: `Follow instructions at ${url}`, links: [{ url }] });
    const info = b.prompt("github-copilot", a)!;
    expect(info).toMatchObject({ kind: "info", message: "Follow instructions at [link omitted]" });
    expect(JSON.stringify(info)).not.toContain("STATE_SENTINEL");
    expect(() => b.browserUrl("github-copilot", info.id, a)).toThrow();
    b.dispose();
  });

  it("rejects pending prompts on per-prompt abort, cancel and disposal and never lets an old flow finish a replacement", async () => {
    const b = new PiNativeInteractionBroker(), a = owner();
    const first = b.begin("openai-codex", a);
    const controller = new AbortController();
    const manual = first.prompt({ type: "manual_code", message: "ignored", signal: controller.signal });
    const aborted = expect(manual).rejects.toThrow("cancelled");
    controller.abort();
    await aborted;
    expect(b.prompt("openai-codex", a)).toBeNull();
    expect(b.active("openai-codex", a)).toBe(true);
    const result = first.prompt({ type: "secret", message: "ignored" });
    const old = b.prompt("openai-codex", a)!.id;
    const rejection = expect(result).rejects.toThrow("cancelled");
    b.cancel("openai-codex", a);
    await rejection;
    expect(first.signal?.aborted).toBe(true);
    const next = b.begin("openai-codex", a);
    next.notify({ type: "auth_url", url });
    expect(() => b.browserUrl("openai-codex", old, a)).toThrow();
    b.finish("openai-codex", first);
    expect(b.prompt("openai-codex", a)).not.toBeNull();
    const pending = next.prompt({ type: "manual_code", message: "ignored" });
    const disposed = expect(pending).rejects.toThrow("cancelled");
    b.dispose();
    await disposed;
  });

  it("rejects actions from owners no longer live", () => {
    const b = new PiNativeInteractionBroker();
    let live = true;
    const a = { identity: {}, live: () => live };
    const flow = b.begin("openai", a);
    flow.notify({ type: "auth_url", url });
    const prompt = b.prompt("openai", a)!;
    live = false;
    expect(b.prompt("openai", a)).toBeNull();
    expect(() => b.browserUrl("openai", prompt.id, a)).toThrow();
    expect(() => b.cancel("openai", a)).toThrow();
    expect(() => flow.notify({ type: "progress", message: "ignored" })).toThrow();
    b.finish("openai", flow);
    expect(flow.signal?.aborted).toBe(true);
  });
});
