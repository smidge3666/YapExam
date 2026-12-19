import type Complex from "complex.js";
import { Matrix } from "ml-matrix";
import { baseText, baseValue, bases, complex, complexText, linear, numberText, type Base } from "./engine/algebra.js";
import { Editor, calculationText, serialize, type Row } from "./engine/editor.js";
import { enter } from "./engine/entry.js";
import { equation, inequality, signs, simultaneous } from "./engine/equations.js";
import { evaluate, remember, type Memory } from "./engine/evaluator.js";
import { fail, real } from "./engine/rational.js";
import { letters, sheetValues } from "./engine/sheet.js";
import { distribution, distributions, parameters, regression, statistics, statisticsTypes } from "./engine/statistics.js";
import { hyperbolic } from "./ui/keypad.js";
import type { Preferences } from "./ui/setup.js";

export const modes = ["Calculate", "Complex", "Base-N", "Matrix", "Vector", "Statistics", "Distribution",
  "Spreadsheet", "Table", "Equation/Func", "Inequality", "Ratio"] as const;
export const shortcuts = "123456789ABC";
export type Mode = typeof modes[number];
type Fields = {
  kind: "fields"; title: string; labels: string[]; values: number[]; index: number;
  finish: (values: number[]) => void; confirm: boolean;
};
type Choices = {
  kind: "choices"; title: string; items: string[]; offset: number; index: number; size: number;
  choose: (index: number) => void; prompt?: string;
};
export type Grid = {
  kind: "grid"; title: string; headers: string[]; cells: string[][]; row: number; col: number;
  raw?: string[][]; readOnly?: boolean; down?: boolean; finish?: () => void;
};
type Page = (Fields | Choices | Grid | { kind: "results"; title: string; lines: string[]; index: number } |
  { kind: "function"; name: string; finish: (row: Row) => void }) & { back: () => void };

const blank = (rows: number, cols: number, value = ""): string[][] =>
  Array.from({ length: rows }, () => Array<string>(cols).fill(value));
const arrows: Record<string, number> = { "▲": -1, "▼": 1, "◀": -1, "▶": 1 };
const confirm = (key: string) => key === "=" || key === "≈";
const polynomialLabel = (degree: number) => ["ax²+bx+c", "ax³+bx²+cx+d", "ax⁴+bx³+cx²+dx+e"][degree-2]!;

/** A mode owns its transient work, including unfinished edits, while MENU or SETUP is open. */
export class ModeSession {
  readonly editor = new Editor();
  page?: Page;
  output = "";
  base: Base = "DEC";
  private baseAns = 0;
  private scalarAns?: number;
  private complexAns?: Complex;
  private polar = false;
  private variables = new Map<string, Matrix>();
  private statsType = 0;
  private data?: Grid & { back: () => void };
  private functions: Row[] = [[], []];

  constructor(readonly mode: Mode, private prefs: Preferences, private memory: Memory) {
    this.start();
  }
  get text() {
    const p = this.page;
    if (p?.kind === "results") return p.lines.join("\n");
    if (p?.kind === "grid" && !this.editor.tree.length) return p.cells[p.row]![p.col]!;
    return this.output || serialize(this.editor.tree);
  }
  private start = () => {
    this.editor.reset();
    this.page = undefined;
    this.output = "";
    switch (this.mode) {
      case "Matrix": case "Vector": this.define(false); break;
      case "Statistics": this.choices("Select Type", statisticsTypes, i => this.stats(i)); break;
      case "Distribution": this.choices("Distribution", distributions, i => this.distribution(i)); break;
      case "Spreadsheet": this.spreadsheet(); break;
      case "Table": this.table(0); break;
      case "Equation/Func": this.choices("Equation/Func", ["Simul Equation", "Polynomial"], i => this.degree(!i)); break;
      case "Inequality": this.degree(false); break;
      case "Ratio":
        this.choices("Select Type", ["A:B=X:D", "A:B=C:X"], i => {
          this.fields(i ? "A:B=C:X" : "A:B=X:D", ["A","B",i ? "C" : "D"], v => {
            const x = i ? v[1]! * v[2]! / v[0]! : v[0]! * v[2]! / v[1]!;
            this.results(["X=" + numberText(x)]);
          }, [1,1,1]);
        });
    }
  };
  private work = () => {
    this.page = undefined;
    this.editor.reset();
    this.output = "";
  };
  choices(title: string, items: string[], choose: Choices["choose"], offset = 1, size = 4, prompt?: string) {
    const previous = this.page;
    this.page = { kind: "choices", title, items, choose, index: 0, offset, size, prompt,
      back: () => {
        if (previous || ["Calculate","Complex","Base-N","Matrix","Vector","Statistics"].includes(this.mode)) this.page = previous;
      } };
  }
  fields(title: string, labels: string[], finish: Fields["finish"], values = labels.map(() => 0),
    back = this.start, confirm = true) {
    this.editor.reset();
    this.page = { kind: "fields", title, labels, values, finish, confirm, index: 0, back };
  }
  private results(lines: string[]) {
    const previous = this.page;
    this.editor.reset();
    const title = previous && "title" in previous ? previous.title : this.mode;
    this.page = { kind: "results", title, lines, index: 0, back: () => { this.page = previous; } };
  }
  private grid(title: string, headers: string[], cells: string[][], back: () => void, down = false) {
    this.editor.reset();
    const p: Grid & { back: () => void } = { kind: "grid", title, headers, cells, row: 0, col: 0, back, down };
    this.page = p;
    return p;
  }
  private value(source: string) {
    return evaluate(source, this.prefs.angle, this.memory).value;
  }
  private degree(system: boolean) {
    this.choices(system ? "Simul Equation" : this.mode === "Inequality" ? "Inequality" : "Polynomial", ["2","3","4"], i => {
      const n = i + 2;
      const edit = (sign: string) => {
        const headers = system ? [..."xyzt".slice(0,n), "="] : [..."abcde".slice(0,n+1)];
        const title = system ? "Simul Equation" : polynomialLabel(n) + sign + "0";
        const grid = this.grid(title, headers, blank(system ? n : 1, n+1, "0"), this.start);
        grid.finish = () => {
          const values = grid.cells.map(row => row.map(Number));
          this.results(system ? simultaneous(values) : sign === "=" ? equation(values[0]!) : inequality(values[0]!, sign));
        };
      };
      if (this.mode === "Inequality") this.choices("Inequality", signs.map(s => polynomialLabel(n)+s+"0"), j => edit(signs[j]!));
      else edit("=");
    }, 2, 4, system ? "Number of Unknowns?" : "Degree?");
  }

  private get vector() { return this.mode === "Vector"; }
  private get prefix() { return this.vector ? "Vct" : "Mat"; }
  private define(edit: boolean) {
    const names = [..."ABCD"].map(letter => this.prefix + letter);
    this.choices((edit ? "Edit " : "Define ") + this.mode, names, i => {
      const name = names[i]!;
      const open = (cells: string[][]) => {
        const p = this.grid(name, cells[0]!.map((_,j) => String(j+1)), cells, this.work);
        this.variables.set(name, new Matrix(p.cells.map(row => row.map(Number))));
      };
      if (edit) {
        const data = this.variables.get(name);
        if (!data) fail("Dimension");
        open(data.to2DArray().map(row => row.map(String)));
      } else if (this.vector) this.choices(name, ["2","3"], j => open(blank(1,j+2,"0")), 2, 4, "Dimensions?");
      else this.choices(name, ["1","2","3","4"], row =>
        this.choices(name, ["1","2","3","4"], col => open(blank(row+1,col+1,"0")), 1, 4, "Number of Columns?"),
        1, 4, "Number of Rows?");
    });
  }
  private matrixOptions() {
    const names = [..."ABCD", "Ans"].map(letter => this.prefix + letter);
    const commands = this.vector ? ["•", "angle", "unit", "Abs"] : ["det", "trn", "identity"];
    const labels = this.vector ? ["Dot Product", "Angle", "Unit Vector", "Abs"] : ["Determinant", "Transposition", "Identity"];
    const previous = this.page;
    const editing = previous?.kind === "grid" && !previous.readOnly;
    const items = editing ? [this.mode + " Calc"] : [...names, ...labels];
    this.choices("OPTN", ["Define " + this.mode, "Edit " + this.mode, ...items], i => {
      this.page = previous;
      if (i < 2) this.define(i === 1);
      else if (editing) this.work();
      else {
        const key = [...names, ...commands][i-2]!;
        if (previous) this.work();
        if (key === "•" && previous?.kind === "grid" && previous.readOnly && previous.title === "VctAns") this.insert(previous.title);
        this.insert(key);
      }
    }, 1, editing ? 4 : 6);
  }

  private stats(type: number) {
    this.statsType = type;
    this.data = this.grid("Statistics", type ? ["x","y"] : ["x"], blank(type ? 80 : 160, type ? 2 : 1), this.work, true);
  }
  private statsOptions() {
    const data = this.data;
    if (!data) { this.start(); return; }
    const editing = this.page === data;
    const items = [this.statsType ? "2-Variable Calc" : "1-Variable Calc"];
    if (this.statsType) items.push("Regression Calc");
    if (editing) items.unshift("Editor");
    else items.push("Data");
    this.choices("OPTN", ["Select Type", ...items], i => {
      if (!i) { this.start(); return; }
      this.page = data;
      const item = items[i-1]!;
      if (item === "Data") return;
      if (item === "Editor") {
        this.choices("Editor", ["Insert Row", "Delete All"], j => {
          if (j) this.stats(this.statsType);
          else {
            if (data.cells.at(-1)!.some(Boolean)) fail();
            data.cells.splice(data.row, 0, data.headers.map(() => ""));
            data.cells.pop();
            this.page = data;
          }
        });
        return;
      }
      const rows = data.cells.filter(row => row.some(Boolean));
      if (rows.some(row => row.includes(""))) fail("Argument");
      const cols = data.headers.map((_, j) => rows.map(row => Number(row[j])));
      this.results(item === "Regression Calc" ? regression(this.statsType, cols[0]!, cols[1]!) : statistics(cols));
    });
  }

  private distribution(type: number) {
    const name = distributions[type]!;
    const prompt = (list?: Grid & { back: () => void }) => {
      const labels = parameters[type]!.slice(list ? 1 : 0);
      this.fields(name, labels, values => {
        if (list) {
          const rows = list.cells.filter(row => row[0]);
          if (!rows.length) fail("Argument");
          const result = rows.map(([x]) => [x!, numberText(distribution(type, [Number(x), ...values]))]);
          this.grid(name, ["x","P"], result, () => { this.page = list; }).readOnly = true;
        } else {
          const answer = real(distribution(type, values));
          remember(this.memory, answer);
          this.results([(type === 2 ? "x=" : "p=") + numberText(answer.value)]);
        }
      }, labels.map(label => label === "σ" ? 1 : 0), this.start, false);
    };
    if (type < 3) prompt();
    else this.choices("Select Type", ["List","Variable"], i => {
      if (i) prompt();
      else {
        const p = this.grid(name, ["x"], blank(45,1), this.start, true);
        p.finish = () => prompt(p);
      }
    });
  }

  private spreadsheet() {
    const p = this.grid("Spreadsheet", letters, blank(45,5), () => this.editor.reset(), true);
    p.raw = blank(45,5);
  }

  private table(i: number) {
    this.editor.reset(this.functions[i]);
    this.page = { kind: "function", name: i ? "g(x)=" : "f(x)=", back: () => this.table(0),
      finish: row => {
        if (!row.length && !i) fail("Syntax");
        this.functions[i] = structuredClone(row);
        if (i === 0) { this.table(1); return; }
        const formulas = this.functions.filter(r => r.length).map(calculationText);
        this.fields("Table Range", ["Start","End","Step"], ([start = 1, end = 5, step = 1]) => {
          const count = Math.floor((end-start)/step + 1e-10) + 1;
          if (!step || count < 1 || count > (formulas.length === 2 ? 30 : 45)) fail("Argument");
          const rows = Array.from({ length: count }, (_, j) => {
            const x = start + j*step;
            return [numberText(x), ...formulas.map(f => {
              try { return numberText(evaluate(f, this.prefs.angle, { ...this.memory, x: real(x) }).value); }
              catch (error) {
                if (error instanceof Error && error.message === "Math ERROR") return "ERROR";
                throw error;
              }
            })];
          });
          this.grid("Table", ["x","f(x)","g(x)"].slice(0,formulas.length+1), rows, this.start).readOnly = true;
        }, [1,5,1]);
      } };
  }

  private options() {
    const previous = this.page;
    const commands = (labels: string[], keys: string[]) => this.choices("OPTN", labels, i => {
      this.page = previous;
      this.insert(keys[i]!);
    });
    switch (this.mode) {
      case "Matrix": case "Vector": this.matrixOptions(); break;
      case "Statistics": this.statsOptions(); break;
      case "Base-N": commands(["and","or","xor","xnor","Not","Neg"], ["and","or","xor","xnor","not","(−)"]); break;
      case "Complex":
        this.choices("OPTN", ["Argument", "Conjugate", "Real Part", "Imaginary Part", "▸r∠θ", "▸a+bi", "Hyperbolic Func"], i => {
          this.page = previous;
          if (i < 4) this.insert(["arg","conj","real","imag"][i]!);
          else if (i === 6) this.choices("Hyperbolic Func", hyperbolic, j => {
            this.page = previous;
            this.insert(hyperbolic[j]!);
          });
          else {
            this.polar = i === 4;
            if (this.output && this.complexAns) this.output = complexText(this.complexAns, this.polar ? this.prefs.angle : undefined);
          }
        });
        break;
      case "Spreadsheet": commands(["Min", "Max", "Mean", "Sum", "=", ":"], ["Min", "Max", "Mean", "Sum", "=", ":"]); break;
      case "Equation/Func": this.start(); break;
      default: this.choices("OPTN", [this.mode === "Inequality" ? "Polynomial" : "Select Type"], this.start);
    }
  }
  private calculate(source: string) {
    const memory = this.scalarAns === undefined ? this.memory : { ...this.memory, Ans: real(this.scalarAns) };
    if (this.mode === "Complex") {
      const ans = complex(source, this.prefs.angle, this.memory, this.complexAns);
      this.output = complexText(ans, this.polar ? this.prefs.angle : undefined);
      this.complexAns = ans;
    } else if (this.mode === "Base-N") {
      this.baseAns = baseValue(source, this.base, this.baseAns);
      this.output = baseText(this.baseAns, this.base);
    } else if (this.mode === "Matrix" || this.vector) {
      const value = linear(source, this.variables, this.vector, this.prefs.angle, memory);
      if (typeof value === "number") {
        this.scalarAns = value;
        this.output = numberText(value);
      } else {
        const name = this.prefix + "Ans";
        this.variables.set(name, value);
        this.grid(name, Array.from({ length: value.columns }, (_,i) => String(i+1)),
          value.to2DArray().map(row => row.map(numberText)), this.work).readOnly = true;
      }
    } else {
      this.scalarAns = evaluate(source, this.prefs.angle, memory).value;
      this.output = numberText(this.scalarAns);
    }
  }
  private insert(key: string) {
    if (this.output) {
      this.editor.reset();
      if (["+", "−", "×", "÷", "x²", "x³", "x^□", "x⁻¹", "∠", "%", "!", "and", "or", "xor", "xnor"].includes(key)) this.editor.input("Ans");
      this.output = "";
    }
    enter(this.editor, key);
  }
  private gridKey(p: Grid & { back: () => void }, key: string, source: string) {
    if (arrows[key] && !source) {
      if (key === "▲" || key === "▼") p.row = Math.max(0, Math.min(p.cells.length-1, p.row + arrows[key]!));
      else p.col = Math.max(0, Math.min(p.headers.length-1, p.col + arrows[key]!));
    } else if (p.readOnly) {
      if (confirm(key)) p.back();
      else if (p.title === this.prefix + "Ans" && ["+", "−", "×", "÷", "x²", "x³", "x⁻¹", "x^□"].includes(key)) {
        this.work();
        this.insert(p.title);
        this.insert(key);
      }
    } else if (key === "DEL" && !source) {
      if (p.raw) {
        p.raw[p.row]![p.col] = "";
        p.cells = sheetValues(p.raw, this.prefs.angle, this.memory);
      } else if (p.down) {
        p.cells.splice(p.row, 1);
        p.cells.push(p.headers.map(() => ""));
      } else {
        p.cells[p.row]![p.col] = "0";
        if (this.variables.has(p.title)) this.variables.set(p.title, new Matrix(p.cells.map(row => row.map(Number))));
      }
    } else if (confirm(key)) {
      const last = p.row === p.cells.length - 1 && p.col === p.headers.length - 1;
      if (!source && p.finish && (p.down || last)) { p.finish(); return true; }
      if (source) {
        if (p.raw) {
          p.raw[p.row]![p.col] = source;
          p.cells = sheetValues(p.raw, this.prefs.angle, this.memory);
        } else {
          p.cells[p.row]![p.col] = String(this.value(source));
          if (this.variables.has(p.title)) this.variables.set(p.title, new Matrix(p.cells.map(row => row.map(Number))));
        }
        this.editor.reset();
      }
      if (p.down || p.col === p.headers.length-1) {
        if (p.row < p.cells.length-1) { p.row++; if (!p.down) p.col = 0; }
      } else p.col++;
    } else return false;
    return true;
  }

  press(key: string) {
    if (key === "S⇔D") return;
    const p = this.page, source = calculationText(this.editor.tree);
    if (key === "AC" || key === "ON") {
      if (!source && p?.kind === "fields" && this.mode === "Ratio") {
        p.values.fill(1);
        p.index = 0;
      } else if (!source && p?.kind === "grid" && (this.mode === "Equation/Func" || this.mode === "Inequality")) {
        p.cells.forEach(row => row.fill("0"));
        p.row = p.col = 0;
      } else if (p && !source || p?.kind === "choices" || p?.kind === "results") p.back();
      else { this.editor.reset(); this.output = ""; }
      return;
    }
    if (p?.kind === "choices") {
      const first = Math.floor(p.index / p.size) * p.size;
      if (key === "DEL" || key === "OPTN") p.back();
      else if (key === "▲" || key === "▼") {
        const count = Math.ceil(p.items.length/p.size);
        if (count > 1) p.index = ((first/p.size + arrows[key]! + count) % count) * p.size;
        else p.index = (p.index + arrows[key]! + p.items.length) % p.items.length;
      } else if (key === "◀" || key === "▶") p.index = (p.index + arrows[key]! + p.items.length) % p.items.length;
      else {
        const index = confirm(key) ? p.index : /^\d$/.test(key) ? first + Number(key) - p.offset : -1;
        if (index >= first && index < first + p.size && index < p.items.length) p.choose(index);
      }
      return;
    }
    if (key === "OPTN") {
      if (this.mode !== "Calculate") this.options();
      return;
    }
    if (p?.kind === "results") {
      if (confirm(key) && p.index === p.lines.length-1 || key === "DEL") p.back();
      else p.index = Math.max(0, Math.min(p.lines.length-1, p.index + (arrows[key] ?? Number(confirm(key)))));
      return;
    }
    if (p?.kind === "grid" && this.gridKey(p, key, source)) return;
    if (p?.kind === "fields") {
      if (arrows[key] && !source) {
        p.index = Math.max(0, Math.min(p.labels.length-1, p.index + arrows[key]!));
        return;
      }
      if (confirm(key)) {
        if (source) p.values[p.index] = this.value(source);
        this.editor.reset();
        if (p.index < p.labels.length-1) p.index++;
        else if (!source || !p.confirm) p.finish(p.values);
        return;
      }
    }
    if (key === "equalsSign" && this.mode === "Spreadsheet") { this.insert("="); return; }
    if (["equalsSign","M+","M−","STO","RCL","ENG","←ENG","SOLVE","CALC","FACT","Pol","Rec"].includes(key)) fail("Argument");
    if (confirm(key)) {
      if (p?.kind === "function") p.finish(this.editor.tree);
      else if (source) this.calculate(source);
    } else if (key === "DEL") { this.output = ""; this.editor.del(); }
    else if (key === "◀" || key === "▶") { this.output = ""; this.editor.move(key === "◀" ? -1 : 1); }
    else if (key === "▲" || key === "▼") this.editor.moveBound(key === "▲");
    else if (this.mode === "Base-N" && Object.hasOwn(bases,key)) {
      if (source && !this.output) this.calculate(source);
      this.base = key as Base;
      if (this.output) {
        this.output = baseText(this.baseAns, this.base);
        this.editor.reset();
      }
    } else {
      if (this.mode === "Base-N" && !/^(?:[0-9A-F()+−×÷]|\(−\)|Ans)$/.test(key)) fail("Syntax");
      this.insert(key);
    }
  }
}
