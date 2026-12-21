// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Subject, PluginRoleRoutingTable } from "@shared/types.js";
import { PluginRoles } from "./PluginRoles.js";

it("filters vision choices and saves global and subject models independently", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const key = "plugin:tools:ask";
  let routing: PluginRoleRoutingTable = {};
  let subject: Subject = { id: "s", name: "Science", createdAt: "", sessionCount: 0,
    settings: { schemaId: null, roleOverrides: {}, customModels: [] } };
  vi.stubGlobal("harness", {
    "settings:getPluginRoleRouting": async () => ({ ok: true, value: routing }),
    "settings:updatePluginRoleRouting": async (data: { routing: PluginRoleRoutingTable }) => {
      routing = data.routing;
      return { ok: true, value: routing };
    },
    "subject:updateSettings": async (data: { settings: Partial<Subject["settings"]> }) => {
      expect(Object.keys(data.settings)).toEqual(["pluginRoleOverrides"]);
      subject = { ...subject, settings: { ...subject.settings, ...data.settings } };
      return { ok: true, value: subject };
    },
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const models = ["text", "vision", "limited"].map(id => ({ id, inputModalities: id === "text" ? ["text"] : ["text", "image"],
    contextLength: null, ownedBy: null, reportedThinkingLevelMap: null }));
  const render = async () => root.render(<PluginRoles subjects={[subject]} onSubjects={render} levels={(_, id) => id === "limited" ? ["off"] : ["off", "high"]}
    plugins={[{ id: "tools", name: "Tools", description: "", capabilities: ["agents"], apiVersion: 1, version: "1", minAppVersion: "1",
      agentRoles: [{ id: "ask", name: "Ask", prompt: "ask.md", requiresVision: true }] }]}
    providers={[{ kind: "api-compatible", id: "p", label: "P", models, hasKey: true, createdAt: "", updatedAt: "",
      modelConfigs: [], lastDiscovery: null, baseUrl: "", manualModelIds: [] }]}
    options={models.map(({ id }) => ({ providerId: "p", modelId: id, value: "p:" + id, label: id }))} />);
  const select = async (name: string, value: string) => act(async () => {
    const field = container.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const pick = async (row: number, value: string) => {
    const picker = container.querySelectorAll(".model-picker")[row]!;
    await act(async () => picker.querySelector("button")!.click());
    await act(async () => picker.querySelector<HTMLButtonElement>('[role="option"][data-value="' + value + '"]')!.click());
  };
  try {
    await act(render);
    expect(container.querySelector('[data-value="p:text"]')).toBeNull();
    expect(container.querySelector("button")?.textContent).toContain("Unassigned");
    await pick(0, "p:vision");
    await select("Tools · Ask thinking level", "high");
    expect(routing[key]?.thinking).toEqual({ kind: "preset", level: "high" });
    await select("Plugin role subject", "s");
    await pick(1, "p:limited");
    expect(subject.settings.pluginRoleOverrides?.[key]).toMatchObject({ model: { modelId: "limited" }, thinking: null });
    const warning = () => container.querySelector('[role="alert"]')?.textContent;
    expect(warning()).toContain("global thinking level (high)");
    await select("Tools · Ask thinking level", "off");
    expect(warning()).toBeUndefined();
    await select("Tools · Ask thinking level", "high");
    expect(warning()).toContain("Choose a supported level");
    expect(subject.settings.pluginRoleOverrides?.[key]).toMatchObject({ thinking: null });
    await select("Science · Tools · Ask thinking level", "off");
    expect(subject.settings.pluginRoleOverrides?.[key]).toMatchObject({ thinking: { level: "off" } });
    expect(warning()).toBeUndefined();
    await pick(1, "");
    expect(subject.settings.pluginRoleOverrides).toEqual({});
    expect(routing[key]?.thinking).toMatchObject({ level: "high" });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
