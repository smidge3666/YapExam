import { describe, expect, it } from "vitest";
import { loadPiCatalog } from "./pi-catalog.js";

describe("static Pi chat catalog", () => {
  it("projects only safe fields, including distinct upstream entries with shared IDs", async () => {
    const rows = await loadPiCatalog();
    expect(rows.length).toBeGreaterThan(100);
    const duplicate = rows.find(row => rows.some(other => other.id === row.id && other.provider !== row.provider));
    expect(duplicate).toBeDefined();
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["contextLength", "id", "inputModalities", "name", "provider", "source", "thinkingLevels"]);
  });
});
