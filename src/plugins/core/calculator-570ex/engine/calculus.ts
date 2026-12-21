import { CalculatorError, fail, real } from "./rational.js";

type FunctionOfX = (x: number) => number;

// Open Gauss-Legendre rules avoid sampling an integrable singularity at a bound.
const four = [[.3399810435848563, .6521451548625461], [.8611363115940526, .3478548451374538]] as const;
const eight = [[.1834346424956498, .362683783378362], [.525532409916329, .3137066458778873],
  [.7966664774136267, .2223810344533745], [.9602898564975363, .1012285362903763]] as const;

export function integrate(f: FunctionOfX, a: number, b: number, tolerance = 1e-9, depth = 0): number {
  if (a === b) return 0;
  const mid = (a + b) / 2, half = (b - a) / 2;
  // Probe the centre separately: both even-order rules miss a pole there.
  f(mid);
  const rule = (nodes: readonly (readonly [number, number])[]) => half * nodes.reduce((sum, [x, weight]) =>
    sum + weight * (f(mid - half * x) + f(mid + half * x)), 0);
  const value = rule(eight);
  if (Math.abs(value - rule(four)) <= tolerance * (1 + Math.abs(value))) return value;
  if (depth >= 32) fail();
  return integrate(f, a, mid, tolerance * .8, depth + 1) + integrate(f, mid, b, tolerance * .8, depth + 1);
}

export function derivative(f: FunctionOfX, x: number) {
  const center = f(x);
  let previous = NaN;
  for (let h = Math.max(1, Math.abs(x)) * .001, i = 0; i < 12; i++, h /= 2) {
    const right = (f(x + h) - center) / h, left = (center - f(x - h)) / h;
    const slope = (right + left) / 2;
    // Compare successive central differences and reject corners like |x| at zero.
    if (Math.abs(slope - previous) < 1e-7 * (1 + Math.abs(slope)) &&
        Math.abs(left - right) < .01 * (1 + Math.abs(slope))) return (4 * slope - previous) / 3;
    previous = slope;
  }
  return fail();
}

function newton(f: FunctionOfX, x: number) {
  for (let i = 0; i < 60; i++) {
    const y = f(x);
    if (y === 0) return x;
    const slope = derivative(f, x);
    if (!slope && !i) { x += 1; continue; }
    const step = y / slope;
    if (Math.abs(step) < 1e-11 * (1 + Math.abs(x)) && Math.abs(y) < 1e-8) return x - step;
    x = real(x - step).value;
  }
  return fail();
}

export function solveForX(f: FunctionOfX, start: number) {
  try {
    return newton(f, start);
  } catch (error) {
    if (!(error instanceof CalculatorError && error.kind === "Math")) throw error;
  }

  // A saved guess at or near a pole can make both f and its slope unusable.
  // Search outwards from an undefined guess, or from zero for a stale guess.
  const sample = (x: number) => {
    try { return f(x); }
    catch (error) {
      if (error instanceof CalculatorError && error.kind === "Math") return NaN;
      throw error;
    }
  };
  const center = Number.isFinite(sample(start)) ? 0 : start;
  let bisections = 256;
  for (const sign of start < 0 ? [-1, 1] : [1, -1]) {
    let previous = NaN;
    for (let radius = 2 ** -32; radius <= 2 ** 32; radius *= 2) {
      const x = center + sign * radius, y = sample(x);
      if (y === 0) return x;
      if (Math.sign(previous) * Math.sign(y) < 0) {
        let a = center + sign * radius / 2, b = x;
        // A sign change can also straddle a pole. Require a small residual
        // in the original equation as well as a converged interval.
        const tolerance = Math.min(1e-8, Math.abs(previous), Math.abs(y));
        while (bisections-- > 0) {
          const mid = (a + b) / 2, value = sample(mid);
          if (!Number.isFinite(value)) break;
          if (value === 0 || (Math.abs(b - a) <= 1e-13 * Math.abs(mid) && Math.abs(value) < tolerance)) return mid;
          if (mid === a || mid === b) break;
          if (Math.sign(value) === Math.sign(previous)) a = mid;
          else b = mid;
        }
      }
      previous = y;
    }
  }
  return fail();
}
