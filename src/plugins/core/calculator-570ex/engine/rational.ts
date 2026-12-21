export type Fault = "Math" | "Syntax" | "Stack" | "Argument" | "Dimension";
export class CalculatorError extends Error {
  constructor(readonly kind: Fault) { super(kind + " ERROR"); }
}
export function fail(kind: Fault = "Math"): never { throw new CalculatorError(kind); }

/** A coefficient times 1, π or a square root. Only keep exact forms when closed
 * under the operation. Large coefficients fall back to a finite double. */
export interface Value {
  value: number;
  exact?: { n: bigint; d: bigint; factor: "π" | number };
}
export function real(value: number): Value {
  if (!Number.isFinite(value)) fail();
  return { value };
}
export function gcd(a: bigint, b: bigint) {
  while (b) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}
export function rational(n: bigint, d = 1n, factor: "π" | number = 1): Value {
  if (!d) fail();
  if (d < 0) { n = -n; d = -d; }
  if (!n) factor = 1;
  const divisor = gcd(n, d);
  n /= divisor; d /= divisor;
  const result = real(Number(n) / Number(d) * (factor === "π" ? Math.PI : Math.sqrt(factor)));
  if (n.toString().length <= 100 && d.toString().length <= 100) result.exact = { n, d, factor };
  return result;
}
export const integer = (n: number) => rational(BigInt(n));
export function literal(s: string) {
  const value = Number(s);
  const [mantissa, exponent] = s.toLowerCase().split("e");
  const shift = Number(exponent ?? 0) - (mantissa!.split(".")[1]?.length ?? 0);
  if (Math.abs(shift) > 100 || s.length > 100) return real(value);
  const n = BigInt(mantissa!.replace(".", ""));
  return shift < 0 ? rational(n, 10n ** BigInt(-shift)) : rational(n * 10n ** BigInt(shift));
}
export function add(x: Value, y: Value, sign = 1) {
  const a = x.exact, b = y.exact;
  if (a && b && (a.factor === b.factor || !a.n || !b.n)) {
    return rational(a.n * b.d + BigInt(sign) * b.n * a.d, a.d * b.d, a.n ? a.factor : b.factor);
  }
  return real(x.value + sign * y.value);
}
export function multiply(x: Value, y: Value, divide = false): Value {
  const a = x.exact, b = y.exact;
  if (divide && !y.value) fail();
  if (a && b) {
    const n = a.n * (divide ? b.d : b.n), d = a.d * (divide ? b.n : b.d);
    if (b.factor === 1) return rational(n, d, a.factor);
    if (a.factor === b.factor && divide) return rational(n, d);
    if (a.factor === 1 && !divide) return rational(n, d, b.factor);
    if (a.factor !== "π" && b.factor !== "π" && a.factor * b.factor <= 1e8) {
      return multiply(rational(n, divide ? d * BigInt(b.factor) : d), sqrt(integer(a.factor * b.factor)));
    }
  }
  return real(divide ? x.value / y.value : x.value * y.value);
}
export function sqrt(x: Value) {
  const a = x.exact;
  if (!a || a.factor !== 1 || a.n * a.d > 100000000n || a.n < 0n) return real(Math.sqrt(x.value));
  let radicand = Number(a.n * a.d), outside = 1;
  if (!radicand) return integer(0);
  for (let i = 2; i * i <= radicand; i++) {
    while (radicand % (i * i) === 0) { outside *= i; radicand /= i * i; }
  }
  return rational(BigInt(outside), a.d, radicand);
}
export function power(x: Value, y: Value): Value {
  if (!x.value && !y.value) fail();
  const exponent = y.exact;
  if (x.value < 0 && exponent?.factor === 1 && exponent.d > 1n && exponent.d % 2n === 1n) {
    const sign = exponent.n % 2n === 0n ? 1 : -1;
    return real(sign * Math.pow(-x.value, y.value));
  }
  if (y.value === 0.5) return sqrt(x);
  if (Number.isInteger(y.value) && Math.abs(y.value) <= 1024) {
    let result = integer(1), base = x;
    for (let i = Math.abs(y.value); i; i >>= 1) {
      if (i & 1) result = multiply(result, base);
      if (i > 1) base = multiply(base, base);
    }
    return y.value < 0 ? multiply(integer(1), result, true) : result;
  }
  return real(Math.pow(x.value, y.value));
}
export type Display = "Norm1" | "Norm2" | "Fix" | "Sci";
export interface Format { display: Display; digits: number; mixed: boolean }
export const defaultFormat: Format = { display: "Norm1", digits: 3, mixed: false };
export function format(result: Value, options = defaultFormat, decimal = false): string {
  const { value, exact } = result;
  if (!decimal && exact && options.display.startsWith("Norm")) {
    const { n, d, factor } = exact;
    const sign = n < 0 ? "-" : "", abs = n < 0 ? -n : n;
    if (options.mixed && factor === 1 && d !== 1n && abs > d) return sign + abs / d + " " + abs % d + "/" + d;
    const symbol = factor === 1 ? "" : factor === "π" ? "π" : "√" + factor;
    return sign + (symbol && abs === 1n ? "" : abs.toString()) + symbol + (d === 1n ? "" : "/" + d);
  }
  if (options.display === "Fix") return value.toFixed(options.digits);
  if (options.display === "Sci") return value.toExponential(options.digits);
  const magnitude = Math.abs(value);
  if (magnitude >= 1e10 || magnitude && magnitude < (options.display === "Norm1" ? 1e-2 : 1e-9)) {
    return Number(value.toPrecision(10)).toExponential();
  }
  return String(Number(value.toPrecision(10)));
}
export function dms(value: number) {
  const ms = Math.round(Math.abs(value) * 3600000);
  return (value < 0 ? "-" : "") + Math.floor(ms / 3600000) + "°" + Math.floor(ms / 60000) % 60 + "′" + ms % 60000 / 1000 + "″";
}
