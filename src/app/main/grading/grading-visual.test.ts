import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { initialPage } from "../analysis/page-task.js";
import { bindPageObservation } from "../analysis/page-validation.js";
import type { PageDoc } from "../analysis/analysis-docs.js";
import { visionPage } from "../test-support/vision-page.js";
import { linksFor, linksForVisual } from "./grade-task.js";
import type { Box, ManualQuestion, Observation } from "@shared/analysis.js";
import type { IpcRequest } from "@shared/ipc.js";
import { rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { type GradableUnit } from "@shared/gradable-unit.js";
import { prepareGrade, visualGradeRequired, type GradeInput } from "./grader.js";
import { schema, unit, answer, setup, ids, png, rawPage, seedPaper, durableSetup, seedVerifiedUnit } from "../test-support/grading-fixture.js";

describe("v4 verified source grading", () => {
  const box = (y: number): Box => [.1, y, .5, .1];
  const fragment = (markdown: string, y: number, figureRefs: string[] = []): Observation => ({
    printedLabel: null, markdown, box: box(y), kind: "text", marks: null,
    requiresVisualGrading: figureRefs.length > 0, figureRefs,
  });
  function page(slot: "question" | "scheme", pageNumber: number, fragments: Observation[], figure = false): PageDoc {
    const pageKey = (slot === "question" ? "q:" : "s:") + String(pageNumber).padStart(2,"0");
    return {...initialPage({slot,runId:"run",pageNumber,pageKey},1), extractionVersion:4, status:"committed",
      observation:bindPageObservation({version:4,fragments,
        figures:figure ? [{id:"diagram",caption:null,box:box(.7)}] : []}, {slot,runId:"run",pageNumber,attempt:1})};
  }
  const ref = (p: PageDoc, partIndex: number) => ({ pageKey:p.pageKey, pageNumber:p.pageNumber, partIndex,
    fragmentId:p.observation!.fragments[partIndex]!.fragmentId, box:p.observation!.fragments[partIndex]!.box });
  function fixture() {
    const q1 = page("question",1,[fragment("Shared context",.1),fragment("Explain.",.3,["diagram"])],true);
    const q2 = page("question",2,[fragment("Alternate language",.2),fragment("Give a reason.",.4)]);
    const s1 = page("scheme",1,[fragment("First marking point",.1),fragment("Second marking point",.4)]);
    const s2 = page("scheme",2,[fragment("Third marking point",.2,["diagram"])],true);
    const fragments = [ref(q1,1),ref(q2,0),ref(q2,1)], schemeRegions = [ref(s1,0),ref(s1,1),ref(s2,0)];
    const u = unit({printedUnitId:"Opaque label",structureRevision:"revision",questionText:"Shared context\nExplain.\nGive a reason.",
      fragments, stimulusSources:[ref(q1,0)], schemeRegions, requiresVisualGrading:true,
      duplicateSources:[{...ref(q2,0),canonicalFragmentId:ref(q1,1).fragmentId,slot:"question",reason:"bilingual_alias"}],
      rubric:{...unit().rubric!,contractVersion:4,schemeText:"First marking point\nSecond marking point\nThird marking point",
        fragments:schemeRegions.map(({box: _box,...r})=>r)}});
    return {u,pages:[q1,q2,s1,s2]};
  }
  it("deduplicates verified full pages in physical order, with questions before schemes", () => {
    const {u,pages}=fixture();
    const links=linksForVisual(u,[...pages].reverse());
    expect(links.map(l=>[l.evidenceKind,l.pageKey,l.box])).toEqual([
      ["question","q:01",[0,0,1,1]],["question","q:02",[0,0,1,1]],
      ["scheme","s:01",[0,0,1,1]],["scheme","s:02",[0,0,1,1]]]);
    expect(new Set(links.map(l=>l.figureId)).size).toBe(4);
    expect(linksForVisual(u,pages)).toEqual(links);
    expect(prepareGrade(u,answer(),schema).schemeText).toBe(u.rubric!.schemeText);
    expect(()=>prepareGrade({...u,structureReview:"identity_conflict"},answer(),schema)).toThrow(E.GRADE_REVIEW);
    expect(()=>prepareGrade({...u,marks:{...u.marks!,maximum:1.5}},answer(),schema)).toThrow(E.GRADE_REVIEW);
  });
  it("fails closed on wrong observation ID, index, box, lane and rubric order", () => {
    for (const change of [
      (u:GradableUnit)=>{u.fragments[0]!.fragmentId="wrong"},
      (u:GradableUnit)=>{u.fragments[0]!.partIndex=0},
      (u:GradableUnit)=>{u.stimulusSources![0]!.box=box(.2)},
      (u:GradableUnit)=>{u.fragments[0]!.pageKey="s:01"},
      (u:GradableUnit)=>{u.duplicateSources![0]!.canonicalFragmentId="wrong"},
      (u:GradableUnit)=>{u.schemeRegions![0]!.partIndex=1},
      (u:GradableUnit)=>{u.rubric!.fragments.reverse()},
      (u:GradableUnit)=>{u.questionText="Invented"},
    ]) {
      const {u,pages}=fixture(); change(u);
      expect(()=>linksForVisual(u,pages)).toThrow(E.GRADE_IMAGE);
    }
  });
  it("excludes blank detached regions, retains verified visual answer regions and routes them through vision", () => {
    const {u,pages}=fixture();
    const q3 = page("question",3,[
      {...fragment("Answer:",.1),kind:"answer_space"},
      {...fragment("Printed graph grid",.4),kind:"answer_space",requiresVisualGrading:true},
    ]);
    const q4 = page("question",4,[{...fragment("Blank answer",.1),kind:"answer_space"}]);
    const blank = {...ref(q3,0),requiresVisualGrading:false};
    const grid = {...ref(q3,1),requiresVisualGrading:true};
    u.answerSpaces = [blank,grid,{...ref(q4,0),requiresVisualGrading:false}];
    u.requiresVisualGrading = false;
    expect(visualGradeRequired(u,answer(),schema)).toBe(true);
    const links = linksForVisual(u,[...pages,q3,q4]);
    expect(links.filter(l=>l.evidenceKind==="question").map(l=>[l.pageKey,l.box])).toEqual([
      ["q:01",[0,0,1,1]],["q:02",[0,0,1,1]],["q:03",[0,0,1,1]],
    ]);
    expect(links.some(l=>l.pageKey===q4.pageKey)).toBe(false);
    expect(()=>linksForVisual({...u,answerSpaces:[{...grid,requiresVisualGrading:false}]},[...pages,q3])).toThrow(E.GRADE_IMAGE);
    expect(()=>linksForVisual(u,pages)).toThrow(E.GRADE_IMAGE);
    expect(visualGradeRequired({...u,answerSpaces:[blank]},answer(),schema)).toBe(false);
  });
  it("verifies explicit manual geometry before attaching its full pages", () => {
    const {u,pages}=fixture();
    const region={pageNumber:4,box:box(.1)};
    const manualQuestion:ManualQuestion={revision:"r",unitId:u.unitId,originalUnitId:u.unitId,
      regions:[region],stimulusRegions:[],contextComplete:true,requiresVisualGrading:true,
      content:{printedUnitId:"Opaque label",questionText:"Corrected question",questionMarks:1}};
    const corrected:GradableUnit={...u,manualQuestion,questionText:manualQuestion.content.questionText,
      fragments:[{pageKey:"q:04",box:region.box}],duplicateSources:[],
      manualScheme:{revision:"s",regions:[region],content:{schemeText:"Corrected scheme",schemeMaxMarks:1}},
      schemeRegions:[region],rubric:{...u.rubric!,schemeText:"Corrected scheme",fragments:[]}};
    expect(linksForVisual(corrected,pages).map(l=>[l.pageKey,l.box])).toEqual([
      ["q:01",[0,0,1,1]],["q:04",[0,0,1,1]],["s:04",[0,0,1,1]]]);
    expect(()=>linksForVisual({...corrected,fragments:[{pageKey:"q:04",box:box(.2)}]},pages)).toThrow(E.GRADE_IMAGE);
  });
});

describe("Linked diagram evidence", () => {
  it("sends SBP apparatus and graph to both child addresses; printed-label collisions authorize no call", async () => {
    const f = await setup();
    const stemPages = [21,22].map(n => {
      const pageKey = "q:"+n;
      const refs = n === 21 ? ["f1","f2"] : ["f1"];
      const page = { ...initialPage({ slot:"question",runId:"run",pageKey,pageNumber:n },1),
        ...visionPage("question",{unitId:"10",questionMarks:null,stimulusOnly:true,figureRefs:refs,
          questionText:refs.map(id => '<figure id="'+id+'"/>').join(" ")}),status:"committed" as const };
      page.figures = refs.map(id => ({ id, box:[.1,.1,.5,.5],caption:null,sharedAcrossUnits:true }));
      return page;
    });
    const tasks = ["10(a)","10(b)"].map(unitId => visionPage("question",{unitId,questionText:"Explain."}).units[0]!);
    const page = { ...initialPage({ slot:"question",runId:"run",pageKey:"q:23",pageNumber:23 },1),
      ...visionPage("question"),units:tasks,status:"committed" as const };
    for (const {unitId} of tasks) {
      const u = unit({unitId,questionText:[...stemPages.map(p=>p.units[0]!.questionText),"Explain."].join("\n"),
        fragments:[{pageKey:"q:23",box:tasks[0]!.box!}],stimulusSources:stemPages.map(p=>({pageKey:p.pageKey,partIndex:0}))});
      const visualUnit = {...u, requiresVisualGrading:true, schemeRegions:[{pageNumber:1,box:[.1,.2,.7,.3] as [number,number,number,number]}]};
      const scheme = { ...initialPage({slot:"scheme",runId:"run",pageKey:"s:01",pageNumber:1},1),
        ...visionPage("scheme",{unitId,box:visualUnit.schemeRegions[0]!.box}),status:"committed" as const };
      const links = linksForVisual(visualUnit,[...stemPages,page,scheme]);
      expect(links.filter(l=>l.evidenceKind === "question").map(l=>l.pageKey)).toEqual(expect.arrayContaining(["q:21","q:22","q:23"]));
      expect(links.at(-1)?.evidenceKind).toBe("scheme");
      const plan = await f.call.prepare({...f.input,unit:visualUnit,answer:{...f.input.answer,unitId}},links,"fixture");
      await plan.invoke(links.map(l=>({...l,bytes:png,mimeType:"image/png"})),new AbortController().signal,f.report);
      expect(JSON.stringify(f.requests.at(-1)).split(png.toString("base64"))).toHaveLength(links.length+1);
    }
    const count = f.requests.length;
    for (const unitId of ["7(b)", "7(b)@16.2", "11(b)", "11(b)@28.1", "9(a)"]) {
      await expect(f.invoke({...f.input, unit:unit({ unitId,driftFlags:["identity_collision"] }), answer:{...f.input.answer,unitId}}))
        .rejects.toMatchObject({code:E.GRADE_IDENTITY});
    }
    expect(f.requests).toHaveLength(count);
  });
  it("binds inline and shared-only attachments by committed fragment, not merged placeholder count", async () => {
    const f = await setup();
    const pages = [1, 2].map(pageNumber => {
      const pageKey = `q:0${pageNumber}`;
      const p = { ...initialPage({ slot: "question", runId: "run", pageNumber, pageKey }, 1),
        ...visionPage("question", { questionText: pageNumber === 1 ? 'See <figure id="own"/>' : 'Refer to the diagram.',
          figureRefs: pageNumber === 1 ? ["shared", "own"] : ["shared"] }), status: "committed" as const };
      p.figures = p.units[0]!.figureRefs.map(id => ({ id, sharedAcrossUnits: id === "shared", box: [0,0,1,1], caption: null }));
      return p;
    });
    const u = unit({ fragments: pages.map(p => ({ pageKey: p.pageKey, box: p.units[0]!.box! })),
      questionText: pages.map(p => p.units[0]!.questionText).join("\n") });
    const links = linksFor(u, pages);
    expect(links.map(l => [l.pageKey, l.figureId])).toEqual([["q:01", "own"], ["q:01", "shared"], ["q:02", "shared"]]);
    const visualUnit = {...u, requiresVisualGrading:true, schemeRegions:[{pageNumber:1,box:[.1,.2,.7,.3] as [number,number,number,number]}]};
    const scheme = { ...initialPage({slot:"scheme",runId:"run",pageKey:"s:01",pageNumber:1},1),
      ...visionPage("scheme",{box:visualUnit.schemeRegions[0]!.box}),status:"committed" as const };
    const visualLinks = linksForVisual(visualUnit,[...pages,scheme]);
    const plan = await f.call.prepare({ ...f.input, unit: visualUnit }, visualLinks, "fixture");
    const diagrams = visualLinks.map(l => ({ ...l, bytes: png, mimeType: "image/png" as const }));
    const invoke = (images: typeof diagrams) => plan.invoke(images, new AbortController().signal, f.report);
    for (const bad of [diagrams.slice(0, 2), [...diagrams].reverse(), [...diagrams, diagrams[0]!],
      diagrams.map(d => ({ ...d, bytes: Buffer.alloc(0) })), diagrams.map(d => ({ ...d, bytes: Buffer.from("not an image") }))]) {
      await expect(invoke(bad)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    }
    f.setImage(false);
    await expect(invoke(diagrams)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    expect(f.requests).toHaveLength(0);
    f.setImage(true);
    await invoke(diagrams);
    expect(f.requests).toHaveLength(1);
    expect(JSON.stringify(f.requests[0]).split(png.toString("base64"))).toHaveLength(visualLinks.length+1);
    const last = pages[1]!;
    expect(() => linksFor(u, pages.slice(0, 1))).toThrow(E.GRADE_IMAGE);
    for (const text of ['See <figure id="missing"/>', 'See <figure id="shared">']) {
      last.units[0]!.questionText = text;
      expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    }
    last.units[0]!.questionText = "See diagram.";
    last.figures[0]!.sharedAcrossUnits = false;
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    last.figures = [];
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
  });
  it("allows a figure-free continuation with no additional question text without weakening figure validation", () => {
    const pages = [1, 2].map(pageNumber => {
      const pageKey = `q:0${pageNumber}`;
      return { ...initialPage({ slot: "question", runId: "run", pageNumber, pageKey }, 1),
        ...visionPage("question", { questionText: pageNumber === 1 ? "Explain." : null,
          isContinuation: pageNumber === 2, figureRefs: [] }), status: "committed" as const };
    });
    const u = unit({ fragments: pages.map(p => ({ pageKey: p.pageKey, box: p.units[0]!.box! })) });
    const last = pages[1]!;
    expect(linksFor(u, pages)).toEqual([]);
    last.figures = [{ id: "shared", sharedAcrossUnits: true, box: [0, 0, 1, 1], caption: null }];
    expect(linksFor(u, pages)).toEqual([]);
    last.units[0]!.figureRefs = ["shared"];
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    last.units[0]!.questionText = "Refer to the diagram.";
    expect(linksFor(u, pages)).toEqual([{ pageKey: "q:02", figureId: "shared", box: [0, 0, 1, 1] }]);
    last.units[0]!.figureRefs = [];
    last.units[0]!.questionText = null;
    last.units[0]!.isContinuation = false;
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    last.units[0]!.isContinuation = true;
    last.units[0]!.unitId = "2(a)";
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
  });
  it("attaches the original linked bitmap to the single call, or sends nothing", async () => {
    const f = await setup();
    const u = unit({ requiresVisualGrading: true, questionText: 'Explain <figure id="f1"/>', fragments: [{ pageKey: "q:01", box: [.1,.1,.8,.8] }] });
    const input = { ...f.input, unit: u };
    await expect(f.invoke(input)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
    const withImage: GradeInput = { ...input, diagrams: [{ figureId: "source-q", pageKey: "q:01", bytes, mimeType: "image/png", evidenceKind: "question" }, { figureId: "source-s", pageKey: "s:01", bytes, mimeType: "image/png", evidenceKind: "scheme" }] };
    f.setImage(false);
    await expect(f.invoke(withImage)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    expect(f.requests).toHaveLength(0);
    f.setImage(true);
    await f.invoke(withImage);
    expect(f.requests).toHaveLength(1);
    expect(JSON.stringify(f.requests[0])).toContain(bytes.toString("base64"));
  });
  it.each([false, true])("requests committed original diagram through broker, rejects stale replies and attaches once (shared-only=%s)", async sharedOnly => {
    const f = await durableSetup(true);
    if (sharedOnly) await f.harness.commit(async tx => {
      const page = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      page.figures[0]!.sharedAcrossUnits = true;
      page.units[1]!.figureRefs = ["fig1"]; // placed in 1(a), needed to grade 1(b)
      page.units[1]!.requiresVisualGrading = true;
    }, ctx);
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId, sharedOnly ? "1(b)" : undefined);
    await vi.waitFor(() => expect(request?.requestId).toBeTruthy());
    expect(f.requests).toHaveLength(0);
    const r = request!;
    expect(r.pageKey).toBe("q:01");
    const input = { ...r, kind: "image" as const, mimeType: "image/png", bytes: rawPage, pixelWidth: 1200, pixelHeight: 1600, senderId: 7,
      sha256: createHash("sha256").update(rawPage).digest("hex") };
    expect((await f.service().submitBitmap({ ...input, requestId: "stale" })).accepted).toBe(false);
    expect((await f.service().submitBitmap({ ...input, senderId: 8 })).accepted).toBe(false);
    expect((await f.service().submitBitmap(input)).accepted).toBe(true);
    await vi.waitFor(() => expect(request?.pageKey).toBe("s:01"));
    expect(f.requests).toHaveLength(0);
    expect((await f.service().submitBitmap({ ...input, ...request! })).accepted).toBe(true);
    expect((await start).rows.map(r => r.state)).toEqual([sharedOnly ? "ungraded" : "committed", "committed"]);
    expect(f.cropCalls.map(c=>c.trimQuestion)).toEqual(sharedOnly ? [true,true,false] : [true,false]);
    expect(f.requests).toHaveLength(sharedOnly ? 1 : 2);
    expect(JSON.stringify(f.requests[0])).toContain(png.toString("base64"));
    expect(JSON.stringify(f.requests[0])).toContain("Clean scheme source");
    expect(f.requests[0]).toMatchObject({ model:"visual" });
  });
  it("passes verified full pages without crop or trim through the raster broker", async () => {
    const f = await durableSetup();
    const target = await seedVerifiedUnit(f, "subjective");
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId,target);
    for (const pageKey of ["q:01","s:01"]) {
      await vi.waitFor(() => expect(request?.pageKey).toBe(pageKey));
      const input = {...request!,kind:"image" as const,mimeType:"image/png",bytes:rawPage,pixelWidth:1200,pixelHeight:1600,senderId:7,
        sha256:createHash("sha256").update(rawPage).digest("hex")};
      expect((await f.service().submitBitmap(input)).accepted).toBe(true);
    }
    expect((await start).rows.find(r=>r.unitId===target)?.state).toBe("committed");
    expect(f.cropCalls).toEqual([{box:undefined,trimQuestion:false},{box:undefined,trimQuestion:false}]);
    expect(JSON.stringify(f.requests[0])).toContain(rawPage.toString("base64"));
  });
  it("deletion/switch drains bitmap waits without dispatch and rejects late work", async () => {
    const f = await durableSetup(true);
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(request?.requestId).toBeTruthy());
    const other = { ...ids, sessionId: "c".repeat(32) };
    await f.service().withDeparture(ids.subjectId, ids.sessionId, async () => {
      await f.service().closeForDeletion(ids.subjectId, ids.sessionId);
      await rm(f.dir, { recursive: true });
    });
    await start;
    expect(f.service().brokerForTest(ids.subjectId, ids.sessionId)).toBeNull();
    expect(f.requests).toHaveLength(0);
    await seedPaper(f.service(), f.paths, other);
    const next = await f.service().grading(other.subjectId, other.sessionId).state(other.runId);
    expect(next.rows.map(r => r.state)).toEqual(["ungraded", "ungraded"]);
    expect(() => f.grading()).toThrow(E.GRADE_STALE);
    await expect(f.service().submitBitmap({ ...request!, kind: "image", mimeType: "image/png", bytes: png, pixelWidth: 1, pixelHeight: 1,
      sha256: createHash("sha256").update(png).digest("hex"), senderId: 7 })).rejects.toThrow();
    await expect(readdir(f.dir)).rejects.toMatchObject({ code: "ENOENT" });
    expect(f.requests).toHaveLength(0);
  });
});
