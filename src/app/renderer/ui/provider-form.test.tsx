import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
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

  it("keeps mobile-only provider scroll bounds and the footer outside the scroll area", () => {
    const css = readFileSync(new URL("./mobile.css", import.meta.url), "utf8");
    const rule = (selector: string) => css.split(`:root[data-mobile="true"] ${selector} {`)[1]?.split("}")[0] ?? "";
    expect(rule("dialog.modal.provider-modal")).toContain("overflow: hidden");
    expect(rule("dialog.modal.provider-modal")).toContain("var(--mobile-keyboard-inset)");
    expect(rule(".provider-modal > .modal-header")).toContain("flex: none");
    expect(rule(".provider-modal > .panel-body")).toMatch(/min-height: 0;[\s\S]*overflow-y: auto;/);
    expect(rule(".provider-form > .modal-actions")).toMatch(/position: sticky;[\s\S]*bottom: 0;[\s\S]*flex: none;/);
    expect(rule(".provider-modal .provider-model-list")).toMatch(/max-height: min\(32dvh, 260px\);[\s\S]*overflow-y: auto;[\s\S]*overscroll-behavior-y: contain;/);
  });
});
