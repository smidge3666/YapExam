import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import { ReviewUnitActions } from "./QuestionPaper.js";

const unit: GradableUnit = {...emptyUnit("opaque"), runId:"run", printedUnitId:"5(c)(ii)", structureReview:"identity_conflict"};
const callbacks = {onFix:vi.fn(), onRestore:vi.fn(), onScheme:vi.fn(), onRemove:vi.fn()};
const markup = (value: GradableUnit = unit, blocked = false) =>
  renderToStaticMarkup(<ReviewUnitActions unit={value} blocked={blocked} language="en" {...callbacks}/>);

describe("review-only unit repair toolbar", () => {
  it("exposes repair and confirmed removal for a retained review unit, with its printed label", () => {
    const html = markup();
    expect(html).toContain("5(c)(ii) · Needs review");
    expect(html).toContain("Fix question");
    expect(html).toContain("Edit marking scheme");
    expect(html).toContain("Remove question");
    expect(html).not.toContain("Restore automatic question");
    expect(html).not.toContain("opaque");
  });
  it("offers scheme repair to a newly added manual question without any answer", () => {
    const manual: GradableUnit = {...unit,structureReview:"manual_scheme_required",manualQuestion:{
      revision:"r",unitId:unit.unitId,originalUnitId:null,content:{printedUnitId:"5(c)(ii)",questionText:"Explain",questionMarks:2},
      regions:[{pageNumber:2,box:[0.1,0.1,0.4,0.4]}],stimulusRegions:[],contextComplete:true,requiresVisualGrading:false,
    }};
    const html = markup(manual);
    expect(html).toContain("Edit marking scheme");
    expect(html).toContain("Remove manual question");
    expect(html).not.toContain(">Remove question<");
    expect(markup({...manual,manualQuestion:{...manual.manualQuestion!,originalUnitId:unit.unitId}})).toContain("Restore automatic question");
  });
  it("disables supplied actions while blocked, hides unavailable actions, and ignores ordinary units", () => {
    expect(markup(unit,true).match(/disabled=""/g)).toHaveLength(3);
    const html = renderToStaticMarkup(<ReviewUnitActions unit={unit} blocked={false} language="en" onFix={callbacks.onFix}/>);
    expect(html).toContain("Fix question");
    expect(html).not.toContain("Edit marking scheme");
    expect(html).not.toContain("Remove question");
    expect(markup({...unit,structureReview:undefined})).toBe("");
  });
  it("offers repair for a grounded answerable unit with incomplete grading evidence", () => {
    const html = markup({...unit,structureReview:undefined,structureRevision:"verified"});
    expect(html).toContain("Needs review");
    expect(html).toContain("Fix question");
    expect(html).toContain("Edit marking scheme");
  });
});
