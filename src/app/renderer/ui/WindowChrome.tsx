import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Window chrome (spec §7 v3.7). The window is frameless; this is the drag
 * region, the window controls, and the slot where the active viewer publishes
 * its page indicator and zoom control. macOS ordering/glyphs are used on every
 * platform for now. Every control opts out of the drag region so it stays
 * clickable, and each window action is a dedicated IPC channel — the renderer
 * never sees a BrowserWindow.
 */
export function WindowChrome({ onSlot, children }: { onSlot: (node: HTMLElement | null) => void; children?: React.ReactNode }) {
  const [fullScreen, setFullScreen] = useState(false);
  const slotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onSlot(slotRef.current);
    return () => onSlot(null);
  }, [onSlot]);

  const minimize = useCallback(() => { void window.harness["window:minimize"](undefined); }, []);
  const close = useCallback(() => { void window.harness["window:close"](undefined); }, []);
  const toggleFullScreen = useCallback(async () => {
    const result = await window.harness["window:toggleFullScreen"](undefined);
    if (result.ok) setFullScreen(result.value.fullScreen);
  }, []);

  useEffect(() => {
    // Escape leaves full-screen the same way the green control does, so a
    // frameless window can never trap the user.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && fullScreen) void toggleFullScreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullScreen, toggleFullScreen]);

  return <header className="window-chrome">
    <div className="window-chrome-row">
      <div className="window-chrome-title">SPM Harness</div>
      {/* macOS traffic-light glyphs, right-aligned (owner preference over the
          native macOS left placement). */}
      <div className="window-controls">
        <button type="button" className="window-control close" onClick={close} title="Close" aria-label="Close window"><span aria-hidden="true">×</span></button>
        <button type="button" className="window-control minimize" onClick={minimize} title="Minimise" aria-label="Minimise window"><span aria-hidden="true">−</span></button>
        <button type="button" className="window-control zoom" onClick={() => void toggleFullScreen()} title="Full screen" aria-label="Toggle full screen" aria-pressed={fullScreen}><span aria-hidden="true">⤢</span></button>
      </div>
    </div>
    {/* Second row: the active viewer's controls (page, scheme toggle, zoom),
        right-aligned and below the window glyphs. Collapses when empty. */}
    <div className="window-chrome-controls" ref={slotRef}>{children}</div>
  </header>;
}
