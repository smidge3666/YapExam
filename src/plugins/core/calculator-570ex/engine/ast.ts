import { fail } from "./rational.js";

export type Expr = { type: "atom"; text: string } | { type: "operation"; name: string; args: Expr[] };
const operation = (name: string, ...args: Expr[]): Expr => ({ type: "operation", name, args });
const atom = (text: string): Expr => ({ type: "atom", text });
const operators = new Map(Object.entries({ "∠": 3, "•": 2, and: 0.7, or: 0.5, xor: 0.5, xnor: 0.5, "+": 1, "-": 1, "*": 2, "/": 2, nCr: 3, nPr: 3, "^": 6, "ⁿ√": 6 }));
const token = /(?:\d+\.?\d*|\.\d+)|(?:Mat|Vct)(?:Ans|[A-D])|xnor|xor|RanInt#|Ran#|PreAns|Ans|nCr|nPr|Abs|integral|identity|imag|[A-FMxyei]|[a-z]+|⁻¹|ⁿ√|[∠•π√∛()+*/^!²³%,°′″-]/y;

/** Pratt parser. Prefix minus binds below powers, juxtaposition above division. */
export function parse(input: string): Expr {
  if (input.length > 2048) fail("Stack");
  // The scientific key joins the mantissa and scale by juxtaposition, above division.
  const text = input.replace(/−/g, "-").replace(/×10\^/g, "(10)^").replace(/×/g, "*").replace(/÷/g, "/")
    .replace(/(\d+)\s+(\d+)\/(\d+)/g, "mixed($1,$2,$3)")
    .replace(/(\d+)°(\d+)[°′'](\d+(?:\.\d+)?)[°″"]/g, "dms($1,$2,$3)")
    .replace(/(\d+)°(\d+)[°′']/g, "dms($1,$2,0)")
    .replace(/(sin|cos|tan|sinh|cosh|tanh)⁻¹/g, "a$1");
  const tokens: string[] = [];
  for (let i = 0; i < text.length;) {
    if (/\s/.test(text[i]!)) { i++; continue; }
    token.lastIndex = i;
    const match = token.exec(text);
    if (!match) fail("Syntax");
    tokens.push(match[0]);
    i = token.lastIndex;
    if (tokens.length > 512) fail("Stack");
  }
  let cursor = 0;
  const next = () => tokens[cursor] ?? "";
  const take = () => tokens[cursor++] ?? "";
  function expression(min: number, depth: number): Expr {
    if (depth > 64) fail("Stack");
    const first = take();
    let left: Expr;
    if (first === "(") {
      left = expression(0, depth + 1);
      if (take() !== ")") fail("Syntax");
    } else if (first === "-" || first === "+" || first === "√" || first === "∛") {
      left = operation(first === "-" ? "negate" : first === "+" ? "positive" : first, expression(5, depth + 1));
    } else if (/^[\d.]|^(?:π|e|Ans|PreAns|(?:Mat|Vct)(?:Ans|[A-D])|[A-FMxyi])$/.test(first)) left = atom(first);
    else if (first === "Ran#" && next() !== "(") left = operation(first);
    else if (/^[a-zA-Z]+#?$/.test(first) && take() === "(") {
      const args: Expr[] = [];
      if (next() !== ")") {
        args.push(expression(0, depth + 1));
        while (next() === ",") { take(); args.push(expression(0, depth + 1)); }
      }
      if (take() !== ")") fail("Syntax");
      left = operation(first, ...args);
    } else fail("Syntax");
    while (next() && next() !== ")" && next() !== ",") {
      if (["!", "²", "³", "⁻¹", "%", "°"].includes(next())) {
        left = operation(take(), left);
        continue;
      }
      const op = next(), precedence = operators.get(op);
      const strength = precedence ?? 4;
      if (strength < min) break;
      if (precedence) take();
      else if (/^[.\d]/.test(op) && /^[.\d]/.test(tokens[cursor - 1]!)) fail("Syntax");
      left = operation(precedence ? op : "*", left, expression(strength + (op === "^" ? 0 : 1), depth + 1));
    }
    return left;
  }
  const result = expression(0, 0);
  if (cursor !== tokens.length) fail("Syntax");
  return result;
}
