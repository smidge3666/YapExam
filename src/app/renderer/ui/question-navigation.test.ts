import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HOLD_SHORTCUT } from "../voice/shortcut.js";
import { DEFAULT_DRAWING_SHORTCUTS } from "./drawing-shortcuts.js";
import { admitsInk, boxesByPage, type OverlayBox } from "../pdf/overlay-evidence.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import { insideBox } from "./handwriting.js";
import { adjacentQuestion, consumeQuestionShortcut, DEFAULT_QUESTION_SHORTCUTS, questionAction, questionKeyAvailable, questionKeyLabel, questionRevealTopOffset, questionTargets, readQuestionShortcuts, resolveQuestionReveal, resolveQuestionShortcuts, writeQuestionShortcuts } from "./question-navigation.js";

const key = (name: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: name, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
  getModifierState: () => false, ...extra,
}) as KeyboardEvent;
const box = (unitId: string, top: number, extra: Partial<OverlayBox> = {}): OverlayBox => ({
  id: unitId, unitId, box: [0.1, top, 0.5, 0.1], questionMarks: 1, schemeMaxMarks: 1,
  sectionTag: "", mark: null, drift: [], ...extra,
});
const fragment = (id: string, box: OverlayBox["box"], partIndex?: number) => ({
  pageKey: "q:02", fragmentId: id, box, partIndex,
});
const unit = (unitId: string, box: OverlayBox["box"], partIndex?: number): GradableUnit => ({
  ...emptyUnit(unitId), runId: "current", fragments: [fragment(unitId + ":source", box, partIndex)],
});
const structured = (units: readonly GradableUnit[]) => boxesByPage(units, {
  runId: "current", hidden: null, structure: {state:"ready", code:null, canRetry:false, reviewRegions:[]},
});
const manual = (box: OverlayBox["box"], fixed: boolean): GradableUnit => ({
  ...unit("manual", [.12,.85,.35,.06], 0), ...(fixed ? {} : {fragments:[]}),
  manualQuestion: {
    revision: "manual-revision", unitId: "manual", originalUnitId: fixed ? "manual" : null,
    content: {printedUnitId: "3", questionText: "Manual task", questionMarks: null},
    regions: [{pageNumber: 2, box}], stimulusRegions: [], contextComplete: true, requiresVisualGrading: false,
  },
});
const spread = (rtl = false) => [
  unit("right-top", [.50,.10,.45,.26], rtl ? 0 : 2),
  unit("left-top", [.10,.20,.41,.22], rtl ? 2 : 0),
  unit("right-bottom", [.55,.40,.39,.12], rtl ? 1 : 3),
  unit("left-bottom", [.10,.50,.39,.12], rtl ? 3 : 1),
];
afterEach(() => vi.unstubAllGlobals());

describe("question navigation", () => {
  it("uses physical prompt order across pages, ignoring shared context and repeated or detached regions", () => {
    const targets = questionTargets(new Map([
      [2, [box("1(a)", 0.1), box("1(b)", 0.2, { isAnswerSpace: true }), box("2(a)", 0.6)]],
      [1, [box("", 0.05, { stimulusUnitIds: ["1(a)"] }), box("1(a)", 0.2), box("1(b)", 0.5)]],
    ]));
    expect(targets).toEqual([
      { unitId: "1(a)", page: 1, left: .1, right: .6, top: 0.2 },
      { unitId: "1(b)", page: 1, left: .1, right: .6, top: 0.5 },
      { unitId: "2(a)", page: 2, left: .1, right: .6, top: 0.6 },
    ]);
    expect(adjacentQuestion(targets, null, "next")).toBe(targets[0]);
    expect(adjacentQuestion(targets, "1(a)", "previous")).toBeUndefined();
    expect(adjacentQuestion(targets, "1(a)", "next")).toBe(targets[1]);
    expect(adjacentQuestion(targets, "2(a)", "previous")).toBe(targets[1]);
    expect(adjacentQuestion(targets, "2(a)", "next")).toBeUndefined();
    expect(adjacentQuestion([], null, "next")).toBeUndefined();
  });
  it("navigates both halves in committed order without changing overlapping paint and ink targets", () => {
    const pages = structured(spread());
    const overlays = pages.get(2)!;
    const targets = questionTargets(pages);
    expect(targets.map(t => t.unitId)).toEqual(["left-top", "left-bottom", "right-top", "right-bottom"]);
    expect(adjacentQuestion(targets, "left-bottom", "next")?.unitId).toBe("right-top");
    expect(adjacentQuestion(targets, "right-top", "previous")?.unitId).toBe("left-bottom");
    expect(overlays.map(box => box.unitId)).toEqual(["right-top", "left-top", "right-bottom", "left-bottom"]);
    const topmost = overlays.findLast(box => insideBox({x:.505,y:.25}, box.box))!;
    expect(topmost.unitId).toBe("left-top");
    expect(admitsInk(topmost, "left-top")).toBe(true);
    expect(admitsInk(topmost, "right-top")).toBe(false);
  });

  it("anchors a question wrapping into the right column on its bottom-left stem", () => {
    const stem = unit("wrap", [.10,.65,.37,.15], 1);
    const pages = structured([
      unit("after", [.56,.30,.37,.13], 3),
      {...stem, fragments:[...stem.fragments, fragment("continuation", [.55,.06,.40,.18], 2)]},
      unit("before", [.12,.25,.36,.15], 0),
    ]);
    expect(pages.get(2)?.[0]?.id).toBe("continuation");
    expect(questionTargets(pages)).toEqual([
      {unitId:"before", page:2, left:.12, right:.12+.36, top:.25},
      {unitId:"wrap", page:2, left:.10, right:.10+.37, top:.65},
      {unitId:"after", page:2, left:.56, right:.56+.37, top:.30},
    ]);
  });

  it.each<{
    name: string; box: OverlayBox["box"]; fixed?: boolean; rtl?: boolean; expected: string[];
  }>([
    { name:"at the top of the right column", box:[.54,.06,.37,.04], fixed:true,
      expected:["left-top", "left-bottom", "manual", "right-top", "right-bottom"] },
    { name:"between left-column questions", box:[.20,.41,.20,.05],
      expected:["left-top", "manual", "left-bottom", "right-top", "right-bottom"] },
    { name:"above the first left-column question", box:[.20,.15,.20,.05],
      expected:["manual", "left-top", "left-bottom", "right-top", "right-bottom"] },
    { name:"after the last left-column question", box:[.20,.71,.20,.05],
      expected:["left-top", "left-bottom", "manual", "right-top", "right-bottom"] },
    { name:"in the left column of an RTL spread", box:[.13,.12,.35,.04], rtl:true, fixed:true,
      expected:["right-top", "right-bottom", "manual", "left-top", "left-bottom"] },
    { name:"with only a grazing overlap", box:[.494,.27,.19,.06],
      expected:["left-top", "left-bottom", "right-top", "manual", "right-bottom"] },
  ])("places a manual region $name without changing committed order", ({box, fixed, rtl, expected}) => {
    const pages = structured([...spread(rtl), manual(box, !!fixed)]);
    expect(pages.get(2)?.find(box => box.unitId === "manual")?.sourceOrder).toBeUndefined();
    expect(questionTargets(pages).map(t => t.unitId)).toEqual(expected);
  });

  it.each([false,true])("keeps manual stems and continuations inside their column with full-width spans (RTL: %s)", rtl => {
    const left = [.10,.72,.36,.06] as OverlayBox["box"];
    const right = [.55,.14,.37,.05] as OverlayBox["box"];
    const units = [
      unit("header",[.1,.02,.82,.08],0), unit("footer",[.1,.85,.82,.08],5),
      ...spread(rtl).map(source => ({...source,fragments:source.fragments.map(f=>({...f,partIndex:f.partIndex!+1}))})),
    ];
    expect(questionTargets(structured([...units,manual(left,false)])).map(t=>t.unitId)).toEqual(rtl ?
      ["header","right-top","right-bottom","left-top","left-bottom","manual","footer"] :
      ["header","left-top","left-bottom","manual","right-top","right-bottom","footer"]);
    const beforeRight = [.55,.105,.37,.03] as OverlayBox["box"];
    const rightTop = units.find(u=>u.unitId==="right-top")!;
    rightTop.fragments[0]!.box = [.55,.20,.37,.12];
    expect(questionTargets(structured([...units,manual(beforeRight,false)])).map(t=>t.unitId)).toEqual(rtl ?
      ["header","manual","right-top","right-bottom","left-top","left-bottom","footer"] :
      ["header","left-top","left-bottom","manual","right-top","right-bottom","footer"]);
    const split = manual(left,false);
    split.manualQuestion!.regions.push({pageNumber:2,box:right});
    const targets = questionTargets(structured([...units,split]));
    expect(targets.filter(t=>t.unitId==="manual")).toMatchObject([{ top:rtl ? right[1] : left[1] }]);
    expect(targets.map(t=>t.unitId)).toEqual(rtl ?
      ["header","manual","right-top","right-bottom","left-top","left-bottom","footer"] :
      ["header","left-top","left-bottom","manual","right-top","right-bottom","footer"]);
  });

  it.each([NaN,Infinity,-1,.5])("does not rank invalid direct producer values (%s)", sourceOrder => {
    const input = new Map([[1,[
      box("last", .53, {sourceOrder:1}), box("manual", .31, {sourceOrder}), box("first", .21,{sourceOrder:0}),
    ]]]);
    expect(questionTargets(input).map(t=>t.unitId)).toEqual(["first","manual","last"]);
  });

  it("inserts unranked boxes in geometric order, using y when there is no same-column box", () => {
    const sources = [unit("left", [.10,.20,.32,.08], 0), unit("right", [.62,.10,.32,.08], 1)];
    const pages = structured([
      ...sources, unit("gutter-late", [.47,.35,.10,.06]), unit("gutter-early", [.47,.15,.10,.03]),
      unit("isolated", [.585,.48,.025,.05]),
    ]);
    expect(questionTargets(pages).map(t => t.unitId)).toEqual(["gutter-early", "gutter-late", "left", "right", "isolated"]);
  });

  it("leaves legacy v3 overlays geometric even when their partIndex could collide", () => {
    const [right, ...rest] = spread();
    const original = right!.fragments[0]!;
    // Legacy positions distinguish two observations sharing the same page and geometry.
    const collision = {...right!, fragments:[original, {...original, partIndex:0}]};
    const pages = boxesByPage([collision, ...rest], {runId:"current", hidden:null});
    const overlays = pages.get(2)!;
    expect(new Set(overlays.filter(box => box.unitId === "right-top").map(box => box.id)).size).toBe(2);
    expect(overlays.every(box => box.sourceOrder === undefined)).toBe(true);
    expect(questionTargets(pages).map(t => t.unitId)).toEqual(["right-top", "left-top", "right-bottom", "left-bottom"]);
  });

  it("ignores invalid ranks and excludes stale or unreviewable question regions", () => {
    const nothing = unit("stale", [.56,.03,.38,.08], 0);
    const reviewed = unit("review", [.56,.06,.38,.08], 0);
    const pages = structured([
      unit("left", [.10,.22,.37,.12], 0),
      unit("right", [.56,.27,.38,.10], 0), // Equal valid ranks keep geometric order.
      unit("nan", [.55,.13,.38,.09], NaN),
      unit("negative", [.10,.45,.37,.10], -1),
      {...nothing, runId:"old"}, {...reviewed, structureReview:"stale_source"},
    ]);
    expect(pages.get(2)?.map(({unitId, sourceOrder}) => [unitId, sourceOrder])).toEqual([
      ["nan", undefined], ["left", 0], ["right", 0], ["negative", undefined],
    ]);
    expect(questionTargets(pages).map(t => t.unitId)).toEqual(["left", "negative", "nan", "right"]);
  });

  it("reveals the grouped diagram once for four letters", () => {
    const mcq = unit("diagram", [.1,.1,.6,.1], 0);
    mcq.fragments.push(fragment("grid", [.125,.5,.75,.25], 1));
    mcq.choice = {options: (["A","B","C","D"] as const).map(id => ({id, sources:["grid"]}))};
    const pages = structured([mcq]);
    expect(pages.get(2)?.filter(b => b.isChoiceOption)).toMatchObject([{id:"grid"}]);
    expect(questionTargets(pages)).toMatchObject([{unitId:"diagram", optionRegion:{
      page:2, left:.1, right:.875, top:.1, bottom:.75,
    }}]);
  });

  it("keeps canonical prompt order while revealing options on later pages", () => {
    const targets = questionTargets(new Map([
      [1, [box("one", .1), box("two", .4)]],
      [2, [box("one", .7, { isChoiceOption: true })]],
      [3, [box("one", .1, { isChoiceOption: true })]],
    ]));
    expect(targets).toEqual([
      { unitId: "one", page: 1, left: .1, right: .6, top: .1, optionRegion: { page: 2, left: .1, right: .6, top: .7, bottom: .7 + .1, continuesNextPage: true } },
      { unitId: "two", page: 1, left: .1, right: .6, top: .4 },
    ]);
  });
  it("frames a single coarse or options-only box and ignores invalid and shared options", () => {
    const targets = questionTargets(new Map([[1, [
      box("coarse", .1, { isChoiceOption: true, box: [.1,.1,.8,.5] }),
      box("only", .65, { isChoiceOption: true }),
      box("written", .8),
      box("written", .9, { isChoiceOption: true, box: [.1,.9,.5,.2] }),
      box("written", .2, { isChoiceOption: true, stimulusUnitIds: ["written"] }),
    ]]]));
    expect(targets.map(t => t.optionRegion)).toEqual([
      { page: 1, left: .1, right: .9, top: .1, bottom: .6 }, { page: 1, left: .1, right: .6, top: .65, bottom: .75 }, undefined,
    ]);
  });
  const choice = (unitId: string, coords: OverlayBox["box"]) => box(unitId, coords[1], { box: coords, isChoiceOption: true });
  it("combines both rows of a tall option grid including the taller bottom-right choice", () => {
    const [target] = questionTargets(new Map([[1, [
      choice("grid", [.1,.3,.3,.18]), choice("grid", [.6,.3,.3,.18]),
      choice("grid", [.1,.65,.3,.18]), choice("grid", [.6,.65,.3,.22]),
    ]]]));
    expect(target?.optionRegion).toEqual({ page: 1, left: .1, right: .6+.3, top: .3, bottom: .65 + .22 });
  });
  it("keeps an indented sibling after a narrow first choice in a wrapped column", () => {
    const [target] = questionTargets(new Map([[1, [
      choice("wrap", [.6,.1,.3,.2]), choice("wrap", [.1,.6,.08,.1]), choice("wrap", [.2,.75,.32,.1]),
    ]]]));
    expect(target?.optionRegion).toEqual({ page: 1, left: .1, right: .2+.32, top: .6, bottom: .85 });
  });
  it("keeps the full region when an option straddles the column split", () => {
    const [target] = questionTargets(new Map([[1, [
      choice("wide", [.1,.6,.35,.1]), choice("wide", [.4,.75,.3,.1]), choice("wide", [.6,.1,.3,.2]),
    ]]]));
    expect(target?.optionRegion).toEqual({ page: 1, left: .1, right: .6+.3, top: .1, bottom: .85 });
  });
  it("targets the left column on a wrap but combines aligned side-by-side choices", () => {
    const targets = questionTargets(new Map([[1, [
      box("wrap", .05), choice("wrap", [.6,.15,.3,.2]), choice("wrap", [.1,.75,.3,.1]),
      choice("aligned", [.1,.4,.3,.1]), choice("aligned", [.6,.42,.3,.12]),
    ]]]));
    expect(targets[0]?.optionRegion).toEqual({page:1,left:.1,right:.6,top:.05,bottom:.85});
    expect(targets[1]?.optionRegion).toEqual({page:1,left:.1,right:.6+.3,top:.4,bottom:.54});
  });
  it("attaches a stem and separate choices but excludes shared, review and answer areas on both axes", () => {
    const outside = [0, 0, 1, 1] as const;
    const [target] = questionTargets(new Map([[1, [
      box("q", .2, {box:[.2,.2,.5,.1]}),
      choice("q", [.25,.4,.25,.1]), choice("q", [.25,.6,.5,.1]),
      box("q", 0, {box:[...outside], stimulusUnitIds:["q"]}),
      box("q", 0, {box:[...outside], isAnswerSpace:true}),
      box("q", 0, {box:[...outside], reviewRegion:{fragmentId:"f", slot:"question", pageKey:"q:01",
        box:[...outside], reason:"review", candidateUnitIds:["q"]}}),
    ]]]));
    expect(target).toEqual({unitId:"q", page:1, top:.2, left:.2, right:.75,
      optionRegion:{page:1, left:.2, right:.75, top:.2, bottom:.7}});
  });
  it("attaches diagrams transitively through a wide stem and by vertical proximity", () => {
    const diagram = box("q", .1, {box:[.5,.1,.25,.1]});
    const options = choice("q", [.1,.6,.15,.1]);
    const region = (...items: OverlayBox[]) => questionTargets(new Map([[1, [...items, options]]]))[0]!.optionRegion;
    expect(region(diagram, box("q", .3))).toMatchObject({top:.1, left:.1, right:.75});
    for (const top of [.4, .6]) {
      expect(region(box("q", top, {box:[.5,top,.25,.1]}))).toMatchObject({top, right:.75});
    }
  });
  it.each([false, true])("isolates wrapped stems, written prompts and two or three option columns (RTL %s)", rtl => {
    const x = rtl ? .75 : .05, other = rtl ? .05 : .75;
    const stem = box("q", .75, {box:[x,.75,.2,.1], sourceOrder:0});
    const end = choice("q", [other,.05,.2,.1]);
    const target = (...items: OverlayBox[]) => questionTargets(new Map([[1, items]]))[0]!;
    expect(target(stem, end).optionRegion).toEqual({page:1, top:.05, bottom:.05+.1, left:other, right:other+.2});
    expect(target({...end, isChoiceOption:false, sourceOrder:2}, stem,
      box("q", .85, {box:[x,.85,.22,.05], sourceOrder:1}))).toEqual({
        unitId:"q", page:1, top:.75, left:x, right:x+.22,
      });
    const first = choice("q", [x,.8,.2,.1]);
    const middle = choice("q", [.4,.4,.2,.1]);
    for (const items of [[end, first], [end, middle, first]]) {
      expect(target(stem, ...items).optionRegion).toEqual({page:1, top:.75, bottom:.9, left:x, right:x+.2});
    }
    // Committed ranks can pick the middle column after two splits.
    expect(target(...[middle, end, first].map((item, sourceOrder) => ({...item, sourceOrder}))).optionRegion)
      .toEqual({page:1, top:.4, bottom:.5, left:.4, right:.4+.2});
  });
  it("does not attach discarded prompts even through a full-width stem", () => {
    const [target] = questionTargets(new Map([[1, [
      box("q", .05, {box:[.65,.05,.2,.1]}), box("q", .5, {box:[.1,.5,.7,.1]}),
      choice("q", [.1,.75,.2,.1]), choice("q", [.6,.2,.2,.1]),
    ]]]));
    expect(target?.optionRegion).toMatchObject({top:.5, bottom:.85});
  });
  it("accepts default and customized keys, without taking modifiers, composition or undo", () => {
    expect(questionAction(key("w"), DEFAULT_QUESTION_SHORTCUTS)).toBe("previous");
    expect(questionAction(key("s"), DEFAULT_QUESTION_SHORTCUTS)).toBe("next");
    const custom = { previous: "ArrowUp", next: "4" };
    expect(questionAction(key("ArrowUp"), custom)).toBe("previous");
    expect(questionAction(key("4"), custom)).toBe("next");
    expect(questionAction(key("s"), custom)).toBeNull();
    for (const event of [key("4", { ctrlKey: true }), key("4", { altKey: true }), key("4", { metaKey: true }),
      key("4", { shiftKey: true }), key("4", { isComposing: true }), key("4", { getModifierState: name => name === "AltGraph" })]) {
      expect(questionAction(event, custom)).toBeNull();
    }
  });
  it("does not consume the previous-question shortcut on Android, including custom bindings", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    vi.stubGlobal("Element", class {});
    const preventDefault = vi.fn();
    for (const bindings of [DEFAULT_QUESTION_SHORTCUTS, { previous: "ArrowUp", next: "4" }]) {
      expect(questionAction(key(bindings.previous), bindings)).toBeNull();
      expect(consumeQuestionShortcut(key(bindings.previous, { preventDefault }), bindings)).toBeNull();
      expect(preventDefault).not.toHaveBeenCalled();
      expect(consumeQuestionShortcut(key(bindings.next, { preventDefault }), bindings)).toBe("next");
      expect(preventDefault).toHaveBeenCalledOnce();
      preventDefault.mockClear();
    }
  });
  it("dispatches a reused previous key to next on Android and preserves it on reload", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    const preventDefault = vi.fn();
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "w" };
    const bindings = { previous: "w", next: "w" };
    const resolved = resolveQuestionShortcuts(bindings, voice, DEFAULT_DRAWING_SHORTCUTS);
    expect(resolved).toEqual(bindings);
    expect(questionAction(key("w"), resolved)).toBe("next");
    expect(consumeQuestionShortcut(key("w", { preventDefault }), resolved)).toBe("next");
    expect(preventDefault).toHaveBeenCalledOnce();
  });
  it("preserves existing mic and pen bindings, repairs collisions and persists new preferences", () => {
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "w" };
    const drawing = { pen: "s", eraser: "e" };
    expect(resolveQuestionShortcuts(null, DEFAULT_HOLD_SHORTCUT, DEFAULT_DRAWING_SHORTCUTS)).toEqual(DEFAULT_QUESTION_SHORTCUTS);
    const repaired = resolveQuestionShortcuts({ previous: "w", next: "s" }, voice, drawing);
    expect(new Set([repaired.previous, repaired.next, "w", "s", "e"]).size).toBe(5);
    expect(questionKeyAvailable("ArrowUp", { ...voice, key: "ArrowUp" }, drawing)).toBe(false);
    expect(questionKeyAvailable("w", { ...voice, ctrlKey: true }, drawing)).toBe(true);
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v) });
    writeQuestionShortcuts({ previous: "ArrowUp", next: "4" });
    expect(readQuestionShortcuts(voice, drawing)).toEqual({ previous: "ArrowUp", next: "4" });
    values.set("yapexam-question-shortcuts", "broken");
    expect(readQuestionShortcuts(DEFAULT_HOLD_SHORTCUT, DEFAULT_DRAWING_SHORTCUTS)).toEqual(DEFAULT_QUESTION_SHORTCUTS);
  });
  it("rejects both mic and drawing bindings for question shortcuts", () => {
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "n" };
    for (const reserved of ["p", "e", "n"]) expect(questionKeyAvailable(reserved, voice, DEFAULT_DRAWING_SHORTCUTS)).toBe(false);
    expect(questionKeyAvailable("w", voice, DEFAULT_DRAWING_SHORTCUTS)).toBe(true);
  });
  it("localizes every arrow label using the persisted app language", () => {
    let language = "ms";
    vi.stubGlobal("localStorage", { getItem: () => language });
    expect(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map(questionKeyLabel)).toEqual([
      "Anak panah atas", "Anak panah bawah", "Anak panah kiri", "Anak panah kanan",
    ]);
    expect(questionKeyLabel("w")).toBe("W");
    language = "en";
    expect(questionKeyLabel("ArrowDown")).toBe("Down arrow");
  });
  it("consumes bound arrows even with no adjacent question, but yields to either open side pane", () => {
    class FakeElement {
      constructor(readonly pane?: "scheme" | "controls", readonly open = false) {}
      closest(selector: string) {
        return this.open && this.pane && selector.includes(`.${this.pane}-pane[data-open="true"]`) ? this : null;
      }
    }
    vi.stubGlobal("Element", FakeElement);
    const target = (node: FakeElement) => node as unknown as EventTarget;
    const arrows = { previous: "ArrowUp", next: "ArrowDown" };
    const preventDefault = vi.fn();
    expect(consumeQuestionShortcut(key("ArrowUp", { preventDefault, target: target(new FakeElement()) }), arrows)).toBe("previous");
    expect(adjacentQuestion([], null, "previous")).toBeUndefined();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    for (const pane of ["scheme", "controls"] as const) {
      const inPane = target(new FakeElement(pane, true));
      preventDefault.mockClear();
      expect(consumeQuestionShortcut(key("ArrowDown", { preventDefault, target: inPane }), arrows)).toBeNull();
      expect(preventDefault).not.toHaveBeenCalled();
      expect(consumeQuestionShortcut(key("s", { preventDefault, target: inPane }), DEFAULT_QUESTION_SHORTCUTS)).toBe("next");
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(consumeQuestionShortcut(key("ArrowDown", { preventDefault, target: target(new FakeElement(pane)) }), arrows)).toBe("next");
      expect(preventDefault).toHaveBeenCalledTimes(2);
    }
  });
  it("positions revealed question tops at the viewer midpoint without colliding with top toolbars", () => {
    expect(questionRevealTopOffset(780, 16)).toBe(390);
    expect(questionRevealTopOffset(780, 68)).toBe(390);
    expect(questionRevealTopOffset(100, 68)).toBe(68);
    expect(questionRevealTopOffset(0, 16)).toBe(16);
  });

  it("frames multipage stems, split options, and multipage written questions across adjacent pages", () => {
    // Stem on page 1, options on page 2
    const stemThenOptions = new Map<number, readonly OverlayBox[]>([
      [1, [box("q1", 0.72, { box: [0.1, 0.72, 0.5, 0.2] })]],
      [2, [box("q1", 0.05, { box: [0.15, 0.05, 0.55, 0.25], isChoiceOption: true })]],
    ]);
    const [t1] = questionTargets(stemThenOptions);
    expect(resolveQuestionReveal(t1!, stemThenOptions)).toEqual({
      page: 1, top: 0.72, endPage: 2, endBottom: 0.05 + 0.25, left: 0.1, right: 0.15 + 0.55, overflow: "bottom", useWritingTopOffset: true,
    });

    // Options split across page 2 and page 3
    const splitOptions = new Map<number, readonly OverlayBox[]>([
      [2, [box("q2", 0.75, { box: [0.1, 0.75, 0.5, 0.18], isChoiceOption: true })]],
      [3, [box("q2", 0.06, { box: [0.12, 0.06, 0.52, 0.14], isChoiceOption: true })]],
    ]);
    const [t2] = questionTargets(splitOptions);
    expect(resolveQuestionReveal(t2!, splitOptions)).toEqual({
      page: 2, top: 0.75, endPage: 3, endBottom: 0.2, left: 0.1, right: 0.64, overflow: "top", useWritingTopOffset: true,
    });

    // Written question spanning page 1 and page 2
    const multiWritten = new Map<number, readonly OverlayBox[]>([
      [1, [box("w1", 0.65, { box: [0.1, 0.65, 0.6, 0.25] })]],
      [2, [box("w1", 0.08, { box: [0.1, 0.08, 0.65, 0.2] })]],
    ]);
    const [t3] = questionTargets(multiWritten);
    expect(resolveQuestionReveal(t3!, multiWritten)).toEqual({
      page: 1, top: 0.65, endPage: 2, endBottom: 0.28, left: 0.1, right: 0.75, overflow: "top", useWritingTopOffset: true,
    });

    // Two-column cross-page wrap (right column of page 1 -> left column of page 2)
    // must keep the primary column width instead of widening across the entire page.
    const twoColWrap = new Map<number, readonly OverlayBox[]>([
      [1, [box("c1", 0.72, { box: [0.55, 0.72, 0.4, 0.2] })]],
      [2, [box("c1", 0.06, { box: [0.05, 0.06, 0.4, 0.2] })]],
    ]);
    const [t4] = questionTargets(twoColWrap);
    expect(resolveQuestionReveal(t4!, twoColWrap)).toEqual({
      page: 1, top: 0.72, endPage: 2, endBottom: 0.26, left: 0.55, right: 0.55 + 0.4, overflow: "top", useWritingTopOffset: true,
    });
  });
});
