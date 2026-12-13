import { useLayoutEffect, useRef, type PointerEvent } from "react";

export type PanelSnap = "half" | "full";

/** Snap to the nearest of collapsed, half, and full-height (92%) stops. */
export function panelSnapAtHeight(height: number, availableHeight: number): PanelSnap | null {
  const fraction = height / availableHeight;
  if (fraction < .25) return null;
  return fraction >= .71 ? "full" : "half";
}

/** A grab handle for the existing paper overlay; no second panel tree. */
export function MobilePanelHandle({ open, snap, onSnap, onClose, closeButton, ms }: {
  open: boolean; snap: PanelSnap; onSnap: (snap: PanelSnap) => void; onClose: () => void; closeButton?: { label: string; onClick: () => void }; ms: boolean;
}) {
  const drag = useRef<{ id: number; y: number; height: number; total: number; panel: HTMLElement; handle: HTMLButtonElement; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const toggle = () => onSnap(snap === "half" ? "full" : "half");
  const clearDrag = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    current.panel.style.removeProperty("--mobile-sheet-drag-height");
    current.panel.removeAttribute("data-sheet-dragging");
    if (current.handle.hasPointerCapture(current.id)) current.handle.releasePointerCapture(current.id);
    return current;
  };
  // Back, rotation, or switching to the other panel can interrupt a drag.
  useLayoutEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 960px)");
    const reset = () => { if (wide.matches) clearDrag(); };
    wide.addEventListener("change", reset);
    return () => { wide.removeEventListener("change", reset); clearDrag(); };
  }, [open]);
  const finish = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    if (drag.current?.id !== event.pointerId) return;
    const current = clearDrag();
    if (!current) return;
    if (!commit || !current.moved) return;
    suppressClick.current = true;
    const next = panelSnapAtHeight(current.height + current.y - event.clientY, current.total);
    if (next === null) onClose();
    else onSnap(next);
  };
  return <div className="mobile-panel-handle-row">
    <button type="button" className="mobile-panel-handle" aria-label={ms ? "Ubah ketinggian panel" : "Resize panel"}
      aria-expanded={snap === "full"} title={ms ? "Seret untuk ubah saiz" : "Drag to resize"}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        suppressClick.current = false;
        const panel = event.currentTarget.closest<HTMLElement>(".paper-overlay");
        const total = panel?.parentElement?.clientHeight ?? 0;
        if (!panel || !total) return;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { return; }
        drag.current = { id: event.pointerId, y: event.clientY, height: panel.getBoundingClientRect().height, total, panel, handle: event.currentTarget, moved: false };
      }}
      onPointerMove={event => {
        const current = drag.current;
        if (!current || current.id !== event.pointerId) return;
        const delta = current.y - event.clientY;
        if (Math.abs(delta) < 5 && !current.moved) return;
        current.moved = true;
        current.panel.setAttribute("data-sheet-dragging", "");
        current.panel.style.setProperty("--mobile-sheet-drag-height", `${Math.min(.92 * current.total, Math.max(44, current.height + delta))}px`);
      }}
      onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)}
      onLostPointerCapture={event => finish(event, false)}
      onClick={event => {
        if (event.detail !== 0 && suppressClick.current) { suppressClick.current = false; return; }
        toggle();
      }}>
      <span aria-hidden="true" />
    </button>
    <button type="button" className="mobile-panel-close secondary-button" aria-label={closeButton?.label ?? (ms ? "Tutup panel" : "Close panel")} onClick={closeButton?.onClick ?? onClose}>×</button>
  </div>;
}
