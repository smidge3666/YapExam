import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatGPTPlanProviderSummary, ChatGPTPlanStatus, ApiCompatibleProviderSummary, DiscoveredModel, RoleRoutingTable, Subject } from "@shared/types.js";
import { ChatGPTPlanControls } from "./ChatGPTPlanSettings.js";
import { ModelSelection } from "./App.js";

const model: DiscoveredModel = { id: "exact-slug", displayName: "Friendly name", ownedBy: null, contextLength: null, inputModalities: [], reportedThinkingLevelMap: null };
const provider: ChatGPTPlanProviderSummary = { id: "plan-old", kind: "chatgpt-plan", connectionState: "connected", label: "ChatGPT", models: [model], modelConfigs: [], createdAt: "", updatedAt: "", lastDiscovery: null };
const legacy: ApiCompatibleProviderSummary = { id: "api", kind: "api-compatible", label: "API", baseUrl: "https://example.test/v1", hasKey: true, manualModelIds: ["manual"], models: [], modelConfigs: [], createdAt: "", updatedAt: "", lastDiscovery: null };
const renderControls = (state: ChatGPTPlanStatus["state"], busy: "connect" | "cancel" | null = null, language: "en" | "ms" = "en") =>
  renderToStaticMarkup(createElement(ChatGPTPlanControls, { language, status: { providerId: state === "disconnected" ? null : provider.id, state }, busy, providers: [provider], error: "", onAction: vi.fn() }));

describe("ChatGPT plan settings", () => {
  it("shows concise disclosure and explicit sign in, no enable switch or API fields", () => {
    const html = renderControls("disconnected");
    expect(html).toContain("Not connected");
    expect(html).toContain("Sign in with ChatGPT");
    expect(html).toContain("answer text, page images and rubrics");
    expect(html).toContain("plan allowance");
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain("Vision and scheme repair may fail");
    expect(html).not.toContain("Diagram-backed grading is blocked");
    expect(html).not.toContain("API key");
    expect(html).not.toContain("Refresh models");
    expect(html).not.toContain("Friendly name");
    expect(html).not.toContain("<input");
  });

  it("makes cancellation available during login, including after reopening Settings", () => {
    for (const html of [renderControls("disconnected", "connect"), renderControls("connecting")]) {
      expect(html).toContain('class="secondary-button">Cancel</button>');
      expect(html).not.toContain("Sign in with ChatGPT");
      expect(html).not.toContain('role="switch"');
    }
    expect(renderControls("connecting", "cancel")).toContain('disabled="">Cancel</button>');
  });

  it("lists only safe model data and explicit actions when connected", () => {
    const html = renderControls("connected");
    for (const value of ["Reconnect", "Refresh models", "Friendly name", "exact-slug", "saved exam work", "Disconnect"]) expect(html).toContain(value);
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain("Sign in with ChatGPT");
    expect(html).not.toContain("Manage usage");
    expect(html).not.toContain("<input");
    expect(renderControls("reconnect-required")).not.toContain("Friendly name");
    const malay = renderControls("disconnected", null, "ms");
    expect(malay).toContain("Log masuk dengan ChatGPT");
    expect(malay).not.toContain('role="switch"');
    expect(renderControls("reconnect-required", null, "ms")).toContain("Perlu sambung semula");
  });

  const routing = (modelId = "exact-slug"): RoleRoutingTable => {
    const config = { model: { providerId: provider.id, modelId }, thinking: { kind: "preset" as const, level: "off" as const }, temperature: null, maxOutputTokens: null };
    return { formatter: config, vision: config, grader: config };
  };
  const render = (providers: (ChatGPTPlanProviderSummary | ApiCompatibleProviderSummary)[], roleRouting: RoleRoutingTable = routing(), subjects: Subject[] = []) =>
    renderToStaticMarkup(createElement(ModelSelection, { subjects, providers, roleRouting, onRoleRouting: vi.fn(), onSubjects: async () => {} }));

  it("explains the provider prerequisite and exposes a model assignment affordance", () => {
    const subject: Subject = { id: "physics", name: "Physics", createdAt: "", sessionCount: 0, settings: { schemaId: null, roleOverrides: {}, customModels: [] } };
    const blocked = renderToStaticMarkup(createElement(ModelSelection, { subjects: [subject], providers: [], roleRouting: {}, onRoleRouting: vi.fn(), onSubjects: async () => {}, onConfigureProviders: vi.fn() }));
    expect(blocked).toContain("Add a provider before assigning models.");
    expect(blocked).toContain("Configure providers</button>");
    expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Add model selection for Physics"/);
    const ready = render([provider], {}, [subject]);
    expect(ready).toContain("Choose model…");
    expect(ready).toContain("＋ Add model");
    expect(ready).not.toContain("Add a provider before assigning models.");
  });

  it("offers connected plan models for all three roles, with role-specific capability warnings", () => {
    const connected = render([provider, legacy]);
    expect(connected.match(/role="option"[^>]+data-value="plan-old:exact-slug"/g)).toHaveLength(3);
    expect(connected).toContain('data-value="plan-old:exact-slug" aria-selected="true">ChatGPT / Friendly name</button>');
    expect(connected).toContain('data-value="plan-old:exact-slug" aria-selected="true">ChatGPT / Friendly name (image support unknown)</button>');
    expect(connected).toContain('data-value="plan-old:exact-slug" aria-selected="true">ChatGPT / Friendly name (text-only grading)</button>');
    expect(connected).toContain("Vision and scheme repair may fail");
    expect(connected).toContain("Diagram-backed grading is blocked");
    expect(connected.match(/role="option"[^>]+data-value="api:manual"/g)).toHaveLength(3);
    const empty = render([provider, legacy], {});
    expect(empty.match(/data-value="" aria-selected="true">Unassigned/g)).toHaveLength(3);
    expect(empty).not.toMatch(/data-value="plan-old:exact-slug" aria-selected="true"/);
  });

  it("keeps stale or disconnected saved model references visibly unavailable for all roles", () => {
    for (const [html, reason] of [
      [render([legacy]), "Unavailable — select a replacement"],
      [render([{ ...provider, connectionState: "reconnect-required" }, legacy]), "Unavailable — reconnect ChatGPT"],
      [render([provider, legacy], routing("removed-slug")), "Unavailable — model no longer in catalog"],
      [render([{ ...provider, models: [] }, legacy]), "Unavailable — model no longer in catalog"],
    ] as const) {
      expect(html.match(/role="option"[^>]+data-value="plan-old:[^"]+" aria-selected="true" disabled="">[^<]+Unavailable/g)).toHaveLength(3);
      expect(html).toContain(reason);
      expect(html).not.toContain("Vision and scheme repair may fail");
    }
  });

  it("distinguishes unknown image support from explicit text-only capability", () => {
    const textOnly = render([{ ...provider, models: [{ ...model, inputModalities: ["text"] }] }]);
    expect(textOnly).toContain("no image support");
    expect(textOnly).toContain("This model reports no image support");
    expect(textOnly).not.toContain("image support unknown");
    expect(textOnly).toContain("Diagram-backed grading is blocked");
  });

  it("uses enriched image and thinking metadata without granting diagram grading", () => {
    const exact: DiscoveredModel = { ...model, inputModalities: ["text", "image"], thinkingLevels: ["low", "high"], metadataSource: "pi" };
    const html = render([{ ...provider, models: [exact] }, legacy]);
    expect(html).not.toContain("image support unknown");
    expect(html).toContain("Diagram-backed grading is blocked");
    expect(html).toContain("Unsupported thinking level");
    expect(html).toMatch(/<option value="max" disabled="">max<\/option>/);
    expect(html).toMatch(/<option value="high">high<\/option>/);
    expect(html).toContain("api:manual");
  });

  it("shows the shared picker above closed individual settings, with only eligible image models", () => {
    const exact: DiscoveredModel = { ...model, inputModalities: ["text", "image"], thinkingLevels: ["off", "low"], metadataSource: "pi" };
    const providers = [{ ...provider, models: [exact, { ...model, id: "text-only", inputModalities: ["text"] }] }, legacy];
    const empty = render(providers, {});
    const shared = empty.split('<details class="individual-models">')[0]!;
    expect(shared).toContain('aria-label="Shared model"');
    expect(shared).toContain("Choose model…");
    expect(shared).toContain('role="option" tabindex="-1" data-value="plan-old:exact-slug"');
    expect(shared).not.toContain('data-value="plan-old:text-only"');
    expect(shared).not.toContain('data-value="api:manual"');
    expect(empty).toContain('<details class="individual-models"><summary>Individual models</summary>');
    expect(render(providers, { vision: routing().vision })).toContain("Mixed assignments");
    expect(render(providers, routing()).split('<details class="individual-models">')[0]).toContain("ChatGPT / Friendly name");
    const subject: Subject = { id: "fixture", name: "Fixture", createdAt: "", sessionCount: 0, settings: { schemaId: null, customModels: [], roleOverrides: { grader: { ...routing().grader!, model: { providerId: legacy.id, modelId: "manual" } } } } };
    expect(render(providers, routing(), [subject])).toContain("Fixture · Grading: API / manual");
  });

  it("includes available subject-curated plan selections with role warnings", () => {
    const subject: Subject = { id: "physics", name: "Physics", createdAt: "", sessionCount: 0, settings: { schemaId: null, roleOverrides: {}, customModels: [{ providerId: provider.id, modelId: model.id, thinkingLevel: "off" }] } };
    const html = render([provider, legacy], {}, [subject]);
    expect(html).toContain("Physics / ChatGPT / exact-slug (image support unknown)");
    expect(html).toContain("Physics / ChatGPT / exact-slug (text-only grading)");
    const disconnected = render([legacy], {}, [subject]);
    expect(disconnected).not.toContain('value="plan-old:exact-slug"');
    expect(disconnected).toContain("plan-old / exact-slug (Unavailable");
  });
});
