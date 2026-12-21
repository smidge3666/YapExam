// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Subject, PluginRoleRoutingTable } from "@shared/types.js";
import { manifest as anki } from "../../../plugins/core/anki/manifest.js";
import { usePluginRoles } from "./PluginRoles.js";

function PluginRoles({ subject, ...props }: Parameters<typeof usePluginRoles>[0] & { subject: Subject }) {
  const { rows } = usePluginRoles(props);
  const plugins = [anki, { id: "tools", name: "Tools", description: "", capabilities: ["agents"], apiVersion: 1, version: "1", minAppVersion: "1",
    agentRoles: [{ id: "ask", name: "Ask", prompt: "ask.md", requiresVision: true }] }] as const;
  return <>{rows(plugins)}{rows(plugins, subject)}</>;
}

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
  const render = async () => root.render(<PluginRoles subject={subject} onSaved={render} levels={(_, id) => id === "limited" ? ["off"] : ["off", "high"]}
    providers={[{ kind: "api-compatible", id: "p", label: "P", models, hasKey: true, createdAt: "", updatedAt: "",
      modelConfigs: [], lastDiscovery: null, baseUrl: "", manualModelIds: [] }]}
    options={models.map(({ id }) => ({ providerId: "p", modelId: id, value: "p:" + id, label: id }))} />);
  const select = async (name: string, value: string) => act(async () => {
    const field = container.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const pick = async (name: string, value: string) => {
    const picker = container.querySelector('button[aria-label="' + name + ' model"]')!.parentElement!;
    await act(async () => picker.querySelector("button")!.click());
    await act(async () => picker.querySelector<HTMLButtonElement>('[role="option"][data-value="' + value + '"]')!.click());
  };
  try {
    await act(render);
    for (const name of ["Tools · Ask", "Science · Tools · Ask"]) {
      const picker = container.querySelector('button[aria-label="' + name + ' model"]')!.parentElement!;
      expect(picker.querySelector('[data-value="p:text"]')).toBeNull();
    }
    expect(container.querySelector("button")?.textContent).toContain("Unassigned");
    expect(container.querySelectorAll('button[aria-label="Anki model"]')).toHaveLength(1);
    await pick("Anki", "p:text");
    await pick("Tools · Ask", "p:vision");
    expect(routing["plugin:core-anki:cards"]?.model?.modelId).toBe("text");
    await select("Tools · Ask thinking level", "high");
    expect(routing[key]?.thinking).toEqual({ kind: "preset", level: "high" });
    expect(container.querySelector(".routing-role")?.textContent).toBe("Anki");
    await pick("Science · Anki", "p:limited");
    const ankiKey = "plugin:core-anki:cards";
    expect(subject.settings.pluginRoleOverrides?.[ankiKey]?.model?.modelId).toBe("limited");
    await pick("Science · Tools · Ask", "p:limited");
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
    await pick("Science · Tools · Ask", "");
    expect(subject.settings.pluginRoleOverrides?.[ankiKey]?.model?.modelId).toBe("limited");
    await pick("Science · Anki", "");
    expect(subject.settings.pluginRoleOverrides).toEqual({});
    expect(routing[ankiKey]?.model?.modelId).toBe("text");
    expect(routing[key]?.thinking).toMatchObject({ level: "high" });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
