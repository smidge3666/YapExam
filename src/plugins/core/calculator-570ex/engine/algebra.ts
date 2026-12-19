import Complex from "complex.js";
import { determinant, inverse, Matrix } from "ml-matrix";
import { parse, type Expr } from "./ast.js";
import { calculateReal, evaluateExpr, type Angle, type Memory } from "./evaluator.js";
import { fail, real } from "./rational.js";

export const unit = (angle: Angle) => angle === "Deg" ? Math.PI / 180 : angle === "Grad" ? Math.PI / 200 : 1;
export function numberText(n: number) { return String(Number(real(n).value.toPrecision(10))); }
export function complexText(z: Complex, polar?: Angle) {
  const magnitude = z.abs(), tolerance = 1e-12 * magnitude;
  const re = Math.abs(z.re) <= tolerance ? 0 : z.re;
  const im = Math.abs(z.im) <= tolerance ? 0 : z.im;
  if (polar) return numberText(magnitude) + "∠" + numberText(Math.atan2(im, re) / unit(polar)).replace(/^-/, "−");
  if (!im) return numberText(re);
  const coefficient = numberText(Math.abs(im));
  return (re ? numberText(re) : "") + (im < 0 ? "−" : re ? "+" : "") +
    (coefficient === "1" ? "" : coefficient) + "i";
}

export function complex(input: string, angle: Angle, memory: Memory, ans?: Complex) {
  function visit(expr: Expr): Complex {
    if (expr.type === "atom") {
      if (expr.text === "i") return new Complex(0, 1);
      if (expr.text === "Ans" && ans) return ans;
      return new Complex(evaluateExpr(expr, angle, memory).value);
    }
    const z = operation(expr.name, expr.args.map(visit));
    // A signed zero from negation or conjugation selects the opposite branch of atan2.
    return new Complex(real(z.re).value + 0, real(z.im).value + 0);
  }
  function operation(name: string, args: Complex[]): Complex {
    const a = args[0]!;
    if (args.length === 2) {
      const b = args[1]!;
      switch (name) {
        case "+": return a.add(b);
        case "-": return a.sub(b);
        case "*": return a.mul(b);
        case "/": return a.div(b);
        case "^": return a.pow(b);
        case "∠": {
          if (a.im || b.im) fail();
          const theta = b.re * unit(angle);
          const sin = Math.sin(theta), cos = Math.cos(theta);
          return new Complex(Math.abs(cos) < 1e-14 ? 0 : a.re*cos, Math.abs(sin) < 1e-14 ? 0 : a.re*sin);
        }
      }
    }
    if (args.length === 1) {
      switch (name) {
        case "negate": return a.neg();
        case "positive": return a;
        case "²": return a.mul(a);
        case "³": return a.mul(a).mul(a);
        case "⁻¹": return a.inverse();
        case "sqrt": case "√": return a.sqrt();
        case "ln": return a.log();
        case "arg":
          if (!a.re && !a.im) fail();
          return new Complex(a.arg() / unit(angle));
        case "conj": return a.conjugate();
        case "real": return new Complex(a.re);
        case "imag": return new Complex(a.im);
        case "Abs": return new Complex(a.abs());
        case "sin": case "cos": case "tan":
          if (a.im) return a.mul(unit(angle))[name]();
          break;
      }
    }
    if (args.some(z => z.im !== 0)) fail();
    return new Complex(calculateReal(name, args.map(z => real(z.re)), angle).value);
  }
  return visit(parse(input));
}

export const bases = { DEC: 10, HEX: 16, BIN: 2, OCT: 8 };
export type Base = keyof typeof bases;
export function baseText(value: number, base: Base) {
  if (base === "DEC") return String(value);
  return (value >>> 0).toString(bases[base]).toUpperCase().padStart({ BIN: 32, OCT: 11, HEX: 8 }[base], "0");
}

export function baseValue(input: string, base: Base, ans: number) {
  const checked = (n: number) => {
    if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647) fail();
    return n;
  };
  const normalized = input.replace(/Ans|[0-9A-F]+/g, digits => {
    if (digits === "Ans") return "Ans";
    if ([...digits].some(d => parseInt(d, 16) >= bases[base])) fail("Syntax");
    const n = parseInt(digits, bases[base]);
    if (n > 0xffffffff) fail();
    return String(base === "DEC" ? n : n | 0);
  });
  function visit(expr: Expr): number {
    if (expr.type === "atom") return expr.text === "Ans" ? ans : checked(Number(expr.text));
    const { name, args } = expr;
    if (name === "negate" && args[0]?.type === "atom" && args[0].text === "2147483648") return -2147483648;
    if (!args.length || args.length > 2) fail("Syntax");
    const a = visit(args[0]!);
    if (!args[1]) {
      if (name === "not") return ~a;
      if (name === "negate") return checked(-a);
      return fail("Syntax");
    }
    const b = visit(args[1]);
    switch (name) {
      case "+": return checked(a + b);
      case "-": return checked(a - b);
      case "*": return checked(a * b);
      case "/": return checked(Math.trunc(a / b));
      case "and": return a & b;
      case "or": return a | b;
      case "xor": return a ^ b;
      case "xnor": return ~(a ^ b);
      default: return fail("Syntax");
    }
  }
  return visit(parse(normalized));
}

function cross(left: Matrix, right: Matrix) {
  const [a = 0, b = 0, c = 0] = left.to1DArray(), [x = 0, y = 0, z = 0] = right.to1DArray();
  return Matrix.rowVector([b*z - c*y, c*x - a*z, a*y - b*x]);
}

export function linear(input: string, variables: Map<string, Matrix>, vector: boolean, angle: Angle, memory: Memory) {
  function visit(expr: Expr): Matrix | number {
    if (expr.type === "atom") {
      if (/^(Mat|Vct)/.test(expr.text)) return variables.get(expr.text) ?? fail("Dimension");
      return evaluateExpr(expr, angle, memory).value;
    }
    const { name, args } = expr;
    // Keep x unbound until the scalar evaluator samples the expression.
    if (name === "integral" || name === "sum" || name === "diff") return evaluateExpr(expr, angle, memory).value;
    const parts = args.map(visit);
    const a = parts[0], b = parts[1];
    if (parts.length === 1) {
      if (typeof a === "number" && name === "identity" && Number.isInteger(a) && a >= 1 && a <= 4) return Matrix.eye(a);
      if (a instanceof Matrix) {
        if (name === "positive") return a;
        if (name === "negate") return Matrix.mul(a, -1);
        if (name === "Abs") return a.norm();
        if (name === "unit") {
          const norm = a.norm();
          if (!norm) fail();
          return Matrix.mul(a, 1 / norm);
        }
        if (name === "trn") return a.transpose();
        if (a.rows !== a.columns) fail("Dimension");
        if (name === "det") return determinant(a);
        if (name === "⁻¹") return inverse(a);
        if (name === "²") return a.mmul(a);
        if (name === "³") return a.mmul(a).mmul(a);
      }
    }
    if (parts.length === 2) {
      if (a instanceof Matrix && b instanceof Matrix) {
        if (name === "*" && !vector && a.columns === b.rows) return a.mmul(b);
        if (a.rows !== b.rows || a.columns !== b.columns) fail("Dimension");
        if (name === "+") return Matrix.add(a, b);
        if (name === "-") return Matrix.sub(a, b);
        if (name === "*" && vector) return cross(a, b);
        if (name === "•") return a.dot(b);
        if (name === "angle") {
          const normA = a.norm(), normB = b.norm();
          if (!normA || !normB) fail();
          return Math.acos(Math.min(1, Math.max(-1, a.dot(b) / normA / normB))) / unit(angle);
        }
      }
      if (name === "^" && a instanceof Matrix && typeof b === "number") {
        if (vector || a.rows !== a.columns) fail("Dimension");
        if (!Number.isInteger(b) || Math.abs(b) > 1024) fail();
        return (b < 0 ? inverse(a) : a).mpow(Math.abs(b));
      }
      if (name === "*" && typeof a === "number" && b instanceof Matrix) return Matrix.mul(b, a);
      if (a instanceof Matrix && typeof b === "number" && (name === "*" || name === "/")) return Matrix.mul(a, name === "*" ? b : 1 / b);
    }
    if (parts.some(p => p instanceof Matrix)) fail("Dimension");
    return evaluateExpr({ ...expr, args: parts.map(n => ({ type: "atom", text: String(n) })) }, angle, memory).value;
  }
  try {
    const result = visit(parse(input));
    if (typeof result === "number") return real(result).value;
    result.to1DArray().forEach(real);
    return result;
  } catch (error) {
    if (error instanceof Error && error.message.endsWith(" ERROR")) throw error;
    return fail();
  }
}
