import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { PluginMount, usePlugins } from "./PluginMount.js";
import type { Registration, ToolWindow } from "./registry.js";

export function ToolsButton({ narrow }: { narrow: boolean }) {
  const { host, floatingTools, windows, activeMobileToolId } = usePlugins();
  const [menu, setMenu] = useState<{ top: number; right: number } | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    if (floatingTools.length < 2) { setMenu(null); return; }
    const outside = (event: globalThis.PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !popup.current?.contains(target)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menu, floatingTools.length]);
  if (!floatingTools.length) return null;
  const open = (key: string) => narrow ? key === activeMobileToolId : !!windows[key]?.open;
  const toggle = (key: string) => {
    setMenu(null);
    if (narrow) host.update({ activeMobileToolId: open(key) ? null : key });
    else host.window(key, { open: !open(key) });
  };
  const single = floatingTools.length === 1 ? floatingTools[0] : null;
  return <div className="plugin-tools" data-gesture-exclude="true">
    <button type="button" ref={trigger} className={single ? undefined : "plugin-tool-menu-toggle"}
      aria-expanded={single ? open(single.key) : !!menu}
      onClick={event => {
        if (single) return toggle(single.key);
        const box = event.currentTarget.getBoundingClientRect();
        setMenu(menu ? null : { top: box.bottom, right: Math.max(4, window.innerWidth - box.right) });
      }}>Tools</button>
    {menu && createPortal(<div ref={popup} className="plugin-tools plugin-tool-menu" role="menu" style={menu} data-gesture-exclude="true">
      {floatingTools.map((item, index) =>
        <button key={item.key} type="button" role="menuitemcheckbox" aria-checked={open(item.key)} autoFocus={index === 0}
          onClick={() => toggle(item.key)}>{item.def.label}</button>)}
    </div>, document.body)}
  </div>;
}

type Geometry = Pick<ToolWindow, "x" | "y" | "width" | "height">;
type Drag = { pointerId: number; clientX: number; clientY: number; resize: boolean; start: Geometry };

export function clampTool(box: Geometry, bounds: Pick<Geometry, "width" | "height">): Geometry {
  const width = Math.min(bounds.width, Math.max(180, box.width));
  const height = Math.min(bounds.height, Math.max(120, box.height));
  const x = Math.max(0, Math.min(bounds.width - width, box.x));
  const y = Math.max(0, Math.min(bounds.height - height, box.y));
  return { x, y, width, height };
}

function Tool({ item, box, narrow }: { item: Registration; box?: ToolWindow; narrow: boolean }) {
  const { host } = usePlugins();
  const panel = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const { key } = item;
  useLayoutEffect(() => {
    const parent = panel.current!.parentElement!;
    const update = () => setBounds({ width: parent.clientWidth, height: parent.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  const active = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Geometry | null>(null);
  const geometry = clampTool(preview ?? box ?? { x: 0, y: 0, ...bounds }, bounds);
  const drag = (e: PointerEvent<HTMLElement>, resize: boolean) => {
    if (narrow || active.current || e.button !== 0 || (e.target as Element).closest("button")) return;
    const { pointerId, clientX, clientY } = e;
    e.currentTarget.setPointerCapture(pointerId);
    active.current = { pointerId, clientX, clientY, resize, start: geometry };
  };
  const move = (e: PointerEvent) => {
    const current = active.current;
    if (!current || current.pointerId !== e.pointerId) return;
    const { start, clientX, clientY, resize } = current;
    const dx = e.clientX - clientX, dy = e.clientY - clientY;
    setPreview(resize ? { ...start, width: Math.min(bounds.width - start.x, start.width + dx),
      height: Math.min(bounds.height - start.y, start.height + dy) } : { ...start, x: start.x + dx, y: start.y + dy });
  };
  const finish = (e: PointerEvent) => {
    if (active.current?.pointerId !== e.pointerId) return;
    active.current = null;
    if (preview) host.window(key, geometry);
    setPreview(null);
  };
  return <section ref={panel} className="plugin-tool" data-gesture-exclude="true" aria-label={item.def.label}
    style={narrow ? { bottom: 0, width: "100%", height: expanded ? "82%" : "50%" } :
      { width: geometry.width, height: geometry.height, left: geometry.x, top: geometry.y, zIndex: box?.zIndex }}
    onPointerDownCapture={() => { if (!narrow) host.focusWindow(key); }}
    onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
    <header onPointerDown={event => drag(event, false)}>
      {narrow && <button type="button" aria-label={expanded ? "Collapse tool" : "Expand tool"} onClick={() => setExpanded(!expanded)}>{expanded ? "⌄" : "⌃"}</button>}
      <strong>{item.def.label}</strong>
      <button type="button" aria-label="Close tool" onClick={() => narrow ? host.closeMobileTool() : host.window(key, { open: false })}>×</button>
    </header>
    <PluginMount item={item} />
    {!narrow && <div className="plugin-resize" onPointerDown={e => drag(e, true)}>◢</div>}
  </section>;
}

export function FloatingToolsLayer({ narrow }: { narrow: boolean }) {
  const { floatingTools, windows, activeMobileToolId } = usePlugins();
  if (!floatingTools.length) return null;
  const open = floatingTools.filter(t => narrow ? t.key === activeMobileToolId : windows[t.key]?.open);
  return <div className="plugin-layer">{open.map(item => <Tool key={item.key} item={item} box={windows[item.key]} narrow={narrow} />)}</div>;
}
