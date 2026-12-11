import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DiscoveredModel, PiNativeFactory, PiNativeProviderSummary, PiNativeStatus, RoleRoutingTable, Subject } from "@shared/types.js";
import { NativeConnectionControls, NativeInventoryRows, NativePrompt, nativeRoleAllowed } from "./PiNativeSettings.js";
import { ModelSelection } from "./App.js";

const model: DiscoveredModel = { id: "exact/native-slug", displayName: "Native model", ownedBy: null, contextLength: null, inputModalities: ["text"], reportedThinkingLevelMap: null };
const factory: PiNativeFactory = { id: "openrouter", label: "OpenRouter", oauth: true, apiKey: true, oauthAvailable: false, apiKeyAvailable: true, available: true, reason: "", roles: ["formatter"] };
const blocked: PiNativeFactory = { ...factory, id: "blocked", label: "Blocked provider", available: false, apiKeyAvailable: false, reason: "Client identity not approved", roles: [] };
const provider: PiNativeProviderSummary = { id: "local-native", kind: "pi-native", upstreamId: factory.id, connectionState: "connected", label: factory.label, models: [model], modelConfigs: [], createdAt: "", updatedAt: "", lastDiscovery: null };
const control = (selected: PiNativeFactory, state: PiNativeStatus["state"], prompt: PiNativeStatus["prompt"] = null) => renderToStaticMarkup(createElement(NativeConnectionControls, {
  factory: selected, status: { state, prompt, providerId: state === "disconnected" ? null : provider.id }, busy: null, error: "", providers: [provider], language: "en", onAction: vi.fn(),
}));

describe("native provider inventory and connection controls", () => {
  it("lists provider names and concise availability; authentication details remain in the selected provider", () => {
    const html = renderToStaticMarkup(createElement(NativeInventoryRows, { inventory: [factory, blocked], providers: [], language: "en", onSelect: vi.fn() }));
    expect(html).toContain("OpenRouter");
    expect(html).not.toContain("OAuth (Unavailable)");
    expect(html).toContain("Not connected");
    expect(html).toContain("Blocked provider");
    expect(html).not.toContain("Client identity not approved");
    expect(html).toContain("Unavailable");
    expect(html).not.toContain("Sign in</button>");
    expect(control(factory, "disconnected")).toContain("OAuth (Unavailable) / API key (Connection available)");
  });

  it("shows ChatGPT once through the existing adapter and searches by name or provider ID", () => {
    const inventory = [factory, blocked, { ...blocked, id: "openai-codex", label: "OpenAI Codex" }, { ...blocked, id: "amazon-bedrock", label: "Amazon Bedrock" }];
    const render = (query: string) => renderToStaticMarkup(createElement(NativeInventoryRows, { inventory, providers: [], language: "en", onSelect: vi.fn(), onChatGPT: vi.fn(), query }));
    const all = render("");
    expect(all.match(/data-provider-id="chatgpt"/g)).toHaveLength(1);
    expect(all).not.toContain('data-provider-id="openai-codex"');
    expect(all).toContain("Amazon Bedrock");
    expect(render("  BEDROCK ")).toContain("Amazon Bedrock");
    expect(render("  BEDROCK ")).not.toContain("OpenRouter");
    expect(render("codex")).toContain("ChatGPT");
    expect(render("no-such-provider")).toContain("No matching providers.");
  });

  it("only offers an explicit write-only key for the enabled method and never a blocked OAuth button", () => {
    const html = control(factory, "disconnected");
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain("Save API key");
    expect(html).not.toContain("Sign in</button>");
    expect(html).not.toContain("Refresh models");
    expect(html).not.toContain("Native model");
    const noAuth = control(blocked, "disconnected");
    expect(noAuth).toContain("Client identity not approved");
    expect(noAuth).not.toContain("<input");
    expect(noAuth).not.toContain("Sign in</button>");
    expect(noAuth).not.toContain("Save API key");
    const connected = control(factory, "connected");
    expect(connected).toContain("Refresh models");
    expect(connected).toContain("Disconnect");
    expect(connected).toContain("does not revoke access at the provider");
    expect(connected).toContain("Catalog models");
    expect(connected).toContain("Native model");
  });

  it("provides explicit cancel and browser action on safe device prompts, never a URL or clipboard action", () => {
    const html = control(factory, "connecting", { id: "interaction-1", kind: "device", message: "Confirm your device", userCode: "ABCD-EFGH" });
    expect(html).toContain("Cancel</button>");
    expect(html).toContain("Open browser</button>");
    expect(html).toContain("ABCD-EFGH");
    expect(html).not.toContain("https://");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("Save API key");
  });

  it("supports manual completion alongside browser opening and select responses without exposing raw events", () => {
    const render = (prompt: NonNullable<PiNativeStatus["prompt"]>) => renderToStaticMarkup(createElement(NativePrompt, { prompt, busy: false, language: "en", onAction: vi.fn() }));
    const manual = render({ id: "manual", kind: "manual", message: "Finish authorization", canOpenBrowser: true });
    expect(manual).toContain("Open browser");
    expect(manual).toContain('type="password"');
    expect(manual).toContain('disabled="">Continue</button>');
    const select = render({ id: "choose", kind: "select", message: "Choose", options: [{ id: "option", label: "Account choice" }] });
    expect(select).toContain('<option value="option">Account choice</option>');
    expect(select).not.toContain("Open browser");
    expect(select).not.toContain('type="password"');
  });
});

describe("native model routing choices", () => {
  const config = { model: { providerId: provider.id, modelId: model.id }, thinking: { kind: "preset" as const, level: "off" as const }, temperature: null, maxOutputTokens: null };
  const routing: RoleRoutingTable = { formatter: config, vision: config, grader: config };
  const subject: Subject = { id: "chem", name: "Chemistry", createdAt: "", sessionCount: 0, settings: { schemaId: null, roleOverrides: {}, customModels: [{ ...config.model, thinkingLevel: "off" }] } };
  const render = (factories: readonly PiNativeFactory[], p = provider, routes = routing) => renderToStaticMarkup(createElement(ModelSelection, { providers: [p], subjects: [subject], roleRouting: routes, nativeFactories: factories, onRoleRouting: vi.fn(), onSubjects: async () => {} }));

  it("permits only the explicitly audited formatter role, including subject selections", () => {
    expect(nativeRoleAllowed(provider, [factory], "formatter")).toBe(true);
    expect(nativeRoleAllowed(provider, [factory], "vision")).toBe(false);
    const html = render([factory]);
    expect(html.match(/data-value="local-native:exact\/native-slug" aria-selected="true" disabled=""/g)).toHaveLength(2);
    expect(html.match(/data-value="local-native:exact\/native-slug" aria-selected="true">/g)).toHaveLength(1);
    expect(html.match(/role="option"[^>]*>Chemistry \/ OpenRouter \/ exact\/native-slug<\/button>/g)).toHaveLength(1);
    expect(html).toContain("Unavailable — provider or role not enabled");
    expect(html).toMatch(/<option value="max" disabled="">max<\/option>/);
  });

  it("fails closed for absent inventory, disabled factory, disconnected or stale catalog while retaining selected labels", () => {
    for (const html of [render([]), render([{ ...factory, available: false }]), render([factory], { ...provider, connectionState: "reconnect-required" }), render([factory], { ...provider, models: [] })]) {
      expect(html.match(/data-value="local-native:exact\/native-slug" aria-selected="true" disabled=""/g)).toHaveLength(3);
      expect(html).toContain("Unavailable");
    }
    expect(render([], provider, {}).match(/role="option"[^>]+data-value="local-native:exact\/native-slug"/g)).toBeNull();
  });

  it("exposes OpenAI API-key roles only for its exact connected native provider", () => {
    const openai: PiNativeFactory = { ...factory, id: "openai", label: "OpenAI", roles: ["vision", "grader", "formatter"] };
    const exact: DiscoveredModel = { ...model, id: "synthetic-openai-model", inputModalities: ["text", "image"], metadataSource: "pi", thinkingLevels: ["off"], contextLength: 128000, maxOutputTokens: 8192 };
    const connection: PiNativeProviderSummary = { ...provider, id: "native-openai", upstreamId: "openai", label: "OpenAI", models: [exact] };
    expect(control(openai, "disconnected")).toContain("OAuth (Unavailable) / API key (Connection available)");
    expect(control(openai, "disconnected")).not.toContain("Sign in</button>");
    for (const role of ["vision", "grader", "formatter"] as const) {
      expect(nativeRoleAllowed(connection, [openai, factory], role)).toBe(true);
      expect(nativeRoleAllowed(connection, [factory], role)).toBe(false);
    }
    expect(nativeRoleAllowed(provider, [openai, factory], "vision")).toBe(false);
    const selected = { ...config, model: { providerId: connection.id, modelId: exact.id } };
    const html = render([openai, factory], connection, { formatter: selected, vision: selected, grader: selected });
    // All three individual roles and the shared model picker admit the exact connection.
    expect(html.match(/data-value="native-openai:synthetic-openai-model" aria-selected="true">/g)).toHaveLength(4);
    expect(html).not.toContain('data-value="native-openai:synthetic-openai-model" aria-selected="true" disabled=""');
  });
});
