import { describe, expect, it } from "vitest";
import type { PageAnalysis } from "@shared/analysis.js";
import { visionPage } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { compatiblePrintedSectionTags, printedSectionTag } from "./schema-context.js";
import { sectionContext } from "./section-context.js";
import { deriveAnalysis } from "./pairing.js";

const runId = "fixture-run";
function page(n: number, heading: string | null, unitId = "1(a)", extra: Partial<PageAnalysis> = {}): PageAnalysis {
  const pageKey = "q:" + String(n).padStart(2, "0");
  return { ...initialPage({ runId, pageKey, slot:"question", pageNumber:n },1),
    ...visionPage("question",{unitId}), status:"committed", sectionHeading:heading,
    sectionTag:printedSectionTag(heading), ...extra };
}

describe("section identity from printed evidence", () => {
  it.each([
    ["  Part   I  ","part i"],
    ["Bahagian A\nSection A","bahagian a section a"],
    ["SECTION Ｂ","section b"],
    ["Other heading: instructions","other heading: instructions"],
    [null,"unspecified"],["   ","unspecified"],
  ])("normalizes %j to %s", (heading,tag) => expect(printedSectionTag(heading)).toBe(tag));
  it("compares the full heading rather than matching one bilingual line", () => {
    expect(printedSectionTag("Bahagian A\nSection A")).not.toBe(printedSectionTag("Section A"));
    expect(printedSectionTag("Bahagian A\nSection A")).toBe(printedSectionTag(" BAHAGIAN A  SECTION A "));
  });
  it.each([
    ["Bahagian A\nSection A", "Bahagian A / Section A"],
    ["Bahagian B\nSection B", "BAHAGIAN Ｂ/SECTION B"],
    ["Bahagian C\nSection C", "Bahagian C ／ Section C"],
    ["Part II\nTeil II", "Part II / Teil II"],
    ["Parte 2\nPart 2", "Parte 2/Part 2"],
  ])("matches the complete heading across newline and slash representations: %j", (lines, slash) => {
    expect(printedSectionTag(slash)).toBe(printedSectionTag(lines));
  });
  it.each([
    "Bahagian B / Section B",
    "Bahagian A / Section B",
    "Bahagian A / Section A / Section B",
    "Bahagian A / Section A (60 marks)",
    "Section A / Bahagian A",
    "Section A",
    "Bahagian A / Section",
    "Bahagian A / Bahagian A",
    "Bahagian A // Section A",
  ])("does not equate distinct or ambiguous heading %j with the observed full heading", other => {
    expect(printedSectionTag(other)).not.toBe(printedSectionTag("Bahagian A\nSection A"));
  });
  it("does not fold a slash between conflicting identifiers or duplicate labels", () => {
    expect(printedSectionTag("Part I / Section II")).not.toBe(printedSectionTag("Part I\nSection II"));
    expect(printedSectionTag("Part I / Part I")).not.toBe(printedSectionTag("Part I\nPart I"));
  });
  it.each([
    ["Bahagian A / Section A", false],
    ["Bahagian A / Section B", true],
    ["Bahagian B / Section B", true],
    ["Section A", true],
  ] as const)("uses derived section identity in actual pairing without changing raw headings: %j", (heading, mismatch) => {
    const q = page(1,"Bahagian A\nSection A","1(a)",{openUnitAtPageEnd:null});
    const s: PageAnalysis = {...initialPage({runId, pageKey:"s:01",slot:"scheme",pageNumber:1},1),
      ...visionPage("scheme"),status:"committed",sectionHeading:heading,sectionTag:"legacy-stored-tag",openUnitAtPageEnd:null};
    const before = structuredClone([q,s]);
    const result = deriveAnalysis(runId,{question:["q:01"],scheme:["s:01"]},[q,s]);
    expect(result.units).toHaveLength(1);
    expect(result.units[0]!.driftFlags.includes("section_mismatch")).toBe(mismatch);
    expect(result.pairing.status).toBe(mismatch ? "suspicious" : "paired");
    expect([q,s]).toEqual(before);
  });
  it("keeps a proved section extent across an equivalent slash heading, but not a distinct one", () => {
    const first = page(1,"Bahagian B\nSection B","9(a)",{
      sectionInstruction:"This section contains two questions. Answer one question.",sectionQuestionCount:2});
    const same = page(2,"Bahagian B / Section B","9(b)");
    const next = page(4,null,"10(a)");
    const selected = [first.pageKey,same.pageKey,next.pageKey];
    expect(sectionContext([first,same,next],selected).get(next.pageKey)).toEqual({tag:"bahagian b section b",uncertain:false});
    const distinct = {...same,sectionHeading:"Bahagian B / Section C"};
    expect(sectionContext([first,distinct,next],selected).get(next.pageKey)).toEqual({tag:"unspecified",uncertain:true});
    expect(sectionContext([first,same,next],[first.pageKey,same.pageKey,"q:03",next.pageKey]).get(next.pageKey)).toEqual({tag:"unspecified",uncertain:true});
  });
  it.each([
    ["Bahagian A", "BAHAGIAN A (60 MARKAH)", true],
    ["Bahagian B", "BAHAGIAN B (20 MARKAH)", true],
    ["Bahagian C", "BAHAGIAN C (20 MARKAH)", true],
    ["Part II", "Part II (12 marks)", true],
    ["Part 2", "Part 2 (1 mark)", true],
    ["Bahagian A (60 markah)", "Bahagian A (20 markah)", false],
    ["Bahagian A", "Bahagian B (60 markah)", false],
    ["Bahagian A", "Section A (60 marks)", false],
    ["Bahagian A", "Bahagian A (60)", false],
    ["Bahagian A", "Bahagian A (60 markah / 20 marks)", false],
    ["Bahagian A", "Bahagian A (60 markah) (20 marks)", false],
    ["Bahagian A", "Bahagian A (60 markah) note", false],
    ["Bahagian A", "Bahagian A (0 markah)", false],
    ["Bahagian A", "Bahagian A (9007199254740992 markah)", false],
    ["Bahagian A / Section B", "Bahagian A / Section B (60 markah)", false],
    ["Bahagian A\nSection A", "Bahagian A\nSection A (60 markah)", false],
  ] as const)("compares a single explicit printed mark annotation only: %j / %j", (a,b,compatible) => {
    const left = printedSectionTag(a), right = printedSectionTag(b);
    expect(left).not.toBe(right); // annotation never disappears from stored/comparison keys
    expect(compatiblePrintedSectionTags(left,right)).toBe(compatible);
    expect(compatiblePrintedSectionTags(right,left)).toBe(compatible);
  });
  it.each([
    ["Bahagian A", "BAHAGIAN A (60 MARKAH)", false],
    ["Bahagian B", "BAHAGIAN B (20 MARKAH)", false],
    ["Bahagian C", "BAHAGIAN C (20 MARKAH)", false],
    ["Bahagian A (60 markah)", "Bahagian A (20 markah)", true],
    ["Bahagian A", "Bahagian B (60 markah)", true],
    ["Bahagian A", "Bahagian A (60 markah / 20 marks)", true],
  ] as const)("derives actual pairing with raw printed mark headings intact: %j / %j", (a,b,mismatch) => {
    const q = page(1,a,"1(a)",{openUnitAtPageEnd:null});
    const s: PageAnalysis = {...initialPage({runId,pageKey:"s:01",slot:"scheme",pageNumber:1},1),
      ...visionPage("scheme"),status:"committed",sectionHeading:b,sectionTag:"legacy-stored-tag",openUnitAtPageEnd:null};
    const before = structuredClone([q,s]);
    const result = deriveAnalysis(runId,{question:["q:01"],scheme:["s:01"]},[q,s]);
    expect(result.units[0]!.driftFlags.includes("section_mismatch")).toBe(mismatch);
    expect(result.pairing.status).toBe(mismatch ? "suspicious" : "paired");
    expect([q,s]).toEqual(before);
  });
  it.each(["Bahagian A", "Bahagian A (60 markah)"])("never lets a bare heading conceal incompatible explicit totals on fragments: %j", heading => {
    const q = page(1,heading,"1(a)",{openUnitAtPageEnd:null});
    const s1: PageAnalysis = {...initialPage({runId,pageKey:"s:01",slot:"scheme",pageNumber:1},1),
      ...visionPage("scheme"),status:"committed",sectionHeading:"Bahagian A (60 markah)"};
    const s2: PageAnalysis = {...initialPage({runId,pageKey:"s:02",slot:"scheme",pageNumber:2},1),
      ...visionPage("scheme",{isContinuation:true,schemeMaxMarks:null}),status:"committed",sectionHeading:"Bahagian A (20 markah)",openUnitAtPageEnd:null};
    const result = deriveAnalysis(runId,{question:["q:01"],scheme:["s:01","s:02"]},[q,s1,s2]);
    expect(result.units[0]!.driftFlags).toContain("section_mismatch");
  });
  it("carries observed headings over adjacent pages without modifying evidence", () => {
    const pages = [page(1,"Part I"),page(2,null,"1(b)"),page(3,"Part II","2(a)")];
    const before=structuredClone(pages);
    const result=sectionContext(pages,pages.map(p=>p.pageKey));
    expect([...result.values()]).toEqual([
      {tag:"part i",uncertain:false},{tag:"part i",uncertain:false},{tag:"part ii",uncertain:false},
    ]);
    expect(pages).toEqual(before);
  });
  it("does not invent an unknown section or reuse a stored legacy tag", () => {
    const p=page(1,null,"1(a)",{sectionTag:"A"});
    expect(sectionContext([p],[p.pageKey]).get(p.pageKey)).toEqual({tag:"unspecified",uncertain:false});
    expect(p.sectionTag).toBe("A");
  });
  it("does not bridge excluded or failed selected pages without evidence", () => {
    const pages=[page(1,"Part I"),page(3,null,"2(a)")];
    for(const selected of [["q:01","q:03"],["q:01","q:02","q:03"]]){
      expect(sectionContext(pages,selected).get("q:03")).toEqual({tag:"unspecified",uncertain:true});
    }
  });
  it("keeps a positively observed heading across a local blank page", () => {
    const first=page(1,"Part I");
    const blank=page(2,"Part I","1(a)",{producer:"local_blank",pageKind:"cover_or_blank",units:[],figures:[],transcript:"",confidence:null});
    const next=page(3,null,"1(b)");
    expect(sectionContext([first,blank,next],["q:01","q:02","q:03"]).get("q:03")).toEqual({tag:"part i",uncertain:false});
  });
});
