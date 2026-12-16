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
const original: SchemeContent = { schemeText: "Original [1]", schemeMaxMarks: 1 };
const corrected: SchemeContent = { schemeText: "**Corrected** [2]", schemeMaxMarks: 2 };
const edited: SchemeContent = { ...corrected, schemeText: "**Reviewed** [2]" };
const reply = (unitId = address.unitId) => JSON.stringify({ unitId, ...corrected, requiresVisualGrading: true });
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=", "base64")).buffer;
const pieces: SchemeRead["pieces"] = [
  { pageNumber: 1, box: [0, 0.75, 1, 0.25], bytes: png, pixelWidth: 1, pixelHeight: 1 },
  { pageNumber: 2, box: [0, 0, 1, 0.25], bytes: png, pixelWidth: 1, pixelHeight: 1 },
];
const request: SchemeRead = { ...address, pieces };
const services: SessionAnalysisService[] = [];
afterEach(async () => { for (const s of services.splice(0)) await s.closeAll(); });

async function fixture(matched = false, withScheme = true) {
  const paths = appPaths(await trackTempDir("manual-scheme-"));
  const dir = sessionDir(paths, ids.subjectId, ids.sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), "%PDF-1.4 question fixture");
  if (withScheme) await writeFile(join(dir, "scheme.pdf"), "%PDF-1.4 scheme fixture");
  const service = new SessionAnalysisService(paths);
  services.push(service);
  const open = async () => {
    const ready = service.beginAgentLogVisit(ids.subjectId, ids.sessionId, sender);
    await service.ensureOpenForRead(ids.subjectId, ids.sessionId);
    ready();
  };
  await open();
  const harness = await service.harnessForTest(ids.subjectId, ids.sessionId);
  const [questionSha256, schemeSha256] = await Promise.all([sha256File(join(dir,"question.pdf")), withScheme ? sha256File(join(dir,"scheme.pdf")) : null]);
  const part = (unitId: string): PageUnit => ({ unitId, isContinuation: false, questionText: null, box: null, questionMarks: null,
    schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
  await harness.commit(async tx => {
    Object.assign(await tx.doc(AnalysisManifestDoc), { runId: ids.runId, status: "complete_with_failures", questionSha256, schemeSha256, pageKeys: withScheme ? ["q:01", "s:01", "s:02"] : ["q:01"] });
    Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01"), {
      runId: ids.runId, status: "committed", slot: "question", pageKind: "question", pageNumber: 1,
      units: ["1(a)","1(b)"].map((unitId,i) => ({ ...part(unitId), questionText: `Question ${unitId}`, questionMarks: 2, box: [0, i * 0.5, 1, 0.25] })),
    });
    Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01"), {
      runId: ids.runId, status: "committed", slot: "scheme", pageKind: "scheme", pageNumber: 1,
      units: ["1(a)", ...(matched ? ["1(b)"] : [])].map(unitId => ({ ...part(unitId), ...original, box:[.1,.1,.8,.2] })),
    });
    Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:02"),"s:02"), {
      runId: ids.runId, status: "failed", slot: "scheme", pageNumber: 2,
    });
  },ctx);
  const read = (unitId = address.unitId) => service.readUnit(ids.subjectId,ids.sessionId,unitId);
  return { service, dir, open, read };
}

describe("manual scheme repair session boundary", () => {
  it("writes, validates and restores a local rubric on a question-only run", async () => {
    const f = await fixture(false, false);
    const preview = await f.service.prepareSchemeRepair(address, sender);
    expect(preview.content).toEqual({ schemeText: "", schemeMaxMarks: 2 });
    const apply = (content: SchemeContent) => f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content }, sender, false);
    await expect(apply({ ...edited, schemeMaxMarks: 1.5 })).rejects.toThrow();
    await expect(apply({ ...edited, schemeMaxMarks: 3 })).rejects.toThrow(/Confirm/);
    await apply(edited);
    expect(await f.read()).toMatchObject({ manualScheme: { entry: "text", regions: [], content: edited }, marks: { maximum: 2 } });
    await expect(apply(edited)).rejects.toThrow();
    expect((await f.service.prepareSchemeRepair(address, sender)).content).toEqual(edited);
    await f.service.changeSchemeRepair(address, sender, true);
    expect((await f.read())?.manualScheme).toBeUndefined();
    const invoke = vi.fn();
    await expect(f.service.readSchemeRepair(request, sender, invoke)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });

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
    expect(await f.read()).toMatchObject({ questionMarks: 2, driftFlags: [] });
    expect((await f.read())?.marks).toBeUndefined();
    await h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = "complete"; }, ctx);
    expect(await f.read()).toMatchObject({ marks: { status: "conflict", maximum: null, questionMaximum: 2, schemeMaximum: 1 } });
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
    const after = await f.read();
    expect(after?.manualScheme).toBeUndefined();
    expect(after?.questionText).toBe(before?.questionText);
    await h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = "complete_with_failures"; }, ctx);
    expect(await f.read()).toEqual(before);
    expect((await h.inspect(ctx)).scheduling).toBe("paused");
  });
  it("preserves Markdown verbatim across preview and edits", async () => {
    const f = await fixture();
    const content = { ...corrected, schemeText: "M1: **Corrected** [1]\nOR <u>Equivalent</u> [1]\nREJECT other answers." };
    const preview = await f.service.readSchemeRepair(request, sender, async () => JSON.stringify({ unitId: address.unitId, ...content, requiresVisualGrading: true }));
    expect(preview.content).toEqual(content);
    expect(preview.requiresVisualGrading).toBe(true);
    await f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content }, sender, false);
    expect((await f.read())?.manualScheme?.content).toEqual(content);
    expect((await f.read())?.rubric?.schemeText).toBe(content.schemeText);
  });
  it("replaces automatic visual classification and regions only on Apply, then restores them", async () => {
    const f = await fixture(true);
    const h = await f.service.harnessForTest(ids.subjectId, ids.sessionId);
    await h.commit(async tx => {
      const s = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      s.units[1]!.requiresVisualGrading = true;
    },ctx);
    const before = await f.read();
    expect(before).toMatchObject({requiresVisualGrading:true,questionRequiresVisualGrading:false,schemeRegions:[{pageNumber:1,box:[.1,.1,.8,.2]}]});
    await expect(f.service.readSchemeRepair(request,sender,async () => JSON.stringify({unitId:address.unitId,...corrected}))).rejects.toThrow();
    const preview = await f.service.readSchemeRepair(request,sender,async () => JSON.stringify({unitId:address.unitId,...corrected,requiresVisualGrading:false}));
    expect(await f.read()).toEqual(before);
    await f.service.changeSchemeRepair({...address,previewId:preview.previewId,content:edited,confirmMaximumConflict:true},sender,false);
    expect(await f.read()).toMatchObject({requiresVisualGrading:false,manualScheme:{requiresVisualGrading:false},schemeRegions:pieces.map(({pageNumber,box})=>({pageNumber,box}))});
    await f.service.changeSchemeRepair(address,sender,true);
    expect(await f.read()).toEqual(before);
  });
  it("requires explicit confirmation for conflicting printed maxima and restores original evidence", async () => {
    const f = await fixture(true);
    const before = await f.read();
    expect(before?.marks).toMatchObject({ status: "conflict", maximum: null, questionMaximum: 2, schemeMaximum: 1 });
    const preview = await f.service.readSchemeRepair(request, sender, async () => reply());
    const apply = { ...address, previewId: preview.previewId, content: edited };
    await expect(f.service.changeSchemeRepair(apply, sender, false)).rejects.toThrow();
    await expect(f.service.changeSchemeRepair({ ...apply, confirmMaximumConflict: false }, sender, false)).rejects.toThrow();
    await expect(f.service.changeSchemeRepair({ ...apply, content: { ...edited, schemeMaxMarks: null }, confirmMaximumConflict: true }, sender, false)).rejects.toThrow();
    expect(await f.read()).toEqual(before);
    await f.service.changeSchemeRepair({ ...apply, confirmMaximumConflict: true }, sender, false);
    expect(await f.read()).toMatchObject({ marks: { status: "resolved", maximum: 2, source: "manual" }, manualScheme: { confirmMaximumConflict: true } });
    expect((await f.service.readPage(ids.subjectId, ids.sessionId, "s:01"))?.units.find(u => u.unitId === address.unitId)?.schemeMaxMarks).toBe(1);
    await f.service.changeSchemeRepair(address, sender, true);
    expect(await f.read()).toEqual(before);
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
    expect(await f.read()).toMatchObject({ rubric: { schemeText: edited.schemeText }, requiresVisualGrading: true, schemeRegions: pieces.map(({pageNumber,box}) => ({pageNumber,box})), manualScheme: { requiresVisualGrading: true, regions: pieces.map(({pageNumber,box}) => ({pageNumber,box})), content: edited } });
    expect(await f.read("1(a)")).toEqual(neighbor);
    await expect(f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: corrected },sender,false)).rejects.toBeDefined();
    await f.service.close(ids.subjectId,ids.sessionId);
    await f.open();
    expect(await f.read()).toMatchObject({ rubric: { schemeText: edited.schemeText } });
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
    await expect(f.service.changeSchemeRepair({ ...address, previewId: preview.previewId, content: { ...edited, schemeText: "" } },sender,false)).rejects.toBeDefined();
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
    expect(await f.read()).toMatchObject({ rubric: { schemeText: original.schemeText } });
    expect((await f.read())?.manualScheme).toBeUndefined();
  });
});

describe("manual question repair session boundary", () => {
  const q = { ...ids, unitId: null };
  const content = { printedUnitId: "2(a)", questionText: "State a property. [1]", questionMarks: 1 };
  const questionReply = (c = content) => JSON.stringify({ units: [{ ...c, requiresVisualGrading: false, contextComplete: true }] });
  const regions = pieces.map(({pageNumber,box}) => ({pageNumber,box}));
  async function setup() {
    const f = await fixture(true);
    const h = await f.service.harnessForTest(ids.subjectId, ids.sessionId);
    await h.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.pageKeys = ["q:01","q:02","s:01","s:02"];
      Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:02"),"q:02"), {runId:ids.runId,slot:"question",pageNumber:2,status:"failed"});
      const scheme = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      scheme.units.push({...scheme.units[0]!,unitId:"2(a)"});
    },ctx);
    return {...f,h};
  }
  it("binds metadata-only answer spaces to a repair preview and persists them without source images",async()=>{
    const f = await setup();
    const invoke = vi.fn(async()=>questionReply());
    const answerSpaceRegions = [{pageNumber:2,box:[0,.3,1,.4] as [number,number,number,number]}];
    await expect(f.service.readQuestionRepair({...q,pieces,answerSpaceRegions:[{pageNumber:1,box:[0,.1,1,.1]}]},sender,invoke)).rejects.toBeDefined();
    expect(invoke).not.toHaveBeenCalled();
    const preview = await f.service.readQuestionRepair({...q,pieces,answerSpaceRegions},sender,invoke);
    expect(preview.answerSpaceRegions).toEqual(answerSpaceRegions);
    expect(invoke).toHaveBeenCalledTimes(1);
    await expect(f.service.changeQuestionRepair({...q,previewId:preview.previewId,content,answerSpaceRegions:[]},sender,false)).rejects.toBeDefined();
    await f.service.changeQuestionRepair({...q,previewId:preview.previewId,content,answerSpaceRegions},sender,false);
    const added = (await f.service.readUnits(ids.subjectId,ids.sessionId)).find(u=>u.manualQuestion)!;
    expect(added).toMatchObject({manualQuestion:{answerSpaceRegions},answerSpaces:[{pageKey:"q:02",pageNumber:2,box:answerSpaceRegions[0]!.box}]});
    const address = {...q,unitId:added.unitId};
    const retained = await f.service.readQuestionRepair({...address,pieces},sender,invoke);
    expect(retained.answerSpaceRegions).toEqual(answerSpaceRegions);
    await f.service.changeQuestionRepair({...address,previewId:retained.previewId,content},sender,false);
    expect((await f.service.readUnits(ids.subjectId,ids.sessionId)).find(u=>u.unitId===added.unitId)?.answerSpaces).toEqual(added.answerSpaces);
    const cleared = await f.service.readQuestionRepair({...address,pieces,answerSpaceRegions:[]},sender,invoke);
    await f.service.changeQuestionRepair({...address,previewId:cleared.previewId,content},sender,false);
    expect((await f.service.readUnits(ids.subjectId,ids.sessionId)).find(u=>u.unitId===added.unitId)?.answerSpaces).toEqual([]);
  });
  it("adds a missed question across failed pages with optional stimulus, keeps source status, survives reopen and suppresses retry duplicates", async () => {
    const f = await setup();
    const invoke = vi.fn(async () => questionReply());
    const request = {...q,pieces,stimulusPieces:[pieces[0]!]};
    const before = await f.service.readPage(ids.subjectId,ids.sessionId,"q:01");
    const preview = await f.service.readQuestionRepair(request,sender,invoke);
    expect(await f.service.readPage(ids.subjectId,ids.sessionId,"q:01")).toEqual(before);
    await f.service.changeQuestionRepair({...q,previewId:preview.previewId,content},sender,false);
    const read = () => f.service.readUnits(ids.subjectId,ids.sessionId);
    const added = (await read()).find(u=>u.manualQuestion)!;
    expect(added).toMatchObject({printedUnitId:"2(a)",manualQuestion:{regions,stimulusRegions:[regions[0]]},rubric:{schemeText:original.schemeText},marks:{maximum:1}});
    expect((await f.service.readPage(ids.subjectId,ids.sessionId,"q:02"))?.status).toBe("failed");
    await f.service.close(ids.subjectId,ids.sessionId);
    await f.open();
    expect((await read()).find(u=>u.manualQuestion)).toEqual(added);
    const h = await f.service.harnessForTest(ids.subjectId,ids.sessionId);
    await h.commit(async tx => {
      const first = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01");
      const recovered = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:02"),"q:02");
      Object.assign(recovered,{status:"committed",pageKind:"question",units:["2(a)","2(b)"].map(unitId=>({...first.units[0]!,unitId}))});
    },ctx);
    expect((await read()).filter(u=>u.fragments.length).map(u=>u.printedUnitId??u.unitId)).toEqual(["1(a)","1(b)","2(a)","2(b)"]);
    expect((await read()).find(u=>u.manualQuestion)?.unitId).toBe(added.unitId);
    await f.service.changeQuestionRepair({...ids,unitId:added.unitId},sender,true);
    expect((await read()).some(u=>u.manualQuestion)).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("fixes the printed ID without replacing internal identity, then restores the original pairing", async () => {
    const f = await setup();
    const before = await f.read();
    const neighbor = await f.read("1(a)");
    const preview = await f.service.readQuestionRepair({...address,pieces},sender,async()=>questionReply());
    await f.service.changeQuestionRepair({...address,previewId:preview.previewId,content},sender,false);
    expect(await f.read()).toMatchObject({unitId:address.unitId,printedUnitId:"2(a)",marks:{maximum:1}});
    expect(await f.read("1(a)")).toEqual(neighbor);
    await f.service.changeQuestionRepair(address,sender,true);
    expect(await f.read()).toMatchObject({unitId:address.unitId,questionText:before!.questionText,rubric:before!.rubric});
    expect((await f.read())?.manualQuestion).toBeUndefined();
    expect((await f.read())?.questionRepairRevision).toBeDefined();
  });
  it("rejects multiple units, duplicate IDs, edited collisions, invalid selections and stale previews", async () => {
    const f = await setup();
    const read = {...q,pieces};
    const invoke = vi.fn(async()=>questionReply());
    await expect(f.service.readQuestionRepair({...read,pieces:[pieces[1]!,pieces[0]!] },sender,invoke)).rejects.toBeDefined();
    expect(invoke).not.toHaveBeenCalled();
    await expect(f.service.readQuestionRepair(read,sender,async()=>JSON.stringify({units:[content,content]}))).rejects.toMatchObject({message:"Select one question at a time"});
    await expect(f.service.readQuestionRepair(read,sender,async()=>questionReply({...content,printedUnitId:"1 (a)"}))).rejects.toMatchObject({message:"Question already exists — use Fix question on that question"});
    const preview = await f.service.readQuestionRepair(read,sender,invoke);
    await expect(f.service.changeQuestionRepair({...q,previewId:preview.previewId,content:{...content,printedUnitId:"1(b)"}},sender,false)).rejects.toBeDefined();
    await f.h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = "running"; },ctx);
    await expect(f.service.changeQuestionRepair({...q,previewId:preview.previewId,content},sender,false)).rejects.toBeDefined();
    await expect(f.service.readQuestionRepair(read,sender,invoke)).rejects.toBeDefined();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe("v4 manual repair session boundary", () => {
  it("adds independent same-label units from review, binds explicit scheme repair, preserves identity and reopens", async () => {
    const f = await fixture();
    const h = await f.service.harnessForTest(ids.subjectId, ids.sessionId);
    const inputDigest = "d".repeat(64);
    await h.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      Object.assign(m, { extractionVersion: 4, structure: {
        state:"review",code:"structure_invalid",canRetry:false,inputDigest,promptHash:"a".repeat(64),routeHash:"b".repeat(64),
        pageCounts:{question:1,scheme:2},projection:{version:4,inputDigest,units:[],groups:[],reviewRegions:[],sourceToUnit:{},pairing:"unknown"},
      }});
    },ctx);
    const read = () => f.service.readUnits(ids.subjectId,ids.sessionId);
    const content = {printedUnitId:"Ⅱ (甲)",questionText:"State the property",questionMarks:2};
    const readReply = (c = content) => JSON.stringify({units:[{...c,requiresVisualGrading:false,contextComplete:true}]});
    const first = {...pieces[0]!,box:[0,0,1,.25] as [number,number,number,number]};
    const second = {...first,box:[0,.5,1,.25] as [number,number,number,number]};
    const add = async (piece: typeof first) => {
      const q = {...ids,unitId:null,pieces:[piece]};
      const p = await f.service.readQuestionRepair(q,sender,async()=>readReply());
      await f.service.changeQuestionRepair({...q,previewId:p.previewId,content},sender,false);
    };
    await add(first);
    const added = (await read())[0]!;
    expect(added.unitId).toMatch(/^unit_[a-f0-9]{64}$/);
    expect(added.structureReview).toBe("manual_scheme_required");
    await add(second);
    const units = await read();
    expect(units.map(u=>u.printedUnitId)).toEqual([content.printedUnitId,content.printedUnitId]);
    expect(new Set(units.map(u=>u.unitId)).size).toBe(2);
    const target = {...ids,unitId:added.unitId};
    const preview = await f.service.readSchemeRepair({...target,pieces:[pieces[0]!]},sender,async()=>JSON.stringify({unitId:target.unitId,schemeText:"Explicit marking scheme",schemeMaxMarks:3,requiresVisualGrading:false}));
    await expect(f.service.changeSchemeRepair({...target,previewId:preview.previewId,content:preview.content},sender,false)).rejects.toThrow();
    await f.service.changeSchemeRepair({...target,previewId:preview.previewId,content:preview.content,confirmMaximumConflict:true},sender,false);
    const graded = await f.read(added.unitId);
    expect(graded).toMatchObject({unitId:added.unitId,rubric:{contractVersion:4,schemeText:"Explicit marking scheme"},marks:{status:"resolved",maximum:3,source:"manual"}});
    expect(graded?.structureReview).toBeUndefined();
    await f.service.close(ids.subjectId,ids.sessionId);
    await f.open();
    expect(await f.read(added.unitId)).toEqual(graded);
    const changed = {...content,printedUnitId:"Ⅲ (乙)"};
    const fix = await f.service.readQuestionRepair({...target,pieces:[first]},sender,async()=>readReply(changed));
    await f.service.changeQuestionRepair({...target,previewId:fix.previewId,content:changed},sender,false);
    expect(await f.read(added.unitId)).toMatchObject({unitId:added.unitId,printedUnitId:changed.printedUnitId,structureReview:"manual_scheme_required"});
    expect((await f.read(added.unitId))?.manualScheme).toBeUndefined();
    await f.service.changeQuestionRepair(target,sender,true);
    expect((await read()).map(u=>u.unitId)).not.toContain(added.unitId);
    expect((await read()).map(u=>u.printedUnitId)).toEqual([content.printedUnitId]);
  });
});
