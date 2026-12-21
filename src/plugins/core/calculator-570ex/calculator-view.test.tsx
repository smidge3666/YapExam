// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import calculator from "./index.js";
import { manifest } from "./manifest.js";
import { calculatorKey, keepActionFocus, mountCalculator } from "./ui/calculator-view.js";
import { Calculator } from "./calculator.js";
import { functions, numbers, type Key } from "./ui/keypad.js";

function fixture() {
  let saved: unknown;
  const ctx = {
    paper: { toggleTab: vi.fn() },
    storage: { load: async () => saved, save: vi.fn(async data => { saved = structuredClone(data); }) },
    ui: { registerPaperTab: vi.fn(), registerSettingsPane: vi.fn() },
    commands: { registerCommand: vi.fn() },
  };
  const api = ctx as unknown as PluginContext;
  const calc = new Calculator(api);
  const press = (...keys: string[]) => {
    for (const key of keys) calc.press([...functions, ...numbers].find(([face]) => key === face) ?? [key] as Key);
  };
  return { api, calc, ctx, press };
}
describe("570EX keypad", () => {
  it("uses the neutral calculator badge", () => {
    const { calc, api } = fixture();
    const host = document.createElement("div");
    const dispose = mountCalculator(calc)(host, api);
    try {
      expect(Array.from(host.querySelectorAll(".ex-badge > *"), node => node.textContent))
        .toEqual(["YAPEXAM", "570EX", "SCIENTIFIC"]);
      expect(host.textContent).not.toMatch(/casio|classwiz|fx-570ex/i);
    } finally { dispose?.(); }
  });
  it("stacks both quadratic roots over a single denominator and groups the copied numerators", () => {
    const { api, calc, press } = fixture();
    const host = document.createElement("div");
    const dispose = mountCalculator(calc)(host, api);
    try {
      press("MENU", "A", "2", "2", "1", "=", "9", "=", "9", "=", "=");
      expect(calc.text).toBe("x₁=(-9+3√5)/2\nx₂=(-9−3√5)/2\nx=-9/2\ny=-45/4");
      for (const prefix of ["-9+3", "-9−3"]) {
        const fractions = host.querySelectorAll(".ex-solution .ex-fraction");
        expect(fractions).toHaveLength(1);
        const [top, bottom] = fractions[0]!.children;
        expect(top!.firstChild?.textContent).toBe(prefix);
        expect(top!.querySelector(".ex-radicand")?.textContent).toBe("5");
        expect(bottom!.textContent).toBe("2");
        press("▼");
      }
      expect(host.querySelector(".ex-solution .ex-fraction > :first-child")?.textContent).toBe("-9");
    } finally { dispose?.(); }
  });
  it("retains keyboard focus only for mounted Copy and History actions", () => {
    const button = (parent: string) => ({ closest: (selector: string) => selector === parent }) as unknown as Element;
    expect(keepActionFocus(0, button(".ex-actions"), true)).toBe(true);
    expect(keepActionFocus(1, button(".ex-actions"), true)).toBe(false);
    expect(keepActionFocus(0, button(".ex-actions"), false)).toBe(false);
    for (const parent of [".ex-key", ".ex-screen", ".ex-menu"]) {
      expect(keepActionFocus(0, button(parent), true)).toBe(false);
    }
  });
  it.each([
    ["ENG", ["2", "3", "2"], "2.33"],
    ["° ′ ″", ["2", "4", "2"], "2.33e+0"],
    ["ENG", ["3", "2"], "2 1/3"],
    ["° ′ ″", ["3", "2"], "2 1/3"],
  ] as const)("updates %s immediately after saving %j", (override, choices, expected) => {
    const { calc, press } = fixture();
    press("7", "÷", "3", "=", "S⇔D", override);
    const previous = calc.output;
    expect(previous).toContain(override === "ENG" ? "×10" : "°");
    press("SETUP", "1", "2");
    expect(calc.output).toBe(previous);
    expect(calc.decimal).toBe(true);
    press("SETUP", ...choices);
    expect(calc.decimal).toBe(false);
    expect(calc.output).toBe(expected);
  });
  it("registers only public surfaces and the paper command", async () => {
    const { api, ctx } = fixture();
    expect(manifest.capabilities).toEqual(["ui", "storage", "commands"]);
    await calculator.onload(api);
    expect(ctx.ui.registerPaperTab).toHaveBeenCalledWith(expect.objectContaining({ id: "calculator", label: "Calculator" }));
    expect(ctx.ui.registerSettingsPane).toHaveBeenCalledOnce();
    const def = ctx.commands.registerCommand.mock.calls[0]![0];
    expect(def).toMatchObject({ defaultShortcut: "Alt+C", when: "paper" });
    def.run();
    expect(ctx.paper.toggleTab).toHaveBeenCalledWith("calculator");
  });
  it("persists replay, exact memories and settings across mounts", async () => {
    const { calc, api, press } = fixture();
    press("1", "□/□", "3", "STO", "(−)", "AC", "ALPHA", "(−)", "×", "6", "=");
    expect(calc.output).toBe("2");
    expect(calc.editor.layer).toBeNull();
    calc.prefs.angle = "Grad";
    await calc.save();
    const next = new Calculator(api);
    await next.restore();
    expect(next.memory.A?.exact?.d).toBe(3n);
    expect(next.prefs.angle).toBe("Grad");
    expect(next.history).toHaveLength(2);
    next.press(["▲"]); next.press(["▲"]); next.press(["="]);
    expect(next.output).toBe("1/3");
  });
  it("recovers from an unreadable file and incompatible fields without blocking registration", async () => {
    const { api, ctx } = fixture();
    api.storage.load = async () => JSON.parse("{");
    await calculator.onload(api);
    expect(ctx.ui.registerPaperTab).toHaveBeenCalledOnce();
    const fresh = fixture();
    for (const data of [null, {}, { prefs: null, history: {}, memory: "{" }]) {
      await fresh.api.storage.save(data);
      await fresh.calc.restore();
      expect(fresh.calc.prefs).toEqual({ angle: "Deg", display: "Norm1", digits: 3, mixed: false });
      expect(fresh.calc.history).toEqual([]);
      expect(fresh.calc.memory).toEqual({});
    }
  });
  it("keeps valid preferences, rows and registers when neighboring entries are malformed", async () => {
    const { calc, api, press } = fixture();
    const valid = { tree: ["4"], result: "4" };
    await api.storage.save({
      prefs: { angle: "Rad", display: 2, mixed: true, digits: 500 },
      history: [null, valid, { tree: [{ kind: "fraction", fields: [[]] }], result: "1" },
        { tree: [{ kind: "power", fields: [[null]] }], result: "1" }],
      memory: JSON.stringify({ A: { value: 1, exact: { n: "bad", d: "2", factor: 1 } },
        B: { value: 0, exact: { n: "1", d: "0", factor: 1 } }, Ans: { value: 3 } }),
    });
    await calc.restore();
    expect(calc.prefs).toEqual({ angle: "Rad", display: "Norm1", digits: 3, mixed: true });
    expect(calc.history).toEqual([valid]);
    expect(calc.memory).toEqual({ Ans: { value: 3 } });
    press("▲", "=");
    expect(calc.output).toBe("4");
  });
  it("evaluates the current expression again except for memory operations", () => {
    const { calc, press } = fixture();
    press("Ans", "+", "1", "=", "=", "CALC", "≈");
    expect(calc.output).toBe("4");
    press("STO", "(−)", "M+", "M+");
    expect(calc.memory.A?.value).toBe(4);
    expect(calc.memory.M?.value).toBe(8);
    press("AC", "sin", "3", "0", ")", "=");
    expect(calc.output).toBe("1/2");
    calc.prefs.angle = "Rad";
    press("=");
    expect(calc.result?.value).toBeCloseTo(Math.sin(30));
  });
  it("keeps exponential keys separate and groups the mantissa before division", () => {
    const { calc, press } = fixture();
    press("2", "SHIFT", "logₐ□", "3");
    expect(calc.text).toBe("2(10)^(3)");
    press("=");
    expect(calc.output).toBe("2000");
    press("AC", "2", "SHIFT", "ln", "3", "=");
    expect(calc.result?.value).toBeCloseTo(2 * Math.E ** 3);
    press("AC", "1", "÷", "2", "×10ˣ", "3", "=");
    expect(calc.output).toBe("1/2000");
    press("AC", "1", "÷", "2", "×", "1", "0", "x^□", "3", "=");
    expect(calc.output).toBe("500");
    press("AC", "1", "2", "° ′ ″", "3", "0", "° ′ ″", "=");
    expect(calc.output).toBe("25/2");
  });
  it("leaves Enter and Space to the focused button and evaluates Enter at the root", () => {
    const currentTarget = {}, target = { closest: (selector: string) => selector === "button" };
    const event = { currentTarget, target, key: "Enter" };
    expect(calculatorKey(event as unknown as KeyboardEvent)).toBeUndefined();
    expect(calculatorKey({ ...event, key: " " } as unknown as KeyboardEvent)).toBeUndefined();
    expect(calculatorKey({ ...event, target: currentTarget } as KeyboardEvent)).toBe("=");
  });
  it("uses one-shot SHIFT functions and exposes the displayed text for copying", () => {
    const { calc, press } = fixture();
    press("SHIFT", "sin", "1", ")", "=");
    expect(calc.output).toBe("90");
    press("AC", "SHIFT", "□/□", "2", "▶", "1", "▶", "2", "=");
    expect(calc.output).toBe("5/2");
    press("S⇔D");
    expect(calc.output).toBe("2.5");
    expect(calc.text).toBe("2.5");
  });
  it("keeps base logs, combinations and the C register on the split top rows", () => {
    const { calc, press } = fixture();
    press("logₐ□", "2", "▶", "8", "=");
    expect(calc.output).toBe("3");
    press("STO", "x⁻¹", "AC", "5", "SHIFT", "÷", "ALPHA", "x⁻¹", "=");
    expect(calc.output).toBe("10");
  });
  it("changes settings with numbered keys without adding to the calculation or history", async () => {
    const { api, calc, press } = fixture();
    press("7", "÷", "3", "=", "SETUP", "3", "2");
    expect(calc.setup).toBeUndefined();
    expect(calc.output).toBe("2 1/3");
    press("SETUP", "2", "3", "0");
    expect(calc.output).toBe("2");
    press("SETUP", "2", "4", "2");
    expect(calc.output).toBe("2.33e+0");
    expect(calc.history).toHaveLength(1);
    const next = new Calculator(api);
    await next.restore();
    expect(next.prefs).toEqual({ angle: "Deg", mixed: true, display: "Sci", digits: 2 });
  });
  it("uses arrows and equals to choose options and resumes at the same template field", () => {
    const { calc, press } = fixture();
    press("1", "□/□", "SETUP", "▶", "▼", "=");
    expect(calc.prefs.angle).toBe("Rad");
    press("2", "=", "SETUP", "▼", "=", "▶", "=");
    expect(calc.prefs.display).toBe("Norm2");
    expect(calc.output).toBe("1/2");
  });
  it("cancels incomplete setup without saving, clearing input or triggering replay", () => {
    const { calc, ctx, press } = fixture();
    press("4", "+", "SETUP", "9", "SHIFT", "sin", "2", "3");
    expect(calc.setup?.page).toBe("Fix");
    press("DEL");
    expect(calc.setup?.page).toBe("Display");
    press("DEL", "AC");
    expect(calc.setup).toBeUndefined();
    press("SETUP", "2", "4", "SETUP");
    expect(calc.text).toBe("4+");
    expect(calc.prefs.display).toBe("Norm1");
    expect(ctx.storage.save).not.toHaveBeenCalled();
    press("SETUP", "History");
    expect(calc.setup).toBeUndefined();
    expect(calc.menu).toBe("History");
  });
  it("unmounts subscriptions", () => {
    const { calc, press } = fixture();
    const draw = vi.fn(), off = calc.subscribe(draw);
    press("2", "x²", "=");
    expect(draw).toHaveBeenCalled();
    off();
    draw.mockClear();
    press("AC");
    expect(draw).not.toHaveBeenCalled();
  });
});

it("wraps a typed whole number or accepts a blank mixed fraction", () => {
  const { calc, press } = fixture();
  for (const keys of [["1","SHIFT","□/□"], ["SHIFT","□/□","1","▶"]]) {
    press("AC",...keys,"2","▶","3","=");
    expect(calc.output).toBe("5/3");
  }
  press("AC","2","+","1","2","SHIFT","□/□","1","▶","2","=");
  expect(calc.output).toBe("29/2");
});

it("keeps both coordinate values on S⇔D", () => {
  const { calc, press } = fixture();
  press("SHIFT","+","3","=","4","=","S⇔D");
  expect(calc.text).toBe("r=5  θ=53.13010235");
  press("AC","SHIFT","−","2","=","0","=","S⇔D");
  expect(calc.text).toBe("x=2  y=0");
});

it("distinguishes Euler's number from register E and hexadecimal E", () => {
  const { calc, press } = fixture();
  const type = (key: string) => press(calculatorKey({ key } as KeyboardEvent, calc)!);
  type("e"); type("Enter");
  expect(calc.output).toBe("2.718281828");
  type("E"); type("Enter");
  expect(calc.output).toBe("0");
  press("MENU","3","x^□");
  type("e"); type("Enter");
  expect(calc.output).toBe("0000000E");
});

it("starts a sheet formula with keyboard = and commits with Enter or trailing =", () => {
  const { calc, press } = fixture();
  press("MENU","8");
  for (const key of ["2","Enter","=","a","1","+","1","="]) {
    press(calculatorKey({ key } as KeyboardEvent, calc)!);
  }
  const page = calc.session?.page;
  expect(page?.kind === "grid" && page.raw?.[1]?.[0]).toBe("=A1+1");
  press("▲");
  expect(calc.text).toBe("3");
});

it("uses lowercase e for column E in Spreadsheet references and ranges", () => {
  const { calc, press } = fixture();
  const type = (keys: string) => {
    for (const key of keys) press(calculatorKey({ key } as KeyboardEvent, calc)!);
  };
  press("MENU","8","2","=");
  calc.select(0, 4);
  press("7","=");
  type("=e1");
  press("=");
  type("=");
  press("OPTN","4");
  type("a1:e1)");
  press("=","▲");
  expect(calc.text).toBe("9");
  press("▲");
  expect(calc.text).toBe("7");
});

it.each(["Calculate", "Spreadsheet"])("guards %s input while History is open", mode => {
  const { calc, press } = fixture();
  press("4","=","AC");
  if (mode === "Spreadsheet") press("MENU","8","7","=","▲");
  else press("2","+");
  const session = calc.session;
  const before = calc.text;
  press("History");
  const action = (key: string) => calculatorKey({ key } as KeyboardEvent, calc);
  for (const key of ["=", "1", "e", "Backspace", "ArrowDown", "Tab", "Enter", " "]) {
    expect(action(key)).toBeUndefined();
  }
  const escape = action("Escape");
  expect(escape).toBe("History");
  press(escape!);
  expect(calc.menu).toBe("");
  expect(calc.session).toBe(session);
  expect(calc.text).toBe(before);
});

it("renders History alongside the current mode screen until recall", () => {
  const { calc, press, api } = fixture();
  press("4","=","MENU","4");
  const host = document.createElement("div");
  const dispose = mountCalculator(calc)(host, api);
  try {
    press("History");
    expect(host.querySelector(".ex-history")).not.toBeNull();
    expect(host.querySelector(".ex-mode-screen.ex-choices")).not.toBeNull();
    calc.recall(calc.history[0]!.tree);
    expect(calc.mode).toBe("Calculate");
    expect(calc.text).toBe("4");
  } finally { dispose?.(); }
});
