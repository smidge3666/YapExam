export type Key = readonly [face: string, shift?: string, alpha?: string, base?: string];
export const functions: readonly Key[] = [
  ["OPTN"], ["CALC", "SOLVE", "="], ["∫", "d/dx", ":"], ["x", "Σ"],
  ["□/□", "a b/c"], ["√", "∛"], ["x²", "x³", undefined, "DEC"], ["x^□", "ⁿ√", undefined, "HEX"],
  ["logₐ□", "10ˣ", undefined, "BIN"], ["ln", "eˣ", undefined, "OCT"],
  ["(−)", "log", "A"], ["° ′ ″", "FACT", "B"], ["x⁻¹", "!", "C"], ["sin", "sin⁻¹", "D"], ["cos", "cos⁻¹", "E"], ["tan", "tan⁻¹", "F"],
  ["STO", "RCL"], ["ENG", "←ENG"], ["(", "Abs"], [")", ",", "x"], ["S⇔D", "a b/c", "y"], ["M+", "M−", "M"],
];
export const numbers: readonly Key[] = [
  ["7"], ["8"], ["9"], ["DEL"], ["AC"],
  ["4"], ["5"], ["6"], ["×", "nPr"], ["÷", "nCr"],
  ["1"], ["2"], ["3"], ["+", "Pol"], ["−", "Rec"],
  ["0"], [".", "Ran#", "RanInt#"], ["×10ˣ", "π", "e"], ["Ans", "%"], ["=", "≈"],
];
export const options = ["Abs", "Ran#", "RanInt#", ",", "nCr", "nPr", "!", "%", "dms", "RCL", "logₐ□", "PreAns"];
export const hyperbolic = ["sinh", "cosh", "tanh", "asinh", "acosh", "atanh"];
export const keyboard: Record<string, string> = {
  "*": "×", "/": "÷", "-": "−", "^": "x^□", Enter: "=", Backspace: "DEL", Escape: "AC",
  ArrowLeft: "◀", ArrowRight: "▶", ArrowUp: "▲", ArrowDown: "▼",
};
