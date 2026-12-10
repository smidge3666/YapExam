import { useLayoutEffect, useRef } from "react";
import { answerSheetFragment, inkPageSize, isAnswerSheetFragment, paintInk, type HandwritingController, type InkPoint } from "./handwriting.js";

/** A blank virtual page shares the same draft, undo history and pen admission as paper ink. */
export function AnswerSheet({ unitId, label, handwriting, language, onClose }: {
  unitId: string; label: string; handwriting: HandwritingController; language: "en" | "ms"; onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fragment = answerSheetFragment(unitId);
  const dimensions = inkPageSize(fragment.width, fragment.height, 1600);
  const ms = language === "ms";
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const region = answerSheetFragment(unitId);
    let active: { pointerId: number; gesture: NonNullable<ReturnType<HandwritingController["begin"]>> } | null = null;
    const finish = () => {
      const old = active; active = null;
      if (!old) return;
      old.gesture.finish();
      if (canvas.hasPointerCapture(old.pointerId)) canvas.releasePointerCapture(old.pointerId);
    };
    const refresh = () => {
      if (active && (!active.gesture.active() || !handwriting.enabled)) finish();
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      paintInk(ctx, handwriting.strokes().filter(s => s.fragment.unitId === unitId && isAnswerSheetFragment(s.fragment)), canvas.width, canvas.height);
    };
    const point = (event: PointerEvent): InkPoint => {
      const rect = canvas.getBoundingClientRect();
      const p: InkPoint = {x:(event.clientX-rect.left)/rect.width, y:(event.clientY-rect.top)/rect.height};
      if (event.pointerType === "pen" && event.type !== "pointerup" && Number.isFinite(event.pressure)) p.pressure = event.pressure;
      return p;
    };
    const down = (event: PointerEvent) => {
      if (active || !handwriting.enabled || (event.pointerType !== "mouse" && event.pointerType !== "pen") ||
          (event.button !== 0 && !(event.pointerType === "pen" && event.button === 5))) return;
      event.preventDefault();
      const eraser = handwriting.tool === "eraser" || event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
      const gesture = handwriting.begin(region, point(event), eraser);
      if (!gesture) return;
      active = {pointerId:event.pointerId, gesture};
      canvas.focus({preventScroll:true});
      try { canvas.setPointerCapture(event.pointerId); } catch { finish(); }
    };
    const move = (event: PointerEvent) => {
      const current = active;
      if (!current || current.pointerId !== event.pointerId) return;
      event.preventDefault();
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length ? samples : [event]) {
        current.gesture.move(point(sample));
        if (!current.gesture.active()) { finish(); break; }
      }
    };
    const up = (event: PointerEvent) => {
      if (active?.pointerId !== event.pointerId) return;
      if (event.type === "pointerup") move(event);
      finish();
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("lostpointercapture", up);
    const unsubscribe = handwriting.subscribeInk(refresh);
    refresh();
    return () => {
      finish(); unsubscribe();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
    };
  }, [unitId, handwriting]);
  return <>
    <div className="answer-sheet-header"><span>{ms ? "Helaian jawapan" : "Answer sheet"} · {label}</span>
      <button type="button" className="secondary-button" onClick={onClose}>{ms ? "Tutup" : "Close answer sheet"}</button></div>
    <div className="answer-sheet-scroll">
      <canvas ref={canvasRef} className="answer-sheet-canvas" tabIndex={0} width={dimensions.width} height={dimensions.height} aria-label={ms ? "Kawasan tulisan helaian jawapan" : "Answer sheet drawing surface"} />
    </div>
  </>;
}
