import { describe, expect, it } from "vitest";
import { parsePlanCatalog } from "./chatgpt-plan-catalog.js";
import { enrichPlanCatalog, loadPiCatalog, validatePlanModelOptions } from "./pi-catalog.js";
import type { ThinkingSetting } from "@shared/types.js";

const options = (thinking: ThinkingSetting) => ({ thinking, temperature: null, maxOutputTokens: null });
describe("static Pi chat catalog", () => {
  it("projects only safe fields, including distinct upstream entries with shared IDs", async () => {
    const rows = await loadPiCatalog();
    expect(rows.length).toBeGreaterThan(100);
    const duplicate = rows.find(row => rows.some(other => other.id === row.id && other.provider !== row.provider));
    expect(duplicate).toBeDefined();
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["contextLength", "id", "inputModalities", "name", "provider", "source", "thinkingLevels"]);
  });
  it("enriches exact account matches without inserting Pi-only rows or losing names and order", async () => {
    await loadPiCatalog();
    const raw = parsePlanCatalog({ models: [
      { slug: "account-only", display_name: "Account only", visibility: "list" },
      { slug: "gpt-6.1-terra", display_name: "Account name", visibility: "list" },
      { slug: "GPT-6.1-terra", display_name: "Different case", visibility: "list" },
    ] });
    const enriched = enrichPlanCatalog(raw);
    expect(enriched.map(m => m.id)).toEqual(raw.map(m => m.id));
    expect(enriched[0]).toEqual(raw[0]);
    expect(enriched[2]).toEqual(raw[2]);
    expect(enriched[1]).toMatchObject({ displayName: "Account name", inputModalities: ["text", "image"], metadataSource: "pi", thinkingLevels: ["off", "low", "medium", "high", "xhigh"] });
    expect(enriched[1]?.maxOutputTokens).toBeGreaterThan(0);
    expect(raw[1]?.inputModalities).toEqual([]);
  });
  it("rejects unsupported explicit plan effort and maps supported off without silently substituting", async () => {
    await loadPiCatalog();
    expect(validatePlanModelOptions("gpt-6.1-terra", options({ kind: "preset", level: "off" }))).toEqual({ reasoningEffort: "none" });
    expect(() => validatePlanModelOptions("gpt-6.1-terra", options({ kind: "preset", level: "max" }))).toThrow();
    expect(() => validatePlanModelOptions("gpt-5", options({ kind: "preset", level: "off" }))).toThrow();
    expect(() => validatePlanModelOptions("gpt-4o", options({ kind: "preset", level: "high" }))).toThrow();
    expect(() => validatePlanModelOptions("gpt-4o", options({ kind: "custom", json: '{"reasoning":{"effort":"high"}}' }))).toThrow();
    expect(validatePlanModelOptions("gpt-4o", options({ kind: "preset", level: "off" }))).toEqual({ reasoningEffort: undefined });
    expect(validatePlanModelOptions("account-only", options({ kind: "preset", level: "high" }))).toEqual({ reasoningEffort: "high" });
  });
});
