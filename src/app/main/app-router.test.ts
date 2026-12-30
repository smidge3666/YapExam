import { describe, expect, it, vi, afterEach } from "vitest";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { PracticeSnapshot } from "@shared/practice.js";
import type { StoredAnswer } from "@shared/voice.js";
import { INVOKABLE_CHANNELS, type IpcRequest, type IpcResponse } from "@shared/ipc.js";
import type { Result } from "@shared/types.js";
import { registerAppRouter, toAppError } from "./app-router.js";
import type { AppRouterChannel, ClientPeer, RouterRegistrar, ShellHost } from "./router-host.js";
import { appPaths } from "./paths.js";
import { ProviderStore } from "./provider-store.js";
import { SubjectStore } from "./subject-store.js";
import { SessionStore } from "./session-store.js";
import { SettingsStore } from "./settings-store.js";
import { openNodeSqlDatabase } from "./sql-database-node.js";
import { acpFixture } from "./test-support/acp-fixture.js";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/types.js";
import { ensureWorkspaceVersion } from "./workspace-version.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

// Fail on evaluation, rather than supplying a fake Electron implementation.
vi.mock("electron", () => { throw new Error("Core router must not load Electron"); });

describe("headless app router", () => {
  let teardown: (() => Promise<void>) | undefined;
  afterEach(async () => {
    const close = teardown;
    teardown = undefined;
    await close?.();
  });

  async function fixture(antigravity?: ShellHost["antigravity"]) {
    const root = await trackTempDir("yapexam-router-");
    const paths = appPaths(join(root, "profile"));
    ensureWorkspaceVersion(paths.userData);
    const question = join(root, "question.pdf");
    const scheme = join(root, "scheme.pdf");
    await writeFile(question, "%PDF-1.4\nquestion\n");
    await writeFile(scheme, "%PDF-1.4\nscheme\n");
    const credentials: ShellHost["credentials"] = {
      describe: async () => ({ available: true, backend: "not_linux", weak: false }),
      encrypt: vi.fn(async text => ({ blob: Buffer.from(text) })),
      decrypt: vi.fn(async blob => ({ plaintext: blob.toString(), shouldReEncrypt: false })),
    };
    const providers = new ProviderStore(paths, credentials);
    const subjects = new SubjectStore(paths);
    const sessions = new SessionStore(paths, subjects);
    const settings = new SettingsStore(paths);
    await providers.load();
    await settings.load();

    const handlers = new Map<AppRouterChannel, (request: never, peer: ClientPeer | null) => Promise<Result<unknown>>>();
    const registrar: RouterRegistrar = {
      handle(channel, handler) {
        expect(handlers.has(channel)).toBe(false);
        handlers.set(channel, handler);
      },
    };
    const peer: ClientPeer = {
      id: 1, ownerIdentity: {}, isLive: () => true, isFocused: () => true,
      send: vi.fn(), onReset: () => () => {},
    };
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected provider call"); });
    const host: ShellHost = {
      antigravity,
      appVersion: "headless-test",
      resourcesDir: resolve("resources"),
      credentials,
      fetcher,
      openPracticeDb: openNodeSqlDatabase,
      pickPdfFile: async slot => slot === "question" ? question : scheme,
      pickJsonFile: async () => null,
      openExternalUrl: async () => { throw new Error("Unexpected browser opening"); },
      copyText: async () => {},
      activeAnalysisPeer: () => peer,
      broadcast: vi.fn(),
    };
    const invoke = async <C extends AppRouterChannel>(channel: C, request: IpcRequest<C>, client: ClientPeer | null = peer) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error("Missing channel " + channel);
      const response = await handler(request as never, client) as Result<IpcResponse<C>>;
      if (!response.ok) throw new Error(response.error.code + ": " + response.error.message);
      return response.value;
    };
    const router = await registerAppRouter(registrar, { paths, providers, subjects, sessions, settings }, host);
    teardown = async () => {
      try {
        await router.sessionService.closeAll(true);
      } finally {
        const closing = router.dispose();
        const repeated = router.dispose();
        await closing;
        expect(repeated).toBe(closing);
        expect(fetcher).not.toHaveBeenCalled();
      }
    };
    const createSubject = () => invoke("subject:create", { name: "Chemistry", settings: { schemaId: null, customModels: [], roleOverrides: {} } });
    return { root, invoke, handlers, peer, host, createSubject, subjects, paths, analysis: router.sessionService };
  }

  it("registers every non-window channel and bootstraps without Electron", async () => {
    const { invoke, handlers } = await fixture();
    expect([...handlers.keys()].sort()).toEqual(INVOKABLE_CHANNELS.filter(channel => !channel.startsWith("window:")).sort());
    await expect(invoke("provider:acp-set-added", true)).rejects.toThrow("supported build");
    expect(await invoke("update:status", undefined)).toMatchObject({ supported: false, mode: "none", variant: "web" });
    expect(await invoke("update:check", { manual: true })).toMatchObject({ supported: false });
    expect(await invoke("backup:status", undefined)).toMatchObject({ supported: false, configured: false });
    await expect(invoke("backup:syncNow", undefined)).rejects.toThrow("not supported");
    const initial = await invoke("app:bootstrap", undefined);
    expect(initial).toMatchObject({ appVersion: "headless-test", subjects: [], safeStorage: { available: true, weak: false } });
    expect(initial.durableVersion).toBeTruthy();
    expect(await invoke("practice:list", undefined)).toEqual([]);
    expect(await handlers.get("practice:list")!(undefined as never, null)).toMatchObject({ ok: false, error: { code: "E_INVALID" } });
  });

  it.skipIf(process.platform === "win32")("discovers then assigns an ACP model through the Settings IPC and runs the selected plugin role", async () => {
    const cli = await acpFixture("ok", "one synthetic answer");
    const { invoke, paths } = await fixture(cli.provider);
    const id = ANTIGRAVITY_PROVIDER_ID;
    expect((await invoke("app:bootstrap", undefined)).providers).toEqual([]);
    await expect(invoke("provider:acp-set-added", true, null)).rejects.toThrow("denied");
    await expect(invoke("provider:acp-discover", undefined, null)).rejects.toThrow("denied");
    await expect(invoke("provider:acp-status", undefined, null)).rejects.toThrow("denied");
    expect(await invoke("provider:acp-status", undefined)).toMatchObject({ summary: { id, connectionState: "disconnected" }, canOpenBrowser: false, error: null });
    expect(await invoke("provider:acp-discover", undefined)).toMatchObject({ id, connectionState: "connected" });
    expect(await invoke("provider:list", undefined)).toContainEqual(expect.objectContaining({ id, connectionState: "connected" }));
    expect((await invoke("provider:models", { providerId: id })).map(x => x.id)).toEqual(["first", "second"]);
    expect((await cli.rows()).some(r => r.method === "session/prompt")).toBe(false);
    const route = { model: { providerId: id, modelId: "second" }, thinking: { kind: "preset", level: "off" }, maxOutputTokens: null, temperature: null } as const;
    await invoke("settings:updateRoleRouting", { routing: { formatter: route, grader: route } });
    await invoke("settings:updatePluginRoleRouting", { routing: { "plugin:core-anki:cards": route } });
    await invoke("plugins:setConfig", { enabled: { "core-anki": true } });
    const synthetic = "synthetic card source only";
    expect(await invoke("plugins:runAgent", { pluginId: "core-anki", roleId: "cards", requestId: "fixture", content: synthetic }))
      .toMatchObject({ result: { text: "one synthetic answer", providerId: id, model: "second" } });
    const rows = await cli.rows();
    expect(rows.filter(row => row.method === "session/prompt").map(row => row.params.prompt)).toEqual([[{ type: "text", text: synthetic }]]);
    expect(rows.filter(row => row.spawn)).toHaveLength(2);
    expect(rows.filter(row => row.spawn)[1].prompt).not.toContain(synthetic);
    expect(await cli.cleanup()).toEqual([]);
    const reloaded = new SettingsStore(paths);
    await reloaded.load();
    expect(reloaded.antigravityAdded).toBe(true);
    await invoke("provider:acp-set-added", false);
    expect(await invoke("provider:list", undefined)).toEqual([]);
    expect(await invoke("provider:models", { providerId: id })).toEqual([]);
    expect(await invoke("plugins:runAgent", { pluginId: "core-anki", roleId: "cards", requestId: "removed", content: synthetic }))
      .toMatchObject({ reason: "provider-unavailable" });
    expect((await invoke("app:bootstrap", undefined)).providers).toEqual([]);
    await reloaded.load();
    reloaded.restoreLegacyAntigravity([]);
    expect(reloaded.antigravityAdded).toBe(false);
    expect(reloaded.roleRouting.grader).toEqual(route);
    await invoke("provider:acp-set-added", true);
    expect(await invoke("provider:list", undefined)).toContainEqual(expect.objectContaining({ id, connectionState: "disconnected", models: [], lastDiscovery: null }));
    expect((await cli.rows()).filter(row => row.spawn)).toHaveLength(2);
  });

  it.each(["custom", "plugin"])("retains overlapping subject edits after reload with %s delayed", async first => {
    const { invoke, createSubject, subjects, paths } = await fixture();
    const { id: subjectId } = await createSubject();
    const model = { providerId: "p", modelId: "m" };
    const customModels = [{ ...model, thinkingLevel: "off" as const }];
    const pluginRoleOverrides = { "plugin:tools:ask": { model, thinking: null, temperature: null, maxOutputTokens: null } };
    const update = subjects.update.bind(subjects);
    let signalStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(subjects, "update").mockImplementationOnce(async (...args) => {
      signalStarted();
      await gate;
      return update(...args);
    });
    const custom = () => invoke("subject:updateSettings", { subjectId, settings: { customModels } });
    const plugin = () => invoke("subject:updateSettings", { subjectId, settings: { pluginRoleOverrides } });
    const pending = first === "custom" ? custom() : plugin();
    await started;
    const overlapping = first === "custom" ? plugin() : custom();
    release();
    await Promise.all([pending, overlapping]);
    expect((await new SubjectStore(paths).get(subjectId))?.settings).toEqual({
      schemaId: null, roleOverrides: {}, customModels, pluginRoleOverrides,
    });
  });

  it("serializes schema assignment and deletion in admission order", async () => {
    const { invoke, createSubject } = await fixture();
    const subject = await createSubject();
    expect(await invoke("subject:list", undefined)).toMatchObject([{ id: subject.id, name: "Chemistry" }]);
    const schemaId = "test-delete";
    const schemaSettings = { ...subject.settings, schemaId };
    await invoke("schema:write", {id: schemaId, text: "---\nlanguage: en\n---\n"});
    // Assignment admitted first prevents a racing deletion.
    const assignment = invoke("subject:updateSettings", {subjectId: subject.id, settings: schemaSettings});
    const deletion = invoke("schema:delete", {id: schemaId});
    await expect(assignment).resolves.toMatchObject({settings: schemaSettings});
    await expect(deletion).rejects.toThrow("assigned");
    await invoke("subject:updateSettings", {subjectId: subject.id, settings: subject.settings});
    // Deletion admitted first prevents a stale selection from becoming a dangling reference.
    const removed = invoke("schema:delete", {id: schemaId});
    const stale = invoke("subject:updateSettings", {subjectId: subject.id, settings: schemaSettings});
    await expect(removed).resolves.toBeUndefined();
    await expect(stale).rejects.toThrow("no longer available");
    await expect(invoke("subject:create", {name: "Stale", settings: schemaSettings})).rejects.toThrow("no longer available");
    expect((await invoke("subject:list", undefined))[0]?.settings.schemaId).toBeNull();
  });

  it("only captures verified student drawings for the enabled Anki plugin", async () => {
    const { invoke, analysis } = await fixture();
    const address = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "r", unitId: "q" };
    const snapshot = { source: address, unit: { questionText: "Draw it" }, assets: [] } as unknown as PracticeSnapshot;
    const image = (pngBase64: string) => ({ pngBase64, sha256: createHash("sha256").update(pngBase64, "base64").digest("hex") });
    const answer: StoredAnswer = { ...address, revision: 1, answered: true, inputBasis: "handwriting", finalText: "",
      submissionId: "ink", rawTranscript: "", segments: [], normalizedText: null, formatId: null, language: null,
      committedAt: 1, handwritingImage: image("bm90IHBuZw==") };
    const admission = vi.spyOn(analysis, "admitAnki").mockImplementation(async (_, __, save) =>
      save([{ ...address, revision: 1, paper: "a".repeat(64), content: "b".repeat(64) }]));
    vi.spyOn(analysis, "consumeAnki").mockImplementation(async (_, __, commit) => commit(snapshot, answer));
    await expect(invoke("plugins:ankiSubmit", address)).rejects.toThrow("Anki is unavailable");
    expect(admission).not.toHaveBeenCalled();
    await invoke("plugins:setConfig", { enabled: { "core-anki": true } });
    await invoke("plugins:ankiSubmit", address);
    const id = (await invoke("plugins:ankiStatus", undefined)).next!.id;
    await expect(invoke("plugins:ankiConsume", id)).rejects.toThrow("verify the saved drawing");
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";
    answer.handwritingImage = image(png);
    expect(await invoke("plugins:ankiConsume", id)).toMatchObject({ images: [
      { side: "back", student: true, mimeType: "image/png", bytes: new Uint8Array(Buffer.from(png, "base64")) },
    ] });
    answer.unitId = "other";
    expect(await invoke("plugins:ankiConsume", id)).toMatchObject({ images: [] });
    await invoke("plugins:setConfig", { enabled: { "core-anki": false } });
    await expect(invoke("plugins:ankiConsume", id)).rejects.toThrow("Anki is unavailable");
    await invoke("plugins:setConfig", { enabled: { "core-anki": true } });
    expect(await invoke("plugins:ankiAck", { id, outcome: "saved" })).toEqual({ saved: 1, existing: 0, failed: 0 });
    expect(await invoke("plugins:ankiConsume", id)).toBe("gone");
  });

  it("discards a staged Anki export if the plugin is disabled before sharing", async () => {
    const { invoke, host } = await fixture();
    const sink = {
      write: vi.fn(async () => {}),
      publish: async () => { await invoke("plugins:setConfig", { enabled: { "core-anki": false } }); },
      finish: vi.fn(async () => "shared" as const),
      abort: vi.fn(async () => {}),
    };
    host.beginLogShare = vi.fn(async () => sink);
    await invoke("plugins:setConfig", { enabled: { "core-anki": true } });
    const bytes = new Uint8Array([80, 75, 3, 4]);
    await expect(invoke("plugins:ankiExport", bytes)).rejects.toThrow("Anki is unavailable");
    expect(sink.write).toHaveBeenCalledWith(bytes);
    expect(sink.finish).not.toHaveBeenCalled();
    expect(sink.abort).toHaveBeenCalledOnce();
  });

  it("saves unique practice units in a batch, preserves existing cards, and stops if the foreground visit ends", async () => {
    const { invoke, analysis } = await fixture();
    const run = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "r1" };
    await expect(invoke("practice:saveBatch", { ...run, unitIds: [] })).rejects.toThrow("Invalid practice batch request");
    let visitAlive = true;
    vi.spyOn(analysis, "hasForegroundVisit").mockImplementation(() => visitAlive);
    const seen: string[] = [];
    const caches: unknown[] = [];
    vi.spyOn(analysis, "withPracticeSnapshot").mockImplementation(async (req, _sender, _commit, sharedPixels) => {
      seen.push(req.unitId);
      caches.push(sharedPixels);
      if (req.unitId === "1") return { kind: "saved", card: {} } as never;
      if (req.unitId === "2") return { kind: "update", card: {}, preview: {} } as never;
      if (req.unitId === "3") { visitAlive = false; throw new Error("Incomplete"); }
      return { kind: "saved", card: {} } as never;
    });
    const summary = await invoke("practice:saveBatch", { ...run, unitIds: ["1", "1", "2", "3", "4"] });
    expect(seen).toEqual(["1", "2", "3"]);
    expect(caches[0]).toBe(caches[1]);
    expect(summary).toEqual({ saved: 1, existing: 1, failed: 2 });
  });

  it("imports opaque PDF selections and exports logs through desktop and native sinks", async () => {
    const { root, invoke, createSubject, host, peer, handlers } = await fixture();
    const subject = await createSubject();
    const q = await invoke("session:pickPdf", { slot: "question" });
    const s = await invoke("session:pickPdf", { slot: "scheme" });
    expect(q).toMatchObject({ fileName: "question.pdf" });
    expect(q?.selectionId).toMatch(/^[0-9a-f]{36}$/);
    expect(q).not.toHaveProperty("path");
    const session = await invoke("session:create", {
      subjectId: subject.id, name: "Test paper",
      pdfs: [{ slot: "question", selectionId: q!.selectionId }, { slot: "scheme", selectionId: s!.selectionId }],
    });
    expect(await invoke("session:list", { subjectId: subject.id })).toMatchObject([{ id: session.id, name: "Test paper" }]);
    const identity = { subjectId: subject.id, sessionId: session.id };
    await invoke("analysis:state", identity);
    expect(await invoke("agentLog:export", identity)).toBe("canceled");
    const destination = join(root, "agent-log.json");
    host.pickJsonFile = async () => destination;
    expect(await invoke("agentLog:export", identity)).toBe("saved");
    expect(JSON.parse(await readFile(destination, "utf8"))).toEqual(expect.any(Array));
    const chunks: string[] = [];
    const sink = {
      write: vi.fn(async (chunk: string) => { chunks.push(chunk); }),
      publish: vi.fn(async () => {}),
      finish: vi.fn(async (): Promise<"shared" | "canceled"> => "shared"),
      abort: vi.fn(async () => {}),
    };
    host.beginLogShare = vi.fn(async () => sink);
    host.pickJsonFile = vi.fn(async () => { throw new Error("Unexpected desktop picker"); });
    expect(await invoke("agentLog:export", identity)).toBe("shared");
    expect(JSON.parse(chunks.join(""))).toEqual(expect.any(Array));
    expect(host.beginLogShare).toHaveBeenCalledWith("agent-log.json", peer);
    expect(host.pickJsonFile).not.toHaveBeenCalled();
    sink.finish.mockResolvedValueOnce("canceled");
    expect(await invoke("agentLog:export", identity)).toBe("canceled");
    expect(sink.abort).toHaveBeenCalledOnce();
    sink.finish.mockRejectedValueOnce(new Error("Share unavailable"));
    expect(await handlers.get("agentLog:export")!(identity as never, peer)).toMatchObject({ok: false});
    expect(sink.abort).toHaveBeenCalledTimes(2);
  });
});

it("keeps native backup diagnostics and hides unexpected errors", () => {
  const message = "Folder access lost. Choose the folder again.";
  expect(toAppError("backup:syncNow", Object.assign(new Error(message), { code: "E_BACKUP" })))
    .toMatchObject({ code: "E_INVALID", message });
  for (const error of [new Error("content://private"), { code: "E_BACKUP", message: " " },
    { code: "E_OTHER", message: "/private/path" }]) {
    expect(toAppError("backup:restore", error).message).toMatch(/^Could not complete the backup operation/);
  }
});
