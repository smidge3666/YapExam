import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageUnit, SchemeContent, SchemeRead } from "@shared/analysis.js";
import { appPaths, sessionDir } from "../paths.js";
import { sha256File } from "../fs.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { SessionAnalysisService } from "./session-analysis.js";

const ids = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "repair-run" };
const address = { ...ids, unitId: "1(b)" };
const sender = 41;
const original: SchemeContent = { criteria: [{ id: "P", text: "Original", marks: 1 }], scoringRule: "sum_all", selectionInstruction: null, schemeMaxMarks: 1 };
const corrected: SchemeContent = { criteria: [{ id: "P", text: "<b>Corrected</b>", marks: 2 }], scoringRule: "sum_all", selectionInstruction: null, schemeMaxMarks: 2 };
const edited: SchemeContent = { ...corrected, criteria: [{ id: "P", text: "<b>Reviewed</b>", marks: 2 }] };
const reply = (unitId = address.unitId) => JSON.stringify({ unitId, ...corrected });
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=", "base64")).buffer;
const pieces: SchemeRead["pieces"] = [
  { pageNumber: 1, box: [0, 0.75, 1, 0.25], bytes: png, pixelWidth: 1, pixelHeight: 1 },
  { pageNumber: 2, box: [0, 0, 1, 0.25], bytes: png, pixelWidth: 1, pixelHeight: 1 },
];
const request: SchemeRead = { ...address, pieces };
const services: SessionAnalysisService[] = [];
afterEach(async () => { for (const s of services.splice(0)) await s.closeAll(); });

async function fixture(matched = false) {
  const paths = appPaths(await trackTempDir("manual-scheme-"));
  const dir = sessionDir(paths, ids.subjectId, ids.sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), "%PDF-1.4 question fixture");
  await writeFile(join(dir, "scheme.pdf"), "%PDF-1.4 scheme fixture");
  const service = new SessionAnalysisService(paths);
  services.push(service);
  const open = async () => {
    const ready = service.beginAgentLogVisit(ids.subjectId, ids.sessionId, sender);
    await service.ensureOpenForRead(ids.subjectId, ids.sessionId);
    ready();
  };
  await open();
  const harness = await service.harnessForTest(ids.subjectId, ids.sessionId);
  const [questionSha256, schemeSha256] = await Promise.all([sha256File(join(dir,"question.pdf")), sha256File(join(dir,"scheme.pdf"))]);
  const part = (unitId: string): PageUnit => ({ unitId, isContinuation: false, questionText: null, box: null, questionMarks: null,
    schemeMaxMarks: null, trailingParentTotal: null, scoringRule: "unknown", selectionInstruction: null, criteria: [], figureRefs: [] });
  await harness.commit(async tx => {
    Object.assign(await tx.doc(AnalysisManifestDoc), { runId: ids.runId, status: "complete_with_failures", questionSha256, schemeSha256, pageKeys: ["q:01", "s:01", "s:02"] });
    Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01"), {
      runId: ids.runId, status: "committed", slot: "question", pageKind: "question", pageNumber: 1,
      units: ["1(a)","1(b)"].map((unitId,i) => ({ ...part(unitId), questionText: `Question ${unitId}`, questionMarks: 2, box: [0, i * 0.5, 1, 0.25] })),
    });
    Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01"), {
      runId: ids.runId, status: "committed", slot: "scheme", pageKind: "scheme", pageNumber: 1,
      units: ["1(a)", ...(matched ? ["1(b)"] : [])].map(unitId => ({ ...part(unitId), ...original })),
    });
    Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:02"),"s:02"), {
      runId: ids.runId, status: "failed", slot: "scheme", pageNumber: 2,
    });
  },ctx);
  const read = (unitId = address.unitId) => service.readUnit(ids.subjectId,ids.sessionId,unitId);
  return { service, dir, open, read };
}

describe("manual scheme repair session boundary", () => {
  it("withholds automatic marks and drift even after the last page commits, until finalization", async () => {
    const f = await fixture(true);
    const h = await f.service.harnessForTest(ids.subjectId, ids.sessionId);
    await h.commit(async tx => {
      (await tx.doc(AnalysisManifestDoc)).status = "running";
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      q.units[1]!.questionScope = { parentMaxMarks: 2, children: [], requirement: "required", instruction: null };
      (await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "s:02"), "s:02")).status = "committed";
    }, ctx);
    const provisional = await f.service.deriveUnitsAndPairing(ids.subjectId, ids.sessionId, { quiet: true });
    expect(provisional.pairing).toMatchObject({ status: "unknown", coverage: "partial", missingPageKeys: [] });
    expect(await f.read()).toMatchObject({ questionMarks: 2, schemeMaxMarks: 1, driftFlags: [] });
    expect((await f.read())?.marks).toBeUndefined();
    await h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = "complete"; }, ctx);
    expect(await f.read()).toMatchObject({ marks: { maximum: 1, questionMaximum: 2, schemeMaximum: 1 }, driftFlags: ["mark_mismatch", "rubric_undercoverage"] });
  });
  it.each(["running", "stopping", "stopped"] as const)("refuses Read, Apply and Restore while analysis is %s", async status => {
    const f = await fixture();
    const before = await f.read();
    const invoke = vi.fn(async () => reply());
    const preview = await f.service.readSchemeRepair(request, sender, invoke);
    invoke.mockClear();
    const h = await f.service.harnessForTest(ids.subjectId, ids.sessionId);
    await h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = status; }, ctx);
    await expect(f.service.readSchemeRepair(request,sender,invoke)).rejects.toBeDefined();
    await expect(f.service.changeSchemeRepair({...address,previewId:preview.previewId,content:edited},sender,false)).rejects.toBeDefined();
    await expect(f.service.changeSchemeRepair(address,sender,true)).rejects.toBeDefined();
    expect(invoke).not.toHaveBeenCalled();
    expect(await f.read()).toEqual(before);
    expect((await h.inspect(ctx)).scheduling).toBe("paused");
  });
  it("binds read-only scope to the exact preview row and rejects scope inheritance through edits", async () => {
    const f = await fixture();
    const scoped: SchemeContent = { ...corrected, criteria: [
      { id: "P", text: "<b>Corrected</b>", marks: 1, scope: "(i)" },
      { id: "Q", text: "Second", marks: 1, scope: "(ii)" },
      { id: "R", text: "Unknown", marks: 1, scope: null },
    ] };
    const invoke = vi.fn(async () => JSON.stringify({ unitId: address.unitId, ...scoped }));
    const preview = await f.service.readSchemeRepair(request, sender, invoke);
    expect(preview.content).toEqual(scoped);
    const criteria = [
      { ...scoped.criteria[0]!, scope: "(ii)" },
      { ...scoped.criteria[1]!, text: "Replaced", scope: "(ii)" },
      { ...scoped.criteria[2]!, scope: "parent" },
      { id: "New", text: "New", marks: 1, scope: "(i)" },
    ];
    await f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: { ...scoped, criteria } }, sender, false);
    expect((await f.read())?.manualScheme?.content.criteria).toEqual([
      { ...criteria[0], scope: "(i)" }, { ...criteria[1], scope: null },
      { ...criteria[2], scope: null }, { ...criteria[3], scope: null },
    ]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("previews once, saves reviewed edits separately, reopens and restores an unmatched question", async () => {
    const f = await fixture();
    const before = await f.read();
    const neighbor = await f.read("1(a)");
    const invoke = vi.fn(async () => reply());
    const preview = await f.service.readSchemeRepair(request,sender,invoke);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(preview.content).toEqual(corrected);
    expect(await f.read()).toEqual(before);
    await f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: edited },sender,false);
    expect(await f.read()).toMatchObject({ ...edited, manualScheme: { regions: pieces.map(({pageNumber,box}) => ({pageNumber,box})), content: edited } });
    expect(await f.read("1(a)")).toEqual(neighbor);
    await expect(f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: corrected },sender,false)).rejects.toBeDefined();
    await f.service.close(ids.subjectId,ids.sessionId);
    await f.open();
    expect(await f.read()).toMatchObject(edited);
    expect(await f.service.readPage(ids.subjectId,ids.sessionId,"s:02")).toMatchObject({status:"failed"});
    await f.service.changeSchemeRepair(address,sender,true);
    expect(await f.read()).toEqual(before);
    expect(await f.read("1(a)")).toEqual(neighbor);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("refuses wrong-question, invalid image, foreign sender and stale-source requests without changing a matched question", async () => {
    const f = await fixture(true);
    const before = await f.read();
    const invoke = vi.fn(async () => reply());
    await expect(f.service.readSchemeRepair(request,sender+1,invoke)).rejects.toBeDefined();
    await expect(f.service.readSchemeRepair({ ...request, pieces: [pieces[1]!,pieces[0]!] },sender,invoke)).rejects.toBeDefined();
    expect(invoke).not.toHaveBeenCalled();
    await expect(f.service.readSchemeRepair(request,sender,async () => reply("1(a)"))).rejects.toBeDefined();
    expect(await f.read()).toEqual(before);
    const preview = await f.service.readSchemeRepair(request,sender,invoke);
    await expect(f.service.changeSchemeRepair({ ...address, unitId:"1(a)", previewId: preview.previewId, content: edited },sender,false)).rejects.toBeDefined();
    await expect(f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: { ...edited, criteria: [] } },sender,false)).rejects.toBeDefined();
    await writeFile(join(f.dir,"scheme.pdf"),"%PDF-1.4 replaced fixture");
    await expect(f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: edited },sender,false)).rejects.toBeDefined();
    expect(await f.read()).toEqual(before);
  });

  it("aborts a pending read on departure and never commits its late output", async () => {
    const f = await fixture(true);
    const before = await f.read();
    let dispatch!: () => void;
    const started = new Promise<void>(resolve => {dispatch=resolve;});
    const read = f.service.readSchemeRepair(request,sender,async (_unit,signal) => {
      dispatch();
      await new Promise<void>(resolve => { if(signal.aborted) resolve(); else signal.addEventListener("abort",()=>resolve(),{once:true}); });
      return reply();
    });
    const rejected = expect(read).rejects.toBeDefined();
    await started;
    await f.service.withDeparture(ids.subjectId,ids.sessionId,()=>f.service.close(ids.subjectId,ids.sessionId));
    await rejected;
    await f.open();
    expect(await f.read()).toEqual(before);
  });

  it("invalidates a preview when a same-run page repair changes its target evidence", async () => {
    const f = await fixture();
    const preview = await f.service.readSchemeRepair(request,sender,async () => reply());
    const harness = await f.service.harnessForTest(ids.subjectId,ids.sessionId);
    await harness.commit(async tx => {
      const scheme = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:02"),"s:02");
      const first = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      Object.assign(scheme, { status:"committed", pageKind:"scheme", units:[{ ...first.units[0]!, unitId:address.unitId }] });
    },ctx);
    await expect(f.service.changeSchemeRepair({ ...address, previewId:preview.previewId, content:edited },sender,false)).rejects.toBeDefined();
    expect(await f.read()).toMatchObject(original);
    expect((await f.read())?.manualScheme).toBeUndefined();
  });
});
