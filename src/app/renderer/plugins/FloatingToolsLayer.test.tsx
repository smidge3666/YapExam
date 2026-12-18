import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { Registry } from "./registry.js";
import { clampTool, FloatingToolsLayer } from "./FloatingToolsLayer.js";

const host = new Registry();
vi.mock("./PluginMount.js", () => ({
  usePlugins: () => ({ host, ...host.snapshot() }),
  PluginMount: () => null,
}));
afterEach(() => vi.unstubAllGlobals());

it("raises a tool without reordering its DOM or persisting focus changes", () => {
  const ctx = { manifest: { id: "example" } } as PluginContext;
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { setItem, getItem: () => JSON.stringify({
    open: true, x: 0, y: 0, width: 250, height: 200, zIndex: Date.now(),
  }) });
  const render = () => renderToStaticMarkup(<FloatingToolsLayer narrow={false} />);
  const dispose = ["first", "second"].map(id => host.register("floatingTools", ctx, { id, label: id, mount() {} }));
  try {
    expect(render()).toMatch(/aria-label="first"[^>]*z-index:1.*aria-label="second"[^>]*z-index:2/);
    host.focusWindow("example:first");
    expect(render()).toMatch(/aria-label="first"[^>]*z-index:3.*aria-label="second"[^>]*z-index:2/);
    expect(setItem).not.toHaveBeenCalled();
    host.window("example:second", { open: false });
    host.window("example:second", { open: true });
    expect(host.snapshot().windows["example:second"]?.zIndex).toBe(4);
  } finally { dispose.forEach(close => close()); }
});

it("keeps drags and resizes inside the paper viewport", () => {
  const bounds = { width: 320, height: 450 };
  expect(clampTool({ x: -1, y: 500, width: -100, height: 0 }, bounds))
    .toEqual({ x: 0, y: 330, width: 180, height: 120 });
  expect(clampTool({ x: 1, y: 40, width: 400, height: 600 }, bounds))
    .toEqual({ x: 0, y: 0, ...bounds });
});
