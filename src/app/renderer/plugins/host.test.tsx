import { renderToStaticMarkup } from "react-dom/server";
import * as mounts from "./PluginMount.js";
import { PluginsSettings } from "./PluginsSettings.js";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginContext, PluginModule } from "@shared/plugin-sdk.js";
import type { PluginsHostSnapshot } from "@shared/plugin-ipc.js";
import { PluginHost, pluginUrl } from "./host.js";
import { insertDraft } from "./draft.js";
import { chord, dispatchCommand, reserved } from "./shortcuts.js";
import { unwindMobileBack } from "../mobile-lifecycle.js";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const manifest = { id: "example", name: "Example", description: "", entry: "main.js",
  version: "0.1.0", minAppVersion: "0.1.0", apiVersion: 1, capabilities: ["ui", "commands", "paper.read", "paper.draft", "storage"] as const };
function config(): PluginsHostSnapshot {
  return { safeMode: false, thirdPartyEnabled: true, enabled: { example: true }, plugins: [manifest],
    shortcutOverrides: {}, crashDisabled: {}, warnings: [] };
}
function setup(module: PluginModule, mobile = false) {
  const state = config();
  const crash = vi.fn(async ({ id }) => {
    state.enabled[id] = false;
    state.crashDisabled[id] = "Startup failed";
    return { ok: true, value: state };
  });
  vi.stubGlobal("window", { harness: { "plugins:recordBootCrash": crash } });
  const load = vi.fn(async () => ({ plugin: module }));
  const host = new PluginHost("0.1.0", mobile, [], load);
  return { state, crash, host, load, apply: (reload = false) => host.apply(async () => state, reload) };
}
it.each([true, false])("groups plugin details and hides shortcuts only on mobile (mobile=%s)", async mobile => {
  const { host, state, apply } = setup({
    onload(ctx) {
      ctx.commands.registerCommand({ id: "run", title: "Run", defaultShortcut: "Alt+R", run() {} });
    },
  }, mobile);
  state.plugins = [{ ...manifest, description: "Example description" }];
  await apply();
  const plugins = vi.spyOn(mounts, "usePlugins").mockReturnValue({ host, ...host.snapshot() });
  try {
    const html = renderToStaticMarkup(<PluginsSettings preview={false} />);
    const details = html.match(/<details><summary>Plugin details<\/summary>(.*?)<\/details>/)?.[1];
    expect(Boolean(details)).toBe(mobile);
    expect(details ?? html).toContain("Example description");
    expect(details ?? html).toContain("<code>commands</code>");
    expect(html.includes('aria-label="Shortcut for Run"')).toBe(!mobile);
  } finally {
    plugins.mockRestore();
    await host.stop();
  }
});

it("disposes surfaces, commands, subscriptions, modals and stale actions on reload and Safe Mode", async () => {
  const listener = vi.fn(), cleanup = vi.fn(), onunload = vi.fn();
  let old!: PluginContext;
  const { host, apply, state, load } = setup({ onunload, onload(ctx) {
    old ??= ctx;
    const def = { id: "sample", label: "Sample", mount: () => {} };
    ctx.ui.registerPaperTab(def);
    ctx.ui.registerFloatingTool(def);
    ctx.ui.registerSidebarView(def);
    ctx.ui.registerSettingsPane(def);
    ctx.ui.openModal({ title: "Sample", mount: def.mount });
    ctx.commands.registerCommand({ id: "run", title: "Run", run() {} });
    ctx.app.subscribe(listener);
    ctx.onCleanup(cleanup);
    expect(ctx.paper.insertDraftText("x")).toEqual({ ok: false, reason: "no-paper" });
  } });
  await apply();
  expect(host.snapshot().paperTabs).toHaveLength(1);
  await apply(true);
  expect(load.mock.calls[0]).not.toEqual(load.mock.calls[1]);
  expect(() => old.paper.insertDraftText("x")).toThrow();
  expect(cleanup).toHaveBeenCalledOnce();
  state.safeMode = true;
  await apply();
  for (const key of ["commands", "activeModals", "floatingTools", "paperTabs", "sidebarViews", "settingsPanes"] as const)
    expect(host.snapshot()[key]).toHaveLength(0);
  host.setApp({ view: "welcome", subjectId: null, sessionId: null }, { name: "day", dark: false }, true);
  expect(listener).not.toHaveBeenCalled();
  expect(onunload).toHaveBeenCalledTimes(2);
  state.safeMode = false;
  state.thirdPartyEnabled = false;
  await apply();
  expect(load).toHaveBeenCalledTimes(2);
});
it("allows storage during unload, rejects new registrations and always disposes before deletion", async () => {
  const calls: string[] = [];
  const register = vi.fn((tab: () => void, command: () => void) => {
    expect(tab).toThrow("unavailable");
    expect(command).toThrow("unavailable");
  });
  let ctx!: PluginContext;
  const def = { id: "one", label: "Tool", mount() {} };
  const { host, state, apply } = setup({
    onload(context) {
      ctx = context;
      ctx.ui.registerFloatingTool(def);
      ctx.onCleanup(() => calls.push("cleanup"));
    },
    async onunload() {
      await ctx.storage.save({ draft: 1 });
      register(() => ctx.ui.registerPaperTab(def), () => ctx.commands.registerCommand({ id: "late", title: "Late", run() {} }));
    },
  });
  const writeData = vi.fn(async () => { calls.push("save"); return { ok: true }; });
  const uninstall = vi.fn(async () => { calls.push("delete"); state.plugins = []; return { ok: true, value: state }; });
  Object.assign(window.harness, { "plugins:writeData": writeData, "plugins:uninstall": uninstall });
  await apply();
  await host.uninstall("example", true);
  expect(calls).toEqual(["save", "cleanup", "delete"]);
  expect(writeData).toHaveBeenCalledWith({ id: "example", data: { draft: 1 } });
  expect(register).toHaveBeenCalledOnce();
  expect(host.snapshot().notice).toBeUndefined();
  expect(host.snapshot().floatingTools).toHaveLength(0);
  expect(host.snapshot().paperTabs).toHaveLength(0);
  await expect(ctx.storage.save(2)).rejects.toThrow("unavailable");
});
it("expires a hung unload and disposes existing registrations", async () => {
  vi.useFakeTimers();
  const { host, apply } = setup({
    onload(ctx) { ctx.commands.registerCommand({ id: "test", title: "Test", run() {} }); },
    onunload: () => new Promise<void>(() => {}),
  });
  await apply();
  const stop = host.stop();
  await vi.advanceTimersByTimeAsync(1600);
  await stop;
  expect(host.snapshot().commands).toHaveLength(0);
});
it("boots core independently and removes its tracked style when disabled", async () => {
  const remove = vi.fn(), style = { dataset: {}, remove };
  vi.stubGlobal("document", { createElement: () => style, head: { appendChild: vi.fn() } });
  const state = { ...config(), thirdPartyEnabled: false, safeMode: true };
  const onload = vi.fn();
  const host = new PluginHost("0.1.0", true, [{ manifest, defaultEnabled: false, load: async () => ({ default: { onload }, styles: ".example{}" }) }]);
  await host.apply(async () => state);
  expect(onload).toHaveBeenCalledOnce();
  expect(style.dataset).toEqual({ pluginId: "example" });
  await host.stop();
  expect(remove).toHaveBeenCalledOnce();
  expect(pluginUrl("example", "assets/a b.js", true, 12)).toBe("https://localhost/_yapexam_plugin/example/assets/a%20b.js?rev=12");
});
it.each([true, false])("isolates interrupted boots (timeout=%s)", async timeout => {
  vi.useFakeTimers();
  const dispose = vi.fn();
  const { host, apply, crash } = setup({ async onload(ctx) {
    ctx.onCleanup(dispose);
    if (timeout) await new Promise(() => {});
    throw Error("private");
  } });
  const boot = apply();
  await vi.advanceTimersByTimeAsync(9000);
  await boot;
  expect(dispose).toHaveBeenCalledOnce();
  expect(crash).toHaveBeenCalledWith({ id: "example" });
  expect(host.snapshot().config?.enabled.example).toBe(false);
});
it("gives app shortcuts, dialogs, editors and disabled bindings priority", async () => {
  const run = vi.fn();
  const { host, apply, state } = setup({ onload(ctx) {
    ctx.commands.registerCommand({ id: "go", title: "Go", defaultShortcut: "Alt+C", run });
  } });
  await apply();
  class Target { constructor(readonly editing: boolean) {} closest() { return this.editing; } }
  vi.stubGlobal("Element", Target);
  let dialog = false;
  vi.stubGlobal("document", { querySelector: () => dialog });
  const prefs = { shortcut: { key: "c", altKey: true, metaKey: false, shiftKey: false, ctrlKey: false },
    questionShortcuts: { previous: "w", next: "s" }, drawingShortcuts: { pen: "p", eraser: "e" } };
  const press = (key: string, editing = false) => dispatchCommand(host, prefs, {
    ...prefs.shortcut, key, altKey: key === "c", preventDefault() {}, getModifierState: () => false, target: new Target(editing),
  } as unknown as KeyboardEvent);
  press("c");
  prefs.shortcut.key = "v";
  dialog = true;
  press("c");
  dialog = false;
  press("c", true);
  for (const key of ["s", "p"]) { state.shortcutOverrides["example:go"] = key; press(key); }
  vi.spyOn(host, "hasChoice", "get").mockReturnValueOnce(true);
  state.shortcutOverrides["example:go"] = "5";
  press("5");
  expect(run).not.toHaveBeenCalled();
  press("5");
  expect(run).toHaveBeenCalledOnce();
  run.mockClear();
  state.shortcutOverrides["example:go"] = null;
  press("c");
  expect(run).not.toHaveBeenCalled();
  state.shortcutOverrides["example:go"] = "Alt+C";
  press("c");
  expect(run).toHaveBeenCalledOnce();
  const option = { ...prefs.shortcut, key: "ç", code: "KeyC", preventDefault() {}, getModifierState: () => false };
  dispatchCommand(host, prefs, option as unknown as KeyboardEvent);
  expect(run).toHaveBeenCalledTimes(2);
  expect(chord({ ...option, key: "¡", code: "Digit1" } as unknown as KeyboardEvent)).toBe("Alt+1");
  for (const modifier of ["ctrlKey", "metaKey"]) {
    expect(reserved({ key: "Enter", [modifier]: true } as unknown as KeyboardEvent, prefs, false, false)).toBe(true);
  }
  expect(reserved({ ...option, key: "v", target: new Target(true) } as unknown as KeyboardEvent, prefs, false, false)).toBe(true);
});
it("inserts into unsent wording only when the composer allows edits", () => {
  const edit = vi.fn();
  const state = { choice: false, review: false, ready: true, voice: false, current: "abc" };
  for (const [patch, reason] of [[{ choice: true }, "mcq-unit"], [{ review: true }, "structure-review"],
    [{ ready: false }, "read-error"], [{ voice: true }, "voice-active"]] as const)
    expect(insertDraft("1", { ...state, ...patch }, edit)).toEqual({ ok: false, reason });
  expect(insertDraft("", state, edit).ok).toBe(false);
  expect(edit).not.toHaveBeenCalled();
  insertDraft("1", state, edit);
  expect(edit).toHaveBeenCalledWith("abc1");
  insertDraft("2", { ...state, selection: { selectionStart: 1, selectionEnd: 2 } }, edit);
  expect(edit).toHaveBeenCalledWith("a2c");
});
it("unwinds dialogs before tools and tools before drawers", () => {
  const calls: string[] = [];
  const skip = () => { throw Error(); };
  unwindMobileBack({ closeDialog: () => { calls.push("dialog"); return false; },
    closeFloatingTool: () => { calls.push("tool"); return true; }, closePanel: skip, closeDrawerOrSettings: skip,
    closePracticeDetail: skip, leaveSession: skip, goHome: skip, minimize: skip });
  expect(calls).toEqual(["dialog", "tool"]);
});

it("requires separate content and agent permissions, declared roles and a live context", async () => {
  let ctx!: PluginContext;
  const { host, apply, state } = setup({ onload(value) { ctx = value; } });
  await apply();
  expect(() => ctx.paper.getContent()).toThrow();
  await expect(ctx.agents.run("ask", { content: "hi" })).rejects.toMatchObject({ reason: "interrupted" });
  state.plugins = [{ ...manifest, capabilities: ["paper.content", "agents"],
    agentRoles: [{ id: "ask", name: "Ask", prompt: "ask.md" }] }];
  await apply(true);
  expect(() => ctx.paper.getSnapshot()).toThrow();
  await expect(ctx.agents.run("other", { content: "hi" })).rejects.toMatchObject({ reason: "unassigned" });
  const paper = { subjectId: "s", sessionId: "p", selectedUnit: { id: "u", choice: false, label: "1" }, page: 1, schemePage: null };
  const content = { subjectId: "s", sessionId: "p", unitId: "u", label: "1", choice: false,
    questionText: "q", schemeText: "s", answerText: "a", draftText: null,
    grade: { awarded: 1, maximum: 2, feedback: "f", verdict: null } };
  host.setPaper(paper, undefined, content);
  expect(Object.isFrozen(ctx.paper.getContent()?.grade)).toBe(true);
  host.setPaper(paper, undefined, { ...content, draftText: "new" });
  expect(ctx.paper.getContent()?.draftText).toBe("new");
  host.setPaper(null);
  expect(ctx.paper.getContent()).toBeNull();
  const cancel = vi.fn(async () => ({ ok: true }));
  const run = vi.fn().mockResolvedValueOnce({ ok: true, value: { reason: "busy" } }).mockImplementation(() => new Promise(() => {}));
  Object.assign(window.harness, { "plugins:runAgent": run, "plugins:cancelAgent": cancel });
  await expect(ctx.agents.run("ask", { content: "hi" })).rejects.toMatchObject({ reason: "busy" });
  const controller = new AbortController();
  const first = ctx.agents.run("ask", { content: "hi" }, { signal: controller.signal });
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  const second = ctx.agents.run("ask", { content: "hi" });
  const rejected = expect(second).rejects.toMatchObject({ name: "AbortError" });
  await host.stop();
  await rejected;
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(cancel.mock.calls).toEqual(run.mock.calls.slice(1).map(([{ pluginId, requestId }]) => [{ pluginId, requestId }]));
  expect(() => ctx.paper.getContent()).toThrow();
});
