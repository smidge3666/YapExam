import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Box, PageAnalysis, PageUnit, PaperSlot, VisionPage } from "@shared/analysis.js";
import { E } from "@shared/errors.js";
import { linksFor } from "../grading/grade-task.js";
import { assertGradeReview } from "../grading/grader.js";
import { visionPage } from "../test-support/vision-page.js";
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
  const r = parseVisionPage(JSON.stringify(raw), "question", before ? {before: {page:before,adjacent:true}} : {});
  if (!r.ok) throw Error(r.checkName);
  return { ...initialPage({ runId, slot: "question", pageNumber: n, pageKey },1), ...r.value, status: "committed", sectionTag: "A" };
}
function project(pages: PageAnalysis[], selectedQ?: string[]) {
  const keys = (slot: PaperSlot) => pages.filter(p => p.slot === slot).map(p => p.pageKey);
  return deriveAnalysis(runId,{question: selectedQ ?? keys("question"), scheme: keys("scheme")},pages);
}

describe("P1 source-layout contracts", () => {
  it("documents the independent evidence needed from the question image", () => {
    const prompt = readFileSync("resources/agents/vision.md", "utf8");
    for (const term of ["(b)(i), (b)(ii)", "stimulusOnly: true", "sectionQuestionCount"]) expect(prompt).toContain(term);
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
  it("normalizes a hierarchical ID only with matching printed Roman label and scoped allocation", () => {
    const part = printed("2(b)(i)", "2(b)(i) Name process X.", 1);
    part.questionScope = {parentMaxMarks:null,requirement:"required",instruction:null,children:[{label:"(i)",maxMarks:1}]};
    expect(extract(5,[part]).units[0]?.unitId).toBe("2(b)");
    expect(() => extract(5,[{...part,questionText:"Other text."}])).toThrow("unit.unitId");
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
    const scheme = { ...initialPage({runId,slot:"scheme",pageNumber:1,pageKey:"s:01"},1), ...visionPage("scheme"), status:"committed" as const,sectionTag:"A",
      units:tasks.map(p=>visionPage("scheme",{unitId:root+p.unitId,schemeMaxMarks:p.questionMarks,criteria:[{id:"p",text:"Answer",marks:p.questionMarks!}]}).units[0]!) };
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
      {sectionHeading:"Bahagian B\nSection B",sectionInstruction:"This section contains two questions. Answer one question.",sectionQuestionCount:2}),sectionTag:i?"unspecified":"B" }));
    expect(project(pages).units.map(u=>u.sectionTag)).toEqual(numbers.map(()=>"B"));
    for (const result of [project(pages, [...pages.map(p=>p.pageKey),"q:24"]), project(pages.map(p=>({...p,sectionQuestionCount:undefined}))), project(pages.map(p=>({...p,sectionInstruction:"Answer two questions."})))]) {
      expect(result.units.slice(-3).every(u=>u.sectionTag==="unspecified" && u.driftFlags.includes("section_uncertain"))).toBe(true);
    }
    const c = {...extract(30,[printed("11(a)","Next section",1)],undefined,{sectionHeading:"Bahagian C"}),sectionTag:"C"};
    expect(project([...pages,c]).units.at(-1)!.sectionTag).toBe("C");
  });
});
