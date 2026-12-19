import type { Editor, Structure } from "./editor.js";

const templates = new Map<string, Structure>([
  ["∫", "integral"], ["d/dx", "diff"], ["Σ", "sum"], ["□/□", "fraction"], ["a b/c", "mixed"], ["√", "sqrt"], ["∛", "cbrt"], ["ⁿ√", "root"],
  ["logₐ□", "log"], ["x^□", "power"],
]);
const unary = ["sin", "cos", "tan", "sin⁻¹", "cos⁻¹", "tan⁻¹", "sinh", "cosh", "tanh",
  "asinh", "acosh", "atanh", "Abs", "log", "ln", "RanInt#", "dms", "arg", "real", "imag", "conj", "det", "trn", "identity", "angle", "unit", "not", "Min", "Max", "Sum", "Mean"];
const symbols: Record<string, string> = { "x⁻¹": "⁻¹", "x²": "²", "x³": "³", "(−)": "−", "° ′ ″": "°" };

export function enter(editor: Editor, key: string) {
  const template = templates.get(key);
  if (template) editor.template(template);
  else if (["10ˣ", "eˣ", "×10ˣ"].includes(key)) {
    editor.input(key.slice(0, -1));
    editor.template("power");
  } else if (unary.includes(key)) editor.input(key + "(");
  else editor.input(symbols[key] ?? key);
}
