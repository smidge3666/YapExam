import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ApiCompatibleProviderSummary, DiscoveredModel } from "@shared/types.js";
import { ProviderForm } from "./App.js";

const models: DiscoveredModel[] = Array.from({ length: 80 }, (_, index) => ({
  id: `discovered/${index}`,
  ownedBy: null,
  contextLength: null,
  inputModalities: ["text"],
  reportedThinkingLevelMap: null,
}));
const provider: ApiCompatibleProviderSummary = {
  kind: "api-compatible", id: "custom", label: "Custom", baseUrl: "https://example.invalid/v1",
  hasKey: true, models, manualModelIds: ["discovered/0", "manual/1", "manual/2"],
  modelConfigs: [], createdAt: "", updatedAt: "", lastDiscovery: null,
};
const render = (editing?: ApiCompatibleProviderSummary) => renderToStaticMarkup(
  <ProviderForm provider={editing} models={editing?.models ?? []} onModels={vi.fn()}
    onClose={vi.fn()} onDeleted={vi.fn(async () => {})} onSaved={vi.fn(async () => {})} />,
);

// scripts/custom-provider-layout-offline.mjs measures actual scroll and keyboard bounds.
describe("custom provider dialog layout", () => {
  it("keeps the action footer outside the scrolling body even with a long catalogue", () => {
    const html = render(provider);
    const [body = "", actions = ""] = html.split('<div class="modal-actions">');
    expect(body).toContain('<div class="modal-header">');
    expect(body.match(/class="provider-model-list"/g)).toHaveLength(2);
    expect(body.match(/class="model-row"/g)).toHaveLength(models.length);
    expect(body.match(/unverified manual ID/g)).toHaveLength(2);
    expect(body).toContain("manual/2");
    expect(body).toContain("discovered/79");
    expect(actions).toContain("Cancel</button>");
    expect(actions).toContain("Save provider</button>");
    expect(actions).toContain("Delete provider</button>");
    expect(actions).toMatch(/<\/button><\/div><\/dialog>$/);
    expect(actions).not.toContain("disabled");
  });

  it("retains the disabled Save action for a new empty provider without a catalogue", () => {
    const html = render();
    expect(html).not.toContain('class="provider-model-list"');
    expect(html).toContain('<div class="modal-actions">');
    expect(html).toContain('disabled="">Save provider</button>');
    expect(html).not.toContain("Delete provider");
  });

});
