import type { PluginContext } from "@shared/plugin-sdk.js";
import { Editor, serialize, validHistory, type History, type Row, type Structure } from "./engine/editor.js";
import { evaluate, registers, remember, type Memory, type Register } from "./engine/evaluator.js";
import { defaultFormat, dms, format, integer, rational, type Value } from "./engine/rational.js";
import type { Key } from "./ui/keypad.js";
import { angles, formats, Setup, type Preferences } from "./ui/setup.js";

type Saved = { prefs: Preferences; history: History[]; memory: string };
const templates = new Map<string, Structure>([
  ["□/□", "fraction"], ["a b/c", "mixed"], ["√", "sqrt"], ["∛", "cbrt"], ["ⁿ√", "root"],
  ["logₐ□", "log"], ["x^□", "power"],
]);
const unary = ["sin", "cos", "tan", "sin⁻¹", "cos⁻¹", "tan⁻¹", "sinh", "cosh", "tanh",
  "asinh", "acosh", "atanh", "Abs", "log", "ln", "RanInt#", "dms"];
const symbols: Record<string, string> = { "x⁻¹": "⁻¹", "x²": "²", "x³": "³", "(−)": "−" };

function restoreMemory(text: string): Memory {
  const memory: Memory = {};
  if (typeof text !== "string") return memory;
  let saved;
  try { saved = JSON.parse(text); } catch { return memory; }
  for (const key of registers) {
    const item = saved?.[key];
    if (!Number.isFinite(item?.value)) continue;
    if (item.exact === undefined) {
      memory[key] = { value: item.value };
      continue;
    }
    const { n, d, factor } = item.exact ?? {};
    if (typeof n !== "string" || !/^-?\d{1,100}$/.test(n) ||
        typeof d !== "string" || !/^[1-9]\d{0,99}$/.test(d) ||
        !(factor === "π" || Number.isSafeInteger(factor) && factor > 0 && factor <= 1e8)) continue;
    const value = rational(BigInt(n), BigInt(d), factor);
    if (value.value === item.value) memory[key] = value;
  }
  return memory;
}

export class Calculator {
  readonly editor = new Editor();
  prefs: Preferences = { ...defaultFormat, angle: "Deg" };
  memory: Memory = {};
  history: History[] = [];
  result?: Value;
  decimal = false;
  status = "";
  menu = "";
  setup?: Setup;
  private override = "";
  private listeners = new Set<() => void>();

  constructor(private ctx: PluginContext) {}
  async restore() {
    let saved: Saved | null;
    try { saved = await this.ctx.storage.load<Saved>(); } catch { saved = null; }
    const prefs = saved?.prefs;
    this.prefs = { ...defaultFormat, angle: "Deg" };
    if (prefs) {
      if (angles.includes(prefs.angle)) this.prefs.angle = prefs.angle;
      if (formats.includes(prefs.display)) this.prefs.display = prefs.display;
      if (Number.isInteger(prefs.digits) && prefs.digits >= 0 && prefs.digits <= 9) this.prefs.digits = prefs.digits;
      if (typeof prefs.mixed === "boolean") this.prefs.mixed = prefs.mixed;
    }
    this.history = Array.isArray(saved?.history) ? saved.history.slice(0, 30).filter(validHistory) : [];
    this.memory = restoreMemory(saved?.memory ?? "");
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    fn();
    return () => { this.listeners.delete(fn); };
  }
  private render() { this.listeners.forEach(fn => fn()); }
  save() {
    const data: Saved = {
      prefs: { ...this.prefs }, history: structuredClone(this.history),
      memory: JSON.stringify(this.memory, (_, value) => typeof value === "bigint" ? value.toString() : value),
    };
    const pending = this.ctx.storage.save(data).catch(() => {
      this.status = "Could not save calculator data.";
      this.render();
    });
    this.render();
    return pending;
  }
  get output() {
    return this.override || (this.result ? format(this.result, this.prefs, this.decimal) : "");
  }
  get text() { return this.output || serialize(this.editor.tree); }
  private calculate(target?: Register | "M+" | "M-") {
    if (!target) this.result = undefined;
    const result = this.result ?? (this.editor.tree.length ?
      evaluate(serialize(this.editor.tree), this.prefs.angle, this.memory) : this.memory.Ans ?? integer(0));
    remember(this.memory, result, target);
    if (!this.result && this.editor.tree.length) {
      this.history.unshift({ tree: structuredClone(this.editor.tree), result: format(result, this.prefs) });
      this.history.length = Math.min(30, this.history.length);
    }
    this.result = result;
    this.decimal = false;
    if (target) this.status = "Stored in " + (target.startsWith("M") ? "M" : target);
    void this.save();
  }
  recall(tree: Row) {
    this.editor.reset(tree);
    this.result = undefined;
    this.override = this.status = this.menu = "";
    this.render();
  }
  press([face, shifted, alpha]: Key) {
    this.status = "";
    const editor = this.editor;
    const layer = editor.layer;
    editor.layer = null;
    if (face === "SETUP" || face === "History") {
      this.setup = face === "SETUP" && !this.setup ? new Setup() : undefined;
      this.menu = face === "History" && this.menu !== "History" ? "History" : "";
      this.render();
      return;
    }
    if (this.setup) {
      const page = this.setup.page;
      const action = this.setup.press(face, this.prefs);
      if (action !== "open") this.setup = undefined;
      if (action === "save") {
        if (page !== "Angle") {
          this.override = "";
          this.decimal = false;
        }
        void this.save();
      } else this.render();
      return;
    }
    if (face === "SHIFT" || face === "ALPHA") {
      editor.layer = face === layer ? null : face;
      this.render();
      return;
    }
    const key = (layer === "SHIFT" ? shifted : layer === "ALPHA" ? alpha : undefined) ?? face;
    try {
      if (layer === "STO" || layer === "RCL") {
        const register = registers.find(r => r === (alpha ?? face));
        if (!register) this.status = "Select a variable.";
        else if (layer === "STO") this.calculate(register);
        else this.enter(register);
      } else if (key === "STO" || key === "RCL") {
        editor.layer = key;
        this.status = "Choose A–F, x, y or M.";
        this.menu = "";
      } else if (key === "OPTN" || key === "hyp") {
        this.menu = this.menu === key ? "" : key;
      } else {
        this.menu = "";
        this.override = "";
        switch (key) {
          case "AC": case "ON": this.recall([]); break;
          case "=": case "CALC": case "≈": this.calculate(); this.decimal = key === "≈"; break;
          case "M+": case "M−": this.calculate(key === "M+" ? "M+" : "M-"); break;
          case "S⇔D": this.decimal = !this.decimal; break;
          case "a b/c":
            if (!this.result) this.enter(key);
            else { this.prefs.mixed = !this.prefs.mixed; this.decimal = false; void this.save(); }
            break;
          case "° ′ ″":
            if (this.result) this.override = dms(this.result.value);
            else this.enter("°");
            break;
          case "ENG": case "←ENG":
            if (!this.result) this.calculate();
            if (this.result?.value) {
              const n = this.result.value;
              const exponent = Math.floor(Math.log10(Math.abs(n)) / 3) * 3 + (key === "←ENG" ? 3 : 0);
              this.override = Number((n / 10 ** exponent).toPrecision(10)) + "×10^" + exponent;
            }
            break;
          case "▲": case "▼":
            editor.replay(this.history, key === "▲" ? 1 : -1);
            this.result = undefined;
            break;
          case "◀": case "▶": editor.move(key === "◀" ? -1 : 1); this.result = undefined; break;
          case "DEL": editor.del(); this.result = undefined; break;
          default: this.enter(key);
        }
      }
    } catch (error) {
      this.status = error instanceof Error ? error.message : "Math ERROR";
    }
    this.render();
  }
  private enter(key: string) {
    const editor = this.editor;
    if (this.result) {
      editor.reset();
      if (["+", "−", "×", "÷", "×10ˣ", "x^□", "x²", "x³", "x⁻¹", "%", "!", "nCr", "nPr"].includes(key)) editor.input("Ans");
      this.result = undefined;
    }
    this.override = "";
    const template = templates.get(key);
    if (template) editor.template(template);
    else if (["10ˣ", "eˣ", "×10ˣ"].includes(key)) {
      editor.input(key.slice(0, -1));
      editor.template("power");
    } else if (unary.includes(key)) editor.input(key + "(");
    else editor.input(symbols[key] ?? key);
  }
}
