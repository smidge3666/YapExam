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
  it("shows disclosure and explicit connect; no API fields or automatic selection", () => {
    const html = renderControls("disconnected");
    expect(html).toContain("Continue with ChatGPT");
    expect(html).toContain("Normalize sends answer text");
    expect(html).toContain("required diagrams");
    expect(html).toContain("Formatter, Vision or Grader");
    expect(html).toContain("Image support is unknown");
    expect(html).toContain("Diagram-backed grading is blocked");
    expect(html).toContain("temperature and maximum output tokens");
    expect(html).not.toContain("Formatter only");
    expect(html).not.toContain("API key");
    expect(html).not.toContain("Refresh models");
    expect(html).not.toContain("Friendly name");
    expect(html).not.toContain("<input");
  });

  it("makes cancellation available during login, including after reopening Settings", () => {
    for (const html of [renderControls("disconnected", "connect"), renderControls("connecting")]) {
      expect(html).toContain('class="secondary-button">Cancel</button>');
      expect(html).not.toContain("Continue with ChatGPT");
    }
    expect(renderControls("connecting", "cancel")).toContain('disabled="">Cancel</button>');
  });

  it("lists only safe model data and explicit actions when connected", () => {
    const html = renderControls("connected");
    for (const text of ["Reconnect", "Disconnect", "Refresh models", "Manage usage", "Friendly name", "exact-slug", "saved exam work"]) expect(html).toContain(text);
    expect(html).not.toContain("<input");
    expect(renderControls("reconnect-required")).not.toContain("Friendly name");
    const malay = renderControls("disconnected", null, "ms");
    expect(malay).toContain("Teruskan dengan ChatGPT");
    expect(malay).toContain("Pengemas, Visi atau Pemarkah");
    expect(malay).toContain("Sokongan imej belum diketahui");
    expect(malay).toContain("Pemarkahan yang memerlukan rajah disekat");
    expect(renderControls("reconnect-required", null, "ms")).toContain("Perlu sambung semula");
  });

  const routing = (modelId = "exact-slug"): RoleRoutingTable => {
    const config = { model: { providerId: provider.id, modelId }, thinking: { kind: "preset" as const, level: "off" as const }, temperature: null, maxOutputTokens: null };
    return { formatter: config, vision: config, grader: config };
  };
  const render = (providers: (ChatGPTPlanProviderSummary | ApiCompatibleProviderSummary)[], roleRouting: RoleRoutingTable = routing(), subjects: Subject[] = []) =>
    renderToStaticMarkup(createElement(ModelSelection, { subjects, providers, roleRouting, onRoleRouting: vi.fn(), onSubjects: async () => {} }));

  it("offers connected plan models for all three roles, with role-specific capability warnings", () => {
    const connected = render([provider, legacy]);
    expect(connected.match(/value="plan-old:exact-slug"/g)).toHaveLength(3);
    expect(connected).toContain('value="plan-old:exact-slug" selected="">ChatGPT / Friendly name</option>');
    expect(connected).toContain('value="plan-old:exact-slug" selected="">ChatGPT / Friendly name (image support unknown)</option>');
    expect(connected).toContain('value="plan-old:exact-slug" selected="">ChatGPT / Friendly name (text-only grading)</option>');
    expect(connected).toContain("Vision and scheme repair may fail");
    expect(connected).toContain("Diagram-backed grading is blocked");
    expect(connected.match(/value="api:manual"/g)).toHaveLength(3);
    const empty = render([provider, legacy], {});
    expect(empty.match(/value="" selected="">Unassigned/g)).toHaveLength(3);
    expect(empty).not.toMatch(/value="plan-old:exact-slug" selected/);
  });

  it("keeps stale or disconnected saved model references visibly unavailable for all roles", () => {
    for (const [html, reason] of [
      [render([legacy]), "Unavailable — select a replacement"],
      [render([{ ...provider, connectionState: "reconnect-required" }, legacy]), "Unavailable — reconnect ChatGPT"],
      [render([provider, legacy], routing("removed-slug")), "Unavailable — model no longer in catalog"],
      [render([{ ...provider, models: [] }, legacy]), "Unavailable — model no longer in catalog"],
    ] as const) {
      expect(html.match(/<option value="plan-old:[^"]+" disabled="" selected="">[^<]+Unavailable/g)).toHaveLength(3);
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

  it("includes available subject-curated plan selections with role warnings", () => {
    const subject: Subject = { id: "physics", name: "Physics", createdAt: "", sessionCount: 0, settings: { medium: "BM", schemaId: null, roleOverrides: {}, customModels: [{ providerId: provider.id, modelId: model.id, thinkingLevel: "off" }] } };
    const html = render([provider, legacy], {}, [subject]);
    expect(html).toContain("Physics / ChatGPT / exact-slug (image support unknown)");
    expect(html).toContain("Physics / ChatGPT / exact-slug (text-only grading)");
    const disconnected = render([legacy], {}, [subject]);
    expect(disconnected).not.toContain('value="plan-old:exact-slug"');
    expect(disconnected).toContain("plan-old / exact-slug (Unavailable");
  });
});
