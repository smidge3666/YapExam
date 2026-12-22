import { SubjectStore } from "./subject-store.js";
import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import { appPaths } from "./paths.js";
import { SettingsStore } from "./settings-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import {
  ANALYSIS_CONFIG,
  ANALYSIS_ENCODING_PROFILES,
  analysisEncodingOverrideFromArgs,
  pageAnalysisConfig,
  resolveAnalysisEncodingProfile,
} from "./analysis/analysis-config.js";
import type { RoleRoutingTable } from "@shared/types.js";

describe("optional ACP connection", () => {
  it("recognizes legacy model assignments but never restores an explicitly removed provider", async () => {
    const paths = appPaths(await trackTempDir("acp-settings-")), store = new SettingsStore(paths);
    const subjects = new SubjectStore(paths);
    const model = { providerId:"antigravity-acp", modelId:"previously-selected" };
    const subject = await subjects.create("Fixture", { customModels: [{...model, thinkingLevel:"off"}], roleOverrides:{}, schemaId:null });
    await store.load();
    store.restoreLegacyAntigravity([subject]);
    expect(store.antigravityAdded).toBe(true);
    await store.setAntigravityAdded(false);
    await store.load();
    store.restoreLegacyAntigravity([subject]);
    expect(store.antigravityAdded).toBe(false);
    const role = {model,thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:null};
    await writeFile(paths.settingsFile, JSON.stringify({version:1,roleRouting:{grader:role}}));
    await store.load();
    store.restoreLegacyAntigravity([]);
    expect(store.antigravityAdded).toBe(true);
  });
});

describe("analysis preferences", () => {
  it("defaults legacy settings to 60s timeout, 4 parallel Vision pages, and WebP without replacing role routing", async () => {
    const paths = appPaths(await trackTempDir("yapexam-timeout-"));
    const routing: RoleRoutingTable = { vision: { model: { providerId: "p", modelId: "m" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null } };
    await writeFile(paths.settingsFile, JSON.stringify({ version: 1, roleRouting: routing }));
    const store = new SettingsStore(paths);
    await store.load();
    expect(store.pageTimeoutSeconds).toBe(60);
    expect(store.visionConcurrency).toBe(4);
    expect(store.analysisImageFormat).toBe("webp");
    expect(store.analysisPreferences).toEqual({
      pageTimeoutSeconds: 60,
      visionPagesPerCall: 1,
      visionConcurrency: 4,
      analysisImageFormat: "webp",
    });
    expect(store.roleRouting).toEqual(routing);

    await Promise.all([
      store.updatePageTimeout(180),
      store.updateAnalysisPreferences({ visionConcurrency: 8, visionPagesPerCall: 2, analysisImageFormat: "png" }),
      store.update(routing),
    ]);
    const reopened = new SettingsStore(paths);
    await reopened.load();
    expect(reopened.pageTimeoutSeconds).toBe(180);
    expect(reopened.visionPagesPerCall).toBe(2);
    expect(reopened.visionConcurrency).toBe(8);
    expect(reopened.analysisImageFormat).toBe("png");
    expect(reopened.roleRouting).toEqual(routing);

    // Updating one preference preserves the others.
    await reopened.updatePageTimeout(60);
    expect(reopened.visionPagesPerCall).toBe(2);
    expect(reopened.visionConcurrency).toBe(8);
    expect(reopened.analysisImageFormat).toBe("png");
    expect(reopened.roleRouting).toEqual(routing);
  });

  it("rejects invalid settings and tolerates invalid legacy values", async () => {
    const paths = appPaths(await trackTempDir("yapexam-timeout-"));
    await writeFile(paths.settingsFile, JSON.stringify({
      version: 1,
      roleRouting: {},
      pageTimeoutSeconds: -1,
      visionPagesPerCall: 3,
      visionConcurrency: 99,
      analysisImageFormat: "jpeg",
    }));
    const store = new SettingsStore(paths);
    await store.load();
    expect(store.pageTimeoutSeconds).toBe(60);
    expect(store.visionConcurrency).toBe(4);
    expect(store.analysisImageFormat).toBe("webp");

    for (const value of [undefined, null, "120", 0, 4, 601, 5.5, NaN, Infinity]) {
      await expect(store.updatePageTimeout(value)).rejects.toBeDefined();
    }
    for (const value of [undefined, null, "4", 0, -1, 9, 2.5, NaN, Infinity]) {
      await expect(store.updateAnalysisPreferences({ visionConcurrency: value as never })).rejects.toBeDefined();
    }
    for (const value of [undefined, null, "", "jpeg", "PNG", 123]) {
      await expect(store.updateAnalysisPreferences({ analysisImageFormat: value as never })).rejects.toBeDefined();
    }
    for (const visionPagesPerCall of [0, 3, "2"]) await expect(store.updateAnalysisPreferences({ visionPagesPerCall })).rejects.toBeDefined();
    for (const badPatch of [undefined, null, [], "webp", 42, {}, { unknownKey: true }, { visionConcurrency: 4, extra: 1 }]) {
      await expect(store.updateAnalysisPreferences(badPatch as never)).rejects.toBeDefined();
    }
    expect(store.analysisPreferences).toEqual({
      pageTimeoutSeconds: 60,
      visionPagesPerCall: 1,
      visionConcurrency: 4,
      analysisImageFormat: "webp",
    });
  });

  it("uses the chosen deadline in milliseconds and resolves WebP/PNG encoding profiles", () => {
    expect(pageAnalysisConfig(undefined)).toEqual(ANALYSIS_CONFIG);
    expect(pageAnalysisConfig(180)).toEqual({ ...ANALYSIS_CONFIG, timeoutMs: 180_000 });
    expect(pageAnalysisConfig(15)).toEqual({ ...ANALYSIS_CONFIG, timeoutMs: 15_000, slowEndpointWarnMs: 10_000 });

    expect(resolveAnalysisEncodingProfile("webp")).toEqual(ANALYSIS_ENCODING_PROFILES.webp);
    expect(resolveAnalysisEncodingProfile("webp-trial")).toEqual(ANALYSIS_ENCODING_PROFILES.webp);
    expect(resolveAnalysisEncodingProfile("png")).toEqual(ANALYSIS_ENCODING_PROFILES.png);
    expect(resolveAnalysisEncodingProfile("png-default")).toEqual(ANALYSIS_ENCODING_PROFILES.png);
    expect(resolveAnalysisEncodingProfile(undefined)).toEqual(ANALYSIS_ENCODING_PROFILES.webp);

    expect(analysisEncodingOverrideFromArgs(["--analysis-encoding-profile=png"])).toBeNull();
    expect(analysisEncodingOverrideFromArgs(["--user-data-dir=/tmp/yapexam-isolated-dir", "--analysis-encoding-profile=png-default"])).toBe("png");
    expect(analysisEncodingOverrideFromArgs(["--user-data-dir=/tmp/yapexam-isolated-dir", "--analysis-encoding-profile=webp-trial"])).toBe("webp");
    expect(analysisEncodingOverrideFromArgs(["--user-data-dir=/tmp/yapexam-isolated-dir"])).toBeNull();
  });
});

it("keeps qualified plugin assignments separate across settings saves and omits cleared subject overrides", async () => {
  const paths = appPaths(await trackTempDir("plugin-routing-"));
  const store = new SettingsStore(paths), subjects = new SubjectStore(paths);
  const key = "plugin:tools:grader";
  const route = { model: { providerId: "p", modelId: "m" }, thinking: { kind: "preset", level: "high" }, temperature: null, maxOutputTokens: null } as const;
  await writeFile(paths.settingsFile, JSON.stringify({ version: 1, roleRouting: { [key]: route }, pluginRoleRouting: { grader: route } }));
  await store.load();
  expect(store.pluginRoleRouting).toEqual({});
  expect(store.roleRouting).toEqual({});
  await expect(store.updatePluginRoleRouting({ checker: route })).rejects.toBeDefined();
  await Promise.all([store.updatePluginRoleRouting({ [key]: route }), store.update({ grader: route }), store.updatePageTimeout(90)]);
  const reopened = new SettingsStore(paths);
  await reopened.load();
  expect(reopened.roleRouting).toEqual({ grader: route });
  expect(reopened.pluginRoleRouting).toEqual({ [key]: route });
  const base = { schemaId: null, customModels: [], roleOverrides: {} };
  const { id } = await subjects.create("Biology", { ...base, pluginRoleOverrides: { grader: route, [key]: route } });
  expect((await subjects.get(id))?.settings.pluginRoleOverrides).toEqual({ [key]: route });
  await subjects.update(id, { settings: { ...base, pluginRoleOverrides: { [key]: { model: null } } } });
  expect((await subjects.get(id))?.settings).toEqual(base);
});
