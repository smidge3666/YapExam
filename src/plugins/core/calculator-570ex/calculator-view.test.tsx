import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import calculator from "./index.js";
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
