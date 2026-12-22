import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DiscoveredModel, PiNativeFactory, PiNativeProviderSummary, PiNativeStatus, RoleRoutingTable, Subject } from "@shared/types.js";
import { NativeConnectionControls, NativeInventoryRows, NativePrompt, nativeRoleAllowed } from "./PiNativeSettings.js";
import { ModelSelection } from "./App.js";

const model: DiscoveredModel = { id: "exact/native-slug", displayName: "Native model", ownedBy: null, contextLength: null, inputModalities: ["text"], reportedThinkingLevelMap: null };
const factory: PiNativeFactory = { id: "openrouter", label: "OpenRouter", oauth: true, apiKey: true, oauthAvailable: true, apiKeyAvailable: true, oauthLabel: "Sign in with OpenRouter", apiKeyLabel: "OpenRouter API key", available: true, reason: "", roles: ["formatter", "grader"] };
const blocked: PiNativeFactory = { ...factory, id: "blocked", label: "Blocked provider", available: false, oauthAvailable: false, apiKeyAvailable: false, reason: "Client identity not approved", roles: [] };
const provider: PiNativeProviderSummary = { id: "local-native", kind: "pi-native", upstreamId: factory.id, connectionState: "connected", authType: "api_key", label: factory.label, models: [model], modelConfigs: [], createdAt: "", updatedAt: "", lastDiscovery: null };
const control = (selected: PiNativeFactory, state: PiNativeStatus["state"], prompt: PiNativeStatus["prompt"] = null, authType: PiNativeStatus["authType"] = state === "disconnected" ? null : "api_key") => renderToStaticMarkup(createElement(NativeConnectionControls, {
  factory: selected, status: { state, prompt, authType, providerId: state === "disconnected" ? null : provider.id }, busy: null, error: "", providers: [provider], language: "en", onAction: vi.fn(),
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
    expect(control(factory, "disconnected")).toContain("OAuth (Connection available) / API key (Connection available)");
  });

  it("shows OpenAI and Codex directly and searches by provider ID, name or auth label", () => {
    const inventory = [factory, { ...factory, id: "openai", label: "OpenAI", oauthLabel: "Sign in with ChatGPT" }, { ...factory, id: "openai-codex", label: "OpenAI Codex", oauthLabel: "Sign in with Codex" }, { ...blocked, id: "amazon-bedrock", label: "Amazon Bedrock" }];
    const render = (query: string) => renderToStaticMarkup(createElement(NativeInventoryRows, { inventory, providers: [], language: "en", onSelect: vi.fn(), query }));
    const all = render("");
    expect(all).not.toContain('data-provider-id="chatgpt"');
    expect(all).toContain('data-provider-id="openai"');
    expect(all).toContain('data-provider-id="openai-codex"');
    expect(all).toContain("Amazon Bedrock");
    expect(render("  BEDROCK ")).toContain("Amazon Bedrock");
    expect(render("  BEDROCK ")).not.toContain("OpenRouter");
    expect(render("codex")).toContain("OpenAI Codex");
    expect(render("chatgpt")).toContain('data-provider-id="openai"');
    expect(render("no-such-provider")).toContain("No matching providers.");
    const withAcp = renderToStaticMarkup(createElement(NativeInventoryRows, { inventory, providers: [], language: "en", onSelect: vi.fn(), query: "antigravity", includeAntigravity: true }));
    expect(withAcp).toContain('data-provider-id="antigravity-acp"');
    expect(withAcp).toContain("Google Antigravity");
  });

  it("offers both Pi auth labels, reports active auth type and never offers blocked methods or catalog refresh", () => {
    const openai = { ...factory, id: "openai", label: "OpenAI", oauthLabel: "Sign in with ChatGPT", apiKeyLabel: "OpenAI API key" };
    const html = control(openai, "disconnected");
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain("Save API key");
    expect(html).toContain("Sign in with ChatGPT</button>");
    expect(html).toContain("OpenAI API key");
    expect(html).not.toContain("Refresh models");
    expect(html).not.toContain("Native model");
    const noAuth = control(blocked, "disconnected");
    expect(noAuth).toContain("Client identity not approved");
    expect(noAuth).not.toContain("<input");
    expect(noAuth).not.toContain("Sign in with OpenRouter</button>");
    expect(noAuth).not.toContain("Save API key");
    const connected = control(factory, "connected");
    expect(connected).not.toContain("Refresh models");
    expect(connected).toContain("Connected · API key");
    expect(connected).toContain("Disconnect");
    expect(connected).toContain("does not revoke access at the provider");
    expect(connected).toContain("Catalog models");
    expect(connected).toContain('<div class="provider-model-list">');
    expect(connected).toContain("Native model");
    expect(control(factory, "reconnect-required", null, "oauth")).toContain("Reconnect required · OAuth");
    expect(control(factory, "reconnect-required", null, "oauth")).toContain("Reconnect</button>");
  });

  it("provides explicit cancel, copy and browser actions on safe device prompts without a URL", () => {
    const html = control(factory, "connecting", { id: "interaction-1", kind: "device", message: "Confirm your device", userCode: "ABCD-EFGH", canOpenBrowser: true, canCopyCode: true });
    expect(html).toContain("Cancel</button>");
    expect(html).toContain("Open browser</button>");
    expect(html).toContain("Copy code</button>");
    expect(html).toContain("ABCD-EFGH");
    expect(html).not.toContain("https://");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("Save API key");
    const restricted = control(factory, "connecting", { id: "interaction-2", kind: "device", message: "Confirm your device", userCode: "ABCD-EFGH" });
    expect(restricted).not.toContain("Open browser</button>");
    expect(restricted).not.toContain("Copy code</button>");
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
    const text = render({ id: "domain", kind: "text", message: "GitHub Enterprise domain (blank for github.com)", allowEmpty: true });
    expect(text).toContain('type="text"');
    expect(text).toContain("blank for github.com");
    expect(text).not.toContain('disabled="">Continue</button>');
    const secret = render({ id: "secret", kind: "secret", message: "Enter secret" });
    expect(secret).toContain('type="password"');
    expect(secret).toContain('disabled="">Continue</button>');
    const info = render({ id: "info", kind: "info", message: "Completing authorization…" });
    expect(info).toContain("Completing authorization…");
    expect(info).not.toContain("<input");
    expect(info).not.toContain("Continue</button>");
  });
});

describe("native model routing choices", () => {
  const config = { model: { providerId: provider.id, modelId: model.id }, thinking: { kind: "preset" as const, level: "off" as const }, temperature: null, maxOutputTokens: null };
  const routing: RoleRoutingTable = { formatter: config, vision: config, grader: config };
  const subject: Subject = { id: "chem", name: "Chemistry", createdAt: "", sessionCount: 0, settings: { schemaId: null, roleOverrides: {}, customModels: [{ ...config.model, thinkingLevel: "off" }] } };
  const render = (factories: readonly PiNativeFactory[], p = provider, routes = routing) => renderToStaticMarkup(createElement(ModelSelection, { providers: [p], subjects: [subject], roleRouting: routes, nativeFactories: factories, onRoleRouting: vi.fn(), onSubjects: async () => {} }));

  it("permits formatter and grader and blocks text-only Vision, including subject selections", () => {
    expect(nativeRoleAllowed(provider, [factory], "formatter")).toBe(true);
    expect(nativeRoleAllowed(provider, [factory], "vision")).toBe(false);
    expect(nativeRoleAllowed(provider, [factory], "grader")).toBe(true);
    const html = render([factory]);
    expect(html.match(/data-value="local-native:exact\/native-slug" aria-selected="true" disabled=""/g)).toHaveLength(1);
    expect(html.match(/data-value="local-native:exact\/native-slug" aria-selected="true">/g)).toHaveLength(2);
    expect(html.match(/role="option"[^>]*>Chemistry \/ OpenRouter \/ exact\/native-slug<\/button>/g)).toHaveLength(2);
    expect(html).toContain("no image support");
    expect(html).toMatch(/<option value="max" disabled="">max<\/option>/);
  });

  it("fails closed for absent inventory, disabled factory, disconnected or stale catalog while retaining selected labels", () => {
    for (const html of [render([]), render([{ ...factory, available: false }]), render([factory], { ...provider, connectionState: "reconnect-required" }), render([factory], { ...provider, models: [] })]) {
      expect(html.match(/data-value="local-native:exact\/native-slug" aria-selected="true" disabled=""/g)).toHaveLength(3);
      expect(html).toContain("Unavailable");
    }
    expect(render([], provider, {}).match(/role="option"[^>]+data-value="local-native:exact\/native-slug"/g)).toBeNull();
  });

  it("checks each model's image capabilities even when its provider supports Vision", () => {
    const allRoles: PiNativeFactory = { ...factory, roles: ["formatter", "grader", "vision"] };
    const imageModel: DiscoveredModel = { ...model, id: "image-capable", inputModalities: ["text", "image"], thinkingLevels: ["off", "high"] };
    const both = { ...provider, models: [model, imageModel] };
    const textOnly = render([allRoles], both);
    expect(textOnly.match(/data-value="local-native:exact\/native-slug" aria-selected="true" disabled=""/g)).toHaveLength(1);
    expect(textOnly).toContain("Vision and scheme repair need an image-capable model.");
    const image = { ...config, model: { providerId: provider.id, modelId: imageModel.id } };
    const imageSelected = render([allRoles], both, { vision: image, formatter: image, grader: image });
    expect(imageSelected).not.toContain('data-value="local-native:image-capable" aria-selected="true" disabled=""');
    expect(imageSelected).toContain('data-value="local-native:image-capable" aria-selected="true"');
    expect(imageSelected).toMatch(/<option value="high">high<\/option>/);
  });

  it("retains legacy provider assignments as unavailable and offers replacement models", () => {
    const legacy = { ...config, model: { providerId: "legacy-chatgpt-plan-id", modelId: "old-model" } };
    const html = render([factory], provider, { formatter: legacy });
    expect(html).toContain('data-value="legacy-chatgpt-plan-id:old-model" aria-selected="true" disabled=""');
    expect(html).toContain("Unavailable — select a replacement");
    expect(html).toContain('data-value="local-native:exact/native-slug"');
  });
});
