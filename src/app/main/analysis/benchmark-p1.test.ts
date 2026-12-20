import { describe, expect, it } from "vitest";
import type { Box, PageAnalysis, PageUnit, PaperSlot, VisionPage } from "@shared/analysis.js";
import { E } from "@shared/errors.js";
import { linksFor } from "../grading/grade-task.js";
import { assertGradeReview } from "../grading/grader.js";
import { visionPage, visionReply } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { deriveAnalysis } from "./pairing.js";
import { parseVisionPage } from "./page-validation.js";

const runId = "bench";
function printed(id: string, text: string, marks: number, y = .1, continuation = false): PageUnit {
  return visionPage("question", { unitId: id, questionText: text, questionMarks: marks,
    box: [.1,y,.75,.12], isContinuation: continuation }).units[0]!;
}
function extract(n: number, parts: PageUnit[], before?: PageAnalysis, fields: Partial<VisionPage> = {}): PageAnalysis {
  const pageKey = `q:${String(n).padStart(2,"0")}`;
  const raw = { ...visionPage("question"), units: parts, openUnitAtPageEnd: parts.at(-1)?.unitId ?? null, ...fields };
  const r = parseVisionPage(visionReply(raw), "question", before ? {before: {page:before,adjacent:true}} : {});
  if (!r.ok) throw Error(r.checkName);
  return { ...initialPage({ runId, slot: "question", pageNumber: n, pageKey },1), ...r.value, status: "committed", sectionTag: "A" };
}
function project(pages: PageAnalysis[], selectedQ?: string[]) {
  const keys = (slot: PaperSlot) => pages.filter(p => p.slot === slot).map(p => p.pageKey);
  return deriveAnalysis(runId,{question: selectedQ ?? keys("question"), scheme: keys("scheme")},pages);
}

describe("P1 source-layout contracts", () => {
  it("preserves section count, unmarked setup and child marks as independent evidence", () => {
    const root = { ...printed("2", "2 Study the diagram.", 1), questionMarks: null, stimulusOnly: true as const };
    const child = printed("2(a)", "(a) (i) Name the process.", 1, .4);
    child.questionScope = { parentMaxMarks: null, requirement: "required", instruction: null,
      children: [{ label: "(i)", maxMarks: 1 }] };
    const page = extract(5, [root, child], undefined, {
      sectionHeading: "Section A", sectionInstruction: "This section contains two questions.", sectionQuestionCount: 2,
    });
    expect(page).toMatchObject({ sectionQuestionCount: 2, units: [
      { unitId: "2", stimulusOnly: true, questionMarks: null },
      { unitId: "2(a)", questionScope: child.questionScope, questionMarks: 1 },
    ] });
    expect(project([page]).units.map(unit => unit.unitId)).toEqual(["2(a)"]);
  });
  it("N9 q:05 qualifies 2(a)(ii) and groups separately boxed (b)(i)/(b)(ii) without losing marks", () => {
    const prior = extract(4,[printed("2(a)","2(a)(i) Identify the bacteria.",1)]);
    const next = extract(5,[printed("(a)","(a)(ii) Describe the interaction.",2,.1,true),
      printed("(b)","(b)(i) Name process X.",1,.35),printed("(b)","(b)(ii) Explain its importance.",2,.65)],prior);
    const {units} = project([prior,next]);
    expect(units.map(u => [u.unitId,u.questionMarks])).toEqual([["2(a)",3],["2(b)",3]]);
    expect(units[1]!.driftFlags).not.toContain("identity_collision");
    expect(next.units.map(u => u.unitId)).toEqual(["2(a)", "2(b)"]);
    expect(units[1]!.fragments).toHaveLength(1);
    expect(units[1]!.questionText).toContain("(b)(ii)");
    expect(linksFor(units[1]!,[next])).toEqual([]);
  });
  it("N9 q:04–05: shared setup before Roman task, erroneous closed hint and repeated b labels", () => {
    const scope = (label: string, maxMarks: number) => ({ parentMaxMarks: null, children: [{ label, maxMarks }], requirement: "required" as const, instruction: null });
    const diagram = { id: "cycle", caption: "Diagram 2", box: [.114,.146,.739,.536] as Box, sharedAcrossUnits: true };
    const a1 = { ...printed("2(a)", '2 Nitrogen cycle.\n<figure id="cycle"/>\n(a) (i) Identify the bacteria.', 1),
      box: [.114,.087,.77,.764] as Box, figureRefs: ["cycle"], questionScope: scope("(i)",1) };
    const first = extract(4,[a1],undefined,{ figures:[diagram],openUnitAtPageEnd:null });
    const a2 = { ...printed("(a)","(a) (ii) Describe the interaction.",2,.085), questionScope: scope("(ii)",2) };
    const b1 = { ...printed("(b)","(b) (i) Name the process.",1,.311), questionScope: scope("(i)",1) };
    const b2 = { ...printed("(b)","(b) (ii) Explain its importance.",2,.43), questionScope: scope("(ii)",2) };
    b1.box = [.147,.311,.737,.10]; b2.box = [.147,.43,.737,.124];
    const second = extract(5,[a2,b1,b2],first,{openUnitAtPageEnd:null});
    expect(second.units.map(u=>[u.unitId,u.questionMarks,u.isContinuation])).toEqual([["2(a)",2,true],["2(b)",3,false]]);
    const { units } = project([first,second]);
    expect(units.map(u=>[u.unitId,u.questionMarks])).toEqual([["2(a)",3],["2(b)",3]]);
    expect(units[0]!.fragments.map(f=>f.pageKey)).toEqual(["q:04","q:05"]);
    expect(units[0]!.questionScope?.children.map(c=>c.label)).toEqual(["(i)","(ii)"]);
    expect(units[0]!.driftFlags).not.toContain("identity_collision");
    expect(units[0]!.questionText).toContain('<figure id="cycle"/>');
    expect(linksFor(units[0]!,[first,second]).map(l=>l.figureId)).toEqual(["cycle"]);
    const boxes = (key: string) => units.flatMap(u=>u.fragments.filter(f=>f.pageKey===key).map(f=>({...f,unitId:u.unitId})));
    expect(boxes("q:04")).toHaveLength(1);
    expect(boxes("q:04")[0]!.box[1]).toBeCloseTo(.682);
    expect(boxes("q:05").map(b=>b.unitId)).toEqual(["2(a)","2(b)"]);
    expect(first.units[0]!.box).toEqual(a1.box);
    // Neither an unselected gap nor an unscoped or nonconsecutive heading
    // provides the extra evidence needed to override a closed parent.
    for (const [row,adjacent] of [[a2,false],[{...a2,questionScope:undefined},true],
      [{...a2,questionText:"(a) (iii) Another task.",questionScope:scope("(iii)",2)},true]] as const) {
      expect(parseVisionPage(visionReply({...visionPage("question"),units:[row],openUnitAtPageEnd:null}),
        "question",{before:{page:first,adjacent}}).ok).toBe(false);
    }
  });
  it("N9 shared caption-only root is not an answer, but genuine unmarked prompt stays visible", () => {
    const figure = {id:"cycle",caption:"Diagram 2",box:[.114,.146,.739,.536] as Box,sharedAcrossUnits:true};
    const root = {...printed("2",'2\n<figure id="cycle"/>\nDiagram 2',0),questionMarks:null,figureRefs:["cycle"],box:figure.box};
    const a = printed("(a)","(a)(i) Identify the bacteria.",1,.72);
    const b = printed("(b)","(b) Name the process.",3,.86);
    const page = extract(4,[root,a,b],undefined,{figures:[figure]});
    const result = project([page]);
    expect(result.units.map(u=>u.unitId)).toEqual(["2(a)","2(b)"]);
    expect(result.units.flatMap(u=>u.fragments.map(f=>[f.pageKey,u.unitId]))).toEqual([["q:04","2(a)"],["q:04","2(b)"]]);
    for (const u of result.units) expect(linksFor(u,[page]).map(l=>l.figureId)).toEqual(["cycle"]);
    const genuine = extract(4,[{...root,questionText:root.questionText+"\nExplain the cycle."},a,b],undefined,{figures:[figure]});
    expect(project([genuine]).units.map(u=>u.unitId)).toContain("2");
  });
  it("preserves explicit diagram stimulus and unmarked graphical response as distinct evidence", () => {
    const shared = { id: "cycle", caption: "Diagram 2", box: [.1,.1,.7,.3] as Box, sharedAcrossUnits: true };
    const response = { id: "grid", caption: null, box: [.1,.6,.7,.25] as Box, sharedAcrossUnits: false };
    const root = { ...printed("2", '2\nDiagram 2 shows a cycle.\n<figure id="cycle"/>', 0),
      questionMarks: null, stimulusOnly: true as const, figureRefs: ["cycle"], box: shared.box };
    const a = { ...printed("(a)", "(a) Name the process.", 1,.45), figureRefs: ["cycle"] };
    const b = { ...printed("(b)", '(b) Complete the graph.\n<figure id="grid"/>', 0,.58),
      questionMarks: null, figureRefs: ["grid"], box: [.1,.58,.7,.27] as Box };
    const page = extract(4,[root,a,b],undefined,{figures:[shared,response]});
    const { units } = project([page]);
    expect(units.map(u=>u.unitId)).toEqual(["2(a)","2(b)"]);
    expect(units[1]!.questionText).toContain("Complete the graph.");
    expect(units[1]!.fragments[0]!.box).toEqual(b.box);
    expect(linksFor(units[1]!,[page]).map(l=>l.figureId)).toEqual(["cycle","grid"]);
    // The stimulus flag is reserved for unscored numbered roots, never a lettered task.
    expect(() => extract(4,[root,a,{...b,stimulusOnly:true}],undefined,{figures:[shared,response]})).toThrow("unit.stimulusOnly");
  });
  it("keeps a figure-only page attached to a grounded open question without inventing an answer or marks", () => {
    const first = extract(4,[printed("2(a)","2(a) Explain the process shown on the next page.",2)]);
    const figure = { id: "cycle", caption: "Diagram 2", box: [.1,.1,.7,.7] as Box, sharedAcrossUnits: false };
    const tail = { ...printed("2(a)", 'Diagram 2\n<figure id="cycle"/>',0,.1,true),
      questionMarks: null, figureRefs: ["cycle"], box: figure.box };
    const next = extract(5,[tail],first,{figures:[figure],openUnitAtPageEnd:null});
    const { units } = project([first,next]);
    expect(units.map(u=>[u.unitId,u.questionMarks])).toEqual([["2(a)",2]]);
    expect(units[0]!.fragments.map(f=>f.pageKey)).toEqual(["q:04","q:05"]);
    expect(linksFor(units[0]!,[first,next]).map(l=>[l.pageKey,l.figureId])).toEqual([["q:05","cycle"]]);
    expect(() => extract(5,[tail],{...first,openUnitAtPageEnd:null},{figures:[figure]})).toThrow("question continuation identity");
    expect(() => extract(5,[tail],undefined,{figures:[figure]})).toThrow("question continuation without parent");
  });
  it("rejects an extracted promotional footer, not legitimate social-media questions", () => {
    const page = visionPage("question",{unitId:"2(a)",questionText:"(a)(i) Identify the bacteria.\nSERTAI TELEGRAM @exercise_students"});
    expect(parseVisionPage(visionReply(page),"question")).toMatchObject({ok:false,checkName:"question promotional footer"});
    page.units[0]!.questionText = "2(a) Explain why someone might join Telegram @example in a hypothetical situation.";
    expect(parseVisionPage(visionReply(page),"question").ok).toBe(true);
  });
  it("normalizes a hierarchical ID only with matching printed Roman label and scoped allocation", () => {
    const part = printed("2(b)(i)", "2(b)(i) Name process X.", 1);
    part.questionScope = {parentMaxMarks:null,requirement:"required",instruction:null,children:[{label:"(i)",maxMarks:1}]};
    expect(extract(5,[part]).units[0]?.unitId).toBe("2(b)");
    expect(() => extract(5,[{...part,questionText:"Other text."}])).toThrow("unit.unitId");
  });
  it("Putrajaya q:21 recovers the printed next root from a stale family and retains Roman children across q:22", () => {
    const scope = (label: string, maxMarks: number) => ({ parentMaxMarks: null,
      children: [{ label, maxMarks }], requirement: "required" as const, instruction: null });
    const before = extract(20,[printed("9(c)","9(c) Previous essay task.",4)],undefined,{openUnitAtPageEnd:null});
    const a1 = {...printed("9(a)","10   (a) Inspect the two diagrams.\n(i) Define the process.",2),questionScope:scope("(i)",2)};
    const a2 = {...printed("10(a)","(ii) Identify the substances.",2,.4),questionScope:scope("(ii)",2)};
    const q21 = extract(21,[a1,a2],before,{openUnitAtPageEnd:null});
    expect(q21.units).toMatchObject([{unitId:"10(a)",questionMarks:4,
      questionScope:{children:[{label:"(i)",maxMarks:2},{label:"(ii)",maxMarks:2}]}}]);
    const a3 = {...printed("10(a)","(iii) Compare the observations.",8),questionScope:scope("(iii)",8)};
    const q22 = extract(22,[a3],q21,{openUnitAtPageEnd:null});
    expect(q22.units).toMatchObject([{unitId:"10(a)",isContinuation:true,identityEvidence:"roman_fragment"}]);
    expect(project([before,q21,q22]).units.find(u=>u.unitId==="10(a)")).toMatchObject({
      questionMarks:12, questionScope:{children:[{label:"(i)",maxMarks:2},{label:"(ii)",maxMarks:2},{label:"(iii)",maxMarks:8}]},
    });
    for (const row of [
      {...a3,questionScope:undefined},
      {...a3,questionScope:scope("(iii)",7)},
      {...a3,questionText:"(iv) Compare the observations.",questionScope:scope("(iv)",8)},
      {...a3,questionText:"(ii) Compare the observations.",questionScope:scope("(ii)",8)},
      {...a3,questionText:"11 (a) (iii) Compare the observations."},
    ]) expect(() => extract(22,[row],q21,{openUnitAtPageEnd:null}),JSON.stringify(row)).toThrow();
    expect(parseVisionPage(visionReply({...visionPage("question"),units:[a3],openUnitAtPageEnd:null}),
      "question",{before:{page:q21,adjacent:false}}).ok).toBe(false);
    expect(extract(21,[{...a1,unitId:"(a)"}],before).units[0]?.unitId).toBe("10(a)");
    expect(extract(21,[{...a1,unitId:"10 (a)"}],before).units[0]?.unitId).toBe("10(a)");
    expect(() => extract(21,[{...a1,questionText:"Refer to 10 (a).\n(i) Define the process."}],before)).toThrow();
    expect(() => extract(21,[{...a1,questionText:"11 (a) Inspect the diagrams.\n(i) Define the process."}],before)).toThrow();
    expect(() => extract(21,[{...a1,isContinuation:true}],before)).toThrow();
  });
  it.each([16,28])("N9 q:%i keeps distinct tasks under stable source addresses, not the scheme's next letter", n => {
    const root = n === 16 ? "7" : "11", label = root+"(b)";
    const prior = extract(n-1,[printed(label, n === 16 ? "7(b)(i) State the names of K and L." : "11(b) Explain the effect of the habit.", n === 16 ? 2 : 4)]);
    const parts = n === 16 ? [printed("(b)","(b)(ii) Complete the comparison table.",2,.1,true),printed("(b)","(b) Predict the response if L is injured.",2,.6)] :
      [printed("(b)","(b) Discuss how disease Q occurs.",6)];
    const next = extract(n,parts,prior);
    const {units} = project([next,prior]);
    expect(units.map(u=>u.unitId)).toEqual([label,`${label}@${n}.${parts.length}`]);
    expect(units.map(u=>u.questionMarks)).toEqual([4,n===16?2:6]);
    for (const u of units) {
      expect(u.printedUnitId).toBe(label);
      expect(() => assertGradeReview(u)).toThrow(E.GRADE_IDENTITY);
    }
    expect(units[0]!.questionText).not.toContain(parts.at(-1)!.questionText!);
  });
  it("N9 q:22 preserves both (ii) occurrences and their 4/3 marks, not a made-up (iii)", () => {
    const p = printed("9(a)","(ii) Explain the decrease.\n(ii) Explain regulation.",7);
    p.questionScope = { parentMaxMarks:null, requirement:"required",instruction:null,
      children:[{label:"(ii)",maxMarks:4},{label:"(ii)",maxMarks:3}] };
    const unit = project([extract(22,[p])]).units[0]!;
    expect(unit.childCollisions?.map(c=>[c.label,c.childIndex,c.maxMarks])).toEqual([["(ii)",0,4],["(ii)",1,3]]);
    expect(() => assertGradeReview(unit)).toThrow(E.GRADE_IDENTITY);
  });
  it("rejects duplicated text or overlapping task boxes, even if an output asserts a collision", () => {
    const first = printed("7(b)","7(b) Name the process.",2);
    for (const second of [{...first,box:[.1,.5,.7,.12] as Box},{...first,questionText:"(b) Another task."}]) {
      expect(() => extract(16,[first,{...second,identityEvidence:"new_occurrence"}])).toThrow("duplicate unit ID");
    }
  });
  it.each(["10","8"])("keeps root %s stimulus as child evidence with original page-local diagrams", root => {
    const start = root === "10" ? 21 : 18;
    const stem = (n:number,ids:string[],before?:PageAnalysis) => extract(n,[{ ...printed(root,"",0),
      isContinuation: !!before, stimulusOnly:true, questionMarks:null, questionText:ids.map(id=>`Diagram <figure id="${id}"/>`).join("\n"),
      figureRefs:ids }],before,{ figures:ids.map(id=>({id,box:[.1,.1,.5,.5],sharedAcrossUnits:true,caption:null})) });
    const pages = [stem(start,root==="10"?["f1","f2"]:["f1"])];
    if (root === "10") pages.push(stem(22,["f1"],pages[0]));
    const tasks = [printed("(a)","(a) Identify.",3),printed("(b)","(b) Explain.",root === "10" ? 17 : 2,.6)];
    pages.push(extract(start+pages.length,tasks,pages.at(-1)));
    const scheme = { ...initialPage({runId,slot:"scheme",pageNumber:1,pageKey:"s:01"},1), ...visionPage("scheme"), status:"committed" as const,sectionTag:"A",openUnitAtPageEnd:null,
      units:tasks.map(p=>visionPage("scheme",{unitId:root+p.unitId,schemeMaxMarks:p.questionMarks,schemeText:`Answer [${p.questionMarks}]`}).units[0]!) };
    const {units,pairing} = project([...pages,scheme]);
    expect(pairing.status).toBe("paired");
    expect(units.map(u=>u.unitId)).toEqual([root+"(a)",root+"(b)"]);
    for(const u of units) {
      expect(u.questionText).toContain('Diagram <figure id="f1"/>');
      expect(u.fragments).toHaveLength(1); // no overlapping answer boxes on stimulus pages
      expect(linksFor(u,pages).map(l=>[l.pageKey,l.figureId])).toEqual(root === "10" ? [["q:21","f1"],["q:21","f2"],["q:22","f1"]] : [["q:18","f1"]]);
      expect(() => linksFor(u,pages.slice(1))).toThrow(E.GRADE_IMAGE);
    }
    expect(project([extract(start,[printed(root,"Write an essay.",20)])]).units[0]!.unitId).toBe(root);
  });
  it("Terengganu q:25–27: printed extent on q:20 bridges exclusions, but not a failed selected page", () => {
    const numbers = [20,21,22,25,26,27];
    const pages = numbers.map((n,i) => ({ ...extract(n,[printed(n<25?`9(${'abc'[i]})`:`10(${'abc'[i-3]})`,"Task",1)],undefined, i ? {sectionHeading:null} :
      {sectionHeading:"Bahagian B\nSection B",sectionInstruction:"This section contains two questions. Answer one question.",sectionQuestionCount:2}),sectionTag:i?"unspecified":"bahagian b section b" }));
    expect(project(pages).units.map(u=>u.sectionTag)).toEqual(numbers.map(()=>"bahagian b section b"));
    for (const result of [project(pages, [...pages.map(p=>p.pageKey),"q:24"]), project(pages.map(p=>({...p,sectionQuestionCount:undefined}))), project(pages.map(p=>({...p,sectionInstruction:"Answer two questions."})))]) {
      expect(result.units.slice(-3).every(u=>u.sectionTag==="unspecified" && u.driftFlags.includes("section_uncertain"))).toBe(true);
    }
    const c = {...extract(30,[printed("11(a)","Next section",1)],undefined,{sectionHeading:"Bahagian C"}),sectionTag:"bahagian c"};
    expect(project([...pages,c]).units.at(-1)!.sectionTag).toBe("bahagian c");
  });
});
