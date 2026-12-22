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

it("shows the desktop verification gate without launching anything, and no control on Android", async () => {
  const discover = vi.fn();
  vi.stubGlobal("harness", { "deepgram:status": async () => ({ ok: false }), "provider:acp-discover": discover });
  const view = () => <Providers models={{}} providers={[provider("unverified")]} onModels={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} />;
  await act(() => root.render(view()));
  const row = host.querySelector(".provider-list details")!;
  await act(() => row.querySelector("summary")!.click());
  expect(row.textContent).toContain("Not yet verified");
  expect(row.querySelectorAll("button,input")).toHaveLength(0);
  document.documentElement.dataset.mobile = "true";
  await act(() => root.render(view()));
  expect(host.textContent).not.toContain("Antigravity");
  expect(discover).not.toHaveBeenCalled();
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
