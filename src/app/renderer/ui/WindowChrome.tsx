import { useCallback, useEffect, useState } from "react";

/**
 * Window chrome (spec §7 v3.7). The window is frameless; this is the drag
 * region and the window controls only. Viewer controls live in the content
 * area, not here. macOS ordering/glyphs are used on every platform for now.
 * Every control opts out of the drag region so it stays clickable, and each
 * window action is a dedicated IPC channel — the renderer never sees a
 * BrowserWindow.
 */
export function WindowChrome({ onHome }: { onHome: () => void }) {
  const [fullScreen, setFullScreen] = useState(false);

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
      {/* Placeholder logo + product name, top left; clicking it returns to the
          welcome screen. The rest of the bar stays blank until the header is
          designed. */}
      <button type="button" className="window-chrome-brand" onClick={onHome} title="Home"><span className="brand-mark" aria-hidden="true">✦</span><span>SPM Harness</span></button>
      {/* macOS traffic-light glyphs, owner-preferred right placement. */}
      <div className="window-controls">
        <button type="button" className="window-control minimize" onClick={minimize} title="Minimise" aria-label="Minimise window"><span aria-hidden="true">−</span></button>
        <button type="button" className="window-control zoom" onClick={() => void toggleFullScreen()} title="Full screen" aria-label="Toggle full screen" aria-pressed={fullScreen}><span aria-hidden="true">⤢</span></button>
        <button type="button" className="window-control close" onClick={close} title="Close" aria-label="Close window"><span aria-hidden="true">×</span></button>
      </div>
    </div>
  </header>;
}
