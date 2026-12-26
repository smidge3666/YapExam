// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANTIGRAVITY_PROVIDER_ID as id, type AntigravityLoginStatus, type AntigravityProviderSummary, type RoleRoutingTable, type PluginRoleRoutingTable, type Subject } from "@shared/types.js";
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
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount()); host.remove();
  delete document.documentElement.dataset.agy; delete document.documentElement.dataset.mobile; vi.unstubAllGlobals();
});
const getButton = (text: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === text);
const trigger = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const option = (label: string, value: string) =>
  trigger(label).parentElement!.querySelector<HTMLButtonElement>(`[role="option"][data-value="${value}"]`);
const pick = async (label: string, value: string) => {
  await act(() => trigger(label).click());
  await act(async () => option(label, value)!.click());
};

it.each(["desktop", "Android"])("offers Antigravity sign-in, discovery and disconnect on %s", async platform => {
  if (platform === "Android") {
    document.documentElement.dataset.mobile = "true";
    document.documentElement.dataset.agy = "true";
  }
  let added = false;
  let status: AntigravityLoginStatus = { summary: provider("disconnected"), canOpenBrowser: false, error: null };
  const openLogin = vi.fn(async () => ({ ok: true }));
  const cancelLogin = vi.fn(async () => {
    status = { summary: provider("disconnected"), canOpenBrowser: false, error: null };
    return { ok: true };
  });
  const login = vi.fn(async () => {
    status = { summary: provider("connecting"), canOpenBrowser: platform === "desktop", error: null };
    return { ok: true };
  });
  const discover = vi.fn(async () => {
    added = true;
    status = { summary: provider("connected"), canOpenBrowser: false, error: null };
    return { ok: true, value: status.summary };
  });
  const setAdded = vi.fn(async (next: boolean) => {
    added = next;
    if (!next) status = { summary: provider("disconnected"), canOpenBrowser: false, error: null };
    return { ok: true };
  });

  vi.stubGlobal("harness", {
    "deepgram:status": async () => ({ ok: false }),
    "provider:native-inventory": async () => ({ ok: true, value: [] }),
    "provider:acp-status": async () => ({ ok: true, value: status }),
    "provider:acp-login": login,
    "provider:acp-open-login": openLogin,
    "provider:acp-cancel-login": cancelLogin,
    "provider:acp-discover": discover,
    "provider:acp-set-added": setAdded,
  });

  const view = async () => root.render(<Providers models={{}} providers={added ? [status.summary] : []}
    onModels={vi.fn()} onSaved={view} onDeleted={view} />);
  await act(view);

  // + Add provider shows "Native Providers" and "Custom Provider" only.
  await act(() => trigger("Add provider").click());
  const choices = host.querySelectorAll<HTMLButtonElement>(".provider-add-options button");
  expect(Array.from(choices).map(b => b.textContent)).toEqual(["Native Providers", "Custom Provider"]);
  await act(async () => choices[0]!.click());

  // Inside Native Providers, Google Antigravity is selectable when the host supports it.
  const agyRow = host.querySelector<HTMLButtonElement>(`button[data-provider-id="${id}"]`);
  expect(agyRow?.textContent).toContain("Google Antigravity");
  await act(async () => agyRow!.click());

  expect(host.querySelector("h2#native-title")?.textContent).toBe("Google Antigravity");
  expect(host.querySelector("dialog input")).toBeNull();
  expect(getButton("Sign in with Google")).toBeDefined();
  expect(getButton("Discover models")).toBeDefined();

  // Sign in flow shows Open browser + Cancel and locks Close/All providers.
  await act(async () => getButton("Sign in with Google")!.click());
  expect(login).toHaveBeenCalledTimes(1);
  expect(getButton("Cancel")).toBeDefined();
  expect(getButton("All providers")?.disabled).toBe(true);
  if (platform === "desktop") {
    await act(async () => getButton("Open browser")!.click());
    expect(openLogin).toHaveBeenCalledTimes(1);
  } else {
    expect(getButton("Open browser")).toBeUndefined();
    expect(host.textContent).toContain("return to YapExam");
  }
  await act(async () => getButton("Cancel")!.click());
  expect(cancelLogin).toHaveBeenCalledTimes(1);
  expect(getButton("Sign in with Google")).toBeDefined();

  // Discover models connects, lists catalog models, and shows row in Providers list.
  await act(async () => getButton("Discover models")!.click());
  expect(discover).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("Fixture text");
  expect(host.textContent).toContain("Assign a model in Settings");
  expect(host.querySelector(".provider-list .native-provider-row")?.textContent).toContain("Google Antigravity");

  // Disconnect removes it from Providers list.
  await act(async () => getButton("Disconnect")!.click());
  expect(setAdded).toHaveBeenCalledWith(false);
  expect(host.querySelector(".provider-list .native-provider-row")).toBeNull();
});

it("syncs the parent provider list if Antigravity is already connected when opened", async () => {
  const connected = provider("connected");
  let added = false;
  vi.stubGlobal("harness", {
    "deepgram:status": async () => ({ ok: false }),
    "provider:native-inventory": async () => ({ ok: true, value: [] }),
    "provider:acp-status": async () => ({ ok: true, value: { summary: connected, canOpenBrowser: false, error: null } }),
  });
  const onSaved = vi.fn(async () => {
    added = true;
    root.render(<Providers models={{}} providers={[connected]} onModels={vi.fn()} onSaved={onSaved} onDeleted={vi.fn()} />);
  });
  await act(async () => root.render(<Providers models={{}} providers={added ? [connected] : []} onModels={vi.fn()} onSaved={onSaved} onDeleted={vi.fn()} />));
  await act(() => trigger("Add provider").click());
  await act(async () => getButton("Native Providers")!.click());
  await act(async () => host.querySelector<HTMLButtonElement>(`button[data-provider-id="${id}"]`)!.click());
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(host.querySelector(".provider-list .native-provider-row")?.textContent).toContain("Google Antigravity");
});

it("hides Antigravity in Android builds without the CLI", async () => {
  vi.stubGlobal("harness", {
    "deepgram:status": async () => ({ ok: false }),
    "provider:native-inventory": async () => ({ ok: true, value: [] }),
  });
  document.documentElement.dataset.mobile = "true";
  await act(() => root.render(<Providers models={{}} providers={[]}
    onModels={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} />));
  await act(() => trigger("Add provider").click());
  expect(Array.from(host.querySelectorAll(".provider-add-options button")).map(b => b.textContent)).toEqual(["Native Providers", "Custom Provider"]);
  await act(async () => getButton("Native Providers")!.click());
  expect(host.querySelector(`button[data-provider-id="${id}"]`)).toBeNull();
  expect(host.textContent).not.toContain("Antigravity");
});

it.each(["desktop", "Android"])("discovery feeds core, plugin and subject controls on %s and text-only cannot qualify for Vision", async platform => {
  if (platform === "Android") {
    document.documentElement.dataset.mobile = "true";
    document.documentElement.dataset.agy = "true";
  }
  let current = provider("disconnected"), pluginRoutes: PluginRoleRoutingTable = {};
  let routing: RoleRoutingTable = { grader: { model: { providerId: "previous", modelId: "old" },
    thinking: { kind: "custom", json: "{}" }, temperature: 1, maxOutputTokens: 500 } };
  let subject: Subject = { id: "s", name: "Science", sessionCount: 0, createdAt: "", settings: { customModels: [], roleOverrides: {}, schemaId: null } };
  const discover = vi.fn(async () => ({ ok: true, value: current = provider("connected") }));
  vi.stubGlobal("harness", {
    "provider:native-inventory": async () => ({ ok: true, value: [] }),
    "provider:acp-status": async () => ({ ok: true, value: { summary: current, canOpenBrowser: false, error: null } }),
    "provider:acp-discover": discover,
    "deepgram:status": async () => ({ ok: false }),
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
  await act(async () => host.querySelector<HTMLButtonElement>(".provider-list .native-provider-row")!.click());
  expect(discover).not.toHaveBeenCalled();
  await act(async () => getButton("Discover models")!.click());
  expect(discover).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("Assign a model in Settings");
  await act(renderModels);
  const value = id + ":" + modelId;
  expect(trigger("Shared model").disabled).toBe(true);
  expect(option("vision model", value)?.disabled).toBe(true);
  expect(option("vision model", value)?.textContent).toContain("Image input not verified");
  await pick("grader model", value);
  expect(routing.grader).toEqual({ model: { providerId: id, modelId }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null });
  if (platform === "Android") expect(trigger("grader thinking level").textContent).toContain("CLI default");
  else expect(host.querySelector('select[aria-label="grader thinking level"] option:checked')?.textContent).toBe("CLI default");
  await pick("formatter model", value); await pick("Anki model", value);
  expect(routing.formatter?.model).toEqual(routing.grader!.model);
  expect(pluginRoutes["plugin:core-anki:cards"]?.model).toEqual(routing.grader!.model);
  await act(() => trigger("Add model selection for Science").click());
  await pick("Model ID", value); await act(async () => getButton("Add model")!.click());
  expect(subject.settings.customModels).toEqual([{ providerId: id, modelId, thinkingLevel: "off" }]);
  // A multimodal model enables Vision/shared choices.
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
  expect(option("grader model", value)?.textContent).toContain("Sign-in required");
  expect(discover).toHaveBeenCalledTimes(1);
});
