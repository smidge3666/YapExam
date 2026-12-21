import { describe, expect, it, vi } from "vitest";
import { pageKeyFor } from "./run-manifest.js";
import { AnalysisManifestDoc } from "./analysis-docs.js";
import { log } from "../logger.js";
import { StructureCallFault, type PaperStructureCaller } from "./paper-structure-caller.js";
import { PaperStructureDoc, paperStructureKey } from "./paper-structure-task.js";
import type { StructureInput, StructureOutput } from "./paper-structure-types.js";
import { ctx, SUBJECT, SESSION, setup, SUBJECT_TEST_TIMEOUT } from "../test-support/retry-fixture.js";

const v4Observation = (slot: string, page: number) => JSON.stringify({
  version: 4, fragments: [{ printedLabel: String(page), markdown: slot === "question" ? `${page} Name the colour. [1]` : `${page} Blue [1]`,
    box: [.1,.1,.8,.1], kind: "text", marks: { text: "[1]", amounts: [1] }, requiresVisualGrading: false, figureRefs: [] }], figures: [],
});
function v5Proposal(input: StructureInput): StructureOutput {
  const units: StructureOutput["units"] = [];
  for (const q of input.pages.filter(p => p.slot === "question")) {
    const s = input.pages.find(p => p.slot === "scheme" && p.pageNumber === q.pageNumber);
    if (!q.fragments.length) continue;
    units.push({ label: String(q.pageNumber), question: q.fragments.map(fragment => fragment.id),
      scheme: s?.fragments.map(fragment => fragment.id) ?? [], marks: 1 });
  }
  return { version: 5, inputDigest: input.inputDigest, units };
}
function structureFixture(options: { oversize?: () => boolean; call?: (signal: AbortSignal) => Promise<void>; beforeDispatch?: (signal: AbortSignal) => Promise<void>; routeHash?: () => string; proposal?: (input: StructureInput) => StructureOutput } = {}) {
  const digests: string[] = [];
  const promptHash = "a".repeat(64);
  const prepareStructure = async (): Promise<PaperStructureCaller> => ({
    promptHash, provenance: { providerId: "fake", modelId: "fake", routeHash: options.routeHash?.() ?? "route", promptHash,
      promptSource: "bundled", contextLength: 128000, maxOutputTokens: 32768, maxOutputBytes: 131072, timeoutMs: 180000 },
    preflight: () => {
      if (options.oversize?.()) throw new StructureCallFault("oversize");
      return { inputBytes: 1 };
    },
    async call(payload, signal, beforeDispatch) {
      await options.beforeDispatch?.(signal);
      await beforeDispatch();
      const { input } = JSON.parse(payload) as {input: StructureInput};
      digests.push(input.inputDigest);
      await options.call?.(signal);
      return JSON.stringify((options.proposal ?? v5Proposal)(input));
    },
  });
  return { prepareStructure, digests };
}
const v4Ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "whole-paper" };
const v4Selection = { runId: v4Ids.runId, questionPages: [1,2,3], schemePages: [1,2,3], questionRange: "1-3", schemeRange: "1-3" };

describe("v4 whole-paper lifecycle", () => {
  it.each(["route", "prompt"] as const)("refuses %s preparation before Vision, leaves prior evidence intact, and releases the claim", async code => {
    let fail = false;
    const structure = structureFixture();
    const f = await setup({ v4: true, respond: v4Observation, prepareStructure: async () => {
      if (fail) throw new StructureCallFault(code);
      return structure.prepareStructure();
    } });
    const notify = vi.fn(), warn = vi.spyOn(log, "warn");
    f.service.setNotifier(notify);
    try {
      await f.openForWork();
      await f.startRun(v4Selection);
      const before = await f.service.manifest(SUBJECT, SESSION);
      const vision = [...f.calls], raster = [...f.bitmapRequests];
      fail = true;
      await expect(f.startRun({ ...v4Selection, runId: "refused-fresh" })).rejects.toMatchObject({ code, message: expect.stringContaining("Formatter") });
      expect(f.calls).toEqual(vision); expect(f.bitmapRequests).toEqual(raster);
      expect(await f.service.manifest(SUBJECT, SESSION)).toEqual(before);
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
      expect(warn).toHaveBeenCalledWith("analysis.structure.prepare", "Formatter preparation failed", expect.objectContaining({ code, runId: expect.any(String) }));
      expect(notify).toHaveBeenCalledWith("Formatter preparation failed", expect.stringContaining("Formatter"), "error");
      fail = false;
      expect(await f.startRun({ ...v4Selection, runId: "recovered-fresh" })).toMatchObject({ structureState: "ready" });
    } finally { warn.mockRestore(); await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);


  it("persists and mirrors pairing when a scheme repair covers and restores an unmatched region", async () => {
    const structure = structureFixture({ proposal: input => {
      const output = v5Proposal(input);
      output.units[0]!.scheme = [];
      return output;
    } });
    const f = await setup({ v4: true, ...structure, respond: v4Observation });
    try {
      await f.openForWork();
      await f.startRun(v4Selection);
      const harness = await f.service.harnessForTest(SUBJECT, SESSION);
      const manifest = () => harness.snapshot(AnalysisManifestDoc, ctx);
      await harness.commit(async tx => {
        const doc = await tx.doc(AnalysisManifestDoc);
        doc.structure!.projection!.reviewRegions.push({ fragmentId: "unassigned", slot: "scheme",
          pageKey: pageKeyFor("scheme", 1), box: [.1,.1,.8,.1], reason: "identity_conflict", candidateUnitIds: [] });
      }, ctx);
      await f.service.deriveUnitsAndPairing(SUBJECT, SESSION);
      const suspicious = { pairing: "suspicious", pairingReasons: ["group_unresolved", "question_only"] };
      expect(await manifest()).toMatchObject(suspicious);
      const unit = (await f.service.readUnits(SUBJECT, SESSION)).find(u => u.printedUnitId === "1")!;
      const address = { ...v4Ids, unitId: unit.unitId };
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 41)();
      const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=", "base64")).buffer;
      const preview = await f.service.readSchemeRepair({ ...address,
        pieces: [{ pageNumber: 1, box: [0,0,1,1], bytes: png, pixelWidth: 1, pixelHeight: 1 }],
      }, 41, async () => JSON.stringify({ unitId: unit.unitId, schemeText: "Blue [1]", schemeMaxMarks: 1, requiresVisualGrading: false }));
      const mirror = vi.fn(async () => {});
      f.service.setPairingMirror(mirror);
      await f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: preview.content }, 41, false);
      expect(await manifest()).toMatchObject({ pairing: "paired", pairingReasons: [] });
      expect(mirror).toHaveBeenLastCalledWith(expect.objectContaining({ status: "paired", note: null }));

      await f.service.changeSchemeRepair(address, 41, true);
      expect(await manifest()).toMatchObject(suspicious);
      expect(mirror).toHaveBeenLastCalledWith(expect.objectContaining({ status: "suspicious", note: "group_unresolved, question_only" }));
    } finally { await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);

  it("publishes grounded answerable units while marking missing scheme or marks for review", async () => {
    const structure = structureFixture({ proposal: input => {
      const output = v5Proposal(input);
      output.units[0]!.scheme = [];
      output.units[1]!.marks = null;
      return output;
    } });
    const f = await setup({ v4: true, ...structure, respond: v4Observation });
    try {
      await f.openForWork();
      expect(await f.startRun(v4Selection)).toMatchObject({ pagesDone: 6, pagesFailed: 0, structureState: "review" });
      expect(structure.digests).toHaveLength(1);
      const units = await f.service.readUnits(SUBJECT,SESSION);
      expect(units).toHaveLength(3);
      expect(units.every(u => !u.structureReview && u.fragments.length > 0)).toBe(true);
      expect(units.find(u => u.printedUnitId === "1")?.rubric?.completeness).toBe("incomplete");
      expect(units.find(u => u.printedUnitId === "2")?.marks?.status).toBe("unknown");
      expect(units.find(u => u.printedUnitId === "3")?.marks?.status).toBe("resolved");
      expect((await f.service.state(SUBJECT,SESSION)).structure).toMatchObject({ state: "review", unitCount: 3 });

      const ready = f.service.beginAgentLogVisit(SUBJECT, SESSION, 41);
      ready();
      const first = units.find(u => u.printedUnitId === "1")!;
      const second = units.find(u => u.printedUnitId === "2")!;
      await f.service.changeSchemeRepair({
        subjectId: SUBJECT, sessionId: SESSION, runId: first.runId, unitId: first.unitId,
        entry: "text", structureRevision: first.structureRevision!,
        content: { schemeText: "Complete scheme", schemeMaxMarks: first.marks?.questionMaximum ?? 2 },
      }, 41, false);
      expect((await f.service.state(SUBJECT, SESSION)).structure).toMatchObject({ state: "review", unitCount: 3, reviewRegions: [] });

      await f.service.changeSchemeRepair({
        subjectId: SUBJECT, sessionId: SESSION, runId: second.runId, unitId: second.unitId,
        entry: "text", structureRevision: second.structureRevision!,
        content: { schemeText: "Resolved marks [3]", schemeMaxMarks: 3 },
      }, 41, false);
      expect((await f.service.state(SUBJECT, SESSION)).structure).toMatchObject({ state: "ready", unitCount: 3, reviewRegions: [] });

      await f.service.changeSchemeRepair({
        subjectId: SUBJECT, sessionId: SESSION, runId: second.runId, unitId: second.unitId,
      }, 41, true);
      expect((await f.service.state(SUBJECT, SESSION)).structure).toMatchObject({ state: "review", unitCount: 3, reviewRegions: [] });
    } finally { await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);

  it("publishes only verified structure, re-extracts failed pages once and reads the same committed projection after reopen", async () => {
    let fail = true;
    const structure = structureFixture();
    const f = await setup({ v4: true, ...structure, respond: (slot,page) => fail && slot === "question" && page === 2 ? "" : v4Observation(slot,page) });
    try {
      await f.openForWork();
      expect(await f.startRun(v4Selection)).toMatchObject({ pagesDone: 6, pagesFailed: 1 });
      expect(structure.digests).toHaveLength(1);
      const old = await f.service.readUnits(SUBJECT,SESSION);
      const offset = f.calls.length;
      fail = false;
      expect(await f.service.retryFailed(v4Ids)).toMatchObject({ pagesDone: 6, pagesFailed: 0, structureState: "ready" });
      expect(f.calls.slice(offset)).toEqual(["question:2"]);
      expect(structure.digests).toHaveLength(2);
      expect(structure.digests[0]).not.toEqual(structure.digests[1]);
      const units = await f.service.readUnits(SUBJECT,SESSION);
      expect(units.filter(u => !u.structureReview)).toHaveLength(3);
      for (const u of old.filter(u => !u.structureReview)) expect(units.some(n => n.unitId === u.unitId)).toBe(true);
      await f.service.close(SUBJECT,SESSION);
      await f.service.ensureOpenForRead(SUBJECT,SESSION);
      expect(await f.service.readUnits(SUBJECT,SESSION)).toEqual(units);
      expect((await f.service.state(SUBJECT,SESSION)).structure).toMatchObject({ state: "ready", canRetry: false });
      expect(structure.digests).toHaveLength(2);
      await expect(f.service.retryStructure(v4Ids)).rejects.toThrow(/not eligible/);
    } finally { await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);

  it("keeps oversize review regions and retries with a suitable route without any Vision reread", async () => {
    let oversized = true, badRoute = false;
    const structure = structureFixture({ oversize: () => oversized, routeHash: () => oversized ? "small" : "large" });
    const f = await setup({ v4: true, respond: v4Observation, prepareStructure: async () => {
      if (badRoute) throw new StructureCallFault("route");
      return structure.prepareStructure();
    } });
    const notify = vi.fn(), warn = vi.spyOn(log, "warn"), info = vi.spyOn(log,"info");
    f.service.setNotifier(notify);
    try {
      await f.openForWork();
      expect(await f.startRun(v4Selection)).toMatchObject({structureState:"review"});
      expect(notify).toHaveBeenCalledWith("Paper structuring incomplete", expect.stringContaining("oversize"), "warning");
      expect(warn).toHaveBeenCalledWith("analysis.structure.failed", "Paper structuring did not complete", { runId: v4Ids.runId, code: "oversize" });
      expect(structure.digests).toHaveLength(0);
      expect(await f.service.readUnits(SUBJECT,SESSION)).toEqual([]);
      const state = await f.service.state(SUBJECT,SESSION);
      expect(state.structure).toMatchObject({state:"review",code:"oversize",canRetry:true});
      expect(state.structure?.reviewRegions).toHaveLength(6);
      const vision = [...f.calls];
      await f.service.close(SUBJECT,SESSION);
      await f.openForWork();
      badRoute = true;
      await expect(f.service.retryStructure(v4Ids)).rejects.toMatchObject({code:"route"});
      expect(notify).toHaveBeenCalledWith("Formatter preparation failed", expect.stringContaining("Formatter"), "error");
      expect(f.calls).toEqual(vision);
      expect((await f.service.state(SUBJECT, SESSION)).structure).toMatchObject({ state: "review", code: "oversize", canRetry: true });
      badRoute = false;
      oversized = false;
      info.mockClear();
      expect(await f.service.retryStructure(v4Ids)).toMatchObject({structureState:"ready"});
      expect(f.calls).toEqual(vision);
      expect(structure.digests).toHaveLength(1);
      expect(info.mock.calls.some(([event]) => event === "analysis.scan.settled")).toBe(false);
      const dispatched = info.mock.calls.find(([event]) => event === "analysis.structure.dispatch");
      expect(dispatched).toBeDefined();
      expect(dispatched?.[2]).not.toHaveProperty("scanToFormatterMs");
      const harness = await f.service.harnessForTest(SUBJECT,SESSION);
      const record = await harness.snapshot(PaperStructureDoc,paperStructureKey({runId:v4Ids.runId,inputDigest:structure.digests[0]!}),ctx);
      expect(record?.receipts).toHaveLength(1);
      expect(await f.service.readUnits(SUBJECT,SESSION)).toHaveLength(3);
    } finally { warn.mockRestore(); info.mockRestore(); await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);

  it("cancels structuring on Stop and does not replay its uncertain dispatch on Continue", async () => {
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const structure = structureFixture({ call: async signal => {
      started();
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort",() => resolve(),{once:true}));
      signal.throwIfAborted();
    } });
    const f = await setup({ v4:true, ...structure, respond:v4Observation });
    try {
      await f.openForWork();
      const running = f.startRun(v4Selection);
      await entered;
      expect((await f.service.state(SUBJECT,SESSION)).structure?.state).toBe("structuring");
      expect(await f.service.readUnits(SUBJECT,SESSION)).toEqual([]);
      f.service.stop(SUBJECT,SESSION);
      expect(await running).toMatchObject({status:"stopped",structureState:"interrupted"});
      expect((await f.service.state(SUBJECT,SESSION)).structure?.canRetry).toBe(false);
      const vision = [...f.calls];
      await f.service.close(SUBJECT,SESSION);
      await f.openForWork();
      expect(await f.startRun(v4Selection)).toMatchObject({structureState:"review"});
      expect(f.calls).toEqual(vision);
      expect(structure.digests).toHaveLength(1);
      await expect(f.service.retryStructure(v4Ids)).rejects.toThrow(/not eligible/);
    } finally { await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);
});
