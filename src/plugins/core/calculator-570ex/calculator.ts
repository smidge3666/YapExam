import { modes, ModeSession, shortcuts } from "./modes.js";
import { numberText, unit } from "./engine/algebra.js";
import { solveForX } from "./engine/calculus.js";
import { parse } from "./engine/ast.js";
import { enter } from "./engine/entry.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { Editor, calculationText, serialize, validHistory, type History, type Row } from "./engine/editor.js";
import { evaluate, evaluateExpr, registers, remember, type Memory, type Register } from "./engine/evaluator.js";
import { defaultFormat, fail, real, dms, format, integer, rational, type Value } from "./engine/rational.js";
import { options, hyperbolic, type Key } from "./ui/keypad.js";
import { angles, formats, Setup, type Preferences } from "./ui/setup.js";

type Saved = { prefs: Preferences; history: History[]; memory: string };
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
  private readonly calculateEditor = new Editor();
  session?: ModeSession;
  menuIndex?: number;
  menuStart = 0;
  get mode() { return this.session?.mode ?? "Calculate"; }
  get editor() { return this.session?.editor ?? this.calculateEditor; }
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
    if (this.session) return this.session.output;
    return this.override || (this.result ? format(this.result, this.prefs, this.decimal) : "");
  }
  get text() { return this.session?.text ?? (this.output || serialize(this.editor.tree)); }
  select(index: number, column?: number) {
    const p = this.session?.page;
    if (p?.kind === "results") p.index = index;
    else if (this.editor.tree.length) return;
    else if (p?.kind === "grid" && column !== undefined) { p.row = index; p.col = column; }
    else if (p?.kind === "fields") p.index = index;
    this.status = "";
    this.render();
  }
  private calculate(target?: Register | "M+" | "M-") {
    if (!target) this.result = undefined;
    const result = this.result ?? (this.editor.tree.length ?
      evaluate(calculationText(this.editor.tree), this.prefs.angle, this.memory) : this.memory.Ans ?? integer(0));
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
    this.session = undefined;
    this.menuIndex = undefined;
    this.editor.reset(tree);
    this.result = undefined;
    this.override = this.status = this.menu = "";
    this.render();
  }
  private mainMenu(key: string) {
    const index = this.menuIndex!;
    if (["AC","ON","DEL"].includes(key)) this.menuIndex = undefined;
    else if (["◀","▶","▲","▼"].includes(key)) {
      const step = key === "◀" ? -1 : key === "▶" ? 1 : key === "▲" ? -4 : 4;
      this.menuIndex = (index + step + modes.length) % modes.length;
      if (this.menuIndex < 4) this.menuStart = 0;
      if (this.menuIndex >= 8) this.menuStart = 4;
    } else {
      const selected = key === "=" ? index : key.length === 1 ? shortcuts.indexOf(key) : -1;
      const mode = modes[selected];
      if (!mode) return;
      this.menuIndex = undefined;
      this.session = mode === "Calculate" ? undefined : new ModeSession(mode, this.prefs, this.memory);
    }
  }
  focusField(row: Row) {
    this.editor.select(row);
    this.status = "";
    this.render();
  }
  private coordinates(polar: boolean) {
    const close = () => { this.session = undefined; };
    this.session = new ModeSession("Calculate", this.prefs, this.memory);
    this.session.fields(polar ? "Pol(x,y)" : "Rec(r,θ)", polar ? ["x","y"] : ["r","θ"], values => {
      const a = values[0]!, b = values[1]!, scale = unit(this.prefs.angle);
      if (polar && !a && !b) fail();
      const x = real(polar ? Math.hypot(a,b) : a * Math.cos(b*scale));
      const y = real(polar ? Math.atan2(b,a)/scale : a * Math.sin(b*scale));
      this.memory.x = x;
      this.memory.y = y;
      this.result = x;
      this.override = (polar ? "r=" : "x=") + numberText(x.value) + (polar ? "  θ=" : "  y=") + numberText(y.value);
      close();
      this.editor.reset();
      void this.save();
    }, [0,0], close, false);
  }
  private options() {
    const session = new ModeSession("Calculate", this.prefs, this.memory);
    this.session = session;
    const apply = (key: string) => {
      this.session = undefined;
      this.press([key]);
    };
    session.choices("OPTN", ["Hyperbolic Func", ...options], i => {
      if (i) apply(options[i-1]!);
      else session.choices("Hyperbolic Func", hyperbolic, j => apply(hyperbolic[j]!));
    });
  }
  private prompt(solve: boolean) {
    const source = calculationText(this.editor.tree);
    const tokens = this.editor.tree.flatMap(function visit(node): string[] {
      return typeof node === "string" ? [node] : node.fields.flatMap(row => row.flatMap(visit));
    });
    const variables = registers.slice(0,9).filter(r => tokens.includes(r));
    if (!solve && !variables.length) { this.calculate(); return; }
    const sides = source.split("=");
    if (sides.length > (solve ? 2 : 1) || solve && !variables.includes("x")) fail("Argument");
    const tree = parse(sides.length === 1 ? source : "(" + sides[0] + ")-(" + sides[1] + ")");
    const names = solve ? ["x" as const] : variables;
    const close = () => { this.session = undefined; };
    this.session = new ModeSession("Calculate", this.prefs, this.memory);
    this.session.fields(solve ? "Solve for x" : "CALC", names, values => {
      if (solve) {
        const x = solveForX(v => evaluateExpr(tree, this.prefs.angle, { ...this.memory, x: real(v) }).value, values[0]!);
        this.result = this.memory.x = real(x);
        this.status = "x =";
        close();
        void this.save();
      } else {
        names.forEach((name,i) => { this.memory[name] = real(values[i]!); });
        close();
        this.calculate();
      }
    }, names.map(r => this.memory[r]?.value ?? 0), close, false);
  }
  press([face, shifted, alpha, base]: Key) {
    this.status = "";
    const editor = this.editor;
    const layer = editor.layer;
    editor.layer = null;
    if (face === "MENU") {
      if (layer === "SHIFT") face = "SETUP";
      else {
        this.setup = undefined;
        this.menu = "";
        this.menuIndex = this.menuIndex === undefined ? modes.indexOf(this.mode) : undefined;
        this.menuStart = (this.menuIndex ?? 0) >= 8 ? 4 : 0;
        this.render();
        return;
      }
    }
    if (face === "SETUP" || face === "History") {
      this.menuIndex = undefined;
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
      if (this.menuIndex !== undefined) {
        this.mainMenu(alpha && /^[ABC]$/.test(alpha) ? alpha : key);
      } else if (this.session) {
        let action = key;
        if (layer === "ALPHA" && face === "CALC") action = "equalsSign";
        if (this.mode === "Base-N" && layer !== "SHIFT") {
          action = base ?? (this.session.base === "HEX" && alpha && /^[A-F]$/.test(alpha) ? alpha : key);
        }
        if (this.mode === "Complex" && face === "ENG") action = layer === "SHIFT" ? "∠" : "i";
        const previousAns = this.memory.Ans;
        this.session.press(action);
        if (this.mode === "Distribution" && this.memory.Ans !== previousAns) void this.save();
        if (this.session?.mode === "Calculate" && !this.session.page) this.session = undefined;
      } else if (layer === "ALPHA" && face === "CALC") this.enter("=");
      else if (layer === "STO" || layer === "RCL") {
        const register = registers.find(r => r === (alpha ?? face));
        if (!register) this.status = "Select a variable.";
        else if (layer === "STO") this.calculate(register);
        else this.enter(register);
      } else if (key === "STO" || key === "RCL") {
        editor.layer = key;
        this.status = "Choose A–F, x, y or M.";
        this.menu = "";
      } else if (key === "OPTN") {
        this.options();
      } else {
        this.menu = "";
        // Pol/Rec display two coordinates with no alternate fraction format.
        if (key === "S⇔D" && this.override.includes("=")) { this.render(); return; }
        this.override = "";
        switch (key) {
          case "AC": case "ON": this.recall([]); break;
          case "SOLVE": case "CALC": this.prompt(key === "SOLVE"); break;
          case "Pol": case "Rec": this.coordinates(key === "Pol"); break;
          case "FACT": {
            if (!this.result) this.calculate();
            let n = this.result!.value;
            if (!Number.isInteger(n) || n < 2 || n >= 1e10) fail();
            const factors = [];
            for (let k = 2; k*k <= n; k++) while (n % k === 0) { factors.push(k); n /= k; }
            if (n > 1) factors.push(n);
            this.override = factors.join("×");
            break;
          }
          case "=": case "≈": this.calculate(); this.decimal = key === "≈"; break;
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
            if (!this.result && editor.moveBound(key === "▲")) break;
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
    enter(editor, key);
  }
}
