// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANTIGRAVITY_PROVIDER_ID as id, type AntigravityProviderSummary, type RoleRoutingTable, type PluginRoleRoutingTable, type Subject } from "@shared/types.js";
import { Providers, ModelSelection } from "./App.js";

const modelId = "fixture:text:v1";
const model = { id: modelId, displayName: "Fixture text", contextLength: null, ownedBy: null,
  inputModalities: ["text"], reportedThinkingLevelMap: null };
const provider = (state: AntigravityProviderSummary["connectionState"]): AntigravityProviderSummary => ({
  id, label: "Google Antigravity", kind: "antigravity-acp", connectionState: state, models: state === "connected" ? [model] : [],
  createdAt: "", updatedAt: "", modelConfigs: [], lastDiscovery: null, catalogRevision: 1,
});
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount()); host.remove();
  delete document.documentElement.dataset.mobile; vi.unstubAllGlobals();
});
const getButton = (text: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === text);
const trigger = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const option = (label: string, value: string) =>
  trigger(label).parentElement!.querySelector<HTMLButtonElement>(`[role="option"][data-value="${value}"]`);
const pick = async (label: string, value: string) => {
  await act(() => trigger(label).click());
  await act(async () => option(label, value)!.click());
};

it("adds the desktop provider only from +, retains the gate on reopening, and restores the + choice after removal", async () => {
  let added = false, mount = 0;
  const discover = vi.fn();
  const setAdded = vi.fn(async (next: boolean) => { added = next; return { ok: true }; });
  vi.stubGlobal("harness", { "deepgram:status": async () => ({ ok: false }), "provider:acp-set-added": setAdded, "provider:acp-discover": discover });
  const view = async () => root.render(<Providers key={mount} models={{}} providers={added ? [provider("unverified")] : []}
    onModels={vi.fn()} onSaved={view} onDeleted={view} />);
  const row = () => host.querySelector<HTMLDetailsElement>(".provider-list details");
  const menu = () => act(() => trigger("Add provider").click());
  await act(view);
  expect(row()).toBeNull();
  await menu();
  const choices = host.querySelectorAll<HTMLButtonElement>(".provider-add-options button");
  expect(choices).toHaveLength(3);
  expect(choices[1]!.textContent).toBe("Google Antigravity");
  expect(choices[2]!.textContent).toBe("Custom Provider");
  expect(setAdded).not.toHaveBeenCalled();
  await act(async () => { choices[1]!.click(); choices[1]!.click(); });
  expect(setAdded.mock.calls).toEqual([[true]]);
  expect(row()?.open).toBe(true);
  expect(row()?.textContent).toContain("Not yet verified");
  expect(getButton("Discover models")).toBeUndefined();
  expect(row()?.querySelector("input")).toBeNull();
  // Reopening the Settings screen uses main's saved presence, not renderer state.
  mount++; await act(view);
  expect(row()).not.toBeNull();
  await menu(); expect(getButton("Google Antigravity")).toBeUndefined(); await menu();
  await act(() => row()!.querySelector("summary")!.click());
  expect(row()?.textContent).toContain("keeps your CLI sign-in and saved model assignments");
  await act(async () => getButton("Remove provider")!.click());
  expect(setAdded.mock.calls).toEqual([[true], [false]]);
  expect(row()).toBeNull();
  await menu(); expect(getButton("Google Antigravity")).toBeDefined();
  expect(discover).not.toHaveBeenCalled();
});

it("can remove during discovery without a late reply restoring the row", async () => {
  let finish!: () => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = () => resolve({ ok: true }); });
  const discover = vi.fn(() => pending);
  let added = true;
  const setAdded = vi.fn(async (value: boolean) => { added = value; return { ok: true }; });
  vi.stubGlobal("harness", { "deepgram:status": async () => ({ ok: false }), "provider:acp-set-added": setAdded, "provider:acp-discover": discover });
  const view = async () => root.render(<Providers models={{}} providers={added ? [provider("disconnected")] : []}
    onModels={vi.fn()} onSaved={view} onDeleted={view} />);
  await act(view);
  await act(() => host.querySelector("summary")!.click());
  await act(() => getButton("Discover models")!.click());
  expect(discover).toHaveBeenCalledOnce();
  await act(async () => getButton("Remove provider")!.click());
  expect(setAdded.mock.calls).toEqual([[false]]);
  expect(host.querySelector(".provider-list details")).toBeNull();
  await act(async () => finish());
  expect(host.querySelector(".provider-list details")).toBeNull();
  expect(document.activeElement).toBe(trigger("Add provider"));
  await act(() => trigger("Add provider").click());
  expect(getButton("Google Antigravity")?.disabled).toBe(false);
});

it("keeps ACP out of both the add menu and rows on Android, even with a desktop summary", async () => {
  vi.stubGlobal("harness", { "deepgram:status": async () => ({ ok: false }) });
  document.documentElement.dataset.mobile = "true";
  const view = (added: boolean) => root.render(<Providers models={{}} providers={added ? [provider("unverified")] : []}
    onModels={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} />);
  await act(() => view(false));
  await act(() => trigger("Add provider").click());
  expect(host.querySelectorAll(".provider-add-options button")).toHaveLength(2);
  expect(host.textContent).not.toContain("Antigravity");
  await act(() => view(true));
  expect(host.textContent).not.toContain("Antigravity");
});

it("leaves a rejected add retryable without fabricating a provider row", async () => {
  const setAdded = vi.fn(async () => ({ ok: false }));
  vi.stubGlobal("harness", { "deepgram:status": async () => ({ ok: false }), "provider:acp-set-added": setAdded });
  const saved = vi.fn();
  await act(() => root.render(<Providers models={{}} providers={[]} onModels={vi.fn()} onSaved={saved} onDeleted={vi.fn()} />));
  await act(() => trigger("Add provider").click());
  await act(async () => getButton("Google Antigravity")!.click());
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Could not update the provider list");
  expect(host.querySelector(".provider-list details")).toBeNull();
  expect(saved).not.toHaveBeenCalled();
  await act(() => trigger("Add provider").click());
  expect(getButton("Google Antigravity")?.disabled).toBe(false);
});

it("explicit discovery feeds the real core, plugin and subject model controls; text never qualifies for Vision", async () => {
  let current = provider("disconnected"), pluginRoutes: PluginRoleRoutingTable = {};
  let routing: RoleRoutingTable = { grader: { model: { providerId: "previous", modelId: "old" },
    thinking: { kind: "custom", json: "{}" }, temperature: 1, maxOutputTokens: 500 } };
  let subject: Subject = { id: "s", name: "Science", sessionCount: 0, createdAt: "", settings: { customModels: [], roleOverrides: {}, schemaId: null } };
  const discover = vi.fn(async () => ({ ok: true, value: current = provider("connected") }));
  vi.stubGlobal("harness", { "provider:acp-discover": discover, "deepgram:status": async () => ({ ok: false }),
    "settings:getPluginRoleRouting": async () => ({ ok: true, value: pluginRoutes }),
    "settings:updatePluginRoleRouting": async ({ routing: value }: { routing: PluginRoleRoutingTable }) => ({ ok: true, value: pluginRoutes = value }),
    "settings:updateRoleRouting": async ({ routing: value }: { routing: RoleRoutingTable }) => ({ ok: true, value: routing = value }),
    "subject:updateSettings": async ({ settings }: { settings: Partial<Subject["settings"]> }) => ({
      ok: true, value: subject = { ...subject, settings: { ...subject.settings, ...settings } } }),
  });
  const renderProviders = async () => root.render(<Providers models={{}} providers={[current]} onModels={vi.fn()} onSaved={renderProviders} onDeleted={vi.fn()} />);
  const renderModels = async () => root.render(<ModelSelection providers={[current]} subjects={[subject]} nativeFactories={[]}
    roleRouting={routing} onRoleRouting={renderModels} onSubjects={renderModels} />);
  await act(renderProviders);
  await act(() => host.querySelector("summary")!.click());
  expect(discover).not.toHaveBeenCalled();
  await act(async () => getButton("Discover models")!.click());
  expect(discover).toHaveBeenCalledTimes(1);
  expect(host.querySelector(".provider-list details")?.textContent).toContain("Assign a model in Settings");
  await act(renderModels);
  const value = id + ":" + modelId;
  expect(trigger("Shared model").disabled).toBe(true);
  expect(option("vision model", value)?.disabled).toBe(true);
  expect(option("vision model", value)?.textContent).toContain("Image input not verified");
  await pick("grader model", value);
  expect(routing.grader).toEqual({ model: { providerId: id, modelId }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null });
  expect(host.querySelector('select[aria-label="grader thinking level"] option:checked')?.textContent).toBe("CLI default");
  await pick("formatter model", value); await pick("Anki model", value);
  expect(routing.formatter?.model).toEqual(routing.grader!.model);
  expect(pluginRoutes["plugin:core-anki:cards"]?.model).toEqual(routing.grader!.model);
  await act(() => trigger("Add model selection for Science").click());
  await pick("Model ID", value); await act(async () => getButton("Add model")!.click());
  expect(subject.settings.customModels).toEqual([{ providerId: id, modelId, thinkingLevel: "off" }]);
  // A later verified image model enables only its own Vision/shared choices.
  const multimodal = { ...model, id: "fixture:vision", inputModalities: ["text", "image"] };
  const unknown = { ...model, id: "fixture:unknown", inputModalities: [] };
  current = { ...current, catalogRevision: 2, models: [model, multimodal, unknown] };
  await act(renderModels);
  expect(option("Shared model", value)).toBeNull();
  expect(option("Shared model", id + ":" + multimodal.id)?.disabled).toBe(false);
  expect(option("grader model", id + ":" + unknown.id)).toBeNull();
  await pick("vision model", id + ":" + multimodal.id);
  expect(routing.vision?.model?.modelId).toBe(multimodal.id);
  current = provider("authentication"); await act(renderModels);
  expect(option("grader model", value)?.disabled).toBe(true);
  expect(option("grader model", value)?.textContent).toContain("CLI sign-in required");
  expect(discover).toHaveBeenCalledTimes(1);
});
