import type { ManualQuestion } from "@shared/analysis.js";
import { describe, expect, it } from "vitest";
import { E } from "@shared/errors.js";
import { prepareGrade, validateGrade } from "./grader.js";
import { schema, unit, answer, flatUnit, item, flatReply } from "../test-support/grading-fixture.js";

describe("contract 3 flat grading", () => {
  it("blocks even text grading when manual question context is incomplete", () => {
    const manualQuestion: ManualQuestion = {revision:"r",unitId:"1(a)",originalUnitId:"1(a)",content:{printedUnitId:"1(a)",questionText:"Explain.",questionMarks:1},regions:[{pageNumber:2,box:[.1,.1,.5,.4]}],stimulusRegions:[],requiresVisualGrading:false,contextComplete:false};
    expect(() => prepareGrade(unit({manualQuestion}), answer(), schema)).toThrow(E.GRADE_REVIEW);
    expect(() => prepareGrade(unit({manualQuestion:{...manualQuestion,contextComplete:true}}), answer(), schema)).not.toThrow();
  });
  const p = (u = flatUnit()) => prepareGrade(u, answer("normalized equivalent"), schema);
  it("anchors only bounded unique exact quotes without changing awards", () => {
    const quoted = (answerQuote: unknown) => ({ ...flatReply(), items: [{ ...item("P1"), answerQuote }] });
    expect(validateGrade(p(), quoted("equivalent")).items[0]?.answerQuote).toBe("equivalent");
    for (const quote of [undefined, null, "", "   ", "invented", "e"]) {
      const grade = validateGrade(p(), quoted(quote));
      expect(grade.items[0]?.answerQuote).toBeUndefined();
      expect(grade.finalMarks).toBe(1);
    }
    for (const invalid of [123, false, {}, "x".repeat(501)]) {
      expect(() => validateGrade(p(), quoted(invalid))).toThrow(E.GRADE_RESPONSE);
    }
  });
  it("accepts equivalent reasoning and candidate points exceeding cap with net awards", () => {
    expect(validateGrade(p(), flatReply([item("P1"), item("P2", 0)]))).toMatchObject({ finalMarks: 1, awardedMarks: 1, schemeMaxMarks: 1 });
    expect(validateGrade(p(), flatReply([item("P1", 0)]))).toMatchObject({ finalMarks: 0 });
  });
  it("ports the Johor Q2(d) retained literal, equivalent-math and final-only probes", () => {
    // Source-backed minimal witness, not a complete transcription of the printed row.
    // Historical diagnostic: tmp/schema-qa/closure/retained-validator.ts.
    const u = flatUnit("M1: 72 / 24 = 3 [1]\nM2: 80 × (1/2)³ = **10 g** [1]\nM2 = 0 if M1 = 0", 2);
    for (const text of ["72/24 = 3; 10 g", "72/24 = 3; 80×(1/2)^3 = 10 g"]) {
      const prepared = prepareGrade(u, answer(text), schema);
      expect(validateGrade(prepared, flatReply([item("M1"), item("M2")])).finalMarks).toBe(2);
    }
    const finalOnly = prepareGrade(u, answer("10 g"), schema);
    expect(validateGrade(finalOnly, flatReply([item("M1",0),item("M2",0)])).finalMarks).toBe(0);
    expect(() => validateGrade(finalOnly, flatReply([item("M1",0),item("M2",1)]))).toThrow(E.GRADE_RESPONSE);
  });
  it("accepts Any 2 of 4 net awards and rejects both overcap representations", () => {
    const prepared = p(flatUnit("P1 [1]\nP2 [1]\nP3 [1]\nP4 [1]\nAny 2 [Max 2]",2));
    const valid = [item("P1"),item("P2"),{...item("P3",0),reason:"Correct; cap reached"},{...item("P4",0),reason:"Correct; cap reached"}];
    expect(validateGrade(prepared,flatReply(valid)).finalMarks).toBe(2);
    const all = [item("P1"),item("P2"),item("P3"),item("P4")];
    for (const total of [2,4]) expect(() => validateGrade(prepared,flatReply(all,total))).toThrow(E.GRADE_RESPONSE);
  });
  it("accepts a mocked anchorless polymer answer and unknown answer, but refuses blank input", () => {
    const u = flatUnit("P1: Recycle / Reuse plastic [1]\nP2: Reduce waste or new polymer production [1]",2);
    expect(validateGrade(prepareGrade(u,answer("Reuse the plastic so less waste goes to landfill."),schema),flatReply([item("P1"),item("P2")])).finalMarks).toBe(2);
    expect(validateGrade(prepareGrade(u,answer("I do not know."),schema),flatReply([item("P1",0),item("P2",0)])).finalMarks).toBe(0);
    expect(() => prepareGrade(u,answer("   "),schema)).toThrow(E.GRADE_STALE);
  });
  it("rejects invalid arithmetic, cap, duplicate IDs, fractional marks and extra keys", () => {
    for (const r of [flatReply([item("P1"), item("P2")]), flatReply([item("P1")], 0), flatReply([item("P1", 2)]), flatReply([item("P1", .5)]), flatReply([item("P1"), item("P1", 0)]), {...flatReply(), confidence: NaN}, {...flatReply(), deduction: 0}])
      expect(() => validateGrade(p(), r)).toThrow(E.GRADE_RESPONSE);
  });
  it("distinguishes total format from arithmetic mismatch without relaxing cap or dependency checks", () => {
    const prepared = p(flatUnit("M1: working [1]\nM2: result [1]\nM2 = 0 if M1 = 0", 2));
    const items = [item("M1"),item("M2")];
    expect(validateGrade(prepared,flatReply(items,2)).finalMarks).toBe(2);
    for (const totalAward of ["2",null,1.5,-1,1001,NaN])
      expect(() => validateGrade(prepared,{...flatReply(items),totalAward})).toThrow(expect.objectContaining({code:E.GRADE_RESPONSE,validationCheck:"total_award_format"}));
    for (const total of [0,1,3])
      expect(() => validateGrade(prepared,flatReply(items,total))).toThrow(expect.objectContaining({code:E.GRADE_RESPONSE,validationCheck:"total_award_sum_mismatch"}));
    expect(() => validateGrade(p(),flatReply(items))).toThrow(expect.objectContaining({validationCheck:"unit_cap"}));
    expect(() => validateGrade(p(flatUnit("P1 [2]",2,[{label:"(i)",maxMarks:1}])),flatReply([item("P1",2,"(i)",2)]))).toThrow(expect.objectContaining({validationCheck:"child_cap"}));
    expect(() => validateGrade(prepared,flatReply([item("M1",0),item("M2")]))).toThrow(expect.objectContaining({validationCheck:"dependency"}));
  });
  it("enforces independently known child caps and rejects unknown or empty scope", () => {
    const scoped = p(flatUnit("P1; P2", 3, [{label: "(i)", maxMarks: 1}, {label: "(ii)", maxMarks: 2}]));
    expect(validateGrade(scoped, flatReply([item("P1", 1, "(i)"), item("P2", 1, "(ii)")])).childSubtotals).toEqual([{label:"(i)",marks:1},{label:"(ii)",marks:1}]);
    for (const items of [[item("P1", 1, "")], [item("P1", 1, "(iii)")], [item("P1", 2, "(i)", 2)], [item("P1", 1, null)]]) expect(() => validateGrade(scoped, flatReply(items))).toThrow(E.GRADE_RESPONSE);
  });
  it("checks only clean literal mark dependencies", () => {
    const source = "M1: working [1]\nM2: result [1]\nM2 = 0 if M1 = 0";
    const dep = p(flatUnit(source, 2));
    for (const [m1,m2] of [[0,0],[1,0],[1,1]]) expect(validateGrade(dep, flatReply([item("M1",m1),item("M2",m2)])).finalMarks).toBe(m1!+m2!);
    expect(() => validateGrade(dep, flatReply([item("M1",0),item("M2")]))).toThrow(E.GRADE_RESPONSE);
    expect(validateGrade(p(flatUnit(source + "\nM2: another method", 2)), flatReply([item("M1",0),item("M2")])).finalMarks).toBe(1);
    expect(validateGrade(dep, flatReply([item("Method 1 M2")])).finalMarks).toBe(1);
  });
  it("blocks incomplete and unresolved schemes and handles explicit review", () => {
    const u = flatUnit();
    expect(() => p({...u, rubric: {...u.rubric!, completeness: "incomplete"}})).toThrow(E.GRADE_RUBRIC);
    expect(() => p({...u, marks: {...u.marks!, status: "conflict", maximum: null}})).toThrow(E.GRADE_MAXIMUM);
    expect(() => validateGrade(p(), {status:"needs_review",reason:"Source unreadable"})).toThrow(E.GRADE_REVIEW);
    expect(() => validateGrade(p(), {status:"needs_review",reason:""})).toThrow(E.GRADE_RESPONSE);
  });
});
