import { Buffer as NodeBuffer } from "node:buffer";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it, vi } from "vitest";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import type { BridgeEvents, CapacitorBridge } from "./capacitor-bridge.js";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "./fs-backend.js";

// Bundle the actual pinned OpenAI login and credential-store implementation with
// mobile's static aliases, rather than mocking the SDK or using Node's HTTP server.
it("exchanges a valid OpenAI callback over native HTTPS and commits protected credentials", async () => {
  const project = fileURLToPath(new URL("../../../", import.meta.url));
  const shim = (name: string) => resolve(project, "src/platform/mobile/shims", name + ".ts");
  const built = await build({
    stdin: {
      resolveDir: project,
      contents: `
        export { openaiChatGPTOAuth } from "./node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-chatgpt.js";
        export { createModels } from "./node_modules/@earendil-works/pi-ai/dist/models.js";
        export { PiNativeCredentialStore, ensureNativeDeviceId } from "./src/app/main/pi-native-credentials.ts";
        export { appPaths, piNativeAuthFile } from "./src/app/main/paths.ts";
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
      },
    }],
    bundle: true, platform: "browser", format: "esm", write: false,
  });
  const moduleUrl = "data:text/javascript;base64," + NodeBuffer.from(built.outputFiles[0]!.text).toString("base64");
  const mobile = await import(/* @vite-ignore */ moduleUrl) as {
    openaiChatGPTOAuth: typeof import("../../../node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-chatgpt.js").openaiChatGPTOAuth;
    createModels: typeof import("@earendil-works/pi-ai").createModels;
    PiNativeCredentialStore: typeof import("../../app/main/pi-native-credentials.js").PiNativeCredentialStore;
    ensureNativeDeviceId: typeof import("../../app/main/pi-native-credentials.js").ensureNativeDeviceId;
    appPaths: typeof import("../../app/main/paths.js").appPaths;
    piNativeAuthFile: typeof import("../../app/main/paths.js").piNativeAuthFile;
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
  const restore = mobile.installMobileGlobals(native);
  // Keep Vitest's own process object while exercising browser Buffer + fetch.
  Object.defineProperty(globalThis, "process", processDescriptor);
  try {
    const paths = mobile.appPaths(MOBILE_DATA_ROOT);
    const store = new mobile.PiNativeCredentialStore(paths, native.credentials);
    await store.initialize(["openai"]);
    const deviceId = await mobile.ensureNativeDeviceId(paths);
    const models = mobile.createModels({ credentials: store });
    // The real Models.login() owns the credential mutation; only provider
    // inventory/model APIs unrelated to this login are omitted.
    models.setProvider({ id: "openai", name: "OpenAI", auth: { oauth: mobile.openaiChatGPTOAuth } } as Parameters<typeof models.setProvider>[0]);
    async function login() {
      let authorization: URL | undefined;
      const controller = new AbortController();
      const interaction: AuthInteraction = {
        signal: controller.signal,
        notify(event) {
          if (event.type === "auth_url") authorization = new URL(event.url);
        },
        prompt: prompt => new Promise((_resolve, reject) => {
          prompt.signal?.addEventListener("abort", () => reject(new Error("fixture prompt closed")), { once: true });
        }),
      };
      const pending = models.login("openai", "oauth", interaction, { getDeviceId: () => deviceId, agentName: "YapExam" });
      // Avoid an unhandled rejection while the fake browser drives the callback.
      void pending.catch(() => undefined);
      try {
        await vi.waitFor(() => expect(authorization).toBeDefined());
        const url = authorization!;
        await native.openExternalUrl(url.href);
        const id = bridge.loopbackListen.mock.calls.at(-1)![0].id;
        const send = (requestId: string, state: string) => emit("loopback:request", {
          id, requestId, method: "GET",
          url: "/auth/callback?" + new URLSearchParams({ state, client_id: "fixture-client", code: "fixture-code" }),
        });
        send("wrong", "not-the-state");
        await vi.waitFor(() => expect(bridge.loopbackRespond).toHaveBeenCalledWith(expect.objectContaining({ requestId: "wrong", status: 400 })));
        const previousRequests = bridge.httpOpen.mock.calls.length;
        send("correct", url.searchParams.get("state")!);
        await vi.waitFor(() => expect(bridge.loopbackRespond).toHaveBeenCalledWith(expect.objectContaining({ requestId: "correct", status: 200 })));
        await vi.waitFor(() => expect(bridge.httpOpen).toHaveBeenCalledTimes(previousRequests + 1));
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
        controller.abort();
        await pending.catch(() => undefined);
        throw error;
      }
    }

    const { pending } = await login();
    expect(await pending).toMatchObject({ type: "oauth", access: "fixture-access", refresh: "fixture-refresh", clientId: "fixture-client" });
    const recordPath = mobile.piNativeAuthFile(paths, "openai");
    expect(disk.stat(recordPath).mode).toBe(0o600);
    const record = new TextDecoder().decode(disk.readFile(recordPath));
    expect(record).not.toContain("fixture-access");
    expect(record).toContain(encrypted);
    expect(syncRename).toHaveBeenCalledOnce();
    const reopened = new mobile.PiNativeCredentialStore(paths, native.credentials);
    await reopened.initialize(["openai"]);
    expect(await reopened.read("openai")).toMatchObject({ access: "fixture-access", refresh: "fixture-refresh" });
    await vi.waitFor(() => expect(bridge.loopbackClose).toHaveBeenCalledOnce());

    rejectedToken = true;
    const second = await login();
    await expect(second.pending).rejects.toThrow("token request failed");
    expect(bridge.keystoreEncrypt).toHaveBeenCalledOnce();
    expect(syncRename).toHaveBeenCalledOnce();
    expect(new TextDecoder().decode(disk.readFile(recordPath))).toBe(record);
    await vi.waitFor(() => expect(bridge.loopbackClose).toHaveBeenCalledTimes(2));
  } finally {
    restore();
    mobile.setMobileFsBackend(undefined);
  }
}, 20_000);
