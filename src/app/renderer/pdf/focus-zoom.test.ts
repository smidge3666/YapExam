import type { OverlayBox } from "./overlay-evidence.js";
import { questionTargets } from "../ui/question-navigation.js";
import { expect, it } from "vitest";
import { focusZoom } from "./region-framing.js";

it("keeps a small width change stable, but releases it for wider content and full pages", () => {
  const zoom = focusZoom(600,600,800,.02,.52);
  expect(zoom).toBeCloseTo(1.88);
  expect(focusZoom(600,600,800,.02,.53,zoom)).toBe(zoom);
  expect(focusZoom(600,600,800,.02,.56,zoom)).toBeLessThan(zoom);
  expect(focusZoom(600,600,360,.02,.52)).toBe(1.8);
  expect(focusZoom(600,600,360,.05,.95,zoom)).toBe(1);
  expect(focusZoom(400,600,360,.05,.95)).toBe(1.5);
  expect(focusZoom(400,600,360,.7,.71)).toBe(2);
});

it("uses the first option cluster without widening for shared material, detached ink or continuations", () => {
  const part = (box: OverlayBox["box"], sourceOrder: number, extra: Partial<OverlayBox> = {}): OverlayBox => ({
    id: String(sourceOrder), unitId:"q", box, sourceOrder, sectionTag:"", mark:null, drift:[],
    questionMarks:1, schemeMaxMarks:1, ...extra,
  });
  const [target] = questionTargets(new Map([
    [1, [
      part([0,0,1,.1],0,{stimulusUnitIds:["q"]}),
      part([.05,.6,.4,.1],1),
      part([.08,.72,.35,.2],2,{isChoiceOption:true}),
      part([.6,.12,.3,.1],3,{isChoiceOption:true}),
      part([0,.3,1,.2],4,{isAnswerSpace:true}),
    ]],
    [2,[part([0,0,1,.2],0,{isChoiceOption:true})]],
  ]));
  const region = target!.optionRegion!;
  expect(region).toMatchObject({page:1, left:.05, right:.45, top:.6, continuesNextPage:true});
  expect(focusZoom(600,600,360,region.left,region.right)).toBe(2);
});

it("rounds to whole percentages after fitting, hysteresis and clamping", () => {
  expect(focusZoom(600,600,412,0,.43)).toBe(2);
  expect(focusZoom(600,600,412,0,.53)).toBe(1.7);
  expect(focusZoom(600,600,713,0,.54)).toBe(1.73);
  expect(focusZoom(600,600,713,0,.54,1.713)).toBe(1.71);
  expect(focusZoom(479,600,412,0,1)).toBe(1.25);
});
