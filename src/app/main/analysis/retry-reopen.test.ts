import { visionPage, visionReply } from "../test-support/vision-page.js";
/**
 * Retry after a reopen, through the service the product actually uses (review round 4, finding 2).
 *
 * The reviewer's finding was that `analysis:retryPage` called the service directly, so it never
 * opened a session with runnable dependencies and never upgraded one opened for READING. A
 * read-only session's dependencies deliberately throw for prompt/model resolution, so a repair
 * could not run at all. It also set the live selection before checking whether a run was already
 * in progress, so a refused retry still corrupted the running run's selection.
 *
 * These tests drive the real `SessionAnalysisService` against real SQLite and real PDF files on
 * disk — the same boundary the IPC handler now calls after opening for work. 0 paid calls.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { log } from "../logger.js";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { createFakeModelCaller, type PageCallInput } from "./page-model-caller.js";
import { pageDocKey } from "./run-manifest.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { StructureCallFault, type PaperStructureCaller } from "./paper-structure-caller.js";
import { PaperStructureDoc, paperStructureKey } from "./paper-structure-task.js";
import type { StructureInput, StructureOutput } from "./paper-structure-types.js";

const ctx: Context = BACKGROUND_CONTEXT;
const SUBJECT = "c".repeat(32);
const SESSION = "d".repeat(32);
const PNG = Buffer.alloc(33);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(PNG);
PNG.writeUInt32BE(13, 8); PNG.write("IHDR", 12);
PNG.writeUInt32BE(1200, 16); PNG.writeUInt32BE(1600, 20);


/** A minimal valid PDF; only its bytes matter here (the count check is a separate unit). */
function buildPdf(pageCount: number): Buffer {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const leaves = Array.from({ length: pageCount }, (_v, i) => 3 + i);
  objects.push(`<< /Type /Pages /Kids [${leaves.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageCount} >>`);
  for (let index = 0; index < pageCount; index += 1) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>`);
  }
  const header = "%PDF-1.7\n";
  let body = "";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(header + body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(header + body, "latin1");
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) tail += `${String(offset).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(header + body + tail, "latin1");
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A session on disk plus a service, with recording call counters.
 *
 * `openedForRead` reproduces the reviewer's case: the session was opened through the READ path
 * first, which installs dependencies that throw if a page call is ever attempted.
 */
async function setup(options?: { readonly openedForRead?: boolean; readonly respond?: (slot: string, page: number) => string;
  readonly prepareStructure?: () => Promise<PaperStructureCaller>; readonly v4?: boolean }) {
  const root = await trackTempDir("spm-3bi-retry-");
  const paths = appPaths(root);
  const dir = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(dir, { recursive: true });

  const question = buildPdf(3);
  const scheme = buildPdf(3);
  await writeFile(join(dir, "question.pdf"), question);
  await writeFile(join(dir, "scheme.pdf"), scheme);

  const questionSha256 = sha256(question);
  const schemeSha256 = sha256(scheme);
  const calls: string[] = [];
  const repairContext: PageCallInput["failedPageRepair"][] = [];
  const bitmapRequests: string[] = [];
  const contexts: (string | null | undefined)[][] = [];
  const sectionContexts: (string | null | undefined)[] = [];
  let failing = true;
  const service = new SessionAnalysisService(paths);

  /** The runnable dependencies the IPC handler builds before a start/retry. */
  const runnableDeps = (): PartialPageTaskDeps => ({
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 5_000,
      slowEndpointWarnMs: 4_000,
      retryCap: 1,
      backoffBaseMs: 1,
      backoffMaxMs: 2,
      lowConfidenceThreshold: 0.8,
    },
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic prompt",
      promptHash: "e".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }),
    resolveTarget: async () => ({
      target: {
        providerId: "p",
        baseUrl: "http://127.0.0.1:1/v1",
        modelId: "m",
        inputModalities: ["text", "image"],
        contextLength: 1,
        thinking: "off",
        maxOutputTokens: 1,
        temperature: null,
      },
      modelId: "m",
      providerId: "p",
      thinking: "off",
      maxOutputTokens: 1,
      temperature: null,
    }),
    // The counters the assertions read.
    caller: createFakeModelCaller((input) => {
      repairContext.push(input.failedPageRepair);
      contexts.push([input.previousOpenUnitId, input.previousSectionHeading]);
      sectionContexts.push(input.previousSectionInstruction);
      calls.push(`${input.slot}:${input.pageNumber}`);
      return { text: options?.respond ? options.respond(input.slot, input.pageNumber) : failing ? "" : visionReply(visionPage(input.slot, { unitId: `${input.pageNumber}(a)` })) };
    }),
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  });

  // The renderer seam: the service asks for a page, and this answers through the service's own
  // broker exactly as the real bridge does. Supplying `requestBitmap` in the deps would bypass
  // the broker the product uses, which is why it is NOT provided here.
  service.setPageRequester((request) => {
    bitmapRequests.push(request.pageKey);
    void (async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await service
        .submitBitmap({
          senderId: 1,
          subjectId: SUBJECT,
          sessionId: SESSION,
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          purpose: request.purpose,
          reason: request.reason,
          kind: "image", mimeType: "image/png", bytes: PNG,
          longEdgePx: request.longEdgePx,
          pixelWidth: 1200,
          pixelHeight: 1600,
          sha256: sha256(Buffer.from(PNG)),
        })
        .catch(() => undefined);
    })();
    return 1;
  });

  /** Start a run the way the blast-handler does: record the selection, then run. */
  const startRun = async (input: {
    readonly runId: string;
    readonly questionPages: readonly number[];
    readonly schemePages?: readonly number[];
    readonly questionRange: string | null;
    readonly schemeRange?: string | null;
  }) => {
    await service.setPageRanges(SUBJECT, SESSION, {
      question: input.questionRange,
      scheme: input.schemeRange ?? null,
    });
    return service.start({
      subjectId: SUBJECT,
      sessionId: SESSION,
      runId: input.runId,
      questionPages: input.questionPages,
      schemePages: input.schemePages ?? [],
      questionSha256,
      schemeSha256,
      pageRanges: { question: input.questionRange, scheme: input.schemeRange ?? null },
      ...(options?.v4 ? { extractionVersion: 4 as const, pageCounts: { question: 3, scheme: 3 } } : {}),
    });
  };

  const openForWork = () =>
    service.open({
      subjectId: SUBJECT,
      sessionId: SESSION,
      deps: runnableDeps(),
      resolveTarget: runnableDeps().resolveTarget,
      resolveApiKey: async () => "sk-synthetic-dummy-key",
      prepareStructure: options?.prepareStructure,
    });

  if (options?.openedForRead) {
    // The reviewer's starting point: a READ-ONLY open, whose deps throw on any page call.
    await service.ensureOpenForRead(SUBJECT, SESSION);
  }

  return {
    root,
    paths,
    service,
    calls, contexts, sectionContexts, repairContext, bitmapRequests,
    openForWork,
    setFailing: (value: boolean) => {
      failing = value;
    },
    questionSha256,
    schemeSha256,
    runnableDeps,
    startRun,
    close: () => service.closeForDeletion(SUBJECT, SESSION),
  };
}

const SUBJECT_TEST_TIMEOUT = 30_000;

describe("main-owned failed-page batch", () => {
  it("repairs only the current manifest failures in both lanes and preserves the whole-run totals", async () => {
    let repairing = false;
    const f = await setup({ respond: (slot, page) => !repairing && (page === 1 || page === 3) ? "" :
      visionReply(visionPage(slot === "question" ? "question" : "scheme", { unitId: `${page}(a)` })) });
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "batch" };
    try {
      await f.openForWork();
      const initial = await f.startRun({ runId: ids.runId, questionPages: [1,2,3], schemePages: [1,2,3], questionRange: "1-3", schemeRange: "1-3" });
      expect(initial).toMatchObject({ pagesTotal: 6, pagesDone: 6, pagesFailed: 4, modelCalls: 10 });
      const q2 = await f.service.readPage(SUBJECT, SESSION, "q:02");
      const s2 = await f.service.readPage(SUBJECT, SESSION, "s:02");
      repairing = true;
      const offset = f.calls.length;
      const batch = f.service.retryFailed(ids);
      await expect(f.service.retryPage({ ...ids, pageKey: "q:01" })).rejects.toThrow(/already in progress/);
      await expect(f.service.retryFailed(ids)).rejects.toThrow(/already in progress/);
      expect(await batch).toMatchObject({ runId: ids.runId, status: "complete", pagesTotal: 6, pagesDone: 6, pagesFailed: 0, modelCalls: 14 });
      expect(f.calls.slice(offset).sort()).toEqual(["question:1", "question:3", "scheme:1", "scheme:3"]);
      expect(await f.service.readPage(SUBJECT, SESSION, "q:02")).toEqual(q2);
      expect(await f.service.readPage(SUBJECT, SESSION, "s:02")).toEqual(s2);
      await expect(f.service.retryFailed(ids)).rejects.toThrow(/no failed pages/);
      expect(f.calls.length).toBe(offset+4);
    } finally { await f.close(); }
  });

  it("rejects an old run or stale selection before dispatch", async () => {
    const f = await setup();
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "batch-current" };
    try {
      await f.openForWork();
      await f.startRun({ runId: ids.runId, questionPages: [1,2], questionRange: "1-2" });
      const offset = f.calls.length;
      await expect(f.service.retryFailed({ ...ids, runId: "batch-old" })).rejects.toThrow(/no longer current/);
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });
      await expect(f.service.retryFailed(ids)).rejects.toThrow(/selection changed/);
      expect(f.calls).toHaveLength(offset);
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
    } finally { await f.close(); }
  });

  it("honors Stop before a retry claim or while the claim is in preflight", async () => {
    const f = await setup();
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "batch-preflight-stop" };
    try {
      await f.openForWork();
      await f.startRun({ runId: ids.runId, questionPages: [1,2], questionRange: "1-2" });
      const offset = f.calls.length;
      const expected = { runId: ids.runId, status: "stopped", pagesTotal: 2, pagesDone: 2, pagesFailed: 2 };
      expect(await f.service.retryFailed({ ...ids, stopRequested: () => true })).toMatchObject(expected);
      const pending = f.service.retryFailed(ids);
      f.service.stop(SUBJECT, SESSION);
      expect(await pending).toMatchObject(expected);
      expect(f.calls).toHaveLength(offset);
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
    } finally { await f.close(); }
  });

  it.each(["stop", "depart"] as const)("%s during a retry call prevents any later page or automatic retry", async (action) => {
    let repairing = false;
    let service: SessionAnalysisService;
    const f = await setup({ respond: (_slot, _page) => {
      if (repairing) service.stop(SUBJECT, SESSION);
      return "";
    } });
    service = f.service;
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: `batch-${action}` };
    try {
      await f.openForWork();
      const initial = await f.startRun({ runId: ids.runId, questionPages: [1,2,3], questionRange: "1-3" });
      expect(initial).toMatchObject({ pagesFailed: 3, modelCalls: 6 });
      repairing = true;
      const offset = f.calls.length;
      if (action === "depart") {
        // Departure while main is awaiting the first bitmap; hold the request rather than
        // providing the provider a reply. This cannot reach any model dispatch.
        let enter!: () => void;
        const entered = new Promise<void>(resolve => { enter = resolve; });
        service.setPageRequester(() => { enter(); return 1; });
        const pending = service.retryFailed(ids);
        await entered;
        await service.withDeparture(SUBJECT, SESSION, () => service.close(SUBJECT, SESSION));
        expect(await pending).toMatchObject({ runId: ids.runId, status: "stopped", pagesFailed: 3, modelCalls: 6 });
        expect(f.calls).toHaveLength(offset);
      } else {
        expect(await service.retryFailed(ids)).toMatchObject({ runId: ids.runId, status: "stopped", pagesFailed: 3, modelCalls: 7 });
        expect(f.calls.slice(offset)).toEqual(["question:1"]);
      }
    } finally { await f.close(); }
  });
});


it.each([
  { slot: "question", target: 2, selected: [1,2,3], range: "1-3", neighbors: [1,3] },
  { slot: "scheme", target: 2, selected: [1,2,3], range: "1-3", neighbors: [1,3] },
  { slot: "question", target: 1, selected: [1,3], range: "1,3", neighbors: [] },
  { slot: "scheme", target: 3, selected: [1,2,3], range: "1-3", neighbors: [2] },
] as const)("retries $slot physical page $target using only selected adjacent context", async ({ slot, target, selected, range, neighbors }) => {
  let repair = false;
  const f = await setup({ respond: (s, n) => s === slot && n === target && !repair ? "" :
    visionReply(visionPage(s === "question" ? "question" : "scheme", { unitId: `${n}(a)` })) });
  const prefix = slot === "question" ? "q" : "s";
  const key = (n: number) => `${prefix}:0${n}`;
  try {
    await f.openForWork();
    const runId = "context-repair";
    const questionPages = slot === "question" ? selected : [1,2,3];
    const schemePages = slot === "scheme" ? selected : [1,2,3];
    expect(await f.startRun({ runId, questionPages, schemePages,
      questionRange: slot === "question" ? range : "1-3", schemeRange: slot === "scheme" ? range : "1-3" })).toMatchObject({ pagesFailed: 1 });
    expect(f.repairContext.every(context => context === undefined)).toBe(true);
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    const otherKeys = [...questionPages.map(n => `q:0${n}`), ...schemePages.map(n => `s:0${n}`)].filter(k => k !== key(target));
    const previous = await Promise.all(otherKeys.map(k => harness.snapshot(PageAnalysisDoc, pageDocKey(runId,k),ctx)));
    expect(previous.every(p => p?.status === "committed")).toBe(true);
    const callCount = f.calls.length, bitmapCount = f.bitmapRequests.length;
    repair = true;
    expect(await f.service.retryPage({ subjectId: SUBJECT, sessionId: SESSION, pageKey: key(target), runId })).toMatchObject({ runId, status: "complete", pagesFailed: 0 });
    expect(f.calls.slice(callCount)).toEqual([`${slot}:${target}`]);
    expect(f.bitmapRequests.slice(bitmapCount)).toEqual([key(target), ...neighbors.map(key)]);
    expect(f.repairContext.at(-1)?.neighbors.map(n => [n.pageNumber, n.image?.mimeType])).toEqual(neighbors.map(n => [n,"image/png"]));
    expect(await Promise.all(otherKeys.map(k => harness.snapshot(PageAnalysisDoc,pageDocKey(runId,k),ctx)))).toEqual(previous);
    expect(await harness.snapshot(PageAnalysisDoc,pageDocKey(runId,key(target)),ctx)).toMatchObject({ status:"committed", units:[{unitId:`${target}(a)`}] });
  } finally { await f.close(); }
}, SUBJECT_TEST_TIMEOUT);

it("keeps the standalone Biology (b) and (c) with question 5", async () => {
  // Bundled Selangor Biologi K2 Set 1, physical pp. 9–11 (printed 10–12).
  // Replay the labels offline: (a) finishes on its page, then each sibling starts a page.
  const f = await setup({ respond: (_slot, n) => {
    const unitId = ["5(a)", "1", "(c)"][n - 1]!;
    const questionText = ["5. Diagram 5.1 … (a)", "(b) Diagram 5.2 …", "(c) Diagram 5.3 …"][n - 1]!;
    return visionReply({ ...visionPage("question", { unitId, questionText }), openUnitAtPageEnd: null });
  } });
  try {
    await f.openForWork();
    const runId = "biology-siblings";
    expect(await f.startRun({ runId, questionPages: [1, 2, 3], questionRange: "1-3" }))
      .toMatchObject({ pagesFailed: 0 });
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    for (const [i, unitId] of ["5(a)", "5(b)", "5(c)"].entries()) {
      const page = await harness.snapshot(PageAnalysisDoc, pageDocKey(runId, `q:0${i + 1}`), ctx);
      expect(page?.units.map(u => u.unitId)).toEqual([unitId]);
    }
  } finally { await f.close(); }
});

it("settles Stop, resumes only pending pages after reopen, and finalizes a repair in the same run", async () => {
  let repair = false;
  const f = await setup({ respond: (slot, page) => slot === "scheme" && page === 2 && !repair ? "" :
    visionReply({ ...visionPage(slot === "question" ? slot : "scheme", {
      isContinuation: page === 2,
      ...(slot === "question" && page === 2 ? { questionMarks: null } : {}),
    }), openUnitAtPageEnd: page === 2 ? null : "1(a)" }) });
  const input = { runId: "gate-3c-lifecycle", questionPages: [2, 1], schemePages: [2, 1], questionRange: "1-2", schemeRange: "1-2" };
  try {
    let stopOnce = true;
    f.service.setProgressSink((event) => {
      if (stopOnce && event.settledPage?.pageKey === "q:01") { stopOnce = false; f.service.stop(SUBJECT, SESSION); }
    });
    await f.openForWork();
    const stopped = await f.startRun(input);
    expect(stopped).toMatchObject({ status: "stopped" });
    expect(stopped.pagesDone).toBe(f.calls.length);
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1"]);
    const beforeReopen = [...f.calls];
    await f.service.close(SUBJECT, SESSION);
    await f.service.ensureOpenForRead(SUBJECT, SESSION);
    expect((await f.service.readUnit(SUBJECT, SESSION, "1(a)"))?.fragments).toHaveLength(1);
    expect(f.calls).toEqual(beforeReopen);
    await f.openForWork();
    expect(await f.startRun(input)).toMatchObject({ status: "complete_with_failures", pagesDone: 4, pagesFailed: 1 });
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1", "question:2"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1", "scheme:2", "scheme:2"]);
    expect(Object.fromEntries(f.calls.map((call, i) => [call, f.contexts[i]]))).toEqual({
      "question:1": [null,null], "question:2": ["1(a)","BAHAGIAN A"],
      "scheme:1": [null,null], "scheme:2": ["1(a)","BAHAGIAN A"],
    });
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    expect(await harness.snapshot(AnalysisManifestDoc, ctx)).toMatchObject({ pairing: "unknown", pairingMissingPages: ["s:02"] });
    repair = true;
    expect(await f.service.retryPage({ subjectId: SUBJECT, sessionId: SESSION, pageKey: "s:02", runId: "unused-new-id" }))
      .toMatchObject({ runId: input.runId, status: "complete", pagesFailed: 0 });
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1", "question:2"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1", "scheme:2", "scheme:2", "scheme:2"]);
    expect(await harness.snapshot(AnalysisManifestDoc, ctx)).toMatchObject({ pairing: "paired", pairingMissingPages: [] });
    expect((await f.service.readUnit(SUBJECT, SESSION, "1(a)"))?.fragments).toHaveLength(2);
  } finally { await f.close(); }
}, SUBJECT_TEST_TIMEOUT);

describe("retry after a read-only reopen (review round 4, finding 2)", () => {
  it("retains a removed question after reopen and same-run retry, and resets removals on a new run", async () => {
    let failing = true;
    const f = await setup({respond:(slot,page) => failing && slot === "scheme" && page === 2 ? "" :
      visionReply(visionPage(slot as "question" | "scheme",{unitId:`${page}(a)`}))});
    const address = {subjectId:SUBJECT,sessionId:SESSION,runId:"remove-run",unitId:"1(a)"};
    try {
      await f.openForWork();
      await f.startRun({runId:address.runId,questionPages:[1,2],schemePages:[1,2],questionRange:"1-2",schemeRange:"1-2"});
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).not.toBeNull();
      await f.service.removeUnit(address,1);
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).toBeNull();
      await f.service.close(SUBJECT, SESSION);
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).toBeNull();
      failing = false;
      await f.openForWork();
      await f.service.retryPage({...address,pageKey:"s:02"});
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).toBeNull();
      expect((await f.service.readUnits(SUBJECT, SESSION)).map(u=>u.unitId)).toEqual(["2(a)"]);
      const h = await f.service.harnessForTest(SUBJECT, SESSION);
      expect((await h.snapshot(AnalysisManifestDoc,ctx))?.removedUnitIds).toEqual(["1(a)"]);
      await f.startRun({runId:"fresh-run",questionPages:[1,2],schemePages:[1,2],questionRange:"1-2",schemeRange:"1-2"});
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).not.toBeNull();
      expect((await h.snapshot(AnalysisManifestDoc,ctx))?.removedUnitIds).toEqual([]);
    } finally { await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);
  it("repairs the failed page only, through the service the handler calls", async () => {
    const f = await setup({ openedForRead: true });
    try {
      // Every reply is empty, so each page fails after this fixture’s retry budget.
      const first = await f.startRun({
        runId: "run-retry",
        questionPages: [1, 2, 3],
        questionRange: "1-3",
      });
      expect(first.pagesFailed).toBeGreaterThan(0);
      const callsAfterRun = f.calls.length;

      // Now repair ONE page. The reply is good this time.
      f.setFailing(false);
      await f.openForWork();

      const repaired = await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-retry-2",
      });

      // Exactly ONE new model call: repair is per page, not a re-run of the paper.
      expect(f.calls.length - callsAfterRun).toBe(1);
      // The repair stayed in the SAME run, so the other pages' evidence is not orphaned.
      expect(repaired.runId).toBe("run-retry");
      // Whole-paper counts survive the repair (round 2's defect, still guarded).
      expect(repaired.pagesTotal).toBeGreaterThanOrEqual(3);
      expect(repaired.pagesDone).toBeGreaterThanOrEqual(1);

      // The repaired page is committed, and its earlier attempt is still on disk.
      const page = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(page?.status).toBe("committed");
      expect(page?.runId).toBe("run-retry");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("seeds failures, REALLY closes and reopens, then repairs through the handler path", async () => {
    // The reviewer's objection to the round-4 test: it never closed the session between the
    // initial failure and the repair, so it did not prove a retry after a genuine reopen.
    //
    // This closes the session (releasing storage), opens it again through the READ path
    // (`analysis:state` does exactly that), reads state, then repairs. That is the real sequence.
    const f = await setup();
    try {
      // 1. Seed failures with a RUNNABLE host.
      await f.openForWork();
      const seeded = await f.startRun({
        runId: "run-reopen",
        questionPages: [1, 2, 3],
        questionRange: "1-3",
      });
      expect(seeded.pagesFailed).toBeGreaterThan(0);
      const callsAfterSeed = f.calls.length;

      // 2. REALLY close: this is what releases the Harness and drops the host registration.
      await f.service.close(SUBJECT, SESSION);

      // 3. Reopen through the READ path, exactly as `analysis:state` does.
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      const state = await f.service.state(SUBJECT, SESSION);
      // The committed/failed work survived the reopen.
      expect(state.runId).toBe("run-reopen");
      expect(state.pagesDone).toBeGreaterThan(0);

      // 4. Repair through the product path: the handler opens for work, then calls the service.
      f.setFailing(false);
      await f.openForWork();
      const repaired = await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-reopen-2",
      });

      // Exactly ONE call for the one repaired page.
      expect(f.calls.length - callsAfterSeed).toBe(1);
      // The OTHER pages are untouched: same run, same evidence.
      expect(repaired.runId).toBe("run-reopen");
      expect(repaired.pagesTotal).toBe(3);
      const otherPage = await f.service.readPage(SUBJECT, SESSION, "q:02");
      expect(otherPage?.runId).toBe("run-reopen");
      // And the repaired page is committed.
      const page = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(page?.status).toBe("committed");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("refuses a retry while a run is in progress, WITHOUT changing its selection", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      const running = f.startRun({
        runId: "run-busy",
        questionPages: [1, 2, 3],
        questionRange: "1-3",
      });

      // Give the run a moment to be genuinely in progress.
      for (let i = 0; i < 200 && f.calls.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }

      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:02",
          runId: "run-busy-2",
        }),
      ).rejects.toThrow(/already in progress/);

      // The refusal must not have cost a model call, and the running run must still be able to
      // use its OWN selection — that is the live state the old order corrupted.
      expect(f.calls.length).toBe(before);
      const progress = await running;
      expect(progress.runId).toBe("run-busy");

      // Prove the selection was not narrowed to the single retried page: all three question
      // pages of the original run are still represented in the run's totals.
      expect(progress.pagesTotal).toBe(3);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("refuses a retry when the page belongs to an older run", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-old", questionPages: [1], questionRange: "1" });

      // A second run with a different selection makes "run-old" historical.
      // Only page 2 is selected, so page 1 exists ONLY at the old run's address.
      await f.startRun({ runId: "run-new", questionPages: [2], questionRange: "2" });

      const before = f.calls.length;
      // Page 1 exists, but only at the OLD run's address. Retry must not reach back to it.
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-new-2",
        }),
      ).rejects.toThrow(/current run/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("refuses a retry after a PDF was replaced, with zero model calls", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-replace", questionPages: [1, 2], questionRange: "1-2" });

      // Replace the question paper behind the run's back.
      const dir = join(f.paths.subjectsDir, SUBJECT, "sessions", SESSION);
      await writeFile(join(dir, "question.pdf"), buildPdf(4));

      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-replace-2",
        }),
      ).rejects.toThrow(/replaced or removed/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});

describe("a faulted page settles to a visible, retryable outcome (review round 4)", () => {
  /**
   * The reviewer's point: a task that faults must not be silently counted as processed, and the
   * runner must not throw while trying to record the failure. The previous code passed a partial
   * dependency object through an unsafe cast; `recordPageFailure` then called the missing
   * `logEvent`, threw, and the error was swallowed by a `.catch`, so nothing was recorded at all.
   *
   * A throwing prompt loader makes every page fault before any model call, which is the cheapest
   * faithful fault.
   */
  it("a page whose task faults is recorded as failed and can be retried", async () => {
    const f = await setup();
    try {
      // Open ONCE with a faulting prompt loader. Calling `open` a second time on an
      // already-open session upgrades `deps`, which is a different path; the fault must be in
      // the dependencies from the start for this test to be about faulting.
      // ONE dependency object, so `resolveTarget` and the deps belong to the same fixture.
      const faulting = f.runnableDeps();
      const faultingOpen = await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: {
          ...faulting,
          loadPrompt: async () => {
            throw new Error("synthetic prompt fault");
          },
        },
        resolveTarget: faulting.resolveTarget,
        resolveApiKey: async () => "sk-synthetic-dummy-key",
      });
      expect(faultingOpen).toEqual({ opened: true });

      const progress = await f.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-fault",
        questionPages: [1],
        schemePages: [],
        questionSha256: f.questionSha256,
        schemeSha256: f.schemeSha256,
        pageRanges: { question: "1", scheme: null },
      });

      // The page did not silently vanish: it is counted as failed.
      expect(progress.pagesFailed).toBeGreaterThanOrEqual(1);
      // `pagesDone` counts PROCESSED pages, so a faulted page is one done AND one failed
      // (owner §23.1). What must not happen is a page vanishing, or being counted as a success:
      // the failure is visible here and the success count derived by the UI is zero.
      const faultPage = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(faultPage?.status).toBe("failed");
      expect(faultPage?.error?.code).toBe("missing_role_prompt");
      expect(progress.pagesDone - progress.pagesFailed).toBe(0);
      expect(progress.status).not.toBe("complete");

      // And the failure is a real record the user can see and retry, not an empty page.
      const page = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(page).not.toBeNull();
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBeTruthy();
      // Describe what actually happened, then assert the part that matters: the fault became a
      // VISIBLE record rather than a silently absorbed page.
      // No model call was made, so nothing was paid for.
      expect(f.calls).toHaveLength(0);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});

describe("state and retry agree about staleness (review round 5, finding 1)", () => {
  /**
   * The reviewer reproduced this in the real service: a one-page run failed, then saving ALL
   * pages (`{question: null, scheme: null}`) made `analysis:state` say `stale`, but retry still
   * called the stub and marked the old run complete.
   *
   * The cause was that `{null, null}` is a legitimate selection ("All") AND the initial value, so
   * retry treated an explicitly saved All as "never recorded" and skipped the comparison. State
   * and retry now share one comparison keyed on an explicit saved flag.
   */
  it("narrow -> All is stale, and retry is refused with zero calls", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-narrow", questionPages: [1], questionRange: "1" });

      // The user widens the selection to ALL pages. This IS a change from "1".
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });

      // State must call the run stale.
      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.stale).toBe(true);
      expect(state.staleReasons).toContain("page_range_changed");

      // And retry must refuse it, with no model call.
      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-narrow-2",
        }),
      ).rejects.toThrow(/selection changed/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("All -> narrow is stale, and retry is refused with zero calls", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      // A run made with ALL pages selected.
      await f.startRun({ runId: "run-all", questionPages: [1, 2, 3], questionRange: null });

      // The user narrows to one page.
      await f.service.setPageRanges(SUBJECT, SESSION, { question: "1", scheme: null });

      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.stale).toBe(true);

      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-all-2",
        }),
      ).rejects.toThrow(/selection changed/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("an UNCHANGED All selection is not stale, and a repair is allowed", async () => {
    // The complement: if the flag is confused, the fix would refuse every retry after an
    // explicit All, which is the opposite failure.
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-all-2", questionPages: [1], questionRange: null });
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });

      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.stale).toBe(false);

      f.setFailing(false);
      const before = f.calls.length;
      await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-all-3",
      });
      // Allowed, and exactly one call: the repair actually ran.
      expect(f.calls.length - before).toBe(1);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});

describe("two overlapping retries: exactly one wins, the loser changes nothing (review round 6)", () => {
  /**
   * The reviewer reproduced this with a controlled pause in the real service: two pages had
   * failed, retry A (`q:01`) was held at its first snapshot, retry B (`q:02`) reached its bitmap
   * request, then A was released. A correctly reported "already in progress" — but had ALREADY
   * replaced `session.selected`, so B's valid bitmap was rejected as `page_out_of_range`.
   *
   * The fix claims the run slot synchronously before the preflight's first await, so the loser
   * throws having mutated nothing. These tests assert that outcome directly, on the state the
   * product reads, rather than by re-deriving it from a model-call count.
   */
  it("a second retry started while the first is in preflight is refused, and the first still runs", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      // Two pages fail, so both are retryable.
      const seeded = await f.startRun({
        runId: "run-two",
        questionPages: [1, 2],
        questionRange: "1-2",
      });
      expect(seeded.pagesFailed).toBe(2);

      f.setFailing(false);

      // Start A. Its claim is taken synchronously, so it already owns the slot the moment this
      // call begins — no pause hook is needed, and no sleep decides the outcome.
      const a = f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-two-a",
      });

      // B arrives while A is in preflight. It must be refused with nothing changed.
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:02",
          runId: "run-two-b",
        }),
      ).rejects.toThrow(/already in progress/);

      // A completes normally: the refusal did not disturb it.
      const progress = await a;
      expect(progress.runId).toBe("run-two");
      // A repaired q:01 and left q:02's failed record alone.
      const repaired = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(repaired?.status).toBe("committed");
      const untouched = await f.service.readPage(SUBJECT, SESSION, "q:02");
      expect(untouched?.status).toBe("failed");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("the LOSER's bitmap is still accepted, because the winner's selection is intact", async () => {
    // This is the concrete symptom the reviewer saw: B's bitmap rejected as `page_out_of_range`
    // because A had replaced the selection with its own single page.
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-sel", questionPages: [1, 2], questionRange: "1-2" });
      f.setFailing(false);

      const a = f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-sel-a",
      });
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:02",
          runId: "run-sel-b",
        }),
      ).rejects.toThrow(/already in progress/);
      await a;

      // After the winner's run has settled, the page that was selected for A must not have been
      // left behind as a narrower "active selection" that refuses other pages forever.
      const before = f.calls.length;
      const second = await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:02",
        runId: "run-sel-c",
      });
      expect(second.runId).toBe("run-sel");
      // The second repair actually ran (a model call was made for q:02), proving its bitmap was
      // accepted rather than refused as out of range.
      expect(f.calls.length).toBeGreaterThan(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("Start during a retry preflight is refused, and the retry still completes", async () => {
    // The reviewer also asked for Start-versus-retry coverage. `start` claims through the same
    // slot, so whichever arrives first wins and the other changes nothing.
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-mixed", questionPages: [1], questionRange: "1" });
      f.setFailing(false);

      const retrying = f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-mixed-r",
      });

      await expect(
        f.startRun({ runId: "run-mixed-s", questionPages: [1, 2, 3], questionRange: "1-3" }),
      ).rejects.toThrow(/already in progress/);

      const progress = await retrying;
      expect(progress.runId).toBe("run-mixed");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});

it("never jumps selection gaps or failed physical predecessors for context", async () => {
  const f = await setup({ respond:(slot,n) => slot === "scheme" && n === 2 ? "" : visionReply({
    ...visionPage(slot === "question" ? slot : "scheme", { unitId: `${n}(a)` }),
    ...(slot === "question" ? { sectionInstruction: "Answer all questions." } : {}),
  }) });
  try {
    await f.openForWork();
    await f.startRun({runId:"gap",questionPages:[1,3],schemePages:[1,2,3],questionRange:"1,3",schemeRange:"1-3"});
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1","question:3"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1","scheme:2","scheme:2","scheme:3"]);
    expect(Object.fromEntries(f.calls.map((call, i) => [call, f.contexts[i]]))).toEqual({
      "question:1": [null,null], "question:3": [null,null], "scheme:1": [null,null],
      "scheme:2": ["1(a)","BAHAGIAN A"], "scheme:3": [null,null],
    });
    expect(f.sectionContexts).toEqual(f.calls.map(() => undefined));
  } finally { await f.close(); }
});

it("carries an instruction-only page's section evidence across committed question pages only", async () => {
  const instruction = "Answer all questions.";
  const f = await setup({ respond: (slot, n) => {
    if (slot === "scheme") return visionReply(visionPage("scheme", { unitId: `${n}(a)` }));
    if (n === 1) return visionReply({ ...visionPage("question"), pageKind: "cover_or_blank", units: [], openUnitAtPageEnd: null, sectionInstruction: instruction });
    return visionReply({ ...visionPage("question", { unitId: `${n-1}(a)` }), sectionInstruction: n === 2 ? instruction : null });
  } });
  try {
    await f.openForWork();
    await f.startRun({runId:"section-context", questionPages:[1,2,3], schemePages:[1], questionRange:"1-3", schemeRange:"1"});
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1","question:2","question:3"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1"]);
    expect(Object.fromEntries(f.calls.map((call, i) => [call, f.sectionContexts[i]]))).toEqual({
      "question:1": undefined, "question:2": instruction, "question:3": instruction, "scheme:1": undefined,
    });
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    expect(await harness.snapshot(PageAnalysisDoc, pageDocKey("section-context", "q:03"), ctx)).toMatchObject({sectionInstruction:null});
  } finally { await f.close(); }
});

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
