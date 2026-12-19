import { derivative, integrate } from "./calculus.js";
import { parse, type Expr } from "./ast.js";
import { add, fail, integer, literal, multiply, power, rational, real, sqrt, type Value } from "./rational.js";

export type Angle = "Deg" | "Rad" | "Grad";
export const registers = ["A", "B", "C", "D", "E", "F", "x", "y", "M", "Ans", "PreAns"] as const;
export type Register = typeof registers[number];
export type Memory = Partial<Record<Register, Value>>;

function combinatorial(n: number, r: number, choose: boolean) {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(r) || r < 0 || n < r) fail();
  if (choose) r = Math.min(r, n - r);
  if (r > 1024) fail();
  let result = 1n;
  for (let i = 1; i <= r; i++) {
    result *= BigInt(n - i + 1);
    if (choose) result /= BigInt(i);
    if (result.toString().length > 309) fail();
  }
  return rational(result);
}

function trig(name: string, x: number, angle: Angle): Value {
  const unit = angle === "Deg" ? Math.PI / 180 : angle === "Grad" ? Math.PI / 200 : 1;
  const theta = x * unit;
  if (name.startsWith("a")) {
    const result = name === "asin" ? Math.asin(x) : name === "acos" ? Math.acos(x) : Math.atan(x);
    const twelfths = Math.round(result * 12 / Math.PI);
    if (Math.abs(result - twelfths * Math.PI / 12) < 1e-14) {
      return angle === "Rad" ? rational(BigInt(twelfths), 12n, "π")
        : rational(BigInt(twelfths * (angle === "Grad" ? 200 : 180)), 12n);
    }
    return real(result / unit);
  }
  if (name === "tan" && Math.abs(Math.cos(theta)) < 1e-14) fail();
  const result = name === "sin" ? Math.sin(theta) : name === "cos" ? Math.cos(theta) : Math.tan(theta);
  for (const [n, d, radicand] of [[0, 1, 1], [1, 1, 1], [1, 2, 1], [1, 2, 2], [1, 2, 3], [1, 1, 3], [1, 3, 3]] as const) {
    if (Math.abs(Math.abs(result) - n * Math.sqrt(radicand) / d) < 1e-14) {
      return rational(BigInt(Math.sign(result) * n), BigInt(d), radicand);
    }
  }
  return real(result);
}

export function calculateReal(name: string, values: Value[], angle: Angle): Value {
  const a = values[0]!, b = values[1]!;
  const x = a?.value, y = b?.value;
  if (name === "Ran#") return values.length ? fail("Argument") : rational(BigInt(Math.floor(Math.random() * 1000)), 1000n);
  if (name === "mixed" || name === "dms") {
    if (values.length !== 3) fail("Argument");
    const last = values[2]!;
    const part = name === "mixed" ? multiply(b, last, true) :
      add(multiply(b, integer(60), true), multiply(last, integer(3600), true));
    return add(a, part, x < 0 ? -1 : 1);
  }
  if (name === "log" && values.length === 2) {
    if (x <= 0 || x === 1 || y <= 0) fail();
    return real(Math.log(y) / Math.log(x));
  }
  if (["+", "-", "*", "/", "^", "nCr", "nPr", "root", "ⁿ√", "RanInt#"].includes(name)) {
    if (values.length !== 2) fail("Argument");
    switch (name) {
      case "+": return add(a, b);
      case "-": return add(a, b, -1);
      case "*": return multiply(a, b);
      case "/": return multiply(a, b, true);
      case "^": return power(a, b);
      case "nCr": case "nPr": return combinatorial(x, y, name === "nCr");
      case "root": case "ⁿ√":
        if (x === 0 || y < 0 && Math.abs(x % 2) !== 1) fail();
        if (x === 2) return sqrt(b);
        return real(Math.sign(y) * Math.abs(y) ** (1 / x));
      case "RanInt#":
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || y < x) fail("Argument");
        return integer(x + Math.floor(Math.random() * (y - x + 1)));
    }
  }
  if (values.length !== 1) fail("Argument");
  switch (name) {
    case "positive": return a;
    case "negate": return multiply(a, integer(-1));
    case "²": return power(a, integer(2));
    case "³": return power(a, integer(3));
    case "⁻¹": return power(a, integer(-1));
    case "%": return multiply(a, integer(100), true);
    case "!": return combinatorial(x, x, false);
    case "√": case "sqrt": return sqrt(a);
    case "∛": case "cbrt": return real(Math.cbrt(x));
    case "°": return angle === "Rad" ? multiply(a, rational(1n, 180n, "π")) :
      angle === "Grad" ? multiply(a, rational(10n, 9n)) : a;
    case "Abs": case "abs": return x < 0 ? multiply(a, integer(-1)) : a;
    case "ln": return real(Math.log(x));
    case "log": return real(Math.log10(x));
    case "sin": case "cos": case "tan": case "asin": case "acos": case "atan": return trig(name, x, angle);
    case "sinh": case "cosh": case "tanh": case "asinh": case "acosh": case "atanh": return real(Math[name](x));
    default: return fail("Syntax");
  }
}

export function evaluate(input: string, angle: Angle = "Deg", memory: Memory = {}): Value {
  return evaluateExpr(parse(input), angle, memory);
}

export function evaluateExpr(tree: Expr, angle: Angle, memory: Memory): Value {
  let budget = 150_000;
  const visit = (expr: Expr, x?: number): Value => {
    if (--budget < 0) fail("Stack");
    if (expr.type === "operation") {
      const { name, args } = expr;
      if (name === "integral" || name === "sum" || name === "diff") {
        if (x !== undefined || args.length !== (name === "diff" ? 2 : 3)) fail("Argument");
        const f = (point: number) => visit(args[0]!, point).value;
        const a = visit(args[1]!).value;
        if (name === "diff") return real(derivative(f, a));
        const b = visit(args[2]!).value;
        if (name === "integral") return real(integrate(f, a, b));
        if (!Number.isInteger(a) || !Number.isInteger(b) || a > b ||
            a <= -1e10 || b >= 1e10 || b - a >= 10000) fail("Argument");
        let total = integer(0);
        for (let i = a; i <= b; i++) total = add(total, visit(args[0]!, i));
        return total;
      }
      return calculateReal(name, args.map(arg => visit(arg, x)), angle);
    }
    if (expr.text === "x" && x !== undefined) return real(x);
    if (expr.text === "π") return rational(1n, 1n, "π");
    if (expr.text === "e") return real(Math.E);
    if (registers.some(key => key === expr.text)) return memory[expr.text as Register] ?? integer(0);
    if (!/^[+\d.-]/.test(expr.text)) fail("Syntax");
    return literal(expr.text);
  };
  return visit(tree);
}

export function remember(memory: Memory, result: Value, target?: Register | "M+" | "M-") {
  memory.PreAns = memory.Ans ?? integer(0);
  memory.Ans = result;
  if (target === "M+" || target === "M-") memory.M = add(memory.M ?? integer(0), result, target === "M+" ? 1 : -1);
  else if (target) memory[target] = result;
}
