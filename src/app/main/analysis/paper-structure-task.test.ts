import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { trackTempDir } from "../test-support/temp-dirs.js";
import type { Observation, PaperSlot } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type PageDoc } from "./analysis-docs.js";
import { bindPageObservation } from "./page-validation.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { StructureCallFault, type PaperStructureCaller } from "./paper-structure-caller.js";
import { createPaperStructureTask, PaperStructureDoc, paperStructureKey } from "./paper-structure-task.js";
import type { StructureOutput } from "./paper-structure-types.js";

const runId = "structure-test", promptHash = "a".repeat(64);
function fixtureSnapshot(extraQuestion?: Observation) {
  const page = (slot: PaperSlot, markdown: string): PageDoc => {
    const key = slot === "question" ? "q:01" : "s:01";
    const f: Observation = { printedLabel: "1", markdown, box: [.1,.1,.8,.1], kind: "text", marks: { text: "[1]", amounts: [1] }, requiresVisualGrading: false, figureRefs: [] };
    return { ...PageAnalysisDoc.definition.initial(key), runId, slot, pageKey: key, pageNumber: 1, status: "committed", producer: "vision", pageKind: slot,
      extractionVersion: 4, observation: bindPageObservation({ version: 4, fragments: slot === "question" && extraQuestion ? [f, extraQuestion] : [f], figures: [] }, { runId, slot, pageNumber: 1, attempt: 1 }), attempts: 1, committedAt: 100 };
  };
  const snapshot = buildStructureSnapshot({ manifest: { ...AnalysisManifestDoc.definition.initial(), runId, extractionVersion: 4,
    pageKeys: ["q:01", "s:01"], questionSha256: "qhash", schemeSha256: "shash", status: "running" },
    pages: [page("question", "1 Name the colour. [1]"), page("scheme", "1 Blue [1]")], pageCounts: { question: 1, scheme: 1 }, promptHash });
  const valid: StructureOutput = { version: 5, inputDigest: snapshot.input.inputDigest, units: [{ label: "1", question: ["Q1.1"], scheme: ["S1.1"], marks: 1 }] };
  return { snapshot, valid };
}
async function fixture(options: { responses?: string[]; preflight?: (payload: string) => void; before?: () => void; after?: () => void; signal?: AbortSignal; throwAfterDispatch?: boolean; wrongPrompt?: boolean; extraQuestion?: Observation } = {}) {
  const { snapshot, valid } = fixtureSnapshot(options.extraQuestion);
  const identity = { runId, inputDigest: snapshot.input.inputDigest };
  let current = true, calls = 0;
  const payloads: unknown[] = [];
  const timing = vi.fn();
  const caller: PaperStructureCaller = { thinking: "low", promptHash: options.wrongPrompt ? "other-prompt" : promptHash, provenance: { providerId: "fake", modelId: "fake", routeHash: "route-hash", promptHash, promptSource: "bundled", contextLength: 128000, maxOutputTokens: 32768, maxOutputBytes: 131072, timeoutMs: 180000 },
    preflight: vi.fn(payload => { options.preflight?.(payload); return { inputBytes: 1 }; }),
    async call(payload, _signal, beforeDispatch, report) {
      options.before?.();
      await beforeDispatch();
      calls++; payloads.push(JSON.parse(payload));
      if (options.throwAfterDispatch) throw new StructureCallFault("response");
      report("response", { usage: { inputTokens: 5, outputTokens: 10, reasoningTokens: 0, cost: null } });
      options.after?.();
      return options.responses?.[calls - 1] ?? JSON.stringify(valid);
    },
  };
  const task = createPaperStructureTask(() => ({ snapshot, caller, signal: options.signal, isCurrent: async () => current, report: timing }));
  const registry = createRegistry(); registry.install({ name: "structuring-tests", tasks: [task] as never });
  const storagePath = join(await trackTempDir("structure-task-"), "session.sqlite");
  const open = async () => Harness.open(await openNodeSqliteStorage(storagePath),
    { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
  let harness = await open();
  let root = await harness.root(ctx); harness.resume();
  return { valid, snapshot, payloads, timing, calls: () => calls, setStale: () => { current = false; }, close: () => harness.close(ctx),
    async reopen() {
      await harness.close(ctx);
      harness = await open(); root = await harness.root(ctx); harness.resume();
      return harness.snapshot(PaperStructureDoc, paperStructureKey(identity), ctx);
    },
    async seedInterruptedRepair() {
      await root.commit(async tx => {
        const doc = await tx.doc(PaperStructureDoc, paperStructureKey(identity), identity);
        doc.attemptId = "attempt"; doc.status = "repair_dispatched"; doc.provenance = caller.provenance;
        doc.receipts = [{ kind: "initial", dispatched: true, usage: null, errors: [] }, { kind: "repair", dispatched: true, usage: null, errors: [] }];
      }, ctx);
    },
    async run(attemptId = "attempt") {
      const id = await root.commit(tx => tx.createTask(task, { ...identity, attemptId }, { ownership: { kind: "conversation" }, conversationId: root.id }), ctx);
      harness.resume(); await harness.waitForTask(id as never, ctx);
      return harness.snapshot(PaperStructureDoc, paperStructureKey(identity), ctx);
    },
  };
}

describe("durable whole-paper task", () => {
  it("commits full-id verified structure, keeps usage and never admits the same digest twice", async () => {
    const f = await fixture();
    try {
      const record = await f.run();
      expect(record).toMatchObject({ status: "ready", receipts: [{ kind: "initial", dispatched: true, usage: { inputTokens: 5 } }] });
      expect(record?.verified?.proposal.units.flatMap(u => [...u.question, ...u.scheme])).toEqual([...f.snapshot.sources.values()].map(s => s.observation.fragmentId));
      expect(record?.projection?.units).toHaveLength(1);
      expect(await f.run("second")).toEqual(record);
      expect(f.calls()).toBe(1);
      expect(f.timing).toHaveBeenCalledWith("dispatch", expect.objectContaining({model:"fake",thinking:"low"}));
      expect(f.timing).toHaveBeenCalledWith("response", expect.objectContaining({model:"fake",thinking:"low",
        usage:{inputTokens:5,outputTokens:10,reasoningTokens:0,cost:null}}));

    } finally { await f.close(); }
  });
  it("repairs once using the pinned original input and exact errors, and records both receipts", async () => {
    const { valid } = fixtureSnapshot();
    const missing = { ...valid, units: [{ ...valid.units[0], question: ["Q9.1"] }] };
    const f = await fixture({ responses: [JSON.stringify(missing), JSON.stringify(valid)] });
    try {
      const record = await f.run();
      expect(record?.status).toBe("ready");
      expect(record?.receipts.map(r => r.kind)).toEqual(["initial", "repair"]);
      expect(record?.receipts[0]?.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "unknown_alias" })]));
      expect(f.payloads[1]).toMatchObject({ input: f.snapshot.input, repair: { proposal: missing, errors: record?.receipts[0]?.errors } });
      expect(f.calls()).toBe(2);
      expect(await f.reopen()).toEqual(record);
      expect(await f.run("after-reopen")).toEqual(record);
      expect(f.calls()).toBe(2);
    } finally { await f.close(); }
  });
  const extraQuestion: Observation = { printedLabel: null, markdown: "Additional text", box: [.1,.3,.8,.1], kind: "text", marks: null, requiresVisualGrading: false, figureRefs: [] };
  it("clears obsolete review regions when the repaired proposal omits non-task material", async () => {
    const header: Observation = { ...extraQuestion, markdown: "Instructions", kind: "heading" };
    const { valid } = fixtureSnapshot(header);
    const initial = { ...valid, units: [...valid.units, { label: "header", question: ["Q1.2"], scheme: [], marks: -1 }] };
    const f = await fixture({ extraQuestion: header, responses: [JSON.stringify(initial), JSON.stringify(valid)] });
    try {
      const record = await f.run();
      expect(record).toMatchObject({ status: "ready", code: null, errors: [], projection: { pairing: "paired", reviewRegions: [] } });
      expect(record?.projection?.units).toHaveLength(1);
      expect(record?.receipts[0]?.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "invalid_marks" })]));
      expect(f.calls()).toBe(2);
    } finally { await f.close(); }
  });
  it("accepts a valid repair that merges previously split question fragments", async () => {
    const { valid } = fixtureSnapshot(extraQuestion);
    const initial = { ...valid, units: [...valid.units, { label: "1 continuation", question: ["Q1.2"], scheme: [], marks: -1 }] };
    const repaired = { ...valid, units: [{ ...valid.units[0], question: ["Q1.1", "Q1.2"] }] };
    const f = await fixture({ extraQuestion, responses: [JSON.stringify(initial), JSON.stringify(repaired)] });
    try {
      const record = await f.run();
      expect(record).toMatchObject({ status: "ready", code: null, errors: [], projection: { pairing: "paired", reviewRegions: [] } });
      expect(record?.projection?.units).toHaveLength(1);
      expect(record?.projection?.units[0]?.fragments).toHaveLength(2);
      expect(f.calls()).toBe(2);
    } finally { await f.close(); }
  });
  it.each(["invalid", "wrong digest"])("retains initial verified units when repair returns a globally invalid envelope (%s)", async (failure) => {
    const { valid } = fixtureSnapshot(extraQuestion);
    const initial = { ...valid, units: [...valid.units, { label: "1 continuation", question: ["Q1.2"], scheme: [], marks: -1 }] };
    const repaired = failure === "invalid" ? "invalid" : JSON.stringify({ ...valid, inputDigest: "0".repeat(64) });
    const f = await fixture({ extraQuestion, responses: [JSON.stringify(initial), repaired] });
    try {
      const record = await f.run();
      expect(record).toMatchObject({ status: "review", code: "validation" });
      expect(record?.projection?.units).toHaveLength(1);
      expect(record?.projection?.units[0]?.fragments).toHaveLength(1);
      expect(record?.projection?.reviewRegions).toHaveLength(1);
      expect(record?.errors).toEqual(expect.arrayContaining([expect.objectContaining({ global: true })]));
      expect(f.calls()).toBe(2);
    } finally { await f.close(); }
  });
  it("never attempts a third call, including repeated invalid results and reopened admission", async () => {
    const f = await fixture({ responses: ["invalid", "invalid"] });
    try {
      const record = await f.run(); expect(record?.status).toBe("review");
      expect(record?.projection?.units).toEqual([]);
      expect(record?.projection?.reviewRegions).toHaveLength(2);
      expect(await f.reopen()).toEqual(record);
      expect(await f.run("reopen")).toEqual(record); expect(f.calls()).toBe(2);
    } finally { await f.close(); }
  });
  it("rejects oversized initial and repair payloads before dispatch", async () => {
    const initial = await fixture({ preflight: () => { throw new StructureCallFault("oversize"); } });
    try { expect(await initial.run()).toMatchObject({ status: "review", code: "oversize", receipts: [] }); expect(initial.calls()).toBe(0); }
    finally { await initial.close(); }
    const repair = await fixture({ responses: ["invalid"], preflight: payload => { if (JSON.parse(payload).repair) throw new StructureCallFault("oversize"); } });
    try { expect(await repair.run()).toMatchObject({ status: "review", code: "oversize" }); expect(repair.calls()).toBe(1); }
    finally { await repair.close(); }
  });
  it("blocks stale predispatch and stale postresponse publication", async () => {
    let f!: Awaited<ReturnType<typeof fixture>>;
    f = await fixture({ before: () => f.setStale() });
    try { expect(await f.run()).toMatchObject({ code: "stale", projection: null }); expect(f.calls()).toBe(0); }
    finally { await f.close(); }
    f = await fixture({ after: () => f.setStale() });
    try { expect(await f.run()).toMatchObject({ code: "stale", projection: null }); expect(f.calls()).toBe(1); }
    finally { await f.close(); }
  });
  it("does not replay uncertain receipts or publish a result after cancellation", async () => {
    const uncertain = await fixture({ throwAfterDispatch: true });
    try { expect(await uncertain.run()).toMatchObject({ status: "uncertain" }); await uncertain.run(); expect(uncertain.calls()).toBe(1); }
    finally { await uncertain.close(); }
    const controller = new AbortController();
    const cancelled = await fixture({ signal: controller.signal, after: () => controller.abort() });
    try { expect(await cancelled.run()).toMatchObject({ code: "interrupted", projection: { units: [] } }); expect(cancelled.calls()).toBe(1); }
    finally { await cancelled.close(); }
  });
  it("binds the prepared prompt and quarantines an interrupted durable repair without replay", async () => {
    const wrong = await fixture({ wrongPrompt: true });
    try { expect(await wrong.run()).toMatchObject({ status: "new", projection: null }); expect(wrong.calls()).toBe(0); }
    finally { await wrong.close(); }
    const recovered = await fixture();
    try {
      await recovered.seedInterruptedRepair();
      expect(await recovered.run()).toMatchObject({ status: "uncertain", code: "interrupted", projection: { units: [], reviewRegions: expect.any(Array) } });
      expect(recovered.calls()).toBe(0);
    } finally { await recovered.close(); }
  });
});
