import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import { appPaths } from "./paths.js";
import { SettingsStore } from "./settings-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { ANALYSIS_CONFIG, pageAnalysisConfig } from "./analysis/analysis-config.js";
import type { RoleRoutingTable } from "@shared/types.js";

describe("page analysis timeout preference", () => {
  it("defaults legacy settings to 60 seconds without replacing role routing", async () => {
    const paths = appPaths(await trackTempDir("yapexam-timeout-"));
    const routing: RoleRoutingTable = { vision: { model: { providerId: "p", modelId: "m" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null } };
    await writeFile(paths.settingsFile, JSON.stringify({ version: 1, roleRouting: routing }));
    const store = new SettingsStore(paths);
    await store.load();
    expect(store.pageTimeoutSeconds).toBe(60);
    expect(store.roleRouting).toEqual(routing);
    await Promise.all([store.updatePageTimeout(180), store.update(routing)]);
    const reopened = new SettingsStore(paths);
    await reopened.load();
    expect(reopened.pageTimeoutSeconds).toBe(180);
    expect(reopened.roleRouting).toEqual(routing);
    await reopened.updatePageTimeout(60);
    expect(reopened.roleRouting).toEqual(routing);
  });
  it("rejects invalid settings and tolerates invalid legacy values", async () => {
    const paths = appPaths(await trackTempDir("yapexam-timeout-"));
    await writeFile(paths.settingsFile, JSON.stringify({ version: 1, roleRouting: {}, pageTimeoutSeconds: -1 }));
    const store = new SettingsStore(paths);
    await store.load();
    expect(store.pageTimeoutSeconds).toBe(60);
    for (const value of [undefined, null, "120", 0, 4, 601, 5.5, NaN, Infinity]) {
      await expect(store.updatePageTimeout(value)).rejects.toBeDefined();
    }
    expect(store.pageTimeoutSeconds).toBe(60);
  });
  it("uses the chosen deadline in milliseconds, keeping all unrelated limits", () => {
    expect(pageAnalysisConfig(undefined)).toEqual(ANALYSIS_CONFIG);
    expect(pageAnalysisConfig(180)).toEqual({ ...ANALYSIS_CONFIG, timeoutMs: 180_000 });
    expect(pageAnalysisConfig(15)).toEqual({ ...ANALYSIS_CONFIG, timeoutMs: 15_000, slowEndpointWarnMs: 10_000 });
  });
});
