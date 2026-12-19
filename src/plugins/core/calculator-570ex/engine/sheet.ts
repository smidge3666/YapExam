import { evaluate, type Angle, type Memory } from "./evaluator.js";
import { fail, real } from "./rational.js";
import { numberText } from "./algebra.js";

export const letters = ["A", "B", "C", "D", "E"];
export const address = (row: number, col: number) => letters[col]! + (row + 1);
function indices(ref: string) {
  const row = Number(ref.slice(1)) - 1, col = letters.indexOf(ref[0]!);
  if (row < 0 || row >= 45 || col < 0) fail("Argument");
  return [row, col] as const;
}

export function sheetValues(cells: string[][], angle: Angle, memory: Memory) {
  const cache = new Map<string, number>(), visiting = new Set<string>();
  const literal = (n: number) => "(" + String(n).replace("e", "×10^") + ")";
  function read(ref: string): number {
    const [row, col] = indices(ref);
    const source = cells[row]![col]!;
    if (!source) return 0;
    if (cache.has(ref)) return real(cache.get(ref)!).value;
    if (visiting.has(ref)) fail();
    visiting.add(ref);
    try {
      const formula = source.replace(/^=/, "").replace(/(Sum|Mean|Min|Max)\(([A-E]\d+):([A-E]\d+)\)/g,
        (_, operation, from, to) => {
          const [top, left] = indices(from), [bottom, right] = indices(to);
          if (top > bottom || left > right) fail("Argument");
          const values = [];
          for (let i = top; i <= bottom; i++) for (let j = left; j <= right; j++) {
            if (cells[i]![j]) values.push(read(address(i,j)));
          }
          if (operation === "Min") return literal(Math.min(...values));
          if (operation === "Max") return literal(Math.max(...values));
          return literal(values.reduce((a,b) => a+b, 0) / (operation === "Mean" ? values.length : 1));
        }).replace(/[A-E]\d+/g, ref => literal(read(ref)));
      const value = evaluate(formula, angle, memory).value;
      cache.set(ref, value);
      return value;
    } catch {
      cache.set(ref, NaN);
      return fail();
    } finally { visiting.delete(ref); }
  }
  return cells.map((row,i) => row.map((cell,j) => {
    if (!cell) return "";
    try { return numberText(read(address(i,j))); } catch { return "ERROR"; }
  }));
}
