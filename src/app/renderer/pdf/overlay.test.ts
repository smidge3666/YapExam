import { describe, expect, it } from "vitest";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import { regionsBetween } from "../ui/scheme-selection.js";
import { APP_STRINGS } from "../i18n.js";
import { E } from "@shared/errors.js";
import type { Box, GradeRow, StructureSummary } from "@shared/analysis.js";
import { admitsInk, admitsStoredInk, bindOverlayActivation, boxesByPage, overlayHiddenReason, primaryQuestionBoxes, reviewRegionRepairable, reanchorDisclosure, type DisclosureAnchor } from "./overlay-evidence.js";

const top: Box = [0.15, 0.25, 0.4, 0.3];
const bottom: Box = [0.15, 0.7, 0.4, 0.2];
const unit = {
  ...emptyUnit("1(a)"),
  runId: "current",
  questionMarks: 2,
  driftFlags: ["mark_mismatch"] as ["mark_mismatch"],
  fragments: [
    { pageKey: "q:02", box: bottom },
    { pageKey: "q:02", box: top },
    { pageKey: "q:03", box: top },
    { pageKey: "s:01", box: top },
  ],
};

const row = (finalMarks: number, schemeMaxMarks: number | null): GradeRow => ({
  unitId: unit.unitId, revision: 1, state: "committed", code: null,
  grade: { finalMarks, awardedMarks: finalMarks, schemeMaxMarks, items: [],
    confidence: { source: "grader_estimate", value: 1 },
    route: { providerId: null, model: null, thinking: null }, gradingInputDigest: "fixture", committedAt: 1 },
});
const project = (rows: GradeRow[], lang: "en" | "ms") =>
  boxesByPage([unit], { runId: unit.runId, hidden: null }, { rows, labels: APP_STRINGS[lang]["overlay.mark"] });

describe("saved grade on every fragment", () => {
  it.each([
    [3, 3, "full", "3/3", "Full marks", "Markah penuh"],
    [1, 3, "partial", "1/3", "Partial marks", "Markah separa"],
    [0, 3, "zero", "0/3", "Zero marks", "Sifar markah"],
    [2, null, "unknownMax", "2", "Maximum unknown", "Markah maksimum tidak diketahui"],
    [0, null, "zero", "0", "Zero marks", "Sifar markah"],
  ] as const)("displays %s with maximum %s in both languages on both pages", (points, max, kind, score, en, ms) => {
    for (const lang of ["en", "ms"] as const) {
      const index = project([row(points, max)], lang);
      expect([...index.keys()]).toEqual([2, 3]);
      const mark = { kind, label: score + " · " + (lang === "en" ? en : ms) };
      expect([...index.values()].flat().map(box => box.mark)).toEqual([mark, mark, mark]);
    }
  });

  it("does not paint absent, failed or superseded results as zero", () => {
    const previous = row(0, 3);
    expect(project([previous], "en").get(3)?.[0]?.mark?.kind).toBe("zero");
    // Each grading:state read replaces the previous snapshot. After Send it describes revision 2.
    for (const rows of [[], [{ ...previous, state: "failed" as const }], [{ ...previous, grade: null }],
      [{ ...previous, unitId: "another unit" }], [{ ...previous, revision: 2, state: "ungraded" as const, grade: null }]]) {
      expect([...project(rows, "en").values()].flat().map(box => box.mark)).toEqual([null, null, null]);
    }
  });
  it("uses the saved effective maximum, including an explicitly unknown one", () => {
    const previous = row(2, 3);
    expect(project([{ ...previous, grade: { ...previous.grade!, effectiveMaximum: 2, maximumSource: "question" } }], "en").get(3)?.[0]?.mark)
      .toEqual({ kind: "full", label: "2/2 · Full marks" });
    expect(project([{ ...previous, grade: { ...previous.grade!, effectiveMaximum: null, maximumSource: "unknown" } }], "en").get(3)?.[0]?.mark)
      .toEqual({ kind: "unknownMax", label: "2 · Maximum unknown" });
    expect(project([previous], "en").get(3)?.[0]?.mark?.label).toBe("2/3 · Partial marks");
  });
  it("shows review instead of a stale saved score on every fragment", () => {
    const blocked = { ...unit, marks: { maximum: null, status: "conflict" as const, source: "unknown" as const, children: [], shared: false, questionMaximum: 3, schemeMaximum: 4, childrenMaximum: null } };
    const index = boxesByPage([blocked], { runId: unit.runId, hidden: null }, { rows: [row(3, 3)], labels: APP_STRINGS.en["overlay.mark"] });
    expect([...index.values()].flat().map(box => box.mark)).toEqual(Array(3).fill({ kind: "review", label: "Needs review" }));
    expect(project([{ ...row(3, 3), grade: null, state: "ungraded", code: E.GRADE_CHOICE }], "ms").get(3)?.[0]?.mark)
      .toEqual({ kind: "review", label: "Perlu semakan" });
  });
});

describe("verified v4 question structure", () => {
  const structured: GradableUnit = {
    ...unit, unitId: "opaque-unit", printedUnitId: "5(c)(ii)",
    structureRevision: "digest",
    fragments: [
      {pageKey:"q:02",box:bottom,fragmentId:"task:2"},
      {pageKey:"q:03",box:top,fragmentId:"task:3"},
      {pageKey:"q:04",box:top,fragmentId:"bilingual:4"},
    ],
    stimulusSources: [{pageKey:"q:01",box:top,partIndex:0,fragmentId:"stem:1"}],
    duplicateSources: [{slot:"question",pageKey:"q:04",pageNumber:4,partIndex:1,box:bottom,fragmentId:"redundant:4",canonicalFragmentId:"task:2",reason:"redundant_copy"}],
    figureSources: [{slot:"question",pageKey:"q:05",pageNumber:5,partIndex:0,box:top,fragmentId:"figure:5"}],
  };
  const ready: StructureSummary = {state:"ready",code:null,canRetry:false,reviewRegions:[]};
  const options = {runId:"current",hidden:null,structure:ready};
  it("tags only owned MCQ option sources, not shared stimuli, manual or empty choices", () => {
    const mcq: GradableUnit = {...structured, choice:{ options:[
      {id:"A",sources:["task:3"]}, {id:"B",sources:["stem:1"]},
    ]}};
    const tagged = (u: GradableUnit) => [...boxesByPage([u],options).values()].flat().filter(b => b.isChoiceOption).map(b => b.id);
    expect(tagged(mcq)).toEqual(["task:3"]);
    expect(tagged({...mcq,choice:{options:[]}})).toEqual([]);
    expect(tagged({...mcq,choice:{options:[{id:"B",sources:["stem:1"]}]}})).toEqual([]);
    expect(tagged({...mcq,runId:"stale"})).toEqual([]);
    expect(tagged({...mcq,manualQuestion:{revision:"r",unitId:mcq.unitId,originalUnitId:mcq.unitId,content:{printedUnitId:"5",questionText:"Choose.",questionMarks:2},regions:[{pageNumber:3,box:top}],stimulusRegions:[],contextComplete:true,requiresVisualGrading:false}})).toEqual([]);
  });
  function gradedBoxes(mcq: GradableUnit) {
    const result = row(0, 2);
    const grade = { ...result.grade!, choiceResult: { selected: "A", correct: "B" } };
    return boxesByPage([mcq], options, {
      rows: [{ ...result, unitId: mcq.unitId, grade }], labels: APP_STRINGS.en["overlay.mark"],
    });
  }
  it.each([false, true])("falls back to one question box without identified options (manual %s)", manual => {
    const mcq: GradableUnit = {
      ...structured,
      choice: { options: manual ? [{ id: "A", sources: ["task:3"] }] : [], key: { id: "B", source: "direct" } },
    };
    if (manual) mcq.manualQuestion = {
      revision: "r", unitId: mcq.unitId, originalUnitId: mcq.unitId,
      content: { printedUnitId: "5", questionText: "Choose.", questionMarks: 2 },
      regions: [{ pageNumber: 3, box: bottom }, { pageNumber: 3, box: top }],
      stimulusRegions: [], contextComplete: true, requiresVisualGrading: false,
    };
    const boxes = [...gradedBoxes(mcq).values()].flat().filter(box => box.unitId === mcq.unitId);
    expect(boxes.length).toBeGreaterThan(1);
    expect(boxes.some(box => box.isChoiceOption)).toBe(false);
    expect(boxes[0]).toMatchObject({ box: manual ? top : bottom, mark: { choiceVerdict: true, kind: "zero" } });
    expect(boxes.slice(1).every(box => box.mark === null)).toBe(true);
  });
  it("places one verdict on a grouped figure shared by four printed letters", () => {
    const mcq: GradableUnit = {...structured, questionText:'1. Choose.\nA  B\nC  D\n<figure id="grid"/>',
      fragments:[structured.fragments[0]!, {pageKey:"q:02", partIndex:1, box:top, fragmentId:"grid"}],
      figureSources:[], stimulusSources:[], duplicateSources:[],
      choice:{options:(["A","B","C","D"] as const).map(id => ({id, sources:["grid"]}))}};
    const boxes = gradedBoxes(mcq).get(2)!;
    expect(boxes.filter(b => b.isChoiceOption || b.mark)).toMatchObject([
      {id:"grid", isChoiceOption:true, mark:{kind:"zero", label:"Incorrect"}},
    ]);
  });
  it("shows a single verdict on the first choice box across pages", () => {
    const mcq: GradableUnit = { ...structured, choice: { options: [
      { id: "A", sources: ["task:3"] }, { id: "B", sources: ["bilingual:4"] },
    ] } };
    const marked = [...gradedBoxes(mcq).values()].flat().filter(box => box.mark);
    expect(marked).toMatchObject([{ id: "task:3", mark: { kind: "zero", label: "Incorrect" } }]);
  });
  it("coalesces contiguous same-page MCQ option fragments into one box without merging across column wraps or obstacles", () => {
    const splitOptions: GradableUnit = {
      ...structured, unitId: "q3", printedUnitId: "3", stimulusSources: [], duplicateSources: [], figureSources: [],
      fragments: [
        { pageKey: "q:02", partIndex: 0, box: [.10, .08, .60, .04], fragmentId: "q3:stem" },
        { pageKey: "q:02", partIndex: 1, box: [.15, .46, .20, .035], fragmentId: "q3:a" },
        { pageKey: "q:02", partIndex: 2, box: [.15, .50, .27, .035], fragmentId: "q3:b" },
        { pageKey: "q:02", partIndex: 3, box: [.15, .54, .30, .035], fragmentId: "q3:c" },
        { pageKey: "q:02", partIndex: 4, box: [.15, .58, .28, .035], fragmentId: "q3:d" },
      ],
      choice: { options: [
        { id: "A", sources: ["q3:a"] }, { id: "B", sources: ["q3:b"] },
        { id: "C", sources: ["q3:c"] }, { id: "D", sources: ["q3:d"] },
      ] },
    };
    const page2 = boxesByPage([splitOptions], options).get(2)!;
    expect(page2).toHaveLength(2);
    expect(page2[0]).toMatchObject({ id: "q3:stem", unitId: "q3", box: [.10, .08, .60, .04] });
    expect(page2[0]!.isChoiceOption).toBeUndefined();
    expect(page2[1]).toMatchObject({
      id: "q3:a+q3:b+q3:c+q3:d", unitId: "q3", isChoiceOption: true, sourceOrder: 1,
    });
    expect(page2[1]!.sourceId).toBeUndefined();
    expect(page2[1]!.box[0]).toBeCloseTo(.15);
    expect(page2[1]!.box[1]).toBeCloseTo(.46);
    expect(page2[1]!.box[2]).toBeCloseTo(.30);
    expect(page2[1]!.box[3]).toBeCloseTo(.155);

    // 2x2 option grid merges into one box.
    const grid: GradableUnit = {
      ...splitOptions, unitId: "grid",
      fragments: [
        { pageKey: "q:02", partIndex: 0, box: [.10, .10, .80, .05], fragmentId: "g:stem" },
        { pageKey: "q:02", partIndex: 1, box: [.15, .20, .30, .05], fragmentId: "g:a" },
        { pageKey: "q:02", partIndex: 2, box: [.55, .20, .30, .05], fragmentId: "g:b" },
        { pageKey: "q:02", partIndex: 3, box: [.15, .27, .30, .05], fragmentId: "g:c" },
        { pageKey: "q:02", partIndex: 4, box: [.55, .27, .30, .05], fragmentId: "g:d" },
      ],
      choice: { options: [
        { id: "A", sources: ["g:a"] }, { id: "B", sources: ["g:b"] },
        { id: "C", sources: ["g:c"] }, { id: "D", sources: ["g:d"] },
      ] },
    };
    const gridOpts = boxesByPage([grid], options).get(2)!.filter(b => b.isChoiceOption);
    expect(gridOpts).toHaveLength(1);
    expect(gridOpts[0]!.box.map(n => Number(n.toFixed(3)))).toEqual([.15, .2, .7, .12]);

    // Column-wrapped options (bottom-left to top-right) stay two boxes, one per column.
    const wrapped: GradableUnit = {
      ...splitOptions, unitId: "wrap",
      fragments: [
        { pageKey: "q:02", partIndex: 0, box: [.08, .60, .38, .08], fragmentId: "w:stem" },
        { pageKey: "q:02", partIndex: 1, box: [.08, .72, .35, .04], fragmentId: "w:a" },
        { pageKey: "q:02", partIndex: 2, box: [.08, .78, .35, .04], fragmentId: "w:b" },
        { pageKey: "q:02", partIndex: 3, box: [.54, .08, .35, .04], fragmentId: "w:c" },
        { pageKey: "q:02", partIndex: 4, box: [.54, .14, .35, .04], fragmentId: "w:d" },
      ],
      choice: { options: [
        { id: "A", sources: ["w:a"] }, { id: "B", sources: ["w:b"] },
        { id: "C", sources: ["w:c"] }, { id: "D", sources: ["w:d"] },
      ] },
    };
    const wrappedBoxes = gradedBoxes(wrapped).get(2)!;
    const wrappedOpts = wrappedBoxes.filter(b => b.isChoiceOption);
    expect(wrappedBoxes.filter(box => box.mark)).toMatchObject([
      { id: "w:a+w:b", sourceOrder: 1, mark: { choiceVerdict: true } },
    ]);
    expect(wrappedOpts).toHaveLength(2);
    expect(wrappedOpts.map(b => b.id)).toEqual(["w:c+w:d", "w:a+w:b"]);

    // An intervening stimulus box prevents merging options across the diagram.
    const withObstacle: GradableUnit = {
      ...splitOptions, unitId: "obs",
      stimulusSources: [{ pageKey: "q:02", partIndex: 5, box: [.15, .50, .40, .06], fragmentId: "obs:fig" }],
      fragments: [
        { pageKey: "q:02", partIndex: 0, box: [.10, .10, .60, .04], fragmentId: "obs:stem" },
        { pageKey: "q:02", partIndex: 1, box: [.15, .40, .20, .035], fragmentId: "obs:a" },
        { pageKey: "q:02", partIndex: 2, box: [.15, .44, .20, .035], fragmentId: "obs:b" },
        { pageKey: "q:02", partIndex: 3, box: [.15, .60, .20, .035], fragmentId: "obs:c" },
        { pageKey: "q:02", partIndex: 4, box: [.15, .64, .20, .035], fragmentId: "obs:d" },
      ],
      choice: { options: [
        { id: "A", sources: ["obs:a"] }, { id: "B", sources: ["obs:b"] },
        { id: "C", sources: ["obs:c"] }, { id: "D", sources: ["obs:d"] },
      ] },
    };
    const obsOpts = boxesByPage([withObstacle], options).get(2)!.filter(b => b.isChoiceOption);
    expect(obsOpts).toHaveLength(2);
    expect(obsOpts.map(b => b.id)).toEqual(["obs:a+obs:b", "obs:c+obs:d"]);
  });
  it("uses host fragment keys and the same answer address across continuation and bilingual regions", () => {
    const index = boxesByPage([structured], options);
    expect([...index.values()].flat().filter(box => box.unitId).map(box => [box.id,box.unitId])).toEqual([
      ["task:2","opaque-unit"],["task:3","opaque-unit"],["bilingual:4","opaque-unit"],
    ]);
    expect(index.get(1)?.[0]).toMatchObject({id:"stem:1",stimulusUnitIds:["opaque-unit"],mark:null});
    expect(index.has(5)).toBe(false); // a linked figure is evidence, not an ink/answer area
    expect(admitsInk(index.get(1)![0]!, "opaque-unit")).toBe(true);
    expect(admitsInk(index.get(1)![0]!, "other")).toBe(false);
    const source = index.get(3)![0]!;
    expect(admitsStoredInk(source,{unitId:"opaque-unit",box:top,sourceId:"task:3"})).toBe(true);
    expect(admitsStoredInk(source,{unitId:"opaque-unit",box:top,sourceId:"task:old"})).toBe(false);
    expect(admitsStoredInk(source,{unitId:"opaque-unit",box:top})).toBe(false);
  });
  it("admits detached answer spaces only for the owning unit without duplicating grade chrome", () => {
    const withSpaces: GradableUnit = {...structured, answerSpaces:[{pageKey:"q:06",box:bottom,fragmentId:"space:6",requiresVisualGrading:true}]};
    const index = boxesByPage([withSpaces],options,{rows:[{...row(2,2),unitId:structured.unitId}],labels:APP_STRINGS.en["overlay.mark"]});
    const space = index.get(6)![0]!;
    expect(space).toMatchObject({id:"space:6",sourceId:"space:6",unitId:structured.unitId,isAnswerSpace:true,mark:null,requiresVisualGrading:true});
    expect(admitsInk(space,structured.unitId)).toBe(true);
    expect(admitsInk(space,"other")).toBe(false);
    expect(admitsStoredInk(space,{unitId:structured.unitId,box:bottom,sourceId:"space:6"})).toBe(true);
    expect(admitsStoredInk(space,{unitId:structured.unitId,box:top,sourceId:"space:6"})).toBe(false);
    expect(admitsStoredInk(space,{unitId:structured.unitId,box:bottom,sourceId:"stale"})).toBe(false);
  });
  it("uses manual answer regions in place of automatic space and admits only the current revision", () => {
    const corrected: GradableUnit = {...structured, answerSpaces:[{pageKey:"q:06",box:bottom,fragmentId:"old"}],
      manualQuestion:{revision:"r1",unitId:structured.unitId,originalUnitId:structured.unitId,
        content:{printedUnitId:structured.printedUnitId!,questionText:"Explain.",questionMarks:2},
        regions:[{pageNumber:2,box:top}],stimulusRegions:[],answerSpaceRegions:[{pageNumber:7,box:bottom}],contextComplete:true,requiresVisualGrading:false}};
    const index = boxesByPage([corrected],options);
    expect(index.has(6)).toBe(false);
    const box = index.get(7)![0]!;
    expect(box.isAnswerSpace).toBe(true);
    expect(admitsStoredInk(box,{unitId:structured.unitId,box:bottom,sourceId:box.sourceId})).toBe(true);
    const newer = boxesByPage([{...corrected,manualQuestion:{...corrected.manualQuestion!,revision:"r2"}}],options).get(7)![0]!;
    expect(admitsStoredInk(newer,{unitId:structured.unitId,box:bottom,sourceId:box.sourceId})).toBe(false);
  });
  it("does not fall back to legacy rectangles for v4 observations without identity", () => {
    const missing = {...structured, fragments:[{pageKey:"q:02",box:top}]};
    expect(boxesByPage([missing],options).size).toBe(0);
    expect(boxesByPage([missing],{runId:"current",hidden:null}).size).toBe(0);
  });
  it.each(["extracting","structuring","interrupted"] as const)("keeps %s observations review-only without exposing previous answers or ink", state => {
    const structure: StructureSummary = {...ready,state,reviewRegions:[
      {slot:"question",pageKey:"q:02",box:bottom,fragmentId:"task:2",reason:"pending",candidateUnitIds:["opaque-unit"]},
      {slot:"scheme",pageKey:"s:01",box:top,fragmentId:"rubric:1",reason:"pending",candidateUnitIds:["opaque-unit"]},
    ]};
    const index = boxesByPage([structured],{...options,structure},{rows:[{...row(2,2),unitId:"opaque-unit"}],labels:APP_STRINGS.en["overlay.mark"]});
    expect([...index.keys()]).toEqual([2]);
    expect(index.get(2)?.[0]).toMatchObject({unitId:"",mark:null,reviewRegion:{fragmentId:"task:2"}});
    expect(admitsInk(index.get(2)![0]!, "opaque-unit")).toBe(false);
  });
  it.each(["route", "prompt", "unknown_capacity", "oversize", "timeout", "response", "interrupted", "snapshot", "task_failed"])("makes %s quarantined observations non-interactive", code => {
    const region = {slot:"question" as const, pageKey:"q:02", box:bottom, fragmentId:"raw", reason:code, candidateUnitIds:[]};
    const structure: StructureSummary = {...ready,state:"review",code,reviewRegions:[region]};
    const box = boxesByPage([],{...options,structure}).get(2)![0]!;
    expect(box.reviewRegion).toEqual(region);
    expect(reviewRegionRepairable(structure,region,[])).toBe(false);
    // An unrelated manually repaired/verified unit must not reactivate raw quarantine.
    expect(reviewRegionRepairable(structure,region,[structured])).toBe(false);
  });
  it.each(["invalid_structure", "stale_digest", "invalid_snapshot", "invalid_hierarchy", "invalid_partition", "unscoped_review", "isolation_unproved"])("does not treat global %s validation quarantine as a repairable fragment", reason => {
    const region = {slot:"question" as const,pageKey:"q:02",box:bottom,fragmentId:"raw",reason,candidateUnitIds:[]};
    const structure: StructureSummary = {...ready,state:"review",code:"validation",reviewRegions:[region]};
    expect(reviewRegionRepairable(structure,region,[])).toBe(false);
    expect(reviewRegionRepairable(structure,region,[structured])).toBe(false);
  });
  it("keeps genuine review repair independent from verified question and answer-space selection", () => {
    const region = {slot:"question" as const,pageKey:"q:02",box:bottom,fragmentId:"review",reason:"identity_conflict",candidateUnitIds:[]};
    const structure: StructureSummary = {...ready,state:"review",code:"validation",reviewRegions:[region]};
    expect(reviewRegionRepairable(structure,region,[])).toBe(true);
    expect(reviewRegionRepairable({...structure,state:"interrupted"},region,[])).toBe(false);
    const math: GradableUnit = {...structured,answerSpaces:[{pageKey:"q:06",box:bottom,fragmentId:"space:6",requiresVisualGrading:true}]};
    const index = boxesByPage([math],{...options,structure});
    expect(index.get(6)?.[0]).toMatchObject({unitId:math.unitId,isAnswerSpace:true});
    expect(index.get(2)?.some(box => box.unitId === math.unitId)).toBe(true);
  });
  it("excludes a retained conflicted answer address but preserves independent verified units", () => {
    const conflict = {...structured,structureReview:"identity_conflict"};
    const other = {...structured,unitId:"independent",fragments:[{pageKey:"q:06",box:top,fragmentId:"independent:6"}],stimulusSources:[]};
    const structure: StructureSummary = {...ready,state:"review",reviewRegions:[{slot:"question",pageKey:"q:02",box:bottom,fragmentId:"task:2",reason:"identity_conflict",candidateUnitIds:["opaque-unit"]}]};
    const index = boxesByPage([conflict,other],{...options,structure});
    expect([...index.keys()]).toEqual([6,2]);
    expect(index.get(6)?.[0]).toMatchObject({unitId:"independent",id:"independent:6"});
    expect(index.get(2)?.[0]).toMatchObject({unitId:"",mark:null});
    expect(admitsInk(index.get(2)![0]!, "opaque-unit")).toBe(false);
  });
});

describe("question fragments", () => {
  it("keeps fragment identities stable when unrelated boxes are inserted and changes them for a new run", () => {
    const options = { runId: "current", hidden: null };
    const neighbor = { ...unit, unitId: "2(a)", fragments: [{ pageKey: "q:02", box: top }] };
    const initial = boxesByPage([unit], options).get(2)!.map(box => box.id);
    const expanded = boxesByPage([neighbor, unit], options).get(2)!.filter(box => box.unitId === unit.unitId).map(box => box.id);
    expect(expanded).toEqual(initial);
    expect(new Set(initial).size).toBe(2);
    expect(boxesByPage([{ ...unit, runId: "next" }], { ...options, runId: "next" }).get(2)!.map(box => box.id)).not.toEqual(initial);
  });
  it("transfers disclosure aria state to a matching replacement without replacing its region", () => {
    const element = (id = "") => {
      const attrs = new Map<string, string>();
      return { id, hidden: false, setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k), getAttribute: (k: string) => attrs.get(k) ?? null };
    };
    const previous = element(), next = element(), region = element("feedback");
    previous.setAttribute("aria-expanded", "true"); previous.setAttribute("aria-controls", "feedback");
    next.setAttribute("aria-label", "Question 1(a): 1/2");
    const anchor: DisclosureAnchor = { fragmentId: "run-fragment", kind: "grade", revision: 1, identity: "grade-commit-A", button: previous as unknown as HTMLButtonElement };
    const open = { ...anchor, host: region as unknown as HTMLDivElement };
    const replacement = { ...anchor, button: next as unknown as HTMLButtonElement };
    for (const change of [{ fragmentId: "new-fragment" }, { revision: 2 }, { identity: "new-grade" }, { kind: "saved" as const }]) {
      expect(reanchorDisclosure(open, { ...replacement, ...change })).toBe(false);
      expect(previous.getAttribute("aria-expanded")).toBe("true");
    }
    next.hidden = true; expect(reanchorDisclosure(open, replacement)).toBe(false); next.hidden = false;
    expect(reanchorDisclosure(open, replacement)).toBe(true);
    expect(previous.getAttribute("aria-expanded")).toBe("false");
    expect(previous.getAttribute("aria-controls")).toBeNull();
    expect(next.getAttribute("aria-expanded")).toBe("true");
    expect(next.getAttribute("aria-controls")).toBe("feedback");
    expect(region.getAttribute("aria-label")).toBe("Question 1(a): 1/2");
  });
  it("selects the same unit once per click, Enter or Space on each graded fragment", () => {
    const selected: string[] = [];
    for (const fragment of [...project([row(2, 3)], "en").values()].flat()) {
      const entry = new EventTarget();
      bindOverlayActivation(entry, fragment.unitId, id => selected.push(id));
      entry.dispatchEvent(new Event("click"));
      expect(selected.splice(0)).toEqual([unit.unitId]);
      for (const key of ["Enter", " ", "ArrowDown"]) {
        const event = Object.assign(new Event("keydown", { cancelable: true }), { key });
        entry.dispatchEvent(event);
        const activates = key !== "ArrowDown";
        expect(selected.splice(0)).toEqual(activates ? [unit.unitId] : []);
        expect(event.defaultPrevented).toBe(activates);
      }
      for (const flags of [{ repeat: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { metaKey: true }, { isComposing: true }, {}]) {
        const event = Object.assign(new Event("keydown", { cancelable: true }), { key: " ", ...flags });
        if (!Object.keys(flags).length) event.preventDefault();
        entry.dispatchEvent(event);
        expect(selected.splice(0)).toEqual([]);
      }
    }
  });

  it("draws each fragment using its own box rather than the unit summary", () => {
    const index = boxesByPage([unit], { runId: "current", hidden: null });
    expect([...index.keys()]).toEqual([2, 3]);
    expect(index.get(2)?.map(({ box }) => box)).toEqual([top, bottom]);
    expect(index.get(3)).toMatchObject([
      { unitId: "1(a)", box: top, questionMarks: 2, schemeMaxMarks: null, drift: ["mark_mismatch"] },
    ]);
  });

  it("draws a linked stimulus once and never assigns its grade or selection to another unit", () => {
    const shared = { pageKey: "q:01", box: [0.1, 0.1, 0.8, 0.4] as Box, partIndex: 0 };
    const b = { ...unit, unitId: "1(b)", stimulusSources: [shared] };
    const c = { ...emptyUnit("1(c)"), runId: "current", stimulusSources: [shared] };
    const old = { ...c, runId: "old", unitId: "old" };
    const index = boxesByPage([b, c, old], { runId: "current", hidden: null }, { rows: [{ ...row(2, 2), unitId: b.unitId }], labels: APP_STRINGS.en["overlay.mark"] });
    const stimuli = index.get(1)!;
    expect(stimuli).toHaveLength(1);
    expect(stimuli[0]).toMatchObject({ box: shared.box, mark: null, stimulusUnitIds: ["1(b)", "1(c)"] });
    expect(admitsInk(stimuli[0]!, b.unitId)).toBe(true);
    expect(admitsInk(stimuli[0]!, c.unitId)).toBe(true);
    expect(admitsInk(stimuli[0]!, "2(a)")).toBe(false);
    expect(admitsInk(stimuli[0]!, "old")).toBe(false);
    expect(index.get(2)![0]!.mark?.kind).toBe("full");
    expect(admitsInk(index.get(2)![0]!, c.unitId)).toBe(false);
  });

  it("omits contradictory and overlapping stimulus geometry", () => {
    const shared = { pageKey: "q:02", box: top, partIndex: 0 };
    const b = { ...unit, unitId: "1(b)", stimulusSources: [shared] };
    const c = { ...emptyUnit("1(c)"), runId: "current", stimulusSources: [{ ...shared, box: bottom }] };
    expect(boxesByPage([b, c], { runId: "current", hidden: null }).get(2)?.every(box => !box.stimulusUnitIds)).toBe(true);
    expect(boxesByPage([b], { runId: "current", hidden: null }).get(2)?.every(box => !box.stimulusUnitIds)).toBe(true);
  });

  it("draws confirmed manual regions in place of automatic boxes and isolates the selected stimulus", () => {
    const repaired: GradableUnit = {...unit, manualQuestion:{revision:"r",unitId:unit.unitId,originalUnitId:unit.unitId,content:{printedUnitId:unit.unitId,questionText:"Explain.",questionMarks:2},regions:[{pageNumber:5,box:top}],stimulusRegions:[{pageNumber:4,box:bottom}],contextComplete:true,requiresVisualGrading:true},stimulusSources:[{pageKey:"q:01",box:top,partIndex:0}]};
    const index = boxesByPage([repaired], {runId:"current",hidden:null});
    expect([...index.keys()]).toEqual([4,5]);
    expect(index.get(5)![0]).toMatchObject({unitId:unit.unitId,box:top});
    expect(index.get(4)![0]).toMatchObject({stimulusUnitIds:[unit.unitId],box:bottom});
    expect(admitsInk(index.get(4)![0]!,"1(b)")).toBe(false);
  });

  it("does not draw without matching active evidence or in a stale or scheme view", () => {
    const units = [unit, { ...unit, runId: "old", unitId: "old unit" }, { ...emptyUnit("2"), runId: "current" }];
    const index = boxesByPage(units, { runId: "current", hidden: null });
    expect(index.get(2)?.map(({ unitId }) => unitId)).toEqual(["1(a)", "1(a)"]);
    expect(boxesByPage(units, { runId: null, hidden: null }).size).toBe(0);
    for (const hidden of ["stale", "scheme_viewer"] as const) {
      expect(boxesByPage(units, { runId: "current", hidden }).size).toBe(0);
    }
    expect(overlayHiddenReason({ slot: "scheme", status: "complete", hasRun: true })).toBe("scheme_viewer");
    expect(overlayHiddenReason({ slot: "question", status: "running", hasRun: true })).toBeNull();
    expect(overlayHiddenReason({ slot: "question", status: "stale", hasRun: true })).toBe("stale");
  });

  it("picks only the highest first question box per unit across pages", () => {
    const multi: GradableUnit = {
      ...unit,
      fragments: [
        { pageKey: "q:02", box: bottom },
        { pageKey: "q:02", box: top },
        { pageKey: "q:03", box: top },
      ],
      answerSpaces: [{ pageKey: "q:01", box: top, fragmentId: "ans:1", requiresVisualGrading: false }],
    };
    const other: GradableUnit = {
      ...emptyUnit("2(a)"),
      runId: "current",
      fragments: [
        { pageKey: "q:02", box: [0.55, 0.25, 0.3, 0.2] },
        { pageKey: "q:02", box: [0.15, 0.25, 0.3, 0.2] },
      ],
    };
    const index = boxesByPage([multi, other], { runId: "current", hidden: null });
    const primary = primaryQuestionBoxes(index);
    expect(primary.size).toBe(2);
    // For multi: skips page 1 answer space, picks highest box on page 2 (not bottom, not page 3).
    expect(primary.has(index.get(1)![0]!)).toBe(false);
    const multiPage2 = index.get(2)!.filter(box => box.unitId === "1(a)");
    expect(multiPage2).toHaveLength(2);
    expect(primary.has(multiPage2[0]!)).toBe(true);
    expect(primary.has(multiPage2[1]!)).toBe(false);
    expect(primary.has(index.get(3)![0]!)).toBe(false);
    // For other: tie-breaks same-height boxes by leftmost position.
    const otherPage2 = index.get(2)!.filter(box => box.unitId === "2(a)");
    expect(otherPage2).toHaveLength(2);
    expect(otherPage2[0]!.box[0]).toBe(0.15);
    expect(primary.has(otherPage2[0]!)).toBe(true);
    expect(primary.has(otherPage2[1]!)).toBe(false);
  });
});


describe("continuous scheme selection", () => {
  it("clips each physical page and preserves order in either drag direction", () => {
    const a = { page: 2, x: .125, y: .75 };
    const b = { page: 4, x: .875, y: .25 };
    const expected = [
      { pageNumber: 2, box: [.125, .75, .75, .25] },
      { pageNumber: 3, box: [.125, 0, .75, 1] },
      { pageNumber: 4, box: [.125, 0, .75, .25] },
    ];
    expect(regionsBetween(a, b)).toEqual(expected);
    expect(regionsBetween(b, a)).toEqual(expected);
  });
  it("uses one rectangle within a page and rejects empty selection", () => {
    const a = { page: 1, x: .75, y: .25 };
    const b = { page: 1, x: .25, y: .75 };
    expect(regionsBetween(a, b)).toEqual([{ pageNumber: 1, box: [.25, .25, .5, .5] }]);
    expect(regionsBetween(a, a)).toEqual([]);
  });
});
