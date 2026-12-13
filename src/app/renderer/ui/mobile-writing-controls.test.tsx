import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MobileWritingControls } from "./MobileWritingControls.js";
import { DEFAULT_PEN_PREFERENCES } from "./pen-preferences.js";

const fixture = () => ({
  ms: false, tool: "pen" as const, target: "unit", canUndo: true, hasInk: true,
  sheetAvailable: true, sheetOpen: false, preferences: { ...DEFAULT_PEN_PREFERENCES },
  setTool: vi.fn(), undo: vi.fn(), clear: vi.fn(), updatePen: vi.fn(), toggleSheet: vi.fn(),
});

function find(node: ReactNode, label: string): React.ReactElement<Record<string, unknown>> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue;
    if (child.props["aria-label"] === label) return child;
    const found = find(child.props.children as ReactNode, label);
    if (found) return found;
  }
}

describe("mobile writing controls", () => {
  it("shows discrete sizes and preserves a custom size until changed", () => {
    const props = fixture();
    props.preferences.size = 4.5;
    const controls = MobileWritingControls(props);
    const html = renderToStaticMarkup(controls);
    expect(html).toContain('value="4.5" selected=""');
    expect(html).toContain('value="1"');
    expect(html).toContain('value="12"');
    expect(props.updatePen).not.toHaveBeenCalled();
    const select = find(controls, "Pen size")!;
    (select.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "6" } });
    expect(props.updatePen).toHaveBeenCalledWith({ size: 6 });
  });
  it("routes actions to the selected drawing target and keeps unavailable actions disabled", () => {
    const props = fixture();
    const controls = MobileWritingControls(props);
    for (const label of ["Eraser", "Undo", "Clear", "Finger draw", "Answer sheet"]) {
      (find(controls, label)!.props.onClick as () => void)();
    }
    expect(props.setTool).toHaveBeenCalledWith("eraser");
    expect(props.undo).toHaveBeenCalledOnce();
    expect(props.clear).toHaveBeenCalledOnce();
    expect(props.updatePen).toHaveBeenCalledWith({ fingerDraw: true });
    expect(props.toggleSheet).toHaveBeenCalledOnce();
    const unavailable = MobileWritingControls({ ...props, target: "", canUndo: false, hasInk: false, sheetAvailable: false });
    for (const label of ["Eraser", "Undo", "Clear", "Answer sheet"]) expect(find(unavailable, label)!.props.disabled).toBe(true);
  });
});
