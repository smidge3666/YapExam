import { createPortal } from "react-dom";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { PluginMount, usePlugins } from "./PluginMount.js";
import type { Registration, ToolWindow } from "./registry.js";

export function ToolsButton({ narrow }: { narrow: boolean }) {
  const { host, floatingTools, windows, activeMobileToolId } = usePlugins();
  const [menu, setMenu] = useState<{ top: number; right: number } | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  if (!floatingTools.length) return null;
  const open = (key: string) => narrow ? key === activeMobileToolId : !!windows[key]?.open;
  const toggle = (key: string) => {
    setMenu(null);
    if (narrow) host.update({ activeMobileToolId: open(key) ? null : key });
    else host.window(key, { open: !open(key), zIndex: Date.now() });
  };
  const single = floatingTools.length === 1 ? floatingTools[0] : null;
  return <div className="plugin-tools" ref={ref} data-gesture-exclude="true"
    onBlur={event => {
      if (!ref.current?.contains(event.relatedTarget) && !popup.current?.contains(event.relatedTarget)) setMenu(null);
    }}
    onKeyDown={event => { if (event.key === "Escape") setMenu(null); }}>
    <button type="button" aria-expanded={single ? open(single.key) : !!menu}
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
  const width = Math.min(bounds.width, Math.max(180, box?.width ?? 0));
  const height = Math.min(bounds.height, Math.max(120, box?.height ?? 0));
  const left = Math.max(0, Math.min(bounds.width - width, box?.x ?? 0));
  const top = Math.max(0, Math.min(bounds.height - height, box?.y ?? 0));
  const drag = (e: PointerEvent<HTMLElement>, resize: boolean) => {
    if (narrow || e.button !== 0 || (e.target as Element).closest("button")) return;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (event: globalThis.PointerEvent) => {
      const dx = event.clientX - e.clientX, dy = event.clientY - e.clientY;
      host.window(key, resize ? { width: Math.min(bounds.width - left, width + dx), height: Math.min(bounds.height - top, height + dy) }
        : { x: left + dx, y: top + dy });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("lostpointercapture", () => target.removeEventListener("pointermove", move), { once: true });
  };
  return <section ref={panel} className="plugin-tool" data-gesture-exclude="true" aria-label={item.def.label}
    style={narrow ? { bottom: 0, width: "100%", height: expanded ? "82%" : "50%" } : { width, height, left, top, zIndex: box?.zIndex }}
    onPointerDownCapture={() => { if (!narrow) host.window(key, { zIndex: Date.now() }); }}>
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
  return <div className="plugin-layer">{open.sort((a, b) => (windows[a.key]?.zIndex ?? 0) - (windows[b.key]?.zIndex ?? 0))
    .map(item => <Tool key={item.key} item={item} box={windows[item.key]} narrow={narrow} />)}</div>;
}
