import { afterEach, describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { mockAgy } from "./test-support/agy.js";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/types.js";
import { IDBFactory } from "fake-indexeddb";
import type { HarnessApi } from "@shared/ipc.js";
import { INVOKABLE_CHANNELS } from "@shared/ipc.js";
import { questionPdfUrl } from "@shared/pdf-viewer.js";
import { Buffer as BrowserBuffer } from "buffer/";
import { bootstrapMobileApp, ensureMobileWorkspaceVersion } from "./bootstrap.js";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT, type MobileFsBackend } from "./fs-backend.js";
import type { YapExamNativePlugin } from "./native-plugin.js";
import { mkdir, readdir, readFile, setMobileFsBackend, writeFile } from "./shims/node-fs-promises.js";
import { createMobileShellHost } from "./shell-host-mobile.js";
import { openNodeSqlDatabase } from "../../app/main/sql-database-node.js";

// The production Vite aliases replace these imports. Keep the rest of Node
// available to the test runner and the explicitly injected SQLite adapter.
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const mobile = await import("./shims/node-fs-promises.js");
  return {
    ...actual, ...mobile,
    mkdir: (path: string, options: Parameters<typeof mobile.mkdir>[1]) =>
      path.startsWith("/__yapexam_") ? mobile.mkdir(path, options) : actual.mkdir(path, options),
  };
});
vi.mock("node:fs", async importOriginal => ({
  ...await importOriginal<typeof import("node:fs")>(),
  ...await import("./shims/node-fs.js"),
}));
vi.mock("electron", () => { throw new Error("Mobile boot must not load Electron"); });

// Vitest's module loader itself requires the real Node process while importing
// modules. Verify actual polyfill installation and restore only that host
// global for the remainder of this Node-specific integration test.
vi.mock("./globals.js", async importOriginal => {
  const actual = await importOriginal<typeof import("./globals.js")>();
  return {
    ...actual,
    installMobileGlobals(native: YapExamNativePlugin, fs?: MobileFsBackend) {
      const nodeProcess = Object.getOwnPropertyDescriptor(globalThis, "process")!;
      const restore = actual.installMobileGlobals(native, fs);
      try {
        expect(globalThis.process).toEqual({ pid: 1, env: {}, argv: [], versions: {} });
        expect(globalThis.Buffer).toBe(BrowserBuffer);
      } catch (error) {
        restore();
        throw error;
      } finally {
        Object.defineProperty(globalThis, "process", nodeProcess);
      }
      return restore;
    },
  };
});

function nativeFixture(): YapExamNativePlugin {
  return {
    credentials: {
      describe: async () => ({ available: true, backend: "not_linux", weak: false }),
      encrypt: async value => ({ blob: Buffer.from(value) }),
      decrypt: async blob => ({ plaintext: blob.toString(), shouldReEncrypt: false }),
    },
    pickPdfFile: vi.fn(async () => null),
    beginLogShare: vi.fn(async () => { throw new Error("Unexpected log share"); }),
    openExternalUrl: vi.fn(async () => { throw new Error("Unexpected external browser"); }),
    copyText: vi.fn(async () => {}),
    httpOpen: vi.fn(async () => { throw new Error("Unexpected network call"); }),
    loopbackListen: vi.fn(async () => { throw new Error("Unexpected OAuth listener"); }),
    speechOpen: vi.fn(() => { throw new Error("Unexpected speech stream"); }),
  };
}

function windowFixture() {
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible" as DocumentVisibilityState,
    hasFocus: () => true,
  });
  return Object.assign(new EventTarget(), { document }) as EventTarget & {
    document: typeof document; harness?: HarnessApi;
  };
}

const root = MOBILE_DATA_ROOT;
const marker = root + "/workspace-version";
afterEach(() => { setMobileFsBackend(undefined); vi.unstubAllGlobals(); });

describe("headless mobile boot", () => {
  it("selects the AGY APK and forwards native progress over shared update IPC", async () => {
    const native = nativeFixture();
    const url = "https://github.com/smidge3666/YapExam/releases/download/v1.0.0/";
    const hash = "b".repeat(64);
    native.httpOpen = vi.fn(async (request: Request) => {
      expect(request.url).toBe("https://smidge3666.github.io/YapExam/latest-release.json");
      expect(request.redirect).toBe("error");
      expect(request.credentials).toBe("omit");
      expect(request.headers.has("authorization") || request.headers.has("cookie")).toBe(false);
      return Response.json({ latest: { tag_name: "v1.0.0", html_url: url.replace("download", "tag"),
        assets: ["android.apk", "android-arm64-agy.apk"].map(name =>
          ({ name, browser_download_url: url + name, digest: "sha256:" + hash })) } });
    });
    let send!: (event: { downloadedBytes: number }) => void;
    const remove = vi.fn(async () => {});
    native.update = {
      onProgress: async listener => { send = listener; return { remove }; },
      download: vi.fn(async () => { send({ downloadedBytes: 500 }); }),
      install: vi.fn(async () => ({ outcome: "launched" as const })),
      canInstall: async () => ({ granted: true, hasStagedApk: true }),
      cancel: async () => {},
    };
    const boot = await bootstrapMobileApp({
      native, fs: new MemoryMobileFsBackend(), window: windowFixture(), indexedDB: new IDBFactory(),
      openPracticeDb: async () => openNodeSqlDatabase(":memory:"), appVersion: "0.1.0", agy: true,
    });
    const api = boot.harness;
    const progress = vi.fn();
    const unsubscribe = api.onUpdateState(progress);
    try {
      expect(await api["update:check"]({})).toMatchObject({ ok: true, value: { variant: "android-agy", phase: "available" } });
      expect(await api["update:download"]()).toMatchObject({ ok: true, value: { phase: "ready_to_install" } });
      expect(native.update.download).toHaveBeenCalledWith({ tagName: "v1.0.0", url: url + "android-arm64-agy.apk", expectedSha256: hash });
      expect(progress).toHaveBeenCalledWith(expect.objectContaining({ phase: "downloading", downloadedBytes: 500 }));
      expect(await api["update:install"]()).toMatchObject({ ok: true, value: { outcome: "launched" } });
      expect(native.httpOpen).toHaveBeenCalledOnce();
    } finally { unsubscribe(); await boot.dispose(); }
    expect(remove).toHaveBeenCalledOnce();
  });

  it("imports and updates staged plugins through the mobile filesystem and releases each pick", async () => {
    const native = nativeFixture(), path = root + "/fixture.zip";
    const release = vi.fn(async () => {});
    native.pickZipFile = async () => ({ path, release });
    const boot = await bootstrapMobileApp({
      native, fs: new MemoryMobileFsBackend(), window: windowFixture(), indexedDB: new IDBFactory(),
      openPracticeDb: async () => openNodeSqlDatabase(":memory:"), appVersion: "0.1.0",
    });
    const api = boot.harness, id = "mobile-tools";
    try {
      const manifest = { id, name: "Tools", description: "", version: "1.0.0", apiVersion: 1, minAppVersion: "0.1.0", capabilities: ["ui"] };
      await writeFile(path, zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "main.js": strToU8("export default {}") }));
      expect(await api["plugins:importZip"](undefined)).toMatchObject({ ok: true, value: { status: "installed" } });
      expect(await api["plugins:writeData"]({ id, data: { last: 7 } })).toMatchObject({ ok: true });
      expect(await api["plugins:importZip"](undefined)).toMatchObject({ ok: true, value: { status: "updated" } });
      expect(await api["plugins:readData"]({ id })).toEqual({ ok: true, value: { data: { last: 7 } } });
      expect(await api["plugins:openFolder"](undefined)).toEqual({ ok: true, value: { opened: false } });
      await writeFile(path, "invalid");
      expect(await api["plugins:importZip"](undefined)).toMatchObject({ ok: false });
      expect(release).toHaveBeenCalledTimes(3);
    } finally { await boot.dispose(); }
  });

  it("routes an Android sign-in and a selected plugin model through the local AGY driver", async () => {
    const native = nativeFixture(), { bridge, methods } = mockAgy();
    native.agy = bridge;
    const window = windowFixture();
    const boot = await bootstrapMobileApp({
      native, fs: new MemoryMobileFsBackend(), window, indexedDB: new IDBFactory(),
      openPracticeDb: async () => openNodeSqlDatabase(":memory:"), appVersion: "headless-test",
    });
    const api = boot.harness, providerId = ANTIGRAVITY_PROVIDER_ID;
    try {
      expect(await api["provider:list"](undefined)).toMatchObject({ ok: true, value: [] });
      expect(await api["provider:acp-login"](undefined)).toMatchObject({ ok: true });
      window.dispatchEvent(new Event("blur"));
      await vi.waitFor(async () => expect(await api["provider:list"](undefined)).toMatchObject({
        ok: true, value: [{ id: providerId, connectionState: "connected" }],
      }));
      expect(methods).not.toContain("session/prompt");
      const route = { model: { providerId, modelId: "B" }, thinking: { kind: "preset", level: "off" },
        maxOutputTokens: null, temperature: null } as const;
      expect(await api["settings:updatePluginRoleRouting"]({ routing: { "plugin:core-anki:cards": route } })).toMatchObject({ ok: true });
      await api["plugins:setConfig"]({ enabled: { "core-anki": true } });
      expect(await api["plugins:runAgent"]({ pluginId: "core-anki", roleId: "cards", requestId: "fixture", content: "Synthetic" }))
        .toMatchObject({ ok: true, value: { result: { text: "Test answer", providerId, model: "B" } } });
      expect(methods.filter(method => method === "session/prompt")).toHaveLength(1);
      expect(native.httpOpen).not.toHaveBeenCalled();
      expect(native.openExternalUrl).not.toHaveBeenCalled();
      expect(await api["provider:acp-set-added"](false)).toMatchObject({ ok: true });
      expect(await api["provider:list"](undefined)).toMatchObject({ ok: true, value: [] });
    } finally { await boot.dispose(); }
  });

  it("waits for a cancelled OpenAI reconnect to restore the previous inventory before dismissal refreshes it", async () => {
    const native = nativeFixture();
    const boot = await bootstrapMobileApp({
      native, fs: new MemoryMobileFsBackend(), window: windowFixture(), indexedDB: new IDBFactory(),
      openPracticeDb: async () => openNodeSqlDatabase(":memory:"), appVersion: "headless-test",
    });
    const api = boot.harness;
    const request = { upstreamId: "openai" };
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    try {
      expect(await api["provider:native-save-key"]({ ...request, key: "sk-synthetic-previous" })).toMatchObject({ ok: true });
      const previous = await api["provider:list"](undefined);
      expect(previous).toMatchObject({ ok: true, value: [{ connectionState: "connected" }] });
      expect(previous.ok && previous.value[0]?.models.length).toBeGreaterThan(0);

      // Hold the real attempt before Pi can start OAuth. During teardown the
      // previous row temporarily reports connecting and an empty catalog.
      const describe = native.credentials.describe;
      let entered!: () => void;
      const checking = new Promise<void>(resolve => { entered = resolve; });
      native.credentials.describe = async () => { entered(); await held; return describe(); };
      expect(await api["provider:native-connect"](request)).toMatchObject({ ok: true });
      await checking;
      expect(await api["provider:list"](undefined)).toMatchObject({ ok: true, value: [{ connectionState: "connecting", models: [] }] });
      const refreshed = api["provider:native-cancel"](request).then(async result => {
        expect(result.ok).toBe(true);
        return api["provider:list"](undefined);
      });
      await new Promise<void>(resolve => setImmediate(resolve));
      release();
      expect(await refreshed).toEqual(previous);
      expect(native.openExternalUrl).not.toHaveBeenCalled();
      expect(native.httpOpen).not.toHaveBeenCalled();
    } finally {
      release();
      await boot.dispose();
    }
  });

  it("registers the full allowlist, runs real local router operations, and disposes", async () => {
    const native = nativeFixture(), fs = new MemoryMobileFsBackend(), window = windowFixture();
    const indexedDB = new IDBFactory();
    const openPracticeDb = vi.fn(async () => openNodeSqlDatabase(":memory:"));
    vi.stubGlobal("window", window);
    const boot = await bootstrapMobileApp({ native, fs, indexedDB, openPracticeDb, appVersion: "headless-test" });
    try {
      expect(window.harness).toBe(boot.harness);
      expect(INVOKABLE_CHANNELS.every(channel => typeof window.harness![channel] === "function")).toBe(true);
      expect(openPracticeDb).toHaveBeenCalledWith(root + "/practice/practice.sqlite");
      expect(await window.harness!["app:bootstrap"](undefined)).toMatchObject({
        ok: true, value: { appVersion: "headless-test", subjects: [], safeStorage: { available: true, weak: false } },
      });
      expect(await window.harness!["subject:create"]({ name: "Chemistry", settings: { schemaId: null, customModels: [], roleOverrides: {} } }))
        .toMatchObject({ ok: true, value: { name: "Chemistry" } });
      expect(await window.harness!["subject:list"](undefined)).toMatchObject({ ok: true, value: [{ name: "Chemistry" }] });
      const schemas = await window.harness!["schema:list"](undefined);
      expect(schemas).toMatchObject({ ok: true, value: expect.arrayContaining([
        expect.objectContaining({ id: "general", source: "bundled" }),
      ]) });
      const localSchema = "mobile-schema-delete";
      const subject = await window.harness!["subject:list"](undefined);
      if (!subject.ok) throw Error(subject.error.message);
      const existing = subject.value[0]!;
      expect(await window.harness!["schema:write"]({id: localSchema, text: "---\nlanguage: en\n---\n"})).toMatchObject({ok: true});
      expect(await window.harness!["subject:updateSettings"]({subjectId: existing.id, settings: {...existing.settings, schemaId: localSchema}})).toMatchObject({ok: true});
      expect(await window.harness!["schema:delete"]({id: localSchema})).toMatchObject({ok: false, error: {code: "E_INVALID"}});
      expect(await window.harness!["schema:read"]({id: localSchema})).toMatchObject({ok: true});
      expect(await window.harness!["subject:updateSettings"]({subjectId: existing.id, settings: {...existing.settings, schemaId: "general"}})).toMatchObject({ok: true});
      expect(await window.harness!["schema:delete"]({id: localSchema})).toMatchObject({ok: true});
      expect(await window.harness!["practice:list"](undefined)).toEqual({ ok: true, value: [] });
      expect(await window.harness!["window:minimize"](undefined)).toEqual({ ok: true, value: undefined });
      expect(await window.harness!["window:toggleFullScreen"](undefined)).toEqual({ ok: true, value: { fullScreen: false } });
      expect(await readFile(marker, "utf8")).toBe("3\n");
      expect(questionPdfUrl({ subjectId: "a", sessionId: "b" })).toBe("/_yapexam_pdf/a/b?slot=question");
      const notify = vi.fn();
      const unsubscribe = window.harness!.onNotification(notify);
      const invalid = await window.harness!["subject:create"]({ name: "", settings: { schemaId: null, customModels: [], roleOverrides: {} } });
      expect(invalid).toMatchObject({ ok: false, error: { code: expect.any(String) } });
      expect(notify).toHaveBeenCalled();
      unsubscribe();
      const calls = notify.mock.calls.length;
      await window.harness!["subject:create"]({ name: "", settings: { schemaId: null, customModels: [], roleOverrides: {} } });
      expect(notify).toHaveBeenCalledTimes(calls);
      expect(native.httpOpen).not.toHaveBeenCalled();
      expect(native.speechOpen).not.toHaveBeenCalled();
      expect(native.loopbackListen).not.toHaveBeenCalled();
    } finally {
      const disposal = boot.dispose();
      expect(boot.dispose()).toBe(disposal);
      await disposal;
    }
    expect(window.harness).toBeUndefined();
    expect(await boot.harness["subject:list"](undefined)).toMatchObject({ ok: false, error: { code: "E_INVALID" } });
    expect(questionPdfUrl({ subjectId: "a", sessionId: "b" })).toBe("question://id-a/b?slot=question");
    await expect(readFile(marker, "utf8")).rejects.toMatchObject({ code: "ENOSYS" });
    await expect(readdir("/__yapexam_resources__")).rejects.toMatchObject({ code: "ENOSYS" });

    const reopened = await bootstrapMobileApp({ native, fs, indexedDB, openPracticeDb, appVersion: "headless-test" });
    try {
      expect(window.harness).toBe(reopened.harness);
      expect(await reopened.harness["subject:list"](undefined)).toMatchObject({ ok: true, value: [{ name: "Chemistry", settings: {schemaId: "general"} }] });
      expect(await reopened.harness["schema:read"]({id: "mobile-schema-delete"})).toMatchObject({ok: false, error: {code: "E_NOT_FOUND"}});
      expect(await readFile(marker, "utf8")).toBe("3\n");
    } finally { await reopened.dispose(); }
    await expect(readFile(marker, "utf8")).rejects.toMatchObject({ code: "ENOSYS" });
  });

  it("preserves names and releases only discarded or committed mobile PDF picks", async () => {
    const native = nativeFixture(), fs = new MemoryMobileFsBackend(), window = windowFixture();
    const questionPath = root + "/.staged-picks/00000000-0000-4000-8000-000000000001.pdf";
    const schemePath = root + "/.staged-picks/00000000-0000-4000-8000-000000000002.pdf";
    const discardedPath = root + "/.staged-picks/00000000-0000-4000-8000-000000000003.pdf";
    const release = (path: string) => async () => { fs.rm(path, false); };
    let questionPicks = 0;
    native.pickPdfFile = async slot => {
      const path = slot === "scheme" ? schemePath : ++questionPicks === 1 ? discardedPath : questionPath;
      return { path, fileName: slot === "question" ? "Kertas Percubaan 化学.PDF" : "Skema Jawapan.pdf", release: release(path) };
    };
    const webFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", webFetch);
    const boot = await bootstrapMobileApp({ native, fs, window, indexedDB: new IDBFactory(),
      openPracticeDb: async () => openNodeSqlDatabase(":memory:"), appVersion: "headless-test" });
    try {
      expect(globalThis.fetch).not.toBe(webFetch);
      await mkdir(root + "/.staged-picks");
      await writeFile(questionPath, "%PDF-1.4\nquestion\n");
      await writeFile(schemePath, "%PDF-1.4\nscheme\n");
      await writeFile(discardedPath, "%PDF-1.4\nunneeded\n");
      const subject = await boot.harness["subject:create"]({ name: "Chemistry", settings: { schemaId: null, customModels: [], roleOverrides: {} } });
      const discarded = await boot.harness["session:pickPdf"]({ slot: "question" });
      if (!discarded.ok || !discarded.value) throw new Error("Could not pick discard fixture");
      const question = await boot.harness["session:pickPdf"]({ slot: "question" });
      const scheme = await boot.harness["session:pickPdf"]({ slot: "scheme" });
      if (!subject.ok || !question.ok || !question.value || !scheme.ok || !scheme.value) throw new Error("Could not pick fixture PDFs");
      expect(question.value).toEqual({ fileName: "Kertas Percubaan 化学.PDF", selectionId: expect.any(String), bytes: expect.any(Number) });
      expect(scheme.value.fileName).toBe("Skema Jawapan.pdf");
      expect((await boot.harness["session:discardPdfPick"]({ selectionId: discarded.value.selectionId })).ok).toBe(true);
      await expect(readFile(discardedPath)).rejects.toMatchObject({ code: "ENOENT" });
      const request = {
        subjectId: subject.value.id, name: question.value.fileName.replace(/\.pdf$/i, ""),
        pdfs: [{ slot: "question", selectionId: question.value.selectionId }, { slot: "scheme", selectionId: scheme.value.selectionId }],
      } as const;
      // A failed attempt must be able to use the exact same still-staged picks.
      expect((await boot.harness["session:create"]({ ...request, name: "" })).ok).toBe(false);
      expect(await readFile(questionPath, "utf8")).toBe("%PDF-1.4\nquestion\n");
      expect(await readFile(schemePath, "utf8")).toBe("%PDF-1.4\nscheme\n");
      const session = await boot.harness["session:create"](request);
      await expect(readFile(questionPath)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(schemePath)).rejects.toMatchObject({ code: "ENOENT" });
      if (!session.ok) throw new Error(session.error.message);
      expect(session.value.name).toBe("Kertas Percubaan 化学");
      expect(session.value.questionPdf?.fileName).toBe("question.pdf");
      expect(session.value.schemePdf?.fileName).toBe("scheme.pdf");
      const directory = root + "/subjects/" + subject.value.id + "/sessions/" + session.value.id;
      expect(await readFile(directory + "/question.pdf", "utf8")).toBe("%PDF-1.4\nquestion\n");
      expect(await readFile(directory + "/scheme.pdf", "utf8")).toBe("%PDF-1.4\nscheme\n");
      const route = questionPdfUrl({ subjectId: subject.value.id, sessionId: session.value.id });
      const readRange = vi.spyOn(fs, "readRange");
      const response = await globalThis.fetch(route);
      expect(webFetch).toHaveBeenCalledWith(route, undefined);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("%PDF-1.4\nquestion\n");
      expect(readRange).toHaveBeenCalledExactlyOnceWith(directory + "/question.pdf", 0, question.value.bytes);
      expect(native.httpOpen).not.toHaveBeenCalled();
    } finally {
      await boot.dispose();
      expect(globalThis.fetch).toBe(webFetch);
    }
  });

  it("saves, reopens and rotates a protected custom provider through the mobile router", async () => {
    const fs = new MemoryMobileFsBackend(), native = nativeFixture();
    native.credentials.encrypt = async () => ({ blob: Buffer.from([7, 8, 9]) });
    native.credentials.decrypt = async () => ({ plaintext: "synthetic-test", shouldReEncrypt: false });
    const indexedDB = new IDBFactory();
    const open = () => bootstrapMobileApp({ native, fs, window: windowFixture(), indexedDB,
      openPracticeDb: async () => openNodeSqlDatabase(":memory:"), appVersion: "headless-test" });
    let boot = await open();
    const input = { id: null, label: "Fixture endpoint", baseUrl: "https://example.invalid/v1", apiKey: "synthetic-test" };
    try {
      const saved = await boot.harness["provider:save"](input);
      if (!saved.ok) throw new Error(saved.error.message);
      const id = saved.value.id;
      const path = root + "/keys/" + id + ".bin";
      expect((await fs.stat(path)).mode & 0o777).toBe(0o600);
      expect(await readFile(root + "/providers.json", "utf8")).not.toContain("synthetic-test");
      await boot.dispose();
      boot = await open();
      expect(await boot.harness["provider:list"](undefined)).toMatchObject({ ok: true, value: [expect.objectContaining({ id, hasKey: true })] });
      native.credentials.encrypt = async () => ({ blob: Buffer.from([6, 5, 4]) });
      expect((await boot.harness["provider:save"]({ ...input, id, apiKey: "synthetic-rotation" })).ok).toBe(true);
      expect([...(await fs.readFile(path))]).toEqual([6, 5, 4]);
      expect((await boot.harness["provider:save"]({ ...input, id, label: "Blank edit", apiKey: null })).ok).toBe(true);
      expect([...(await fs.readFile(path))]).toEqual([6, 5, 4]);
      native.credentials.encrypt = async () => ({ blob: Buffer.from([1, 2, 3]) });
      vi.spyOn(fs, "rename").mockImplementationOnce(() => { throw new Error("injected rename failure"); });
      expect((await boot.harness["provider:save"]({ ...input, id })).ok).toBe(false);
      expect([...(await fs.readFile(path))]).toEqual([6, 5, 4]);
      expect(await readFile(root + "/providers.json", "utf8")).toContain("Blank edit");
    } finally { await boot.dispose(); }
  });

  it("initializes the workspace on a backend without a pre-created mount", async () => {
    const backend = new MemoryMobileFsBackend(false);
    setMobileFsBackend(backend);
    expect(() => backend.stat(root)).toThrow("ENOENT");
    await ensureMobileWorkspaceVersion();
    expect(backend.stat(root).kind).toBe("directory");
    expect(await readFile(marker, "utf8")).toBe("3\n");
  });

  it("checks the marker byte-for-byte and never writes into an unversioned or unsupported workspace", async () => {
    for (const content of ["2\n", "3", "3\r\n"]) {
      setMobileFsBackend(new MemoryMobileFsBackend());
      await writeFile(marker, content);
      await expect(ensureMobileWorkspaceVersion()).rejects.toThrow("older or unsupported data format");
      expect(await readFile(marker, "utf8")).toBe(content);
      expect(await readdir(root)).toEqual(["workspace-version"]);
    }
    setMobileFsBackend(new MemoryMobileFsBackend());
    await mkdir(marker);
    await expect(ensureMobileWorkspaceVersion()).rejects.toThrow("older or unsupported data format");
    setMobileFsBackend(new MemoryMobileFsBackend());
    await writeFile(root + "/existing.json", "{}");
    const native = nativeFixture(), fs = new MemoryMobileFsBackend(), window = windowFixture();
    fs.writeFile(root + "/existing.json", new TextEncoder().encode("{}"), 0o600);
    const openPracticeDb = vi.fn(async () => openNodeSqlDatabase(":memory:"));
    await expect(bootstrapMobileApp({ native, fs, window, openPracticeDb, appVersion: "headless-test" }))
      .rejects.toThrow("older or unsupported data format");
    expect(fs.readdir(root)).toEqual(["existing.json"]);
    expect(openPracticeDb).not.toHaveBeenCalled();
    expect(window.harness).toBeUndefined();
    await expect(readFile(marker, "utf8")).rejects.toMatchObject({ code: "ENOSYS" });
    setMobileFsBackend(new MemoryMobileFsBackend());
    await ensureMobileWorkspaceVersion();
    await writeFile(root + "/existing.json", "{}");
    await ensureMobileWorkspaceVersion();
    expect(await readFile(marker, "utf8")).toBe("3\n");
  });

  it("fires blur resets only for the interested peer operations, and departure resets all", () => {
    const window = windowFixture();
    const shell = createMobileShellHost({
      native: nativeFixture(), window, appVersion: "headless-test",
      openPracticeDb: async () => { throw new Error("not needed"); },
    });
    const persistent = vi.fn(), blur = vi.fn(), removed = vi.fn();
    shell.peer.onReset(persistent);
    shell.peer.onReset(blur, { includeBlur: true });
    shell.peer.onReset(removed, { includeBlur: true })();
    expect(shell.host.activeAnalysisPeer()).toBe(shell.peer);
    window.dispatchEvent(new Event("blur"));
    expect(blur).toHaveBeenCalledTimes(1);
    expect(persistent).not.toHaveBeenCalled();
    window.document.visibilityState = "hidden";
    window.document.dispatchEvent(new Event("visibilitychange"));
    expect(blur).toHaveBeenCalledTimes(2);
    expect(shell.peer.isFocused()).toBe(false);
    shell.depart();
    expect(shell.peer.isLive()).toBe(false);
    expect(shell.host.activeAnalysisPeer()).toBeNull();
    expect(persistent).toHaveBeenCalledTimes(1);
    expect(blur).toHaveBeenCalledTimes(3);
    expect(removed).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("blur"));
    expect(blur).toHaveBeenCalledTimes(3);
  });
});
