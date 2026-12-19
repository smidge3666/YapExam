import Complex from "complex.js";
import { Matrix, SingularValueDecomposition, solve } from "ml-matrix";
import { complexText, numberText } from "./algebra.js";
import { add, fail, format, integer, multiply, rational, real, sqrt } from "./rational.js";

export function simultaneous(rows: number[][]) {
  if (rows.flat().some(n => Math.abs(n) > 1e99)) fail();
  const matrix = rows.map(row => row.slice(0, -1));
  const rank = new SingularValueDecomposition(matrix).rank;
  if (rank < rows.length) {
    const augmented = new SingularValueDecomposition(rows, { autoTranspose: true });
    return [augmented.rank === rank ? "Infinite Solutions" : "No Solution"];
  }
  const answers = solve(matrix, Matrix.columnVector(rows.map(row => row.at(-1)!))).to1DArray();
  return answers.map((value, i) => "xyzt"[i] + "=" + numberText(value));
}

const polynomial = (coefficients: number[], x: number) => coefficients.reduce((v, c) => v * x + c, 0);

// The derivative partitions the line into monotone pieces. Check each turning
// point too, since an even root does not cause a change of sign.
function realRoots(c: number[]): number[] {
  const degree = c.length - 1;
  if (degree === 1) return [-c[1]! / c[0]!];
  if (c.at(-1) === 0) {
    const other = realRoots(c.slice(0,-1)).filter(x => x !== 0);
    return [...other, 0].sort((a,b) => a-b);
  }
  const bound = 1 + Math.max(...c.slice(1).map(n => Math.abs(n / c[0]!)));
  const critical = realRoots(c.slice(0, -1).map((v, i) => v * (degree - i)));
  const points = [-bound, ...critical.filter(x => Math.abs(x) < bound), bound];
  const roots: number[] = [];
  const value = (x: number) => {
    const y = real(polynomial(c, x)).value;
    const scale = polynomial(c.map(Math.abs), Math.abs(x));
    return Math.abs(y) <= 1e-14 * scale ? 0 : y;
  };
  for (let i = 1; i < points.length; i++) {
    let lo = points[i - 1]!, hi = points[i]!;
    const left = value(lo), right = value(hi);
    if (!left) roots.push(lo);
    if (!left || !right || Math.sign(left) === Math.sign(right)) continue;
    for (let j = 0; j < 180; j++) {
      const x = (lo + hi) / 2, y = polynomial(c, x);
      if (y === 0 || x === lo || x === hi) { lo = hi = x; break; }
      if (Math.sign(y) === Math.sign(left)) lo = x;
      else hi = x;
    }
    roots.push((lo + hi) / 2);
  }
  return roots;
}

function normalize(coefficients: number[]) {
  if (!coefficients[0]) fail("Argument");
  const c = coefficients.map(n => real(n / coefficients[0]!).value);
  if (c.some(n => Math.abs(n) > 1e15)) fail();
  return c;
}

function quadratic(b: number, c: number) {
  const d = new Complex(b*b - 4*c).sqrt();
  return [d.sub(b).div(2), d.neg().sub(b).div(2)];
}

// A quartic with no real roots factors into two quadratics. Translate
// x = t - b/4, then match (t² + st + u)(t² - st + v) using z = s².
function complexQuartic(b: number, c: number, d: number, e: number) {
  const p = c - 3*b*b/8, q = d - b*c/2 + b**3/8;
  const r = e - b*d/4 + b*b*c/16 - 3*b**4/256;
  const z = realRoots([1, 2*p, p*p - 4*r, -q*q]).at(-1)!;
  const s = Math.sqrt(Math.max(0, z));
  const delta = s ? q / s : Math.sqrt(Math.max(0, p*p - 4*r));
  return [...quadratic(s, (p+z-delta)/2), ...quadratic(-s, (p+z+delta)/2)].map(x => x.sub(b/4));
}

// Reuse the Calculate formatter for integer-coefficient quadratics so that
// roots like -1 ± √3 and -1 ± √2i survive in textbook form.
function exactQuadratic(a: number, b: number, c: number) {
  if (![a,b,c].every(n => Number.isInteger(n) && Math.abs(n) <= 1e6)) return;
  const disc = b*b - 4*a*c;
  if (Math.abs(disc) > 1e8) return;
  const centre = rational(BigInt(-b), BigInt(2*a));
  const offset = multiply(sqrt(integer(Math.abs(disc))), integer(2*Math.abs(a)), true);
  const roots = [1,-1].map((sign,i) => {
    const prefix = "x" + "₁₂"[i] + "=";
    if (disc >= 0 && offset.exact?.factor === 1) return prefix + format(add(centre, offset, sign));
    const head = centre.value ? format(centre) : "";
    const op = sign < 0 ? "−" : head ? "+" : "";
    const tail = disc < 0 && offset.value === 1 ? "" : format(offset);
    return prefix + head + op + tail + (disc < 0 ? "i" : "");
  });
  return [...roots, "x=" + format(centre), "y=" + format(rational(BigInt(-disc), BigInt(4*a)))];
}

export function equation(coefficients: number[]) {
  let c = normalize(coefficients);
  if (coefficients.length === 3) {
    const exact = exactQuadratic(coefficients[0]!, coefficients[1]!, coefficients[2]!);
    if (exact) return exact;
  }
  const roots: Complex[] = [];
  while (c.length > 1) {
    const root = realRoots(c).at(-1);
    if (root === undefined) {
      const [, b, d, e, f] = c;
      roots.push(...(c.length === 3 ? quadratic(b!, d!) : complexQuartic(b!, d!, e!, f!)));
      break;
    }
    roots.push(new Complex(root));
    const quotient = [1];
    for (const v of c.slice(1, -1)) quotient.push(v + root * quotient.at(-1)!);
    c = quotient;
  }
  const result = roots.map((z, i) => "x" + "₁₂₃₄"[i] + "=" + complexText(z));
  if (coefficients.length === 3) {
    const x = -coefficients[1]! / (2 * coefficients[0]!);
    result.push("x=" + numberText(x), "y=" + numberText(polynomial(coefficients, x)));
  }
  return result;
}

export const signs = [">", "<", "≥", "≤"];
export function inequality(coefficients: number[], sign: string) {
  const roots = realRoots(normalize(coefficients));
  const positive = sign === ">" || sign === "≥";
  const inclusive = sign === "≥" || sign === "≤";
  const op = inclusive ? "≤" : "<";
  const intervals: string[] = [];
  const matches = Array.from({ length: roots.length + 1 }, (_, i) => {
    const left = roots[i-1], right = roots[i];
    const x = left === undefined ? (right ?? 1) - 1 : right === undefined ? left + 1 : (left + right) / 2;
    return (polynomial(coefficients, x) > 0) === positive;
  });
  for (let i = 0; i < matches.length; i++) {
    const a = roots[i-1];
    if (!matches[i]) {
      if (inclusive && a !== undefined && !matches[i-1]) intervals.push("x=" + numberText(a));
      continue;
    }
    while (inclusive && matches[i+1]) i++;
    const b = roots[i];
    if (a === undefined && b === undefined) return ["All Real Numbers"];
    intervals.push((a === undefined ? "" : numberText(a) + op) + "x" + (b === undefined ? "" : op + numberText(b)));
  }
  return intervals.length ? intervals : ["No Solution"];
}
