import { describe, expect, it } from "vitest";
import { PiNativeInteractionBroker, validatedOpenRouterBrowserUrl } from "./pi-native-interaction.js";

const callback = "http://127.0.0.1:12345/oauth/callback/12345678-1234-1234-1234-123456789abc";
const url = (callbackUrl = callback) => `https://openrouter.ai/auth?${new URLSearchParams({callback_url:callbackUrl,code_challenge:"a".repeat(43),code_challenge_method:"S256"})}`;
const owner = () => ({ identity: {}, live: () => true });

describe("native interactive authentication boundary", () => {
  it("allows only the exact fixed browser origin and loopback callback", () => {
    expect(validatedOpenRouterBrowserUrl(url())).toBe(url());
    for (const value of [url().replace("openrouter.ai", "openrouter.ai.evil.test"), url("http://0.0.0.0:12345/oauth/callback/12345678-1234-1234-1234-123456789abc"), url()+"&extra=1", url().replace("S256", "plain")]) {
      expect(() => validatedOpenRouterBrowserUrl(value)).toThrow();
    }
  });

  it("projects only fixed text and binds browser/manual actions to the current owner", async () => {
    const b = new PiNativeInteractionBroker(), a = owner(), other = owner();
    const flow = b.begin("openrouter", a);
    flow.notify({type:"progress", message:"SECRET_SENTINEL"});
    flow.notify({type:"auth_url", url:url(), instructions:"SECRET_SENTINEL"});
    const answer = flow.prompt({type:"manual_code", message:"SECRET_SENTINEL", placeholder:"SECRET_SENTINEL"});
    const prompt = b.prompt("openrouter", a)!;
    expect(prompt.kind).toBe("manual");
    expect(prompt.canOpenBrowser).toBe(true);
    expect(JSON.stringify(prompt)).not.toContain("SECRET_SENTINEL");
    expect(JSON.stringify(prompt)).not.toContain("http");
    expect(b.prompt("openrouter", other)).toBeNull();
    expect(() => b.browserUrl("openrouter", prompt.id, other)).toThrow();
    expect(() => b.respond("openrouter", prompt.id, other, "code")).toThrow();
    expect(b.browserUrl("openrouter", prompt.id, a)).toBe(url());
    b.respond("openrouter", prompt.id, a, "code");
    await expect(answer).resolves.toBe("code");
    expect(() => b.respond("openrouter", prompt.id, a, "again")).toThrow();
    b.finish("openrouter", flow);
    expect(b.prompt("openrouter", a)).toBeNull();
  });

  it("rejects pending prompts on cancel and stale interaction IDs on reconnect", async () => {
    const b = new PiNativeInteractionBroker(), a = owner();
    const first = b.begin("openrouter", a);
    const result = first.prompt({type:"manual_code", message:"ignored"});
    const old = b.prompt("openrouter", a)!.id;
    const rejection = expect(result).rejects.toThrow("cancelled");
    b.cancel("openrouter", a);
    await rejection;
    const next = b.begin("openrouter", a);
    next.notify({type:"auth_url", url:url()});
    expect(() => b.browserUrl("openrouter", old, a)).toThrow();
    b.finish("openrouter", first);
    expect(b.prompt("openrouter", a)).not.toBeNull();
    b.dispose();
  });
});
