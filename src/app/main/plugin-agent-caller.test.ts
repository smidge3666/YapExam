import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { wireResponse } from "./test-support/pi-native-fixture.js";
import { appPaths, pluginDir } from "./paths.js";
import { PluginAgentCaller } from "./plugin-agent-caller.js";
import { PluginStore } from "./plugin-store.js";
import { SettingsStore } from "./settings-store.js";
import { SubjectStore } from "./subject-store.js";
import { MAX_PROMPT_BYTES, restoreAgentPrompt, sha256, writeAgentPrompt } from "./analysis/role-prompt.js";
import type { DispatchNative, RoleChatDeps } from "./voice/formatter-caller.js";

const key = "plugin:tools:ask";
const request = { pluginId: "tools", roleId: "ask", requestId: "one", content: "hello" };
const image = { type: "image", mimeType: "image/png", data: "AQID" } as const;
const route = { model: { providerId: "fixture", modelId: "global" }, thinking: { kind: "preset", level: "off" },
  temperature: null, maxOutputTokens: null } as const;
const usage = { inputTokens: 1, outputTokens: 2, reasoningTokens: null, cost: null };
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function setup(vision = false, native = true) {
  const paths = appPaths(await trackTempDir("plugin-agent-"));
  const dir = pluginDir(paths, "tools"), prompt = join(dir, "ask.md");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "manifest.json"), JSON.stringify({
    id: "tools", name: "Tools", version: "0.1.0", minAppVersion: "0.1.0", description: "", apiVersion: 1,
    capabilities: ["agents"], agentRoles: [{ id: "ask", name: "Ask", prompt: "ask.md", requiresVision: vision }],
  }));
  await writeFile(join(dir, "main.js"), "export default {}");
  await writeFile(prompt, "first");
  const plugins = new PluginStore(paths, "0.1.0"), settings = new SettingsStore(paths), subjects = new SubjectStore(paths);
  await plugins.setConfig({ enabled: { tools: true }, thirdPartyEnabled: true });
  await settings.updatePluginRoleRouting({ [key]: route });
  const dispatchNative = vi.fn<DispatchNative>(async () => ({ text: "ok", usage }));
  const fetcher = vi.fn<typeof fetch>(async () => wireResponse("openai-completions"));
  const inputModalities = ["text"];
  const models = ["global", "local"].map(id => ({ id, contextLength: null, inputModalities, metadataSource: "pi" as const,
    thinkingLevels: ["off" as const] }));
  const deps: RoleChatDeps = { paths, resourcesDir: "resources", global: () => ({ grader: route }), subject: async () => undefined,
    credential: async () => "mock-secret", dispatchNative, fetch: fetcher,
    provider: id => native ? { id, models, kind: "pi-native", upstreamId: "test", connectionState: "connected" }
      : { id, models, kind: "api-compatible", baseUrl: "http://127.0.0.1:1/v1", thinkingLevelMap: {} } };
  const caller = new PluginAgentCaller(plugins, settings, subjects, deps);
  return { caller, plugins, settings, subjects, dispatchNative, fetcher, inputModalities, prompt, paths, deps };
}

it("never falls back to core, honors subject assignment and rereads prompts", async () => {
  const { caller, settings, subjects, dispatchNative, prompt } = await setup();
  expect(await caller.run(request)).toEqual({ result: { text: "ok", model: "global", providerId: "fixture", usage } });
  await settings.updatePluginRoleRouting({});
  expect(await caller.run(request)).toEqual({ reason: "unassigned" });
  const subject = await subjects.create("Subject", { schemaId: null, customModels: [], roleOverrides: {},
    pluginRoleOverrides: { [key]: { ...route, model: { ...route.model, modelId: "local" } } } });
  await writeFile(prompt, "second");
  expect(await caller.run({ ...request, subjectId: subject.id })).toMatchObject({ result: { model: "local" } });
  expect(dispatchNative.mock.calls.map(([, input]) => input.instructions)).toEqual(["first", "second"]);
  await writeFile(prompt, " ");
  expect(await caller.run(request)).toEqual({ reason: "prompt" });
});

it.each([true, false])("checks verified vision even on text input and bounds images (native=%s)", async native => {
  const { caller, inputModalities, dispatchNative, fetcher } = await setup(true, native);
  expect(await caller.run(request)).toEqual({ reason: "incompatible-model" });
  inputModalities.push("image");
  for (const content of [Array(5).fill(image), [{ ...image, data: "a".repeat(4194305) }], [{ ...image, data: "??" }],
    [{ ...image, mimeType: "image/gif" }]]) expect(await caller.run({ ...request, content })).toEqual({ reason: "image" });
  expect(dispatchNative).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  expect(await caller.run({ ...request, content: [image] })).toHaveProperty("result");
});

it("limits text, parts and response size, rejects undeclared roles and redacts failures", async () => {
  const { caller, dispatchNative } = await setup();
  expect(await caller.run({ ...request, roleId: "other" })).toEqual({ reason: "interrupted" });
  expect(await caller.run({ ...request, content: [image] })).toEqual({ reason: "image" });
  for (const content of ["é".repeat(131073), Array(33).fill({ type: "text", text: "ok" })])
    expect(await caller.run({ ...request, content })).toEqual({ reason: "response" });
  expect(dispatchNative).not.toHaveBeenCalled();
  dispatchNative.mockRejectedValueOnce(Error("raw provider body mock-secret")).mockResolvedValueOnce({ text: "x".repeat(131073), usage });
  expect(await caller.run(request)).toEqual({ reason: "response" });
  expect(await caller.run(request)).toEqual({ reason: "response" });
});

it.each(["disable", "safe", "uninstall", "crash"])("aborts outbound work and blocks new calls on %s", async action => {
  const { caller, plugins, dispatchNative } = await setup();
  dispatchNative.mockImplementation(async (_, input) => new Promise((_, reject) =>
    input.signal.addEventListener("abort", () => reject(Error("cancelled")))));
  const first = caller.run(request);
  expect(await caller.run(request)).toEqual({ reason: "busy" });
  const second = caller.run({ ...request, requestId: "two" });
  expect(await caller.run({ ...request, requestId: "three" })).toEqual({ reason: "busy" });
  await vi.waitFor(() => expect(dispatchNative).toHaveBeenCalledTimes(2));
  caller.cancel(request);
  expect(await first).toEqual({ reason: "interrupted" });
  const pending = action === "uninstall" ? plugins.uninstall("tools", true) :
    action === "crash" ? plugins.recordBootCrash("tools") :
    plugins.setConfig(action === "safe" ? { safeMode: true } : { enabled: { tools: false } });
  expect(dispatchNative.mock.calls.every(([, input]) => input.signal.aborted)).toBe(true);
  expect(await caller.run(request)).toEqual({ reason: "interrupted" });
  await pending;
  expect(await second).toEqual({ reason: "interrupted" });
  expect(await caller.run(request)).toEqual({ reason: "interrupted" });
});

it("blocks native dispatch and reserves only the explicit qualified Custom Provider route under QA", async () => {
  const { caller, paths, fetcher } = await setup(false, false);
  const native = await setup();
  const path = join(paths.userData, "budget.json");
  const routes = Object.fromEntries(["vision", "formatter", "grader", key].map(tag => [tag, {
    ...route.model, endpoint: "http://127.0.0.1:1/v1/chat/completions",
  }]));
  const config = JSON.stringify({ version: 1, cap: 1, mode: "request-count-only", deadlineMs: Date.now() + 60000, routes });
  await mkdir(path + ".receipts");
  await writeFile(path, config);
  await writeFile(path + ".state", JSON.stringify({ version: 1, count: 0, liabilityCredits: null, configSha256: sha256(config) }));
  vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", path);
  expect(await native.caller.run(request)).toEqual({ reason: "provider-unavailable" });
  expect(native.dispatchNative).not.toHaveBeenCalled();
  expect(await caller.run(request)).toMatchObject({ result: { text: "verified answer" } });
  expect(JSON.parse(await readFile(path + ".receipts/000001.json", "utf8")).role).toBe(key);
  expect(await caller.run(request)).toEqual({ reason: "response" });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("bounds deadlines and reports transport timeouts without retrying", async () => {
  const { caller, dispatchNative } = await setup();
  const timeout = vi.spyOn(AbortSignal, "timeout");
  await caller.run({ ...request, timeoutMs: 1 });
  await caller.run(request);
  await caller.run({ ...request, timeoutMs: 500000 });
  expect(timeout.mock.calls).toEqual([[5000], [60000], [180000]]);
  const deadline = new AbortController();
  timeout.mockReturnValueOnce(deadline.signal);
  dispatchNative.mockImplementationOnce(async () => {
    deadline.abort();
    throw Error("provider details");
  });
  expect(await caller.run(request)).toEqual({ reason: "timeout" });
  expect(dispatchNative).toHaveBeenCalledTimes(4);
});

it("rejects Custom Provider credential echoes and raw HTTP error bodies", async () => {
  const { caller, fetcher } = await setup(false, false);
  const body = await wireResponse("openai-completions").text();
  fetcher.mockResolvedValueOnce(new Response(body.replace("verified answer", "mock-secret"),
    { headers: { "content-type": "text/event-stream" } }))
    .mockResolvedValueOnce(new Response("raw error mock-secret", { status: 500 }));
  expect(await caller.run(request)).toEqual({ reason: "response" });
  expect(await caller.run(request)).toEqual({ reason: "response" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("accepts saved Anki text on a text-only model but blocks images before dispatch", async () => {
  const { caller, plugins, settings, dispatchNative } = await setup();
  await plugins.setConfig({ enabled: { "core-anki": true } });
  await settings.updatePluginRoleRouting({ "plugin:core-anki:cards": route });
  const job = { ...request, pluginId: "core-anki", roleId: "cards" };
  expect(await caller.run({ ...job, content: [{ type: "text", text: "question and scheme" }] })).toHaveProperty("result");
  expect(await caller.run({ ...job, content: [image] })).toEqual({ reason: "incompatible-model" });
  expect(dispatchNative).toHaveBeenCalledOnce();
});

it("runs the bundled Anki role in Safe Mode only while explicitly enabled and assigned", async () => {
  const { caller, plugins, settings, dispatchNative, inputModalities, paths } = await setup();
  const job = { ...request, pluginId: "core-anki", roleId: "cards", content: [image] };
  expect(await caller.run(job)).toEqual({ reason: "interrupted" });
  await plugins.setConfig({ enabled: { "core-anki": true }, thirdPartyEnabled: false, safeMode: true });
  expect(plugins.isAssetServingAllowed("core-anki")).toBe(false);
  expect(await caller.run(job)).toEqual({ reason: "unassigned" });
  await settings.updatePluginRoleRouting({ "plugin:core-anki:cards": route });
  expect(await caller.run(job)).toEqual({ reason: "incompatible-model" });
  inputModalities.push("image");
  expect(await caller.run(job)).toHaveProperty("result");
  const suffix = "\n\n" + await readFile("resources/schemas/anki.md", "utf8");
  expect(dispatchNative.mock.calls[0]![1].instructions).toBe(await readFile("resources/agents/cardmaker.md", "utf8") + suffix);
  await writeAgentPrompt(paths, "cardmaker", "Custom recall instructions");
  expect(await caller.run(job)).toHaveProperty("result");
  expect(dispatchNative.mock.calls[1]![1].instructions).toBe("Custom recall instructions" + suffix);
  for (const invalid of [" ", new Uint8Array([0xff]), "é".repeat(MAX_PROMPT_BYTES / 2 + 1)]) {
    await writeFile(join(paths.userData, "agents", "cardmaker.md"), invalid);
    expect(await caller.run(job)).toEqual({ reason: "prompt" });
  }
  expect(dispatchNative).toHaveBeenCalledTimes(2);
  await restoreAgentPrompt(paths, "resources", "cardmaker");
  expect(await caller.run(job)).toHaveProperty("result");
  expect(dispatchNative.mock.calls[2]![1].instructions).toBe(dispatchNative.mock.calls[0]![1].instructions);
  const disable = plugins.setConfig({ enabled: { "core-anki": false } });
  expect(await caller.run(job)).toEqual({ reason: "interrupted" });
  await disable;
  expect(dispatchNative).toHaveBeenCalledTimes(3);
});

it("uses only global Anki routing and combines independent overrides on each request", async () => {
  const { caller, plugins, settings, subjects, dispatchNative, paths } = await setup();
  const key = "plugin:core-anki:cards";
  await plugins.setConfig({ enabled: { "core-anki": true } });
  await settings.updatePluginRoleRouting({ [key]: route });
  const subject = await subjects.create("Subject", { schemaId: null, customModels: [], roleOverrides: {},
    pluginRoleOverrides: { [key]: { ...route, model: { ...route.model, modelId: "local" } } } });
  await writeAgentPrompt(paths, "cardmaker", "Rules");
  await writeAgentPrompt(paths, "anki:cards", "Format");
  const job = { ...request, pluginId: "core-anki", roleId: "cards", subjectId: subject.id };
  expect(await caller.run(job)).toMatchObject({ result: { model: "global" } });
  expect(dispatchNative.mock.calls[0]![1].instructions).toBe("Rules\n\nFormat");
  await writeFile(join(paths.userData, "schemas", "plugins", "anki.md"), new Uint8Array([0xff]));
  expect(await caller.run(job)).toEqual({ reason: "prompt" });
  expect(dispatchNative).toHaveBeenCalledOnce();
});

it("uses only a verified ACP plugin role model; missing images, options and authentication block dispatch", async () => {
  const { caller, settings, deps, plugins } = await setup(true);
  let connected = true;
  const modalities = ["text"];
  deps.provider = id => ({ kind: "antigravity-acp", id, connectionState: connected ? "connected" : "authentication",
    models: [{ id: "global", contextLength: null, inputModalities: modalities }] });
  const send = vi.fn<NonNullable<RoleChatDeps["dispatchAcp"]>>(async ({ instructions, content }, before) => {
    expect(instructions).toBe("first"); expect(content).toEqual([image]);
    await before?.(); return "hello";
  });
  deps.dispatchAcp = send;
  deps.credential = vi.fn(async () => { throw Error("not a custom provider"); });
  expect(await caller.run(request)).toEqual({ reason: "incompatible-model" });
  modalities.push("image");
  expect(await caller.run({ ...request, content: [image] })).toEqual({ result: { text: "hello", model: "global", providerId: "fixture", usage: undefined } });
  await settings.updatePluginRoleRouting({ [key]: { ...route, temperature: .4 } });
  expect(await caller.run(request)).toEqual({ reason: "incompatible-model" });
  connected = false;
  expect(await caller.run(request)).toEqual({ reason: "provider-unavailable" });
  await plugins.setConfig({ enabled: { tools: false } });
  expect(await caller.run(request)).toEqual({ reason: "interrupted" });
  expect(send).toHaveBeenCalledOnce(); expect(deps.credential).not.toHaveBeenCalled();
});
