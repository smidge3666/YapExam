import { useCallback, useEffect, useState } from "react";

/**
 * Window chrome (spec §7 v3.7). The window is frameless; this is the drag
 * region, the product mark and a small right-aligned cluster of window
 * controls. The restyling follows the reference shell: one hairline under the
 * bar, the brand left of the sidebar column, quiet bordered controls on the
 * right. Every control opts out of the drag region, and each window action is a
 * dedicated IPC channel — the renderer never sees a BrowserWindow.
 */
export function WindowChrome({ onHome, collapsed, onToggleSidebar }: { onHome: () => void; collapsed: boolean; onToggleSidebar: () => void }) {
  const [fullScreen, setFullScreen] = useState(false);

  const minimize = useCallback(() => { void window.harness["window:minimize"](undefined); }, []);
  const close = useCallback(() => { void window.harness["window:close"](undefined); }, []);
  const toggleFullScreen = useCallback(async () => {
    const result = await window.harness["window:toggleFullScreen"](undefined);
    if (result.ok) setFullScreen(result.value.fullScreen);
  }, []);

  useEffect(() => {
    // Escape leaves full-screen the same way the chrome control does, so a
    // frameless window can never trap the user.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && fullScreen) void toggleFullScreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullScreen, toggleFullScreen]);

  return <header className="window-chrome">
    <div className="window-chrome-row">
      <button type="button" className="brand-button" onClick={onHome} title="Home">
        <span className="brand-mark" aria-hidden="true">
          {/* Reference logo: open ring behind a rounded square carrying a solid dot. */}
          <svg viewBox="0 0 40 32" width="34" height="28"><circle cx="23" cy="9.5" r="5.6" fill="none" stroke="#ffffff" strokeWidth="1.5" /><rect x="3" y="9" width="28" height="20" rx="6" fill="var(--app-bg)" /><circle cx="9.5" cy="21" r="5.4" fill="#ffffff" /></svg>
        </span>
        <span>SPM Harness</span>
      </button>
      <div className="window-controls">
        <button type="button" className="window-control" onClick={onToggleSidebar} title={collapsed ? "Show sidebar" : "Hide sidebar"} aria-label={collapsed ? "Show sidebar" : "Hide sidebar"} aria-pressed={collapsed}>
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" /><rect x="6.2" y="7.8" width="3" height="8.4" rx="1" fill="currentColor" />{collapsed ? <path d="M13.6 9.4 16.4 12l-2.8 2.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M16.4 9.4 13.6 12l2.8 2.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}</svg>
        </button>
        <button type="button" className="window-control" onClick={minimize} title="Minimise" aria-label="Minimise window"><span aria-hidden="true">–</span></button>
        <button type="button" className="window-control" onClick={() => void toggleFullScreen()} title="Full screen" aria-label="Toggle full screen" aria-pressed={fullScreen}><span aria-hidden="true">⤢</span></button>
        <button type="button" className="window-control close" onClick={close} title="Close" aria-label="Close window"><span aria-hidden="true">✕</span></button>
      </div>
    </div>
  </header>;
}
