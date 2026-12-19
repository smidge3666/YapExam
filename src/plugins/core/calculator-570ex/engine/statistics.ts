/// <reference path="./jstat.d.ts" />
import jStat from "jstat";
import { Matrix, solve, SingularValueDecomposition } from "ml-matrix";
import { numberText } from "./algebra.js";
import { fail, real } from "./rational.js";

export const statisticsTypes = ["1-Variable", "y=a+bx", "y=a+bx+cx²", "y=a+b·ln(x)", "y=a·e^(bx)", "y=a·b^x", "y=a·x^b", "y=a+b/x"];
export const distributions = ["Normal PD", "Normal CD", "Inverse Normal", "Binomial PD", "Binomial CD", "Poisson PD", "Poisson CD"];
export const parameters = [["x","σ","μ"], ["Lower","Upper","σ","μ"], ["Area","σ","μ"],
  ["x","N","p"], ["x","N","p"], ["x","λ"], ["x","λ"]];

export function distribution(type: number, values: number[]) {
  const [x = NaN, y = NaN, z = NaN, w = NaN] = values;
  if (type === 1) {
    if (z <= 0 || y < x) fail();
    return jStat.normal.cdf(y, w, z) - jStat.normal.cdf(x, w, z);
  }
  if (type <= 2) {
    if (y <= 0 || type === 2 && (x <= 0 || x >= 1)) fail();
    return type === 0 ? jStat.normal.pdf(x, z, y) : jStat.normal.inv(x, z, y);
  }
  if (!Number.isInteger(x) || x < 0 || x > 10000) fail();
  const binomial = type < 5;
  if (binomial && (!Number.isInteger(y) || y < x || y > 10000 || z < 0 || z > 1)) fail();
  if (binomial && z === 1) return Number(x === y);
  if (!binomial && y <= 0) fail();
  const cumulative = type === 4 || type === 6;
  if (binomial && !z) return Number(cumulative || x === 0);
  // Log probabilities keep factorials and powers from overflowing separately.
  const logFact = (n: number) => jStat.gammaln(n + 1);
  let total = 0;
  for (let k = cumulative ? 0 : x; k <= x; k++) {
    total += Math.exp((binomial ? logFact(y) - logFact(y-k) + k*Math.log(z) + (y-k)*Math.log1p(-z)
      : k*Math.log(y) - y) - logFact(k));
  }
  return Math.min(1, total);
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => sum(xs) / xs.length;
function median(xs: number[]) {
  const mid = Math.floor(xs.length/2);
  return xs.length % 2 ? xs[mid]! : (xs[mid-1]! + xs[mid]!) / 2;
}

export function statistics(columns: number[][]) {
  const n = columns[0]!.length;
  if (!n || columns.some(c => c.length !== n)) fail("Argument");
  const result = ["n=" + n];
  columns.forEach((xs, i) => {
    const v = i ? "y" : "x", m = mean(xs);
    const ss = sum(xs.map(x => (x-m)**2));
    const sorted = [...xs].sort((a,b) => a-b);
    const item = (label: string, value: number) => result.push(label + "=" + numberText(value));
    item(v + "̄", m);
    item("Σ"+v, sum(xs));
    item("Σ"+v+"²", sum(xs.map(x => x*x)));
    item("σ"+v+"²", ss/n);
    item("σ"+v, Math.sqrt(ss/n));
    if (n > 1) {
      item("s"+v+"²", ss/(n-1));
      item("s"+v, Math.sqrt(ss/(n-1)));
    }
    item("min"+v, sorted[0]!);
    if (columns.length === 1) {
      const size = Math.max(1, Math.floor(n/2));
      item("Q₁", median(sorted.slice(0, size)));
      item("Med", median(sorted));
      item("Q₃", median(sorted.slice(-size)));
    }
    item("max"+v, sorted[n-1]!);
  });
  if (columns.length === 2) result.push("Σxy=" + numberText(sum(columns[0]!.map((x,i) => x*columns[1]![i]!))));
  return result;
}

export function regression(type: number, xs: number[], ys: number[]) {
  if (xs.length !== ys.length || xs.length < (type === 2 ? 3 : 2)) fail("Argument");
  const exponential = type >= 4 && type <= 6;
  const x = xs.map(t => real(type === 3 || type === 6 ? Math.log(t) : type === 7 ? 1/t : t).value);
  const y = ys.map(t => real(exponential ? Math.log(t) : t).value);
  const rows = x.map(t => type === 2 ? [1, t, real(t*t).value] : [1, t]);
  if (rows.flat().some(n => Math.abs(n) > 1e99)) fail();
  if (new SingularValueDecomposition(rows).rank < rows[0]!.length) fail();
  const [a, b, c] = solve(rows, Matrix.columnVector(y)).to1DArray();
  const result = ["a=" + numberText(exponential ? Math.exp(a!) : a!), "b=" + numberText(type === 5 ? Math.exp(b!) : b!)];
  if (type === 2) result.push("c=" + numberText(c!));
  else {
    const mx = mean(x), my = mean(y);
    const dx = x.map(t => t - mx), dy = y.map(t => t - my);
    const denom = Math.hypot(...dx) * Math.hypot(...dy);
    if (denom) result.push("r=" + numberText(sum(dx.map((v,i) => v*dy[i]!)) / denom));
  }
  return result;
}
