import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { ankiSource } from "@shared/anki.js";
import { requestGate } from "../test-support/loopback.js";
import { answer, durableSetup, ids, rawPage, seedVerifiedUnit } from "../test-support/grading-fixture.js";
import { installHandlers } from "../test-support/analysis-ipc-fixture.js";
import { sessionFile, subjectFile, ankiQueueFile } from "../paths.js";
import { writeJsonAtomic } from "../fs.js";
import { AnkiQueue, selection } from "../anki-queue.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { PageAnalysisDoc } from "./analysis-docs.js";
import { GradeService } from "../grading/grade-task.js";
import type { SessionAnalysisService } from "./session-analysis.js";

import { expect, it, vi } from "vitest";
import type { PracticeDetail } from "@shared/practice.js";
import { practiceAnkiSource } from "./practice-capture.js";

vi.mock("electron", () => ({
  nativeImage: { createFromBuffer: (page: Buffer) => ({
    isEmpty: () => false, toBitmap: () => page, getSize: () => ({ width: 100, height: 100 }),
    crop: (rect: { x: number; y: number }) => ({
      isEmpty: () => false, getSize: () => rect, toBitmap: () => page,
      toPNG: () => Buffer.from([page[0]!, rect.x, rect.y]),
    }),
  }) },
}));

it("crops the saved Practice stem, question and scheme locally without returning whole pages or shared keys", async () => {
  const card = {
    source: {}, latest: { answer: "Attempt" },
    unit: { questionText: "Stem\nQuestion", rubric: { schemeText: "Solution" },
      stimulusSources: [{ pageKey: "q:01", box: [0, 0.1, 0.5, 0.1] }],
      fragments: [{ pageKey: "q:01", box: [0, 0.3, 0.5, 0.1] }],
      schemeRegions: [{ pageNumber: 1, box: [0, 0.6, 0.5, 0.1] }] },
    images: ["q:01", "s:01"].map((pageKey, i) => ({ pageKey, figureId: "source-page-" + pageKey,
      evidenceKind: i ? "scheme" : "question", bytes: new Uint8Array([i]) })),
  } as unknown as PracticeDetail;
  const result = await practiceAnkiSource(card);
  expect(result).toMatchObject({ scheme: "Solution", answer: "Attempt" });
  expect(result.images.map(i => [i.side, ...i.bytes])).toEqual([
    ["front", 0, 0, 10], ["front", 0, 0, 30], ["back", 1, 0, 60],
  ]);
  card.unit.choice = { options: [], key: { id: "B", source: "key" } };
  const mcq = await practiceAnkiSource(card);
  expect(mcq.scheme).toBe("B");
  expect(mcq.images).toHaveLength(2);
});

const allow = () => {};
async function setup() {
  const f = await durableSetup(false, null, true);
  const unitId = await seedVerifiedUnit(f, "auto", { pinned: false, keyed: true, extraWritten: 1 });
  await writeJsonAtomic(subjectFile(f.paths, ids.subjectId), { id: ids.subjectId, name: "Test", settings: {} });
  await writeJsonAtomic(sessionFile(f.paths, ids.subjectId, ids.sessionId), { id: ids.sessionId, subjectId: ids.subjectId, name: "Exam" });
  const service = f.service();
  service.beginAgentLogVisit(ids.subjectId,ids.sessionId,9)();
  const queue = new AnkiQueue(f.paths);
  const enqueue = (input: Parameters<typeof selection>[0]) => service.admitAnki(input, 9, pins => queue.enqueue(pins, allow));
  const next = async () => (await queue.get((await queue.status()).next!.id))!;
  return { ...f, service, queue, enqueue, next, address: { ...ids, unitId } };
}

function raster(service: SessionAnalysisService, gate = Promise.resolve()) {
  const requests: string[] = [];
  service.setPageRequester(request => {
    requests.push(request.pageKey);
    void gate.then(() => service.submitBitmap({ ...request, kind: "image", mimeType: "image/png",
      bytes: rawPage, pixelWidth: 1200, pixelHeight: 1600, senderId: 7,
      sha256: createHash("sha256").update(rawPage).digest("hex") }));
    return 7;
  });
  return requests;
}
const project = (snapshot: import("@shared/practice.js").PracticeSnapshot) => ankiSource(snapshot, "");

it("admits before leaving, borrows a cold reader and checks one selected grade without foreground privileges", async () => {
  const f = await setup();
  const [unit] = await f.service.readUnits(ids.subjectId,ids.sessionId);
  await f.service.voice(ids.subjectId,ids.sessionId).saveChoice({ identity: {}, live: () => true, send: vi.fn() },
    { ...f.address, choice: "A", structureRevision: unit!.structureRevision!, expectedRevision: 0, submissionId: "mcq-save" });
  const row = (await f.grading().startUnit(ids.runId, unit!.unitId, 1, true)).rows[0]!;
  const expectedGrade = { revision: row.revision, digest: row.grade!.gradingInputDigest, committedAt: row.grade!.committedAt };
  const input = { ...ids, rows: [{ unitId: row.unitId, expectedGrade }] };
  const admitted = f.enqueue(input);
  await f.service.withDeparture(ids.subjectId,ids.sessionId, () => f.service.close(ids.subjectId,ids.sessionId));
  expect(await admitted).toBe(1);
  await expect(f.enqueue(input)).rejects.toBeTruthy();
  const cold = f.make();
  const queue = new AnkiQueue(f.paths);
  const item = (await queue.get((await queue.status()).next!.id))!;
  const requests = raster(cold);
  try {
    expect(await cold.consumeAnki(item, allow, project)).toMatchObject({ scheme: "B", images: [{ side: "front" }] });
    expect(requests).toEqual(["q:01"]);
    expect(() => cold.grading(ids.subjectId,ids.sessionId)).toThrow();
    expect(cold.isForeground(ids.subjectId, ids.sessionId)).toBe(false);
    await cold.ensureOpenForRead(ids.subjectId,ids.sessionId);
    const grading = cold.grading(ids.subjectId, ids.sessionId);
    await grading.clear(ids.runId,row.unitId,row.revision,expectedGrade.digest,expectedGrade.committedAt);
    expect(await cold.consumeAnki(item, allow, project)).toBe("changed");
    await grading.startUnit(ids.runId,row.unitId,row.revision,true);
    expect(await cold.consumeAnki(item, allow, project)).toBe("changed");
    expect(f.requests).toHaveLength(0);
  } finally { await cold.closeAll(); }
});

it("keeps a blocked crop alive across leave and re-entry, reuses pages and never reads grades for direct flags", async () => {
  const f = await setup();
  const { service } = f;
  const ipc = installHandlers(service, f.paths, { baseUrl: f.url });
  const gate = requestGate();
  const requests = raster(service, gate.pending);
  const state = vi.spyOn(GradeService.prototype, "state");
  const match = vi.spyOn(GradeService.prototype, "matchesCapture");
  const units = await service.readUnits(ids.subjectId,ids.sessionId);
  const read = vi.spyOn(f.harness, "snapshot");
  try {
    await f.enqueue(f.address);
    await f.enqueue(f.address);
    expect((await f.queue.status()).pending).toBe(1);
    const item = await f.next();
    expect(requests).toEqual([]);
    const work = service.consumeAnki(item, allow, project);
    await vi.waitFor(() => expect(requests).toEqual(["q:01"]));
    expect(await ipc.invoke("analysis:closeHarness", { ...ids, checkOnly: true })).toMatchObject({ captureActive: true, analysisActive: false });
    expect(await ipc.invoke("analysis:closeHarness", { ...ids, keepActiveAnalysis: true })).toMatchObject({ closed: false, captureActive: true });
    expect(service.isForeground(ids.subjectId,ids.sessionId)).toBe(false);
    expect(() => service.voice(ids.subjectId, ids.sessionId)).toThrow();
    expect(() => service.grading(ids.subjectId, ids.sessionId)).toThrow();
    service.beginAgentLogVisit(ids.subjectId,ids.sessionId,9)();
    gate.release();
    expect(await work).toMatchObject({ scheme: "B" });
    expect(await service.consumeAnki(item, allow, project)).toMatchObject({ scheme: "B" });
    // Two shared documents plus request and acceptance checks by the bitmap broker.
    expect(read.mock.calls.filter(([doc]) => Object.is(doc, PageAnalysisDoc))).toHaveLength(4);
    expect(requests).toEqual(["q:01"]);
    expect(state).not.toHaveBeenCalled();
    expect(match).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
    expect(units).toHaveLength(2);
  } finally { gate.release(); vi.restoreAllMocks(); }
});

it("fails closed on changed answers, replaced PDFs and invalid persisted records", async () => {
  const f = await setup();
  await f.enqueue(f.address);
  const item = await f.next();
  const requests = raster(f.service);
  const seed = { runId: ids.runId, unitId: f.address.unitId };
  await f.harness.commit(async tx => {
    (await tx.doc(AnswerDoc, answerKey(seed), seed)).current = { ...answer(), ...seed };
  }, ctx);
  expect(await f.service.consumeAnki(item, allow, project)).toBe("changed");
  await f.queue.finish(item.id, "changed");
  await f.enqueue(f.address);
  await writeFile(join(f.dir, "question.pdf"), "replaced");
  expect(await f.service.consumeAnki(await f.next(), allow, project)).toBe("changed");
  expect(requests).toEqual([]);
  await f.queue.cancel(ids.subjectId, ids.sessionId);
  expect(await f.queue.status()).toMatchObject({pending: 0, failed: 0});
  await writeJsonAtomic(ankiQueueFile(f.paths), { version: 1, items: [{ ...item, sessionId: "../outside" }] });
  await expect(f.queue.status()).rejects.toThrow();
  await expect(f.enqueue(f.address)).rejects.toThrow();
});

it("coalesces identical pending selections without weakening a bulk check and isolates failed rows", async () => {
  const f = await setup();
  const units = await f.service.readUnits(ids.subjectId,ids.sessionId);
  const rows = units.map(({unitId}) => ({unitId, expectedGrade: { revision: 1, digest: "a".repeat(64), committedAt: 1 }}));
  await f.enqueue({ ...ids, rows: [...rows, rows[0]!] });
  await f.enqueue({ ...ids, rows });
  await f.enqueue(f.address);
  expect(await f.queue.status()).toMatchObject({ pending: 3 });
  const first = await f.next();
  expect(first.expectedGrade).toEqual(rows[0]!.expectedGrade);
  expect(await f.queue.finish(first.id,"failed")).toBeNull();
  const second = await f.next();
  expect(second.unitId).toBe(rows[1]!.unitId);
  expect(await f.queue.finish(second.id,"changed")).toEqual({ saved: 0, existing: 0, failed: 2 });
  const direct = await f.next();
  expect(direct.expectedGrade).toBeUndefined();
  expect(await f.queue.finish(direct.id,"existing")).toMatchObject({ existing: 1 });
  expect(await f.queue.status()).toMatchObject({ pending: 0, failed: 2, retryable: 1 });
  expect(await f.queue.status({ kind: "retry", ids: [first.id, second.id] })).toMatchObject({ pending: 1, next: { id: first.id } });
  expect(await f.queue.finish(first.id,"saved")).toMatchObject({ saved: 1 });
  expect(await f.queue.status({ kind: "dismiss", ids: [second.id] })).toEqual({ pending: 0, failed: 0, retryable: 0, failedIds: [] });
});

it("admits and captures a grade-free flag-all batch without reading grades", async () => {
  const f = await setup();
  const units = await f.service.readUnits(ids.subjectId, ids.sessionId);
  const requests = raster(f.service);
  const match = vi.spyOn(GradeService.prototype, "matchesCapture");
  expect(await f.enqueue({ ...ids, rows: units.map(({ unitId }) => ({ unitId })) })).toBe(units.length);
  const first = await f.next();
  expect(first.expectedGrade).toBeUndefined();
  expect(await f.service.consumeAnki(first, allow, project)).toMatchObject({ scheme: "B" });
  expect(await f.queue.finish(first.id, "saved")).toBeNull();
  const second = await f.next();
  expect(second.expectedGrade).toBeUndefined();
  expect(await f.service.consumeAnki(second, allow, project)).toMatchObject({ question: expect.any(String) });
  expect(await f.queue.finish(second.id, "saved")).toEqual({ saved: 2, existing: 0, failed: 0 });
  expect(requests).toEqual(["q:01", "s:01"]);
  expect(match).not.toHaveBeenCalled();
});

it.each(["disable", "shutdown", "delete"])("interrupts a blocked capture on %s without dispatching", async action => {
  const f = await setup();
  await f.enqueue(f.address);
  const item = await f.next();
  const { service } = f;
  const started = vi.fn(() => 7);
  service.setPageRequester(started);
  const work = service.consumeAnki(item, allow, project);
  await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
  if (action === "disable") service.interruptCapture();
  if (action === "shutdown") await service.closeAll(true);
  if (action === "delete") await service.withDeparture(ids.subjectId,ids.sessionId,async () => {
    await service.closeForDeletion(ids.subjectId,ids.sessionId);
    await f.queue.cancel(ids.subjectId,ids.sessionId);
  });
  expect(await work).toBe("busy");
  expect(service.hasActiveCapture(ids.subjectId,ids.sessionId)).toBe(false);
  expect((await f.queue.status()).pending).toBe(action === "delete" ? 0 : 1);
  if (action === "disable") {
    raster(service);
    expect(await service.consumeAnki(item, allow, project)).toMatchObject({ scheme: "B" });
  }
  expect(f.requests).toHaveLength(0);
});

it("rejects a repaired key before rendering and requires a fresh flag", async () => {
  const f = await setup();
  const unit = await f.service.readUnit(ids.subjectId, ids.sessionId, f.address.unitId);
  await f.enqueue(f.address);
  const item = await f.next();
  await f.service.changeSchemeRepair({ ...f.address, entry: "choice", structureRevision: unit!.structureRevision!,
    content: { schemeText: "A", schemeMaxMarks: 1 } }, 9, false);
  const requests = raster(f.service);
  expect(await f.service.consumeAnki(item, allow, project)).toBe("changed");
  expect(requests).toEqual([]);
  await f.queue.finish(item.id, "changed");
  await f.enqueue(f.address);
  expect(await f.service.consumeAnki(await f.next(), allow, project)).toMatchObject({ scheme: "A" });
});

it("keeps answers, drafts and grades available while a crop waits and rejects a replaced answer", async () => {
  const f = await setup();
  const peer = { identity: {}, live: () => true, send: vi.fn() };
  const [choice, written] = await f.service.readUnits(ids.subjectId, ids.sessionId);
  const gate = requestGate();
  const requests = raster(f.service, gate.pending);
  await f.enqueue(f.address);
  const work = f.service.consumeAnki(await f.next(), allow, project);
  try {
    await vi.waitFor(() => expect(requests).toEqual(["q:01"]));
    const voice = f.service.voice(ids.subjectId, ids.sessionId);
    expect(await voice.get(peer, f.address)).toEqual({ answer: null });
    const address = { ...ids, unitId: written!.unitId };
    const draft = await voice.draftGet(peer, address);
    expect(await voice.draftSave(peer, { ...address, expectedRevision: draft.revision,
      structureRevision: draft.structureRevision, text: "Keep this", ink: [] })).toMatchObject({ text: "Keep this" });
    expect(await f.grading().state(ids.runId)).toMatchObject({ rows: [{ unitId: written!.unitId, state: "ungraded" }] });
    expect(await voice.saveChoice(peer, { ...f.address, expectedRevision: 0, structureRevision: choice!.structureRevision!,
      submissionId: "new-choice", choice: "A" })).toMatchObject({ revision: 1 });
    gate.release();
    expect(await work).toBe("changed");
    expect(f.requests).toHaveLength(0);
  } finally { gate.release(); await work; }
});

it("yields a blocked crop to instant grading and resumes the same flag", async () => {
  const f = await setup();
  const [choice] = await f.service.readUnits(ids.subjectId, ids.sessionId);
  await f.service.voice(ids.subjectId, ids.sessionId).saveChoice({ identity: {}, live: () => true, send: vi.fn() },
    { ...f.address, choice: "A", structureRevision: choice!.structureRevision!, expectedRevision: 0, submissionId: "first" });
  await f.enqueue(f.address);
  const item = await f.next();
  const started = vi.fn(() => 7);
  f.service.setPageRequester(started);
  const work = f.service.consumeAnki(item, allow, project);
  try {
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    const result = await f.grading().startUnit(ids.runId, item.unitId, 1, true);
    expect(result.rows[0]?.state).toBe("committed");
    expect(await work).toBe("busy");
    raster(f.service);
    expect(await f.service.consumeAnki(item, allow, project)).toMatchObject({ scheme: "B" });
    expect(f.requests).toHaveLength(0);
  } finally { f.service.interruptCapture(); await work; }
});

it("only retries and dismisses failures in the displayed selection", async () => {
  const f = await setup();
  const [, other] = await f.service.readUnits(ids.subjectId, ids.sessionId);
  await f.enqueue(f.address);
  const first = await f.next();
  await f.queue.finish(first.id, "failed");
  const { failedIds } = await f.queue.status();
  await f.enqueue({ ...ids, unitId: other!.unitId });
  const second = await f.next();
  await f.queue.finish(second.id, "failed");
  expect(await f.queue.status({ kind: "retry", ids: failedIds })).toMatchObject({
    pending: 1, next: { id: first.id }, failedIds: [second.id],
  });
  await f.queue.finish(first.id, "failed");
  expect(await f.queue.status({ kind: "dismiss", ids: failedIds })).toMatchObject({
    pending: 0, failed: 1, retryable: 1, failedIds: [second.id],
  });
});
