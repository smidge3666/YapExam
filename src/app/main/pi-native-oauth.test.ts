import { readFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparePaperStructureCaller } from "./analysis/paper-structure-caller.js";
import { piNativeAuthFile } from "./paths.js";
import { denyNativeAuthContext } from "./pi-native-service.js";
import { PiNativeCredentialStore } from "./pi-native-credentials.js";
import { key, model, access, expired, oauth, device, requestInput, responsesSse, fixture, seed } from "./test-support/pi-native-fixture.js";

vi.mock("electron", () => ({ safeStorage: {} }));
// Prevent any SDK path that ignores the injected transport from reaching a real provider.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Offline test blocked unmocked fetch"); })));
afterEach(() => vi.unstubAllGlobals());

describe("Credential rotation", () => {
  it("keeps the pinned Formatter route through OAuth rotation but invalidates it on a new login", async () => {
    const f = await fixture();
    const { service, id } = await seed(f, "openai", oauth);
    const original = service.get(id)!;
    const summary = vi.spyOn(service, "get");
    const model = original.models[0]!;
    const caller = await preparePaperStructureCaller({
      paths: f.paths, resourcesDir: join(process.cwd(), "resources"),
      global: () => ({ formatter: { model: { providerId: id, modelId: model.id },
        thinking: { kind: "preset", level: model.thinkingLevels![0]! }, temperature: null, maxOutputTokens: null } }),
      subject: async () => ({ roleOverrides: {} }), provider: providerId => service.structureRoute(providerId),
      credential: async () => null, dispatchNative: async (_provider, _input, admit) => {
        await admit?.();
        return { text: "{}", usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: null, cost: null } };
      },
    }, "subject");
    const before = vi.fn(async () => {});
    const send = () => caller.call('{"input":{"pages":[]}}', new AbortController().signal, before, () => {});
    // Rotation writes a new credential timestamp without a user connection change.
    summary.mockReturnValueOnce({ ...original, updatedAt: new Date(Date.parse(original.updatedAt) + 1).toISOString() });
    await expect(send()).resolves.toBe("{}");
    // Even with matching provider metadata, explicit account changes must break the pin.
    await service.saveKey("openai", key);
    summary.mockReturnValueOnce(original);
    await expect(send()).rejects.toMatchObject({ code: "route" });
    expect(before).toHaveBeenCalledTimes(1);
    summary.mockRestore();
  });
  it("serializes SDK OAuth rotation under the store lock and rejects invalidated writes", async () => {
    const f = await fixture(), store = new PiNativeCredentialStore(f.paths, f.storage);
    await store.initialize(["openrouter"]);
    await store.modify("openrouter", async () => expired);
    const id = store.metadata()[0]!.id;
    const provider = openrouterProvider();
    const refresh = vi.fn(async () => ({ ...expired, access: "synthetic-rotated", expires: Date.now() + 3600000 }));
    const models = createModels({ credentials: store, authContext: denyNativeAuthContext });
    models.setProvider({ ...provider, auth: { oauth: { ...provider.auth.oauth!, refresh, toAuth: async credential => ({ apiKey: credential.access }) } } });
    const results = await Promise.all([models.getAuth("openrouter"), models.getAuth("openrouter")]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(results.map(result => result?.auth.apiKey)).toEqual(["synthetic-rotated", "synthetic-rotated"]);
    const pause = f.pause(), modify = store.modify("openrouter", async () => expired);
    const refused = expect(modify).rejects.toMatchObject({ kind: "interrupted" });
    await pause.entered; store.invalidate("openrouter");
    const deleted = store.delete("openrouter"); pause.resume(); await refused; await deleted;
    expect(await store.read("openrouter")).toBeUndefined();
    expect(store.metadata()[0]).toMatchObject({ id, type: null });
  });
});

describe("Sign in with ChatGPT (mocked token endpoint)", () => {
  const token = { access_token: access, refresh_token: "synthetic-refresh", expires_in: 3600,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct", id_token: "synthetic-id-token" };
  it.each(["manual", "callback"] as const)("uses stable identity and persists OAuth through %s", async mode => {
    const f = await fixture(JSON.stringify("urn:uuid:" + device));
    const tokenFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("https://auth.openai.com/api/accounts/oauth/token");
      expect(init?.body).toBeInstanceOf(URLSearchParams);
      expect((init!.body as URLSearchParams).get("grant_type")).toBe("authorization_code");
      expect((init!.body as URLSearchParams).get("client_id")).toBe("synthetic-client");
      return Response.json(token);
    });
    vi.stubGlobal("fetch", tokenFetch);
    let authorization!: URL, callback!: URL;
    const summary = await f.service.connect("openai", {
      notify: event => {
        if (event.type !== "auth_url") return;
        authorization = new URL(event.url);
        callback = new URL(authorization.searchParams.get("redirect_uri")!);
        callback.search = new URLSearchParams({ code: "synthetic-code", client_id: "synthetic-client", state: authorization.searchParams.get("state")! }).toString();
      },
      prompt: prompt => {
        if (prompt.type !== "manual_code") throw new Error("Unexpected prompt");
        if (mode === "manual") return Promise.resolve(callback.href);
        return new Promise((_resolve, reject) => {
          prompt.signal?.addEventListener("abort", () => reject(prompt.signal?.reason), { once: true });
          httpGet(callback, response => response.resume()).on("error", reject);
        });
      },
    });
    expect(authorization.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:" + device);
    expect(authorization.searchParams.get("agent_name_hint")).toBe("YapExam");
    expect(summary).toMatchObject({ authType: "oauth", connectionState: "connected" });
    expect(await readFile(piNativeAuthFile(f.paths, "openai"), "utf8")).not.toContain(access);
    expect(tokenFetch).toHaveBeenCalledOnce();
    f.fetcher.mockImplementationOnce(async url => {
      const request = url as Request, body = await request.json() as Record<string, unknown>;
      expect(request.headers.get("authorization")).toBe("Bearer " + access);
      expect(body).toMatchObject({ store: false, stream: true });
      for (const field of ["temperature", "max_output_tokens", "prompt_cache_key", "prompt_cache_retention"]) expect(body).not.toHaveProperty(field);
      return responsesSse();
    });
    await expect(f.service.dispatch(summary.id, requestInput())).resolves.toMatchObject({ text: "verified answer" });
    f.fetcher.mockResolvedValueOnce(Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "synthetic limit" } }, { status: 429 }));
    await expect(f.service.dispatch(summary.id, requestInput())).rejects.toMatchObject({ kind: "allowance", status: 429 });
    expect(f.service.status(summary.id).state).toBe("connected");
    f.fetcher.mockResolvedValueOnce(Response.json({ error: { message: "synthetic unauthorized" } }, { status: 401 }));
    await expect(f.service.dispatch(summary.id, requestInput())).rejects.toMatchObject({ kind: "permission", status: 401 });
    expect(f.service.status(summary.id)).toMatchObject({ state: "reconnect-required", authType: "oauth" });
    await expect(f.service.dispatch(summary.id, requestInput())).rejects.toMatchObject({ kind: "route" });
  });

  it("refreshes a rotated OpenAI OAuth credential only once for concurrent calls and requires reconnection on failed refresh", async () => {
    const f = await fixture(), seeded = await seed(f, "openai", { ...expired, clientId: "synthetic-client" });
    const tokenFetch = vi.fn<typeof fetch>(async (_url, init) => {
      expect((init?.body as URLSearchParams).get("grant_type")).toBe("refresh_token");
      return Response.json(token);
    });
    vi.stubGlobal("fetch", tokenFetch);
    const results = await Promise.all([seeded.service.dispatch(seeded.id, requestInput()), seeded.service.dispatch(seeded.id, requestInput())]);
    expect(results.map(r => r.text)).toEqual(["verified answer", "verified answer"]);
    expect(tokenFetch).toHaveBeenCalledOnce();
    const bad = await fixture(), failed = await seed(bad, "openai", { ...expired, clientId: "synthetic-client" });
    tokenFetch.mockResolvedValueOnce(Response.json({ error: "synthetic refresh rejected" }, { status: 401 }));
    await expect(failed.service.dispatch(failed.id, requestInput())).rejects.toMatchObject({ kind: "permission" });
    expect(failed.service.status(failed.id).state).toBe("reconnect-required");
    expect(bad.fetcher).not.toHaveBeenCalled();
  });
});
