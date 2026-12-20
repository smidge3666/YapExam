import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { describe, expect, it, vi } from "vitest";
import { loadPiCatalog } from "./pi-catalog.js";
import { join } from "node:path";
import type { RoleRoutingTable } from "@shared/types.js";
import { E } from "@shared/errors.js";
import { appPaths } from "./paths.js";
import { createFormatterCaller, createRoleChatCaller, type DispatchNative, type RoleChatDeps } from "./voice/formatter-caller.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { NativeTransportFault } from "./pi-native-transport.js";

describe("static Pi chat catalog", () => {
  it("projects only safe fields, including distinct upstream entries with shared IDs", async () => {
    const rows = await loadPiCatalog();
    const catalog = getBuiltinProviders().flatMap(provider => getBuiltinModels(provider));
    const identity = ({ provider, id }: { provider: string; id: string }) => JSON.stringify([provider, id]);
    expect(rows.map(identity).sort()).toEqual(catalog.map(identity).sort());
    const duplicate = rows.find(row => rows.some(other => other.id === row.id && other.provider !== row.provider));
    expect(duplicate).toBeDefined();
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["contextLength", "id", "inputModalities", "name", "provider", "source", "thinkingLevels"]);
  });
});

const id = "native-connection";
const model = { id: "listed-model", contextLength: 128_000, maxOutputTokens: 4096, inputModalities: ["text", "image"], metadataSource: "pi" as const, thinkingLevels: ["off", "low"] as const };
const settings = { model: { providerId: id, modelId: model.id }, thinking: { kind: "preset" as const, level: "low" as const }, temperature: null, maxOutputTokens: 32 };
const usage = { inputTokens: 10, outputTokens: 2, reasoningTokens: null, cost: null };
async function fixture() {
  const routing: RoleRoutingTable = { formatter: settings, grader: settings, vision: settings };
  const credential = vi.fn(async () => { throw new Error("legacy credentials must not be accessed"); });
  const fetch = vi.fn<typeof globalThis.fetch>();
  const provider = { kind: "pi-native" as const, id, upstreamId: "openai", connectionState: "connected" as const, models: [model] };
  const dispatchNative = vi.fn<DispatchNative>(async (_id, _input, before) => { await before?.(); return { text: "normalized", usage }; });
  const deps: RoleChatDeps = { paths: appPaths(await trackTempDir("native-role-")), resourcesDir: join(process.cwd(), "resources"),
    global: () => routing, subject: async () => ({ roleOverrides: {} }), provider: selected => selected === id ? provider : undefined, credential, fetch, dispatchNative };
  return { deps, provider, dispatchNative, credential, fetch, routing };
}

describe("Pi native role dispatch", () => {
  it("normalizes voice through the configured native provider and persists admission before dispatch", async () => {
    const f = await fixture(), receipt = vi.fn(async () => {}), report = vi.fn();
    f.dispatchNative.mockImplementation(async (selected, input, before) => {
      expect(selected).toBe(id);
      expect(input).toMatchObject({ model: model.id, content: JSON.stringify({ text: "synthetic answer", targetLanguage: "en" }), thinking: "low", maxOutputTokens: 32 });
      expect(receipt).not.toHaveBeenCalled();
      await before?.();
      expect(receipt).toHaveBeenCalledOnce();
      expect(report).toHaveBeenCalledWith("start", expect.objectContaining({ providerId: id, model: model.id }));
      return { text: "normalized", usage };
    });
    expect(await createFormatterCaller(f.deps)("subject", "synthetic answer", "en", new AbortController().signal, report, receipt)).toBe("normalized");
    expect(report).toHaveBeenCalledWith("response", expect.objectContaining({ usage }));
    expect(f.dispatchNative).toHaveBeenCalledOnce();
    expect(f.credential).not.toHaveBeenCalled(); expect(f.fetch).not.toHaveBeenCalled();
    for (const [kind, code] of [["permission", E.ANSWER_ROUTE], ["entitlement", E.ANSWER_ROUTE], ["allowance", E.ANSWER_FORMAT], ["rate_limited", E.ANSWER_FORMAT]] as const) {
      const fault = new NativeTransportFault(kind);
      f.dispatchNative.mockRejectedValueOnce(fault);
      await expect(createFormatterCaller(f.deps)("subject", "synthetic answer", "en", new AbortController().signal, report)).rejects.toMatchObject({ code, message: fault.message });
    }
  });
  it.each(["formatter", "grader", "vision"] as const)("blocks missing native model or unsupported thinking for %s", async role => {
    const f = await fixture(), receipt = vi.fn(), report = vi.fn();
    const content = role === "vision" ? [{ type: "image" as const, data: "AQID", mimeType: "image/png" }] : "synthetic";
    const prompt = { role: "grader" as const, text: "instructions", promptHash: "synthetic", source: "bundled" as const, path: "/unused" };
    const call = createRoleChatCaller(f.deps, role);
    f.routing[role] = { ...settings, model: { providerId: id, modelId: "missing" } };
    await expect(call("subject", content, new AbortController().signal, report, prompt, receipt)).rejects.toMatchObject({ kind: "route" });
    f.routing[role] = { ...settings, thinking: { kind: "preset", level: "high" } };
    await expect(call("subject", content, new AbortController().signal, report, prompt, receipt)).rejects.toMatchObject({ kind: "route" });
    expect(f.dispatchNative).not.toHaveBeenCalled(); expect(f.credential).not.toHaveBeenCalled(); expect(receipt).not.toHaveBeenCalled();
  });
  it("preserves durable refusal and maps native interruptions and timeouts", async () => {
    const f = await fixture(), report = vi.fn();
    const fault = new Error("durable receipt refused");
    const call = createRoleChatCaller(f.deps, "grader");
    const prompt = { role: "grader" as const, text: "instructions", promptHash: "synthetic", source: "bundled" as const, path: "/unused" };
    await expect(call("subject", "answer", new AbortController().signal, report, prompt, async () => { throw fault; })).rejects.toBe(fault);
    expect(report).not.toHaveBeenCalled();
    for (const [kind, expected] of [["permission", "route"], ["interrupted", "interrupted"], ["timeout", "timeout"], ["response", "response"]] as const) {
      f.dispatchNative.mockRejectedValueOnce(new NativeTransportFault(kind));
      await expect(call("subject", "answer", new AbortController().signal, report, prompt)).rejects.toMatchObject({ kind: expected });
    }
  });
});
