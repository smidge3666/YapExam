import { eventStream as sse } from "./test-support/loopback.js";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { key, other, providers, choose, model, access, oauth, requestInput, responsesSse, wireResponse, fixture, seed } from "./test-support/pi-native-fixture.js";

vi.mock("electron", () => ({ safeStorage: {} }));
// Prevent any SDK path that ignores the injected transport from reaching a real provider.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Offline test blocked unmocked fetch"); })));
afterEach(() => vi.unstubAllGlobals());

describe("native wire dispatch", () => {
  const protocols = [
    ["openai", "openai-responses"], ["openai-codex", "openai-codex-responses"], ["openrouter", "openai-completions"],
    ["anthropic", "anthropic-messages"], ["google", "google-generative-ai"], ["mistral", "mistral-conversations"], ["radius", "pi-messages"],
  ] as const;
  it.each(protocols)("dispatches text and image through %s (%s)", async (upstream, api) => {
    const f = await fixture(), selected = choose(upstream, api);
    const codexToken = "synthetic." + Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "synthetic-account" } })).toString("base64url") + ".synthetic";
    const { service, id } = upstream === "openai-codex" ? await seed(f, upstream, { ...oauth, access: codexToken, accountId: "synthetic-account" })
      : { service: f.service, id: (await f.service.saveKey(upstream, key)).id };
    const before = vi.fn(async () => {});
    const requests: { request: Request; raw: string; admitted: number }[] = [];
    f.fetcher.mockImplementation(async (url, init) => {
      const request = new Request(url, init);
      const body = Buffer.from(await request.arrayBuffer());
      const raw = (request.headers.get("content-encoding") === "zstd" ? zstdDecompressSync(body) : body).toString("utf8");
      requests.push({ request, raw, admitted: before.mock.calls.length });
      return wireResponse(api);
    });
    for (const images of [false, true]) {
      await expect(service.dispatch(id, requestInput(selected, undefined, images), before)).resolves.toMatchObject({ text: "verified answer", usage: { inputTokens: 10, outputTokens: 2 } });
      const { request, raw, admitted } = requests.at(-1)!;
      expect(admitted).toBe(images ? 2 : 1);
      expect(request.redirect).toBe("error");
      expect(request.method).toBe("POST");
      expect(new URL(request.url).origin).toBe(new URL(selected.baseUrl).origin);
      if (upstream === "google") expect(new URL(request.url).pathname).toContain(selected.id + ":streamGenerateContent");
      else expect(raw).toContain(selected.id);
      if (upstream === "openai-codex") {
        expect(request.headers.get("chatgpt-account-id")).toBe("synthetic-account");
        expect(request.headers.get("authorization")).toBe("Bearer " + codexToken);
      }
      expect(raw).toContain("synthetic question");
      expect(raw).toContain("synthetic instructions");
      if (images) expect(raw).toContain("AQID");
      else expect(raw).not.toContain("AQID");
      if (upstream === "openrouter") expect(JSON.parse(raw).provider.allow_fallbacks).toBe(false);
      if (upstream === "openai") expect(JSON.parse(raw)).toMatchObject({ max_output_tokens: 128, temperature: 0.3, store: false, stream: true });
    }
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });

  it("clamps a role's positive output token limit to the selected model maximum", async () => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key);
    const before = vi.fn(async () => {});
    await expect(f.service.dispatch(id, { ...requestInput(), maxOutputTokens: model.maxTokens + 1 }, before))
      .resolves.toMatchObject({ text: "verified answer" });
    const request = f.fetcher.mock.calls[0]![0] as Request;
    expect(await request.json()).toMatchObject({ max_output_tokens: model.maxTokens });
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(f.service.dispatch(id, { ...requestInput(), maxOutputTokens: invalid }, before)).rejects.toMatchObject({ kind: "route" });
    }
    expect(before).toHaveBeenCalledOnce();
    expect(f.fetcher).toHaveBeenCalledOnce();
  });

  it.each([[401, "permission"], [403, "entitlement"], [404, "model"], [429, "rate_limited"], [500, "server"]] as const)("classifies %s without exposing provider data or retrying", async (status, kind) => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key), before = vi.fn(async () => {});
    f.fetcher.mockResolvedValueOnce(Response.json({ error: { message: "synthetic private body " + key, code: "synthetic" } }, { status, headers: { "retry-after": "2" } }));
    const failure = await f.service.dispatch(id, requestInput(), before).catch(e => e);
    expect(failure).toMatchObject({ kind, status, retryAfterMs: 2000 });
    expect(failure.message).not.toContain(key);
    expect(failure.message).not.toContain("private body");
    expect(f.fetcher).toHaveBeenCalledOnce(); expect(before).toHaveBeenCalledOnce();
  });

  it("blocks unknown models, unsupported images, rejected admission, redirects, incomplete or secret-echo responses", async () => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key);
    const textOnly = providers.find(p => p.id === "cerebras")!.getModels().find(m => !m.input.includes("image"))!;
    const textId = (await f.service.saveKey("cerebras", key)).id;
    await expect(f.service.dispatch(id, { ...requestInput(), model: "unlisted" })).rejects.toMatchObject({ kind: "model" });
    await expect(f.service.dispatch(textId, requestInput(textOnly, undefined, true))).rejects.toMatchObject({ kind: "unsupported" });
    const refusal = new Error("synthetic durable refusal");
    await expect(f.service.dispatch(id, requestInput(), async () => { throw refusal; })).rejects.toBe(refusal);
    expect(f.fetcher).not.toHaveBeenCalled();
    f.fetcher.mockResolvedValueOnce(new Response(null, { status: 302 }));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "route" });
    f.fetcher.mockResolvedValueOnce(sse({ type: "response.created", response: { id: "synthetic" } }));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "response" });
    f.fetcher.mockResolvedValueOnce(responsesSse(key));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "response" });
    f.fetcher.mockResolvedValueOnce(responsesSse("a".repeat(2048)));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "response" });
    expect(f.fetcher).toHaveBeenCalledTimes(4);
  });

  it("aborts in-flight requests on replacement and classifies network and timeout failures", async () => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key);
    f.fetcher.mockRejectedValueOnce(new TypeError("synthetic network failure"));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "network" });
    f.fetcher.mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "timeout" });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    f.fetcher.mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => {
      entered();
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
    }));
    const pending = f.service.dispatch(id, requestInput()), refused = expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    await started; await f.service.saveKey("openai", other); await refused;
    expect(f.service.status(id).state).toBe("connected");
  });

  it("uses OAuth auth-supplied endpoint and headers for Copilot and Kimi", async () => {
    for (const [upstream, credential, expectedOrigin] of [
      ["github-copilot", { ...oauth, access: "tid=synthetic;proxy-ep=proxy.enterprise.githubcopilot.com" }, "https://api.enterprise.githubcopilot.com"],
      ["kimi-coding", oauth, "https://api.kimi.com"],
    ] as const) {
      const f = await fixture(), { service, id } = await seed(f, upstream, credential);
      const selected = choose(upstream, "openai-completions");
      const requests: { request: Request; raw: string }[] = [];
      f.fetcher.mockImplementation(async (url, init) => {
        const request = new Request(url, init);
        requests.push({ request, raw: await request.text() });
        return wireResponse(selected.api);
      });
      for (const images of [false, true]) {
        await expect(service.dispatch(id, requestInput(selected, undefined, images))).resolves.toMatchObject({ text: "verified answer" });
        const { request, raw } = requests.at(-1)!;
        expect(new URL(request.url).origin).toBe(expectedOrigin);
        expect(request.headers.get("authorization")).toBe("Bearer " + credential.access);
        expect(raw).toContain("synthetic question");
        if (images) expect(raw).toContain("AQID");
        else expect(raw).not.toContain("AQID");
      }
      expect(f.fetcher).toHaveBeenCalledTimes(2);
    }
  });
});
