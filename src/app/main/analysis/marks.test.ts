import { describe, expect, it } from "vitest";
import type { PageAnalysis, PageUnit, PaperSlot, QuestionScope } from "@shared/analysis.js";
import { visionPage } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { deriveAnalysis } from "./pairing.js";
import { resolveMarks } from "./marks.js";

const runId = "markdown-marks";
const unitId = "5(b)";
const child = (label: string, maxMarks: number | null) => ({ label, maxMarks });
const scope = (overrides: Partial<QuestionScope> = {}): QuestionScope => ({
  parentMaxMarks: null, children: [child("(i)", 1), child("(ii)", 3)],
  requirement: "required", instruction: "Answer all the questions.", ...overrides,
});
function page(slot: PaperSlot, n: number, unit: Partial<PageUnit>, open: string | null = null): PageAnalysis {
  const pageKey = `${slot === "question" ? "q" : "s"}:${String(n).padStart(2, "0")}`;
  return { ...initialPage({ slot, pageNumber: n, pageKey, runId }, 1),
    ...visionPage(slot, { unitId, ...unit }), status: "committed", sectionTag: "A", openUnitAtPageEnd: open };
}
const firstText = "(i) **Ecdysis** [1]\n(ii) P1 Explanation 1\nP2 Explanation 2";
const nextText = "P3 Explanation 3\nP4 Explanation 4\nMana-mana 3P\nAny 3P";
const q = (s = scope(), n = 10) => page("question", n, { questionMarks: null, questionScope: s });
const scheme = (schemeText = firstText + "\n" + nextText, cap: number | null = null) => page("scheme", 9, { schemeMaxMarks: cap, schemeText });
function derived(pages: PageAnalysis[], selected = { question: pages.filter(p => p.slot === "question").map(p => p.pageKey), scheme: pages.filter(p => p.slot === "scheme").map(p => p.pageKey) }) {
  return deriveAnalysis(runId, selected, pages);
}
function joined(pages: PageAnalysis[]) { return derived(pages).units.find(u => u.unitId === unitId)!; }
function blank(slot: PaperSlot, n: number, producer: PageAnalysis["producer"] = "local_blank"): PageAnalysis {
  return { ...page(slot, n, {}), producer, units: [], figures: [], transcript: "", pageKind: "cover_or_blank",
    openUnitAtPageEnd: unitId, modelCalls: 0, prompt: null, modelId: null, providerId: null, confidence: null,
    renderSettings: null, requestSettings: null, usage: null, latencyMs: null };
}

describe("visual evidence classification", () => {
  it("ORs every continued question and scheme fragment and retains ordered rectangles", () => {
    const a = page("question", 10, {requiresVisualGrading: false}, unitId);
    const b = page("question", 11, {isContinuation:true,requiresVisualGrading:false});
    const c = page("scheme", 12, {requiresVisualGrading:false,box:[.1,.6,.8,.3]}, unitId);
    const d = page("scheme", 13, {isContinuation:true,requiresVisualGrading:true,box:[.1,.1,.8,.4]});
    const result = joined([d,b,c,a]);
    expect(result).toMatchObject({questionRequiresVisualGrading:false,requiresVisualGrading:true,schemeRegions:[{pageNumber:12,box:[.1,.6,.8,.3]},{pageNumber:13,box:[.1,.1,.8,.4]}]});
    d.units[0]!.requiresVisualGrading = false;
    expect(joined([a,b,c,d]).requiresVisualGrading).toBe(false);
    b.units[0]!.requiresVisualGrading = true;
    expect(joined([a,b,c,d]).requiresVisualGrading).toBe(true);
    delete c.units[0]!.requiresVisualGrading;
    expect(joined([a,b,c,d]).requiresVisualGrading).toBeUndefined();
    delete a.units[0]!.requiresVisualGrading;
    expect(joined([a,b,c,d]).questionRequiresVisualGrading).toBeUndefined();
  });
  it("includes a linked stem's classification, even across physical pages", () => {
    const stem = page("question",2,{unitId:"1",stimulusOnly:true,questionText:"Shared stimulus",questionMarks:null,requiresVisualGrading:true});
    const task = page("question",3,{unitId:"1(a)",questionMarks:2,requiresVisualGrading:false});
    const matching = page("scheme",3,{unitId:"1(a)",schemeMaxMarks:2,requiresVisualGrading:false});
    const read = () => derived([stem,task,matching]).units.find(u=>u.unitId==="1(a)")!;
    expect(read()).toMatchObject({questionRequiresVisualGrading:true,requiresVisualGrading:true,stimulusSources:[{pageKey:"q:02",partIndex:0,box:stem.units[0]!.box}]});
    delete stem.units[0]!.requiresVisualGrading;
    expect(read().requiresVisualGrading).toBeUndefined();
    stem.units[0]!.requiresVisualGrading = false;
    expect(read().requiresVisualGrading).toBe(false);
  });
  it("includes the source fragment of an explicitly linked shared figure", () => {
    const q1 = page("question",1,{unitId:"1(a)",questionText:'1(a) <figure id="f"/>',figureRefs:['f'],requiresVisualGrading:true});
    q1.figures.push({id:'f',caption:null,box:[.1,.1,.2,.1],sharedAcrossUnits:true});
    q1.units.push(...visionPage('question',{unitId:'1(b)',figureRefs:['f'],requiresVisualGrading:false}).units);
    const s = page('scheme',1,{unitId:'1(b)',requiresVisualGrading:false});
    const read = () => derived([q1,s]).units.find(u=>u.unitId==='1(b)')!;
    expect(read()).toMatchObject({requiresVisualGrading:true,questionRequiresVisualGrading:true});
    delete q1.units[0]!.requiresVisualGrading;
    expect(read().requiresVisualGrading).toBeUndefined();
  });
});

describe("verbatim Markdown stitching and independent printed maxima", () => {
  it("distinguishes a page-local child subtotal from the complete required parent maximum", () => {
    const question = q(scope({children:[child("(i)",6),child("(ii)",5),child("(iii)",4)]}));
    const a = page("scheme",9,{schemeText:"(i)\nFirst rubric row\n",schemeMaxMarks:6},unitId);
    const b = page("scheme",10,{schemeText:"(ii)\nSecond rubric row\nMarkah: 5\n(iii)\nThird rubric row\nMarkah: 4",schemeMaxMarks:null,isContinuation:true});
    const captures = structuredClone([a,b]);
    expect(joined([question,a,b])).toMatchObject({marks:{status:"resolved",maximum:15,schemeMaximum:15,childrenMaximum:15},rubric:{completeness:"complete"}});
    expect([a,b]).toEqual(captures);
    for (const bad of [
      {...b,units:[{...b.units[0]!,schemeMaxMarks:14}]},
      {...b,units:[{...b.units[0]!,schemeText:b.units[0]!.schemeText!.replace("Markah: 4","Markah: 3")}]},
      {...b,units:[{...b.units[0]!,schemeText:b.units[0]!.schemeText!+"\nTotal: 14"}]},
    ]) expect(joined([question,a,bad]).marks).toMatchObject({status:"conflict",maximum:null});
  });
  it("links a closed adjacent repeated-label row only with a corroborated required partition", () => {
    const question = q(scope({parentMaxMarks:10,children:[child("(i)",null),child("(ii)",null),child("(iii)",null)]}));
    const a = page("scheme",9,{schemeText:"(b)(i)\nFirst row\n∑ Markah: 3\n(b)(ii)\nSecond row\n∑ Markah: 3",schemeMaxMarks:null});
    const b = page("scheme",10,{schemeText:"(b)(ii)\nThird row",schemeMaxMarks:4,isContinuation:false});
    const captures = structuredClone([a,b]);
    const result = joined([question,a,b]);
    expect(result).toMatchObject({marks:{status:"resolved",maximum:10,schemeMaximum:10},rubric:{completeness:"complete",schemeText:a.units[0]!.schemeText+"\n"+b.units[0]!.schemeText,fragments:[{pageKey:"s:09"},{pageKey:"s:10"}]}});
    expect([a,b]).toEqual(captures);
    const failed = joined([question,a,{...b,status:"failed" as const}]);
    expect(failed.rubric?.fragments.map(f=>f.pageKey)).toEqual(["s:09"]);
    expect(failed.marks?.schemeMaximum).toBeNull();
    for (const invalid of [
      [question,a,{...b,pageNumber:11,pageKey:"s:11"}],
      [question,a,{...b,units:[{...b.units[0]!,schemeMaxMarks:5}]}],
      [question,a,{...b,units:[{...b.units[0]!,schemeText:"(b)(ii)\nSecond row"}]}],
      [question,{...a,units:[{...a.units[0]!,schemeText:a.units[0]!.schemeText!.replace("∑ Markah: 3", "P1 [3]")}]},b],
    ]) expect(joined(invalid).rubric?.completeness).not.toBe("complete");
    expect(joined([q(scope({parentMaxMarks:10,requirement:"optional",children:question.units[0]!.questionScope!.children})),a,b]).rubric?.completeness).toBe("incomplete");
  });
  it("recovers required child maximum and preserves cross-page alternatives, emphasis and language", () => {
    const s1 = page("scheme", 9, { schemeMaxMarks: null, schemeText: firstText }, unitId);
    const s2 = page("scheme", 10, { isContinuation: true, schemeMaxMarks: null, schemeText: nextText });
    const before = structuredClone([s1,s2]);
    const result = joined([q(), s1, s2]);
    expect(result.marks).toMatchObject({ status: "resolved", maximum: 4, source: "children", schemeMaximum: null, childrenMaximum: 4 });
    expect(result.rubric).toMatchObject({ schemeText: firstText + "\n" + nextText, completeness: "complete",
      fragments: [{ pageKey: "s:09", pageNumber: 9, partIndex: 0 }, { pageKey: "s:10", pageNumber: 10, partIndex: 0 }] });
    const { children: _children, shared: _shared, ...resolution } = result.marks!;
    expect(result.rubric?.marks).toEqual(resolution);
    expect([s1,s2]).toEqual(before);
  });
  it("does not compile incompatible text, repeated labels or bilingual alternatives", () => {
    const text = "Method 1\nP1 A [1]\nOR\nMethod 2\nP1 B [1]\nREJECT C\n<u>Mandatory</u>\nTerjemahan";
    expect(joined([q(), scheme(text,4)]).rubric?.schemeText).toBe(text);
    expect(joined([q(), scheme(text,4)]).marks?.maximum).toBe(4);
  });
  it("resolves ordinary printed question fallback, agreement, explicit zero and scheme-only maxima", () => {
    const ordinary = (n: number | null) => page("question", 10, { questionMarks: n });
    expect(joined([ordinary(1),scheme("P1 [1]")]).marks).toMatchObject({ status:"resolved",maximum:1,source:"question",questionMaximum:1 });
    expect(joined([ordinary(2),scheme("P1 [2]",2)]).marks).toMatchObject({status:"resolved",maximum:2,source:"agreement"});
    expect(joined([ordinary(0),scheme("No credit",0)]).marks?.maximum).toBe(0);
    expect(joined([scheme("P1 [2]",2)]).marks).toMatchObject({status:"resolved",maximum:2,source:"scheme"});
  });
  it("preserves disagreements instead of picking a scheme cap", () => {
    const question = q(scope({parentMaxMarks: 5}));
    expect(joined([question,scheme(undefined,6)]).marks).toMatchObject({status:"conflict",maximum:null,questionMaximum:5,schemeMaximum:6,childrenMaximum:4});
    const ordinary = page("question",10,{questionMarks:1});
    const conflict = joined([ordinary,scheme("P1 [2]",2)]);
    expect(conflict.marks).toMatchObject({status:"conflict",maximum:null,questionMaximum:1,schemeMaximum:2});
    expect(conflict.driftFlags).toContain("mark_mismatch");
    const a = page("scheme",9,{schemeText:"M1 [1]",schemeMaxMarks:3},unitId);
    const b = page("scheme",10,{schemeText:"M2 [1]",schemeMaxMarks:4,isContinuation:true});
    expect(joined([q(),a,b]).marks).toMatchObject({status:"conflict",maximum:null,schemeMaximum:null});
  });
  it("does not infer missing, optional, open or conflicted child allocations", () => {
    expect(joined([q(scope({children:[child("(i)",1),child("(ii)",null)]})),scheme()]).marks).toMatchObject({status:"unknown",maximum:null});
    expect(joined([q(scope({requirement:"optional"})),scheme()]).marks?.maximum).toBeNull();
    expect(joined([q(scope({requirement:"optional",parentMaxMarks:3})),scheme()]).marks?.maximum).toBe(3);
    expect(joined([page("question",10,{questionScope:scope()},unitId),scheme()]).marks?.maximum).toBeNull();
    expect(joined([q(scope({children:[...scope().children,child("(i)",2)]})),scheme()]).marks).toMatchObject({status:"conflict",maximum:null});
    const omitted = page("question",10,{questionText:"5(b)(i) Name the process.\n(ii) Explain it.",questionScope:scope({children:[child("(i)",1)]})});
    expect(joined([omitted,scheme()]).marks?.maximum).toBeNull();
  });
  it("recovers a closed required allocation after an empty unclear lead-in, not an optional or disconnected one", () => {
    const instruction = "Jawab semua soalan";
    const a = {...page("question",17,{questionText:"5(b) Shared setup",questionMarks:null,
      questionScope:scope({children:[],requirement:"unclear",instruction:null})},unitId),sectionInstruction:instruction};
    const b = {...page("question",18,{isContinuation:true,questionText:"(i) First [3]\n(ii) Second [2]",questionMarks:5,
      questionScope:scope({children:[child("(i)",3),child("(ii)",2)],instruction:null})}),sectionInstruction:instruction};
    const s1 = page("scheme",13,{schemeText:"(i) P1 [3]",schemeMaxMarks:null},unitId);
    const s2 = page("scheme",14,{isContinuation:true,schemeText:"(ii) P1 [2]",schemeMaxMarks:2});
    const result = joined([a,b,s1,s2]);
    expect(result.questionScope).toMatchObject({complete:true,requirement:"required"});
    expect(result.marks).toMatchObject({status:"conflict",maximum:null,childrenMaximum:5,schemeMaximum:2});
    expect(result.driftFlags).toContain("mark_mismatch");
    for (const bad of [
      {...a,openUnitAtPageEnd:null},
      {...a,sectionInstruction:"Choose one part"},
      {...a,units:[{...a.units[0]!,questionScope:scope({children:[],requirement:"optional",instruction:null})}]},
      {...a,units:[{...a.units[0]!,questionScope:scope({children:[child("(i)",null)],requirement:"unclear",instruction:null})}]},
    ]) expect(joined([bad,b,s1,s2]).marks?.childrenMaximum).toBeNull();
    expect(joined([a,{...b,openUnitAtPageEnd:unitId},s1,s2]).marks?.childrenMaximum).toBeNull();
  });
  it("preserves a same-number scheme as review evidence without promoting a positive stimulus", () => {
    const stem = page("question",2,{unitId:"1",stimulusOnly:true,questionText:"Shared table",questionMarks:null,
      questionScope:scope({children:[],instruction:null})});
    const task = page("question",3,{unitId:"1(a)",questionMarks:3});
    const foreign = page("scheme",1,{unitId:"1",schemeText:"Aneka pilihan | C",schemeMaxMarks:1});
    const matching = page("scheme",3,{unitId:"1(a)",schemeText:"P1 [3]",schemeMaxMarks:3});
    const pages = [stem,task,foreign,matching], before = structuredClone(pages);
    const result = derived(pages);
    const root = result.units.find(u=>u.unitId==="1")!;
    expect(root).toMatchObject({questionText:"",box:null,fragments:[],questionClosed:false,driftFlags:["scheme_only"],
      schemePages:[1],rubric:{schemeText:"Aneka pilihan | C",fragments:[{pageKey:"s:01",pageNumber:1,partIndex:0}]}});
    expect(result.units.find(u=>u.unitId==="1(a)")).toMatchObject({questionText:"Shared table\n1(a) State one cause.",stimulusSources:[{pageKey:"q:02",partIndex:0}],marks:{maximum:3}});
    expect(pages).toEqual(before);
    expect(derived([stem,foreign]).units[0]).toMatchObject({questionText:"",fragments:[],driftFlags:["scheme_only"]});
    const unproven = {...stem,units:[{...stem.units[0]!,stimulusOnly:undefined}]};
    expect(derived([unproven,task,foreign,matching]).units.find(u=>u.unitId==="1")?.questionText).toBe("Shared table");
  });
  it("uses applicable printed section instruction only across contiguous evidence", () => {
    const cover = {...page("question",9,{}),units:[],sectionInstruction:"Answer all the questions."};
    const question = q(scope({instruction:null}));
    expect(joined([cover,question,scheme()]).marks?.maximum).toBe(4);
    expect(joined([question,scheme()]).marks?.maximum).toBeNull();
    expect(joined([{...cover,sectionHeading:"B"},question,scheme()]).marks?.maximum).toBeNull();
  });
  it("joins proven local blanks but never unselected, failed or ordinary blank gaps", () => {
    const s1 = page("scheme",9,{schemeText:firstText,schemeMaxMarks:null},unitId);
    const s2 = page("scheme",12,{schemeText:nextText,schemeMaxMarks:null,isContinuation:true});
    const b1 = blank("scheme",10), b2 = blank("scheme",11);
    expect(joined([q(),s1,b1,b2,s2]).rubric?.completeness).toBe("complete");
    for (const middle of [[],[{...b1,status:"failed" as const},b2],[blank("scheme",10,"vision"),b2]]) {
      const result = joined([q(),s1,...middle,s2]);
      expect(result.rubric?.completeness).toBe("incomplete");
      expect(result.rubric?.schemeText).toBe(firstText);
    }
    expect(joined([q(),s2]).rubric?.completeness).toBe("incomplete");
    expect(joined([q(),scheme("[UNREADABLE]",2)]).rubric?.completeness).toBe("incomplete");
  });
  it("keeps adjacent same-ID scheme rows disconnected if the prior row was closed or the next row restarted", () => {
    const a = page("scheme",9,{schemeText:"First row [1]",schemeMaxMarks:4},unitId);
    const b = page("scheme",10,{schemeText:"Second row [1]",schemeMaxMarks:4,isContinuation:true});
    expect(joined([q(),a,b]).rubric?.completeness).toBe("complete");
    for (const pair of [[{...a,openUnitAtPageEnd:null},b],[a,{...b,units:[{...b.units[0]!,isContinuation:false}]}]]) {
      const result = joined([q(),...pair]);
      expect(result.rubric).toMatchObject({completeness:"incomplete",schemeText:"First row [1]"});
      expect(result.driftFlags).toContain("scheme_incomplete");
    }
  });
  it("localizes Johor-like root-footer conflict without poisoning leaves", () => {
    const pages = [1,1,1,2].flatMap((max,i) => {
      const label = "2(" + "abcd"[i] + ")";
      return [page("question",i+1,{unitId:label,questionMarks:max}),page("scheme",i+1,{unitId:label,schemeText:"M1 [1]",schemeMaxMarks:max})];
    });
    pages[pages.length-1] = {...pages.at(-1)!,parentTotals:[{unitId:"2",marks:4}]};
    const result = derived(pages);
    expect(result.units.map(u=>u.marks?.maximum)).toEqual([1,1,1,2]);
    expect(result.parentTotalMarks["2"]).toBeUndefined();
    expect(result.parentMaximumConflicts["2"]).toEqual({printed:[4],childrenMaximum:5});
    expect(result.units.every(u=>u.marks?.status==="resolved")).toBe(true);
    const removed = deriveAnalysis(runId,{ question:pages.filter(p=>p.slot==="question").map(p=>p.pageKey), scheme:pages.filter(p=>p.slot==="scheme").map(p=>p.pageKey) },pages,true,["2(a)"]);
    expect(removed.units).toHaveLength(3);
    expect(removed.parentMaximumConflicts["2"]).toEqual({printed:[4],childrenMaximum:5});
  });
  it("does not erase conflicting question-side parent allocations when a scheme cap is known", () => {
    const q1 = page("question", 10, { questionScope: scope({parentMaxMarks: 4}) }, unitId);
    const q2 = page("question", 11, { questionScope: scope({parentMaxMarks: 5}), isContinuation: true });
    const result = joined([q1,q2,scheme("P1 [4]",4)]);
    expect(result.questionScope?.conflictingParentMaxima).toEqual([4,5]);
    expect(result.marks).toMatchObject({status:"conflict",maximum:null,schemeMaximum:4});
  });
  it("keeps the stitched envelope bounded without rewriting source fragments", () => {
    const a = "a".repeat(64000), b = "b".repeat(64000), c = "c";
    const pages = [q(),page("scheme",9,{schemeText:a,schemeMaxMarks:4},unitId),
      page("scheme",10,{schemeText:b,isContinuation:true,schemeMaxMarks:null},unitId),
      page("scheme",11,{schemeText:c,isContinuation:true,schemeMaxMarks:null})];
    const before = structuredClone(pages);
    const result = joined(pages);
    expect(result.rubric?.completeness).toBe("incomplete");
    expect(result.rubric?.schemeText).toBe(a);
    expect(pages).toEqual(before);
  });
  it("explicit manual override resolves localized numerical disagreement", () => {
    const unit = joined([page("question",10,{questionMarks:1}),scheme("P1 [2]",2)]);
    const manualScheme = {revision:"repair",regions:[],content:{schemeText:"P1 [2]",schemeMaxMarks:2}};
    expect(resolveMarks({...unit,manualScheme}).marks?.status).toBe("conflict");
    expect(resolveMarks({...unit,manualScheme:{...manualScheme,confirmMaximumConflict:true}}).marks)
      .toMatchObject({status:"resolved",maximum:2,source:"manual",questionMaximum:1,schemeMaximum:2});
  });
  it("does not let a blank-only slot determine a pair verdict", () => {
    const selected = { question: ["q:10"], scheme: ["s:09"] };
    for (const pages of [[blank("question",10),blank("scheme",9)],[q(),blank("scheme",9)],[blank("question",10),scheme()]]) {
      expect(derived(pages,selected).pairing).toEqual({status:"unknown",coverage:"complete",reasons:[],missingPageKeys:[]});
    }
  });
});
