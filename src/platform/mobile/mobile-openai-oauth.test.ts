import { Buffer as NodeBuffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expect, it, vi } from "vitest";
import type { BridgeEvents, CapacitorBridge } from "./capacitor-bridge.js";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "./fs-backend.js";
import { transformMobileCodexOAuth, transformMobileCodexResponses } from "../../../scripts/mobile-oauth-transform.js";
import type { openaiCodexOAuth } from "../../../node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-codex.js";
import { trackTempDir } from "../../app/main/test-support/temp-dirs.js";

// Bundle the actual service, interaction broker and pinned OpenAI provider with
// mobile's static aliases, rather than mocking the SDK or using Node's HTTP server.
async function withMobileOAuth(scenario: "login" | "reconnect" | "codex") {
  const project = fileURLToPath(new URL("../../../", import.meta.url));
  const shim = (name: string) => resolve(project, "src/platform/mobile/shims", name + ".ts");
  const outdir = await trackTempDir("mobile-openai-oauth-");
  await build({
    stdin: {
      resolveDir: project,
      contents: `
        export { openaiCodexOAuth } from "./node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-codex.js";
        export { extractAccountId } from "./node_modules/@earendil-works/pi-ai/dist/api/openai-codex-responses.js";
        export { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";
        export { PiNativeService, PiNativeFault } from "./src/app/main/pi-native-service.ts";
        export { PiNativeInteractionBroker } from "./src/app/main/pi-native-interaction.ts";
        export { PiNativeCredentialStore } from "./src/app/main/pi-native-credentials.ts";
        export { appPaths, piNativeAuthFile, piNativeDeviceIdFile } from "./src/app/main/paths.ts";
        export { createCapacitorNativePlugin } from "./src/platform/mobile/capacitor-native-plugin.ts";
        export { createCapacitorFsBackend } from "./src/platform/mobile/capacitor-fs-backend.ts";
        export { setMobileFsBackend } from "./src/platform/mobile/shims/node-fs-promises.ts";
        export { installMobileGlobals } from "./src/platform/mobile/globals.ts";
      `,
    },
    alias: {
      ...Object.fromEntries(["crypto", "path", "http", "fs", "fs/promises", "util", "async_hooks", "diagnostics_channel", "timers/promises", "zlib"].map(
        name => ["node:" + name, shim("node-" + name.replace("/", "-").replaceAll("_", "-"))])),
      "@shared": resolve(project, "src/shared"),
    },
    plugins: [{
      name: "mobile-auth-context",
      setup(builder) {
        builder.onResolve({ filter: /(?:provider-env|context)\.js$/ }, args => {
          if (args.importer.includes("/pi-ai/dist/") &&
              (args.path.endsWith("provider-env.js") || args.path.endsWith("auth/context.js"))) return { path: shim("pi-auth-mobile") };
        });
        builder.onResolve({ filter: /(?:safe-storage|qa-budget|bedrock-converse-stream)\.js$/ }, args => {
          if (args.importer.includes("/src/app/main/")) {
            if (args.path.endsWith("safe-storage.js")) return { path: shim("electron-unavailable") };
            if (args.path.endsWith("qa-budget.js")) return { path: shim("qa-budget-disabled") };
          }
          if (args.path.endsWith("bedrock-converse-stream.js")) return { path: shim("electron-unavailable") };
        });
        builder.onLoad({ filter: /\/pi-ai\/dist\/auth\/oauth\/openai-codex\.js$/ }, async args => {
          return { contents: transformMobileCodexOAuth(await readFile(args.path, "utf8")), loader: "js" };
        });
        builder.onLoad({ filter: /\/pi-ai\/dist\/api\/openai-codex-responses\.js$/ }, async args => {
          // Expose the pinned module's private request-path extractor for this offline test only.
          const contents = transformMobileCodexResponses(await readFile(args.path, "utf8"));
          return { contents: contents + "\nexport { extractAccountId };", loader: "js" };
        });
      },
    }],
    bundle: true, platform: "browser", format: "esm", splitting: true, outdir,
    outExtension: { ".js": ".mjs" },
    entryNames: "entry",
  });
  const moduleUrl = pathToFileURL(resolve(outdir, "entry.mjs")).href;
  const mobile = await import(/* @vite-ignore */ moduleUrl) as {
    openaiCodexOAuth: typeof openaiCodexOAuth;
    extractAccountId: (token: string) => string;
    registerLazyOAuthFlows: typeof import("@earendil-works/pi-ai/lazy-oauth").registerLazyOAuthFlows;
    PiNativeService: typeof import("../../app/main/pi-native-service.js").PiNativeService;
    PiNativeFault: typeof import("../../app/main/pi-native-service.js").PiNativeFault;
    PiNativeInteractionBroker: typeof import("../../app/main/pi-native-interaction.js").PiNativeInteractionBroker;
    PiNativeCredentialStore: typeof import("../../app/main/pi-native-credentials.js").PiNativeCredentialStore;
    appPaths: typeof import("../../app/main/paths.js").appPaths;
    piNativeAuthFile: typeof import("../../app/main/paths.js").piNativeAuthFile;
    piNativeDeviceIdFile: typeof import("../../app/main/paths.js").piNativeDeviceIdFile;
    createCapacitorNativePlugin: typeof import("./capacitor-native-plugin.js").createCapacitorNativePlugin;
    createCapacitorFsBackend: typeof import("./capacitor-fs-backend.js").createCapacitorFsBackend;
    setMobileFsBackend: typeof import("./shims/node-fs-promises.js").setMobileFsBackend;
    installMobileGlobals: typeof import("./globals.js").installMobileGlobals;
  };
  const listeners = new Map<keyof BridgeEvents, Set<(event: never) => void>>();
  function emit<K extends keyof BridgeEvents>(name: K, event: BridgeEvents[K]) {
    for (const listener of [...listeners.get(name) ?? []]) listener(event as never);
  }
  const disk = new MemoryMobileFsBackend();
  let plaintext = "";
  const encrypted = "Zml4dHVyZS1jaXBoZXJ0ZXh0";
  const syntheticToken = {
    access_token: "fixture-access", refresh_token: "fixture-refresh", id_token: "fixture-id",
    scope: "openid chatgpt.tokens.use.direct", expires_in: 3600,
  };
  let rejectedToken = false;
  let responseBytes = NodeBuffer.alloc(0), offset = 0;
  const bridge = {
    async addListener<K extends keyof BridgeEvents>(name: K, callback: (event: BridgeEvents[K]) => void) {
      let set = listeners.get(name);
      if (!set) listeners.set(name, set = new Set());
      set.add(callback as (event: never) => void);
      return { remove: async () => { set.delete(callback as (event: never) => void); } };
    },
    fsStat: async ({ path }: { path: string }) => disk.stat(path),
    fsMkdir: async ({ path, mode }: { path: string; mode: number }) => disk.mkdir(path, mode),
    fsReadFile: async ({ path }: { path: string }) => ({ bytes: NodeBuffer.from(disk.readFile(path)).toString("base64") }),
    fsWriteFile: async ({ path, bytes, mode }: { path: string; bytes: string; mode: number }) => disk.writeFile(path, NodeBuffer.from(bytes, "base64"), mode),
    fsRename: async ({ from, to }: { from: string; to: string }) => disk.rename(from, to),
    fsRm: async ({ path, recursive }: { path: string; recursive: boolean }) => disk.rm(path, recursive),
    keystoreDescribe: async () => ({ available: true, weak: false, backend: "not_linux" as const }),
    keystoreEncrypt: vi.fn(async ({ plaintext: value }: { plaintext: string }) => { plaintext = value; return { blob: encrypted }; }),
    keystoreDecrypt: async ({ blob }: { blob: string }) => {
      expect(blob).toBe(encrypted);
      return { plaintext, shouldReEncrypt: false };
    },
    loopbackListen: vi.fn(async ({ port }: Parameters<CapacitorBridge["loopbackListen"]>[0]) => ({ port })),
    loopbackRespond: vi.fn(async (_options: Parameters<CapacitorBridge["loopbackRespond"]>[0]) => {}),
    loopbackClose: vi.fn(async () => {}),
    loopbackCloseAllConnections: vi.fn(async () => {}),
    openExternalUrl: vi.fn(async (_options: { url: string }) => {}),
    httpOpen: vi.fn(async (request: Parameters<CapacitorBridge["httpOpen"]>[0]) => {
      // Synthetic responses only. No native or Node network call is possible.
      responseBytes = NodeBuffer.from(JSON.stringify(rejectedToken ? { error: "fixture-rejected" } : syntheticToken));
      offset = 0;
      emit("http:headers", {
        id: request.id, status: rejectedToken ? 400 : 200, statusText: "",
        headers: { "content-type": ["application/json"] },
      });
    }),
    httpPull: vi.fn(async ({ id }: { id: string }) => {
      if (offset >= responseBytes.length) emit("http:end", { id });
      else {
        const chunk = responseBytes.subarray(offset, offset + 23);
        offset += chunk.length;
        emit("http:chunk", { id, data: chunk.toString("base64") });
      }
    }),
    httpAbort: vi.fn(async () => {}),
  } satisfies Partial<CapacitorBridge>;
  const native = mobile.createCapacitorNativePlugin(bridge as unknown as CapacitorBridge);
  const syncRename = vi.fn((from: string, to: string) => { disk.renameSync(from, to); return ""; });
  mobile.setMobileFsBackend(mobile.createCapacitorFsBackend(bridge as unknown as CapacitorBridge, { renameSync: syncRename }));
  const processDescriptor = Object.getOwnPropertyDescriptor(globalThis, "process")!;
  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch")!;
  const unexpectedFetch = vi.fn(async () => { throw new Error("Unexpected web fetch refused"); });
  Object.defineProperty(globalThis, "fetch", { ...fetchDescriptor, value: unexpectedFetch });
  const restore = mobile.installMobileGlobals(native);
  // Keep Vitest's own process object while exercising browser Buffer + fetch.
  Object.defineProperty(globalThis, "process", processDescriptor);
  const broker = new mobile.PiNativeInteractionBroker();
  const owner = { identity: {}, live: () => true };
  let serviceToDispose: InstanceType<typeof mobile.PiNativeService> | undefined;
  try {
    // Same registration as mobile main.ts; the real provider lazily imports the
    // pinned flow through the registered bundle loader.
    mobile.registerLazyOAuthFlows();
    const paths = mobile.appPaths(MOBILE_DATA_ROOT);
    const service = serviceToDispose = new mobile.PiNativeService(paths, native.credentials);
    async function login() {
      const launches = bridge.openExternalUrl.mock.calls.length;
      const interaction = broker.begin("openai", owner, url => native.openExternalUrl(url));
      const pending = service.connect("openai", interaction).finally(() => broker.finish("openai", interaction));
      // Avoid an unhandled rejection while the fake browser drives the callback.
      void pending.catch(() => undefined);
      try {
        await Promise.race([
          pending.then(() => { throw new Error("Login completed before callback"); }),
          vi.waitFor(() => expect(bridge.openExternalUrl).toHaveBeenCalledTimes(launches + 1), { timeout: 5_000 }),
        ]);
        expect(service.status("openai").state).toBe("connecting");
        const prompt = broker.prompt("openai", owner)!;
        expect(prompt.kind).toBe("info");
        expect(() => broker.browserUrl("openai", prompt.id, owner)).toThrow();
        expect(() => broker.respond("openai", prompt.id, owner, "response")).toThrow();
        const url = new URL(bridge.openExternalUrl.mock.calls.at(-1)![0].url);
        expect(JSON.stringify(prompt)).not.toContain(url.href);
        // The mobile synchronous filesystem fallback throws ENOSYS. The actual
        // service must preload the identity before Pi asks for it synchronously.
        const deviceFile = mobile.piNativeDeviceIdFile(paths);
        const deviceId = new TextDecoder().decode(disk.readFile(deviceFile));
        expect(deviceId).toMatch(/^[0-9a-f-]{36}$/);
        expect(disk.stat(deviceFile).mode).toBe(0o600);
        expect(url.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:" + deviceId);
        expect(bridge.openExternalUrl).toHaveBeenLastCalledWith({ url: url.href });
        const id = bridge.loopbackListen.mock.calls.at(-1)![0].id;
        const send = (requestId: string, state: string) => emit("loopback:request", {
          id, requestId, method: "GET", answered: requestId === "correct",
          url: "/auth/callback?" + new URLSearchParams({ state, client_id: "fixture-client", code: "fixture-code" }),
        });
        const previousRequests = bridge.httpOpen.mock.calls.length;
        send("wrong", "not-the-state");
        await vi.waitFor(() => expect(bridge.loopbackRespond).toHaveBeenCalledWith(expect.objectContaining({ requestId: "wrong", status: 400 })), { timeout: 5_000 });
        expect(bridge.httpOpen).toHaveBeenCalledTimes(previousRequests);
        send("correct", url.searchParams.get("state")!);
        expect(bridge.loopbackRespond).not.toHaveBeenCalledWith(expect.objectContaining({ requestId: "correct" }));
        await vi.waitFor(() => expect(bridge.httpOpen).toHaveBeenCalledTimes(previousRequests + 1), { timeout: 5_000 });
        const post = bridge.httpOpen.mock.calls.at(-1)![0];
        expect(post).toMatchObject({
          url: "https://auth.openai.com/api/accounts/oauth/token", method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        });
        const form = new URLSearchParams(NodeBuffer.from(post.body!, "base64").toString("utf8"));
        expect(Object.fromEntries(form)).toMatchObject({
          grant_type: "authorization_code", client_id: "fixture-client", code: "fixture-code",
          redirect_uri: "http://127.0.0.1:1455/auth/callback", resource: "https://api.openai.com/v1",
        });
        expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
        return { pending };
      } catch (error) {
        broker.cancel("openai", owner);
        await pending.catch(() => undefined);
        throw error;
      }
    }

    if (scenario === "codex") {
      // Codex is a separate provider from OpenAI ChatGPT subscription login.
      // Exercise both the pinned OAuth refresh path and the actual Responses
      // account extraction used for model requests. Non-ASCII in the account ID
      // itself ensures that byte decoding cannot silently corrupt the claim.
      const accountId = "fixture-account-é";
      const claim = { "https://api.openai.com/auth": { chatgpt_account_id: accountId }, fixture: "???>?>?>???é" };
      const payload = NodeBuffer.from(JSON.stringify(claim)).toString("base64url");
      expect(payload).toContain("-");
      expect(payload).toContain("_");
      expect(payload.length % 4).not.toBe(0);
      expect(() => atob(payload)).toThrow();
      rejectedToken = false;
      syntheticToken.access_token = `e30.${payload}.fixture`;
      const codex = await mobile.openaiCodexOAuth.refresh({ type: "oauth", access: "fixture-old", refresh: "fixture-refresh", expires: 0 }, new AbortController().signal);
      expect(codex).toMatchObject({ type: "oauth", accountId });
      expect(mobile.extractAccountId(syntheticToken.access_token)).toBe(accountId);
      const invalidUtf8 = NodeBuffer.concat([
        NodeBuffer.from('{"https://api.openai.com/auth":{"chatgpt_account_id":"'),
        NodeBuffer.from([0xff]), NodeBuffer.from('"}}'),
      ]).toString("base64url");
      for (const invalidPayload of ["", "a", payload + "=", payload + "\n", payload.replace(/-/g, "+"), invalidUtf8]) {
        syntheticToken.access_token = `e30.${invalidPayload}.fixture`;
        expect(() => mobile.extractAccountId(syntheticToken.access_token)).toThrow("Failed to extract accountId from token");
        await expect(mobile.openaiCodexOAuth.refresh({ type: "oauth", access: "fixture-old", refresh: "fixture-refresh", expires: 0 }, new AbortController().signal)).rejects.toThrow("Failed to extract accountId from token");
      }
    } else {
      const { pending } = await login();
      const connection = await pending;
      expect(connection).toMatchObject({ upstreamId: "openai", authType: "oauth", connectionState: "connected" });
      expect(connection.models.length).toBeGreaterThan(0);
      expect(service.get(connection.id)).toEqual(connection);
      expect(service.status("openai")).toMatchObject({ state: "connected", providerId: connection.id });
      expect(broker.prompt("openai", owner)).toBeNull();
      const recordPath = mobile.piNativeAuthFile(paths, "openai");
      expect(disk.stat(recordPath).mode).toBe(0o600);
      const record = new TextDecoder().decode(disk.readFile(recordPath));
      expect(record).not.toContain("fixture-access");
      expect(record).toContain(encrypted);
      expect(syncRename).toHaveBeenCalledOnce();
      const reopened = new mobile.PiNativeCredentialStore(paths, native.credentials);
      await reopened.initialize(["openai"]);
      expect(await reopened.read("openai")).toMatchObject({ type: "oauth", access: "fixture-access", refresh: "fixture-refresh", clientId: "fixture-client" });
      await vi.waitFor(() => expect(bridge.loopbackClose).toHaveBeenCalledOnce(), { timeout: 5_000 });

      if (scenario === "reconnect") {
        rejectedToken = true;
        const second = await login();
        await expect(second.pending).rejects.toBeInstanceOf(mobile.PiNativeFault);
        await expect(second.pending).rejects.toMatchObject({ kind: "permission", message: "Native provider authentication failed." });
        expect(service.get(connection.id)).toEqual(connection);
        expect(broker.prompt("openai", owner)).toBeNull();
        expect(bridge.keystoreEncrypt).toHaveBeenCalledOnce();
        expect(syncRename).toHaveBeenCalledOnce();
        expect(new TextDecoder().decode(disk.readFile(recordPath))).toBe(record);
        await vi.waitFor(() => expect(bridge.loopbackClose).toHaveBeenCalledTimes(2), { timeout: 5_000 });
        expect(bridge.httpOpen).toHaveBeenCalledTimes(2);
      }
    }
    expect(unexpectedFetch).not.toHaveBeenCalled();
  } finally {
    broker.dispose();
    serviceToDispose?.dispose();
    restore();
    Object.defineProperty(globalThis, "fetch", fetchDescriptor);
    mobile.setMobileFsBackend(undefined);
  }
}

it("exchanges a valid OpenAI callback over native HTTPS and commits protected credentials", () => withMobileOAuth("login"), 20_000);
it("keeps protected credentials unchanged after a rejected reconnect", () => withMobileOAuth("reconnect"), 20_000);
it("decodes Codex account claims and refuses malformed payloads during refresh", () => withMobileOAuth("codex"), 20_000);

it("fails the mobile Codex Responses transform when the pinned snippet changes or is duplicated", async () => {
  const code = await readFile(new URL("../../../node_modules/@earendil-works/pi-ai/dist/api/openai-codex-responses.js", import.meta.url), "utf8");
  const snippet = 'const payload = JSON.parse(atob(parts[1]));';
  expect(transformMobileCodexResponses(code)).not.toContain(snippet);
  expect(() => transformMobileCodexResponses(code.replace(snippet, "const payload = {};"))).toThrow("Mobile Codex SDK contract changed.");
  expect(() => transformMobileCodexResponses(code + "\n" + snippet)).toThrow("Mobile Codex SDK contract changed.");
});
