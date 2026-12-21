import { expect, it } from "vitest";
import { evaluate, remember, type Memory } from "./evaluator.js";
import { defaultFormat, dms, format, power, rational } from "./rational.js";
import { Editor, serialize } from "./editor.js";
import { solveForX } from "./calculus.js";

it.each([
  ["1/3+1/6", "1/2"], ["0.1+0.2", "3/10"], ["2 1/3 - 1/3", "2"],
  ["2(3+4)", "14"], ["2π/3", "2π/3"], ["π/2+π/3", "5π/6"], ["1/√2", "√2/2"],
  ["√8+√2", "3√2"], ["√(1/2)", "√2/2"], ["3sin(30)", "3/2"], ["cos(45)", "√2/2"],
  ["sin⁻¹(1)", "90"], ["-2²", "-4"], ["-2^2", "-4"], ["2^-3", "1/8"],
  ["2^3^2", "512"], ["2⁻¹+25%", "3/4"], ["5nCr2", "10"], ["5nPr2", "20"],
  ["6!", "720"], ["5×10^3", "5000"], ["3ⁿ√(-8)", "-2"], ["∛27", "3"],
  ["log(2,8)", "3"], ["log(100)", "2"], ["ln(e)", "1"], ["Abs(-5)", "5"],
  ["asinh(sinh(1))", "1"], ["acosh(cosh(2))", "2"], ["atanh(tanh(1))", "1"],
  ["mixed(-2,1,3)", "-7/3"], ["dms(-12,30,0)", "-25/2"], ["12°30°", "25/2"], ["12°30°15°", "3001/240"],
  ["12°30′0″", "25/2"], ["RanInt#(3,3)", "3"], ["1/2π", "0.1591549431"],
])("evaluates %s", (input, output) => expect(format(evaluate(input))).toBe(output));

it.each([
  ["1/x-3", 0, 1/3],
  ["1/x+0.4", 0, -2.5],
  ["2/(x-3)-0.5", 3, 7],
  ["1/(x-1)-4", 1, 1.25],
  ["x²-4", -3, -2],
] as const)("solves %s from %s", (expression, start, expected) => {
  const f = (x: number) => evaluate(expression, "Deg", { x: { value: x } }).value;
  expect(solveForX(f, start)).toBeCloseTo(expected, 10);
});

it.each(["1/x", "1/(x-1.3)", "10^(-30)/(x-1.3)", "x²+1"])("rejects %s without a finite root", expression => {
  const f = (x: number) => evaluate(expression, "Deg", { x: { value: x } }).value;
  expect(() => solveForX(f, 0)).toThrow("Math ERROR");
});

it("lexes Euler's number separately from digits, variables and functions", () => {
  expect(evaluate("2e+3").value).toBeCloseTo(2 * Math.E + 3);
  expect(evaluate("2e-1").value).toBeCloseTo(2 * Math.E - 1);
  expect(evaluate("ex", "Deg", { x: rational(3n) }).value).toBeCloseTo(Math.E * 3);
  expect(evaluate("esin(30)").value).toBeCloseTo(Math.E / 2);
});

it("converts angle modes and display formats", () => {
  expect(format(evaluate("sin(π/2)", "Rad"))).toBe("1");
  expect(format(evaluate("asin(1)", "Rad"))).toBe("π/2");
  expect(format(evaluate("cos(200)", "Grad"))).toBe("-1");
  expect(format(evaluate("atan(1)", "Grad"))).toBe("50");
  expect(format(evaluate("7/3"), { ...defaultFormat, mixed: true })).toBe("2 1/3");
  expect(format(evaluate("1/3+1/6"), defaultFormat, true)).toBe("0.5");
  expect(format(evaluate("7/3"), { ...defaultFormat, display: "Fix" })).toBe("2.333");
  expect(format(evaluate("7/3"), { ...defaultFormat, display: "Sci" })).toBe("2.333e+0");
  expect(dms(12.5)).toBe("12°30′0″");
  expect(power(rational(1n, 3n), rational(220n)).exact).toBeUndefined();
  expect(evaluate("Ran#").value).toBeLessThan(1);
});
it("tracks Ans, PreAns, variable registers and independent memory", () => {
  const memory: Memory = {};
  remember(memory, evaluate("1/3"), "A");
  remember(memory, evaluate("2"), "M+");
  expect(format(evaluate("3A+2Ans+PreAns+M", "Deg", memory))).toBe("22/3");
  remember(memory, evaluate("1"), "M-");
  expect(memory.M?.value).toBe(1);
});
it.each([["(", "Syntax"], ["2+", "Syntax"], ["2.1.1", "Syntax"], ["1/0", "Math"],
  ["tan(90)", "Math"], ["√(-1)", "Math"], ["(-2)!", "Math"], ["5nCr6", "Math"],
  ["log(1,9)", "Math"], ["log()", "Argument"], ["(".repeat(70), "Stack"]])("rejects %s", (input, kind) => {
  expect(() => evaluate(input)).toThrow(kind + " ERROR");
});
it("walks nested template fields, deletes, clears and replays", () => {
  const editor = new Editor();
  editor.template("fraction");
  editor.template("sqrt");
  editor.input("4");
  editor.move(1); editor.move(1);
  editor.input("2"); editor.template("power"); editor.input("3");
  expect(format(evaluate(serialize(editor.tree)))).toBe("1/4");
  editor.del(); editor.input("2"); editor.move(1); editor.move(1);
  expect(editor.cursor.row).toBe(editor.tree);
  const history = [{ tree: editor.tree, result: "1/2" }];
  editor.reset();
  editor.replay(history, 1);
  expect(format(evaluate(serialize(editor.tree)))).toBe("1/2");
  editor.replay(history, -1);
  expect(editor.tree).toEqual([]);
});

it("uses the reduced numerator sign parity for odd-denominator powers of negative numbers", () => {
  expect(format(evaluate("(-8)^(1/3)"))).toBe("-2");
  expect(format(evaluate("(-8)^(2/3)"))).toBe("4");
  expect(format(evaluate("(-8)^(-2/6)"))).toBe("-0.5");
  expect(format(evaluate("(-32)^0.2"))).toBe("-2");
  expect(() => evaluate("(-8)^(1/4)")).toThrow("Math ERROR");
  expect(() => evaluate("(-8)^π")).toThrow("Math ERROR");
});
