import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import calculator from "./index.js";
import { calculatorKey } from "./ui/calculator-view.js";
import { Calculator } from "./calculator.js";
import { functions, numbers, type Key } from "./ui/keypad.js";

function fixture() {
  let saved: unknown;
  const insertDraftText = vi.fn(() => ({ ok: true } as const));
  const ctx = {
    paper: { insertDraftText, toggleTab: vi.fn() },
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
  it("registers only public surfaces and the paper command", async () => {
    const { api, ctx } = fixture();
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
    press("2", "SHIFT", "log", "3");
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
  it("uses one-shot SHIFT functions and inserts only when asked", () => {
    const { calc, ctx, press } = fixture();
    press("SHIFT", "sin", "1", ")", "=");
    expect(calc.output).toBe("90");
    press("AC", "SHIFT", "□/□", "2", "▶", "1", "▶", "2", "=");
    expect(calc.output).toBe("5/2");
    press("S⇔D");
    expect(calc.output).toBe("2.5");
    expect(ctx.paper.insertDraftText).not.toHaveBeenCalled();
    calc.insert();
    expect(ctx.paper.insertDraftText).toHaveBeenCalledWith("2.5", "append");
  });
  it("keeps refusal feedback inline and unmounts subscriptions", () => {
    const { api, calc, press } = fixture();
    api.paper.insertDraftText = () => ({ ok: false, reason: "mcq-unit" });
    const draw = vi.fn(), off = calc.subscribe(draw);
    press("2", "x²", "=");
    calc.insert();
    expect(calc.status).toContain("written");
    off();
    draw.mockClear();
    press("AC");
    expect(draw).not.toHaveBeenCalled();
  });
});
