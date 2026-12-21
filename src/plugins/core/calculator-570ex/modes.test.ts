import { expect, it } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { Calculator } from "./calculator.js";
import { functions, numbers } from "./ui/keypad.js";
import { modes, shortcuts } from "./modes.js";
import { baseValue } from "./engine/algebra.js";
import { equation, inequality, simultaneous } from "./engine/equations.js";
import { evaluate } from "./engine/evaluator.js";
import { distribution, regression } from "./engine/statistics.js";

function keypad() {
  const calc = new Calculator({ storage: { save: async () => {} } } as unknown as PluginContext);
  function press(...keys: string[]) {
    for (const key of keys) {
      calc.press([...functions, ...numbers].find(k => k[0] === key) ?? [key]);
      if (calc.status.endsWith("ERROR")) throw Error(key + " " + calc.status + " " + calc.text);
    }
  }
  return { calc, press };
}

it("scrolls the two-row viewport and restores an unfinished calculation on cancel", () => {
  const { calc, press } = keypad();
  press("3", "□/□", "MENU", "▶","▶","▶","▼","▼");
  expect([calc.menuStart,calc.menuIndex]).toEqual([4,11]);
  press("▲");
  expect(calc.menuStart).toBe(4);
  press("▲");
  expect(calc.menuStart).toBe(0);
  press("AC","SHIFT","MENU","1","2","4","=");
  expect(calc.output).toBe("3/4");
  expect(calc.prefs.angle).toBe("Rad");
  press("MENU","◀","=");
  expect(calc.mode).toBe("Ratio");
  modes.forEach((mode,i) => {
    press("MENU",shortcuts[i]!);
    expect(calc.mode).toBe(mode);
  });
});

it("uses ∫, SHIFT ∫, SHIFT x and the x key with editable bounds and history", () => {
  const { calc, press } = keypad();
  press("∫","x","x²","▶","0","▶","3","=");
  expect(calc.output).toBe("9");
  press("SHIFT","∫","x","x²","▶","4","=");
  expect(calc.output).toBe("8");
  press("SHIFT","x","x","+","1","▼","1","▲","5","=");
  expect(calc.output).toBe("20");
  press("AC","▲","=");
  expect(calc.output).toBe("20");
  expect(calc.memory.x).toBeUndefined();
  expect(evaluate("integral(ln(x),1,e)").value).toBeCloseTo(1,9);
  expect(evaluate("diff(sin(x),π/2)", "Rad").value).toBeCloseTo(0,9);
  expect(() => evaluate("diff(Abs(x),0)")).toThrow();
  expect(() => evaluate("sum(x,0,1000000)")).toThrow();
  expect(() => evaluate("integral(1/x,-1,1)")).toThrow();
});

it("uses CALC for substitution and SHIFT CALC to solve an equation", () => {
  const { calc, press } = keypad();
  press("x","x²","CALC","3","=");
  expect(calc.output).toBe("9");
  press("AC","x","x²","ALPHA","CALC","4","SHIFT","CALC","3","=");
  expect(calc.output).toBe("2");
});

it.each([0, 4.71238898e-7])("solves 1/12 = 1/x from a stored x of %s", start => {
  const { calc, press } = keypad();
  calc.memory.x = { value: start };
  press("1","□/□","1","2","▶","ALPHA","CALC","1","□/□","x","SHIFT","CALC","=");
  expect(calc.output).toBe("12");
  expect(calc.memory.x?.value).toBeCloseTo(12, 10);
});

it("calculates complex products, argument, conjugate and polar output", () => {
  const {calc,press} = keypad();
  press("MENU","2","(","1","+","ENG",")","x²","=");
  expect(calc.text).toBe("2i");
  press("AC","OPTN","2","2","+","3","ENG",")","=");
  expect(calc.text).toBe("2−3i");
  press("AC","OPTN","1","1","+","ENG",")","=");
  expect(calc.text).toBe("45");
  press("AC","2","SHIFT","ENG","4","5","=","OPTN","▼","1");
  expect(calc.text).toBe("2∠45");
});

it.each([
  ["1+i√3", ["1","+","ENG","√","3"], "1+1.732050808i"],
  ["i sin(30)", ["ENG","sin","3","0",")"], "0.5i"],
  ["i ln(2)", ["ENG","ln","2",")"], "0.6931471806i"],
  ["ii", ["ENG","ENG"], "-1"],
  ["ie", ["ENG","ALPHA","×10ˣ"], "2.718281828i"],
  ["ix", ["ENG","x"], "2i"],
  ["imag(i)", ["OPTN","4","ENG",")"], "1"],
  ["i^2", ["ENG","x^□","2"], "-1"],
  ["i^3", ["ENG","x^□","3"], "−i"],
  ["(1+i)^4", ["(","1","+","ENG",")","x^□","4"], "-4"],
  ["rounded unit coefficient", [..."1.0000000001","ENG"], "i"],
])("evaluates and formats %s in Complex mode", (_, keys, expected) => {
  const { calc, press } = keypad();
  calc.memory.x = { value: 2 };
  press("MENU","2",...keys,"=");
  expect(calc.text).toBe(expected);
});

it("displays negative real powers on the positive 180° polar axis", () => {
  const { calc, press } = keypad();
  press("MENU","2","ENG","x^□","2","=","OPTN","▼","1");
  expect(calc.text).toBe("1∠180");
  press("AC","SHIFT","ln","ENG","SHIFT","×10ˣ","=");
  expect(calc.text).toBe("1∠180");
  press("AC","SHIFT","ln","(−)","ENG","SHIFT","×10ˣ","=");
  expect(calc.text).toBe("1∠180");
});

it("starts a new unary negation after a Base-N result", () => {
  const { calc, press } = keypad();
  press("MENU","3","5","=","OPTN","▼","2","3","=");
  expect(calc.text).toBe("-3");
});

it("uses all four blue base keys, applies 32-bit limits and reads A–F directly", () => {
  const {calc,press} = keypad();
  press("MENU","3","x^□","tan","tan","=","x²");
  expect(calc.text).toBe("255");
  press("ln");
  expect(calc.text).toBe("00000000377");
  press("logₐ□");
  expect(calc.text).toBe("1".repeat(8).padStart(32,"0"));
  expect(baseValue("1010and1100","BIN",0)).toBe(8);
  expect(baseValue("FFFFFFFF","HEX",0)).toBe(-1);
  expect(() => baseValue("12","BIN",0)).toThrow();
  expect(() => baseValue("2147483647+1","DEC",0)).toThrow();
});

it("defines two matrices, multiplies via OPTN, and takes a determinant", () => {
  const {calc,press} = keypad();
  press("MENU","4","1","2","2","2","=","1","=","1","=","1","=");
  press("OPTN","1","2","2","2","2","=","(−)","1","=","(−)","1","=","2","=");
  press("AC","OPTN","3","×","OPTN","4","=");
  expect(calc.session?.page).toMatchObject({title:"MatAns",cells:[["3","0"],["1","1"]]});
  press("AC","OPTN","▼","2","OPTN","3",")","=");
  expect(calc.text).toBe("1");
});

it("preserves a matrix under unary plus and recognizes identity", () => {
  const { calc, press } = keypad();
  press("MENU","4","1","1","2","3","=","4","=","AC","+","OPTN","3","=");
  expect(calc.session?.page).toMatchObject({title:"MatAns", cells:[["3","4"]]});
  press("AC","OPTN","▼","4","2",")","=");
  expect(calc.session?.page).toMatchObject({title:"MatAns", cells:[["1","0"],["0","1"]]});
});

it.each(["4","5"])("binds x locally in calculus templates in MENU %s", mode => {
  const { calc, press } = keypad();
  press("x","CALC","7","=","MENU",mode,"AC","∫","x","▶","0","▶","2","=");
  expect(calc.text).toBe("2");
  press("SHIFT","x","x","▶","1","▶","3","=");
  expect(calc.text).toBe("6");
  press("SHIFT","∫","x","x²","▶","2","=");
  expect(calc.text).toBe("4");
  expect(calc.memory.x?.value).toBe(7);
});

it("reports a Math ERROR for zero vector normalization and angles in arithmetic", () => {
  const { calc, press } = keypad();
  press("MENU","5","1","2","OPTN","1","2","2","1","=","AC");
  press("OPTN","▼","4","OPTN","3",")");
  calc.press(["="]);
  expect(calc.status).toBe("Math ERROR");
  press("AC","OPTN","▼","3","OPTN","3","SHIFT",")","OPTN","4",")","+","1");
  calc.press(["="]);
  expect(calc.status).toBe("Math ERROR");
});

it("uses vector variables in dot and cross products", () => {
  const {calc,press} = keypad();
  press("MENU","5","1","2","1","=","2","=","OPTN","1","2","2","3","=","4","=");
  press("AC","OPTN","3","OPTN","▼","2","OPTN","4","=");
  expect(calc.text).toBe("11");
  press("AC","OPTN","3","×","OPTN","4","=");
  expect(calc.session?.page).toMatchObject({title:"VctAns",cells:[["0","0","-2"]]});
});

it("edits statistics data, summarizes samples and fits a line", () => {
  const {calc,press} = keypad();
  press("MENU","6","1","1","=","3","=","5","=","OPTN","3");
  expect(calc.text).toContain("sx=2");
  press("MENU","6","2","1","=","2","=","▲","▲","▶","3","=","5","=","OPTN","4");
  expect(calc.text).toBe("a=1\nb=2\nr=1");
  expect(regression(2,[1,2,3],[6,17,34])).toEqual(["a=1","b=2","c=3"]);
});

it("handles distribution pages, variable and list entry", () => {
  const {calc,press} = keypad();
  press("MENU","7","▼","1","2","1","=","2","=",".","5","=");
  expect(calc.text).toBe("p=0.75");
  press("MENU","7","4","1","0","=","1","=","=","2","=",".","5","=");
  expect(calc.session?.page).toMatchObject({cells:[["0","0.25"],["1","0.5"]]});
  expect(distribution(0,[0,1,0])).toBeCloseTo(.39894228);
  expect(distribution(1,[-1,1,1,0])).toBeCloseTo(.68268949);
  expect(distribution(2,[.975,1,0])).toBeCloseTo(1.95996398);
  expect(distribution(5,[0,1])).toBeCloseTo(1/Math.E);
  expect(distribution(6,[1,1])).toBeCloseTo(2/Math.E);
});

it("recalculates sheet formulas, detects cycles and recovers after edits", () => {
  const {calc,press} = keypad();
  press("MENU","8","2","=","ALPHA","CALC","ALPHA","(−)","1","+","7","=");
  press("ALPHA","CALC","OPTN","4","A","1","ALPHA","∫","A","2",")","=","▲");
  expect(calc.text).toBe("11");
  press("▲","▲","ALPHA","CALC","A","3","=");
  expect(calc.text).toBe("ERROR");
  press("▲","5","=","▼");
  expect(calc.text).toBe("17");
});

it("enters a degree symbol in a Table expression", () => {
  const { calc, press } = keypad();
  press("MENU","9","sin","3","0","° ′ ″",")");
  expect(calc.text).toBe("sin(30°)");
  press("=","=","=","=","=","▶");
  expect(calc.text).toBe("0.5");
});

it("makes a two-function table, accepting default range values", () => {
  const {calc,press} = keypad();
  press("MENU","9","x","x²","=","x","+","1","=","=","=","=");
  expect(calc.session?.page).toMatchObject({kind:"grid",headers:["x","f(x)","g(x)"]});
  press("▼","▼","▶");
  expect(calc.text).toBe("9");
});

it("supports A, B, C via their labelled keys and advances through results", () => {
  const {calc,press} = keypad();
  press("MENU","(−)","1","2","1","=","2","=","3","=","2","=","3","=","4","=","=");
  expect(calc.text).toBe("x=-1\ny=2");
  press("MENU","° ′ ″","2","1","1","=","0","=","−","4","=","=");
  expect(calc.text).toBe("x<-2\n2<x");
  press("MENU","x⁻¹","1","3","=","8","=","1","2","=","=");
  expect(calc.text).toBe("X=4.5");
});

it("handles repeated and nonreal roots, endpoints, and singular systems", () => {
  expect(equation([1,0,1]).slice(0,2)).toEqual(["x₁=i","x₂=−i"]);
  expect(equation([1,-6,11,-6])).toEqual(["x₁=3","x₂=2","x₃=1"]);
  expect(equation([1,0,-5,0,4])).toEqual(["x₁=2","x₂=1","x₃=-1","x₄=-2"]);
  expect(inequality([1,0,0],"≥")).toEqual(["All Real Numbers"]);
  expect(inequality([1,0,0],"≤")).toEqual(["x=0"]);
  expect(inequality([1,0,0],"<")).toEqual(["No Solution"]);
  expect(inequality([1,0,-2,0,1],"≤")).toEqual(["x=-1","x=1"]);
  expect(simultaneous([[1,2,3],[2,4,6]])).toEqual(["Infinite Solutions"]);
  expect(simultaneous([[1,2,3],[2,4,7]])).toEqual(["No Solution"]);
});

it("keeps OPTN on the LCD, restores input and closes trailing parentheses at field boundaries", () => {
  const { calc,press } = keypad();
  press("2","+","OPTN","1","1","0","=");
  expect(calc.output).toBe("2");
  press("AC","∫","ln","x","▶","1","▶","ALPHA","×10ˣ","=");
  expect(calc.output).toBe("1");
  press("AC","SHIFT","+","3","=","4","=");
  expect(calc.text).toBe("r=5  θ=53.13010235");
});

it("preserves zero roots and distinguishes inclusive and strict quartic solutions", () => {
  expect(inequality([1,1,-2,0],">")).toEqual(["-2<x<0","1<x"]);
  expect(inequality([1,0,-5,0,4],"≥")).toEqual(["x≤-2","-1≤x≤1","2≤x"]);
  expect(equation([1,0,2,0,1])).toEqual(["x₁=i","x₂=−i","x₃=i","x₄=−i"]);
});

it("retains exact quadratic solutions, including imaginary square roots and vertex fractions", () => {
  expect(equation([1,2,-2])).toEqual(["x₁=-1+√3", "x₂=-1−√3", "x=-1", "y=-3"]);
  expect(equation([1,2,3])).toEqual(["x₁=-1+√2i", "x₂=-1−√2i", "x=-1", "y=2"]);
  expect(equation([2,1,-3])).toEqual(["x₁=1", "x₂=-3/2", "x=-1/4", "y=-25/8"]);
});

it("reduces the whole quadratic numerator against one positive denominator", () => {
  expect(equation([-2,-18,-18])).toEqual(["x₁=(-9+3√5)/2", "x₂=(-9−3√5)/2", "x=-9/2", "y=45/2"]);
  expect(equation([6,6,1]).slice(0,2)).toEqual(["x₁=(-3+√3)/6", "x₂=(-3−√3)/6"]);
  expect(equation([2,2,1]).slice(0,2)).toEqual(["x₁=(-1+i)/2", "x₂=(-1−i)/2"]);
  expect(equation([2,0,-1]).slice(0,2)).toEqual(["x₁=√2/2", "x₂=−√2/2"]);
});

it("follows the matrix editor OPTN path and chains matrix and scalar answers", () => {
  const {calc,press} = keypad();
  press("MENU","4","1","2","2","1","=","2","=","3","=","4","=","OPTN");
  expect(calc.session?.page).toMatchObject({items:["Define Matrix","Edit Matrix","Matrix Calc"]});
  press("3","OPTN","3","=","×","2","=");
  expect(calc.session?.page).toMatchObject({title:"MatAns", cells:[["2","4"],["6","8"]]});
  press("AC","OPTN","▼","2","OPTN","3","=","+","1","=");
  expect(calc.output).toBe("-1");
});

it("restores coefficient defaults on AC, and makes distribution results available as Ans", () => {
  const {calc,press} = keypad();
  press("MENU","C","2","6","=","AC");
  expect(calc.session?.page).toMatchObject({values:[1,1,1],index:0});
  press("MENU","A","2","2","8","=","AC");
  expect(calc.session?.page).toMatchObject({cells:[["0","0","0"]],col:0});
  press("MENU","7","4","2","1","=","2","=",".","5","=","MENU","1","Ans","×","4","=");
  expect(calc.text).toBe("2");
});

it("keeps zero coefficients until confirming the final polynomial or inequality cell", () => {
  const { calc, press } = keypad();
  press("MENU","A","2","2","1","=","=");
  expect(calc.session?.page).toMatchObject({ kind: "grid", col: 2 });
  press("(−)","4","=");
  expect(calc.session?.page).toMatchObject({ cells: [["1","0","-4"]] });
  press("=");
  expect(calc.text).toContain("x₁=2\nx₂=-2");
  press("MENU","B","2","1","1","=","=","(−)","4","=","=");
  expect(calc.text).toBe("x<-2\n2<x");
});

it("advances past default zeros across simultaneous equation rows", () => {
  const { calc, press } = keypad();
  press("MENU","A","1","2","=","1","=","2","=");
  expect(calc.session?.page).toMatchObject({ row: 1, col: 0 });
  press("1","=","=","=");
  expect(calc.text).toBe("x=0\ny=2");
});

it("reserves direct A–F entry for HEX and respects SHIFT over both Base-N legends", () => {
  const { calc, press } = keypad();
  press("MENU","3","(−)","5","=");
  expect(calc.text).toBe("-5");
  for (const base of ["logₐ□","ln"]) {
    press("AC",base,"(−)","1","=","x²");
    expect(calc.text).toBe("-1");
  }
  press("AC","x^□","(−)","5","=");
  expect(calc.text).toBe("000000A5");
  for (const key of ["x²","(−)"]) {
    press("SHIFT");
    calc.press(functions.find(k => k[0] === key)!);
    expect(calc.session?.base).toBe("HEX");
    expect(calc.text).toBe("000000A5");
    expect(calc.status).toBe("Syntax ERROR");
  }
});

it.each([
  ["arg(−1)", ["OPTN","1","(−)","1"], "180"],
  ["ln(−1)", ["ln","(−)","1"], "3.141592654i"],
  ["(−1)^0.5", ["(","(−)","1",")","x^□",".","5"], "i"],
  ["log", ["SHIFT","(−)","1","0","0"], "2"],
  ["log base 2", ["logₐ□","2","▶","8"], "3"],
  ["cube root", ["SHIFT","√","(−)","8"], "-2"],
  ["nth root", ["SHIFT","x^□","4","▶","1","6"], "2"],
  ["degrees", ["sin","3","0","° ′ ″"], "0.5"],
  ["asin", ["SHIFT","sin","1"], "90"],
  ["acos", ["SHIFT","cos","0"], "90"],
  ["atan", ["SHIFT","tan","1"], "45"],
  ["percent", ["5","0","SHIFT","Ans"], "0.5"],
  ["factorial", ["5","SHIFT","x⁻¹"], "120"],
  ["hyperbolic cosine", ["OPTN","▼","3","2","0"], "1"],
  ["nested real argument", ["SHIFT","(−)","OPTN","4","1","0","ENG"], "1"],
])("supports %s in Complex mode", (_, keys, expected) => {
  const { calc, press } = keypad();
  press("MENU","2",...keys,"=");
  expect(calc.text).toBe(expected);
});

it("rejects undefined arguments and invalid real operations in Complex mode", () => {
  const { calc, press } = keypad();
  press("MENU","2");
  for (const keys of [["OPTN","1","0"], ["SHIFT","(−)","0"], ["ENG","SHIFT","x⁻¹"], ["SHIFT","sin","2"]]) {
    press("AC",...keys);
    calc.press(["="]);
    expect(calc.status).toBe("Math ERROR");
  }
});

it("chains a polar angle from Ans and preserves the Complex result on S⇔D", () => {
  const { calc, press } = keypad();
  press("MENU","2","2","=","SHIFT","ENG","6","0","=","S⇔D");
  expect(calc.text).toBe("1+1.732050808i");
  press("OPTN","▼","1");
  expect(calc.text).toBe("2∠60");
  press("AC","(−)","ENG","=");
  expect(calc.text).toBe("1∠−90");
});

it("raises MatA and MatAns to bounded integer powers", () => {
  const { calc, press } = keypad();
  press("MENU","4","1","2","2","1","=","2","=","=","1","=","AC","OPTN","3","x^□","2","=","S⇔D");
  expect(calc.session?.page).toMatchObject({ title: "MatAns", cells: [["1","4"],["0","1"]] });
  press("x^□","(−)","2","=");
  expect(calc.session?.page).toMatchObject({ cells: [["1","-8"],["0","1"]] });
  press("x^□","0","=");
  expect(calc.session?.page).toMatchObject({ cells: [["1","0"],["0","1"]] });
  for (const exponent of [".5","1025"]) {
    press("AC","OPTN","3","x^□",...exponent);
    calc.press(["="]);
    expect(calc.status).toBe("Math ERROR");
  }
  press("MENU","4","1","1","2","AC","OPTN","3","x^□","2");
  calc.press(["="]);
  expect(calc.status).toBe("Dimension ERROR");
});

it("chains Dot Product from the cross product result grid", () => {
  const { calc, press } = keypad();
  press("MENU","5","1","3","1","=","=","=","OPTN","1","2","3","=","2","=","=","AC");
  press("OPTN","3","×","OPTN","4","=","OPTN","▼","2");
  expect(calc.text).toBe("VctAns•");
  press("OPTN","3","=","S⇔D");
  expect(calc.text).toBe("0");
});
