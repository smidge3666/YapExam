export type Key = readonly [face: string, shift?: string, alpha?: string];
export const functions: readonly Key[] = [
  ["OPTN", "Abs"], ["CALC", "Ran#"], ["x⁻¹", "!"], ["logₐ□", "ⁿ√"], ["nCr", "nPr"], ["π", "e"],
  ["□/□", "a b/c"], ["√", "∛"], ["x²", "x³"], ["x^□", "ⁿ√"], ["log", "10ˣ"], ["ln", "eˣ"],
  ["(−)", "%", "A"], ["° ′ ″", "dms", "B"], ["hyp", "Abs", "C"], ["sin", "sin⁻¹", "D"], ["cos", "cos⁻¹", "E"], ["tan", "tan⁻¹", "F"],
  ["STO", "RCL"], ["ENG", "←ENG"], ["(", ",", "x"], [")", "!", "y"], ["S⇔D", "a b/c"], ["M+", "M−", "M"],
];
export const numbers: readonly Key[] = [
  ["7"], ["8"], ["9"], ["DEL"], ["AC"],
  ["4"], ["5"], ["6"], ["×", "nPr"], ["÷", "nCr"],
  ["1"], ["2"], ["3"], ["+"], ["−"],
  ["0"], [".", "Ran#"], ["×10ˣ", "π", "e"], ["Ans", "PreAns"], ["=", "≈"],
];
export const options = ["Abs", "Ran#", "RanInt#", ",", "nCr", "nPr", "!", "%", "dms", "RCL"];
export const hyperbolic = ["sinh", "cosh", "tanh", "asinh", "acosh", "atanh"];
export const keyboard: Record<string, string> = {
  "*": "×", "/": "÷", "-": "−", "^": "x^□", Enter: "=", Backspace: "DEL", Escape: "AC",
  ArrowLeft: "◀", ArrowRight: "▶", ArrowUp: "▲", ArrowDown: "▼",
};
