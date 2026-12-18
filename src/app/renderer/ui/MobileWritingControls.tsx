import type { PenPreferences } from "./pen-preferences.js";

const SIZES = [1, 3, 6, 9, 12] as const;

export function MobileWritingControls({ ms, tool, canUndo, hasInk, clearPageLabel, sheetAvailable, sheetOpen, preferences, setTool, undo, clear, updatePen, toggleSheet }: {
  ms: boolean;
  tool?: "pen" | "eraser";
  canUndo: boolean;
  hasInk: boolean;
  clearPageLabel?: string;
  sheetAvailable: boolean;
  sheetOpen: boolean;
  preferences: PenPreferences;
  setTool: (tool: "pen" | "eraser") => void;
  undo: () => void;
  clear: () => void;
  updatePen: (patch: Partial<PenPreferences>) => void;
  toggleSheet: () => void;
}) {
  // Preserve a custom size selected on desktop until the student explicitly
  // chooses a mobile preset. Never change a saved pen preference on mount.
  const sizes = [...new Set([...SIZES, preferences.size])].sort((a, b) => a - b);
  const icon = (children: React.ReactNode) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
  const labels = {
    pen: ms ? "Pen" : "Pen", eraser: ms ? "Pemadam" : "Eraser",
    undo: ms ? "Buat asal" : "Undo", clear: clearPageLabel ?? (ms ? "Padam semua" : "Clear"),
    size: ms ? "Saiz pen" : "Pen size", color: ms ? "Warna pen" : "Pen color",
    finger: ms ? "Lukis dengan jari" : "Finger draw", sheet: ms ? "Helaian jawapan" : "Answer sheet",
  };
  return <>
    <div className="mobile-writing-group" role="group" aria-label={ms ? "Alat" : "Tools"}>
      <button type="button" className="secondary-button mobile-writing-icon" aria-label={labels.pen} title={labels.pen} aria-pressed={tool === "pen"} onClick={() => setTool("pen")}>{icon(<><path d="m16 3 5 5-12 12-6 1 1-6L16 3Z"/><path d="m13 6 5 5"/></>)}</button>
      <button type="button" className="secondary-button mobile-writing-icon" aria-label={labels.eraser} title={labels.eraser} aria-pressed={tool === "eraser"} onClick={() => setTool("eraser")}>{icon(<><path d="m5 16-2-2a2 2 0 0 1 0-3l8-8a2 2 0 0 1 3 0l7 7a2 2 0 0 1 0 3l-7 7H9Z"/><path d="m8 6 10 10M14 20h8"/></>)}</button>
      <button type="button" className="secondary-button mobile-writing-icon" aria-label={labels.undo} title={labels.undo} disabled={!canUndo} onClick={undo}>{icon(<><path d="M9 7 4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 5 5"/></>)}</button>
      <button type="button" className="secondary-button mobile-writing-icon" aria-label={labels.clear} title={labels.clear} disabled={!hasInk} onClick={clear}>{icon(<><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></>)}</button>
    </div>
    <div className="mobile-writing-group">
      <label className="mobile-writing-size" title={labels.size}>
        <select aria-label={labels.size} value={preferences.size} onChange={event => updatePen({ size: Number(event.target.value) })}>
          {sizes.map(size => <option key={size} value={size}>{size} px</option>)}
        </select>
      </label>
      <label className="pdf-pen-color" title={labels.color}><input type="color" value={preferences.color} aria-label={labels.color} onChange={event => updatePen({ color: event.target.value })} /></label>
      <button type="button" className="secondary-button mobile-writing-icon" aria-label={labels.finger} title={labels.finger} aria-pressed={preferences.fingerDraw} onClick={() => updatePen({ fingerDraw: !preferences.fingerDraw })}>{icon(<><path d="M8 13V5a2 2 0 0 1 4 0v6-2a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v4a7 7 0 0 1-13 4l-4-5a2 2 0 0 1 3-3l2 2Z"/></>)}</button>
      <button type="button" className="secondary-button mobile-writing-icon" aria-label={labels.sheet} title={labels.sheet} aria-pressed={sheetOpen} disabled={!sheetAvailable} onClick={toggleSheet}>{icon(<><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h6"/></>)}</button>
    </div>
  </>;
}
