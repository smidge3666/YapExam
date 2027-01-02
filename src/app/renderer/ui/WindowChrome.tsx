import { paperOverlayOpen } from "./drawing-shortcuts.js";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CloseIcon, MaximizeIcon, MinimizeIcon } from "./icons.js";

/**
 * Window chrome (spec §7 v3.7). The window is frameless; this is the drag
 * region and a small right-aligned cluster of window controls. The sidebar
 * owns its own brand; the toggle sits outside its right edge. Every control opts out of the drag region, and each window action is a
 * dedicated IPC channel — the renderer never sees a BrowserWindow.
 */
export function SidebarToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return <button type="button" className="window-control sidebar-toggle" onClick={onToggle} title={collapsed ? "Show sidebar" : "Hide sidebar"} aria-label={collapsed ? "Show sidebar" : "Hide sidebar"} aria-expanded={!collapsed} aria-pressed={collapsed} aria-controls="app-sidebar">
    <SidebarIcon collapsed={collapsed} />
  </button>;
}

export function SidebarIcon({ collapsed }: { collapsed: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" /><rect x="6.2" y="7.8" width="3" height="8.4" rx="1" fill="currentColor" />{collapsed ? <path d="M13.6 9.4 16.4 12l-2.8 2.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M16.4 9.4 13.6 12l2.8 2.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}</svg>;
}

export function SidebarBrand({ onHome }: { onHome: () => void }) {
  return <button type="button" className="brand-button" onClick={onHome} title="Home" aria-label="Home">
    <span className="brand-mark" aria-hidden="true">
      <span className="brand-glyph" />
    </span>
  </button>;
}

export function useWindowFullScreen(enabled = true) {
  const [fullScreen, setFullScreen] = useState(false);

  const toggleFullScreen = useCallback(async () => {
    const result = await window.harness["window:toggleFullScreen"](undefined);
    if (result.ok) setFullScreen(result.value.fullScreen);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    // Escape leaves full-screen the same way the chrome control does, so a
    // frameless window can never trap the user.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && fullScreen && !event.defaultPrevented && !event.isComposing && !event.repeat && event.keyCode !== 229 && !paperOverlayOpen()) void toggleFullScreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, fullScreen, toggleFullScreen]);

  return { fullScreen, toggleFullScreen };
}

export function WindowChrome({ collapsed, onToggleSidebar, onClose, fullScreen: fullScreenProp, onToggleFullScreen, className, children }: { collapsed: boolean; onToggleSidebar: () => void; onClose?: () => void; fullScreen?: boolean; onToggleFullScreen?: () => void | Promise<void>; className?: string; children?: ReactNode }) {
  const controlled = fullScreenProp !== undefined && onToggleFullScreen !== undefined;
  const internal = useWindowFullScreen(!controlled);
  const fullScreen = controlled ? fullScreenProp : internal.fullScreen;
  const toggleFullScreen = controlled ? onToggleFullScreen : internal.toggleFullScreen;

  const minimize = useCallback(() => { void window.harness["window:minimize"](undefined); }, []);
  const close = useCallback(() => { if (onClose) onClose(); else void window.harness["window:close"](undefined); }, [onClose]);

  return <header className={`window-chrome${className ? ` ${className}` : ""}`}>
    <div className="window-chrome-row">
      <SidebarToggle collapsed={collapsed} onToggle={onToggleSidebar} />
      {children}
      {(typeof document === "undefined" || document.documentElement?.dataset.mobile !== "true") && <div className="window-controls">
        <button type="button" className="window-control" onClick={minimize} title="Minimise" aria-label="Minimise window"><MinimizeIcon size={13} /></button>
        <button type="button" className="window-control" onClick={() => void toggleFullScreen()} title="Full screen" aria-label="Toggle full screen" aria-pressed={fullScreen}><MaximizeIcon size={13} active={fullScreen} /></button>
        <button type="button" className="window-control close" onClick={close} title="Close" aria-label="Close window"><CloseIcon size={13} /></button>
      </div>}
    </div>
  </header>;
}
