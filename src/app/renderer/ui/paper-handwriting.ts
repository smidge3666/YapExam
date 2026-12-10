import type { PageGeometry } from "../pdf/controller.js";
import { admitsInk, admitsStoredInk, type OverlayBox } from "../pdf/overlay-evidence.js";
import { HandwritingController, inkPageSize, paintInk, type InkPoint, type InkStroke } from "./handwriting.js";

type Selection = { selectedUnitId: string | null; boxes: ReadonlyMap<number, readonly OverlayBox[]> };

/** Native pointer admission on the existing selection control; the ink canvas itself never
 * intercepts a click, wheel, touch gesture, or another question's selection. */
export function bindPaperHandwriting(host: HTMLElement, pages: readonly PageGeometry[], store: HandwritingController, selection: () => Selection, selectUnit: (unitId: string) => boolean, inverted = false): { refresh: () => void; dispose: () => void } {
  const geometry = new Map(pages.map(page => [page.pageNumber, page]));
  const layers = new Map<number, { canvas: HTMLCanvasElement; strokes: readonly InkStroke[] }>();
  let active: { pointerId: number; wrapper: HTMLElement; unitId: string; boxId: string; box: OverlayBox["box"]; gesture: NonNullable<ReturnType<HandwritingController["begin"]>> } | null = null;
  const wrapperFor = (page: number) => host.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`);
  const point = (event: PointerEvent, wrapper: HTMLElement): InkPoint => {
    const rect = wrapper.getBoundingClientRect();
    const p: InkPoint = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
    // A pen-up pressure of zero is not an actual drawing sample; retain the
    // previous pressure on the final coordinate instead of creating a false taper.
    if (event.pointerType === "pen" && event.type !== "pointerup" && Number.isFinite(event.pressure)) p.pressure = event.pressure;
    return p;
  };
  const finish = () => {
    const old = active; active = null;
    if (!old) return;
    old.gesture.finish();
    if (old.wrapper.hasPointerCapture(old.pointerId)) old.wrapper.releasePointerCapture(old.pointerId);
  };
  const currentFragment = (wrapper: HTMLElement, boxId: string, unitId: string) => {
    const page = Number(wrapper.dataset.page);
    const current = selection();
    if (current.selectedUnitId !== unitId) return undefined;
    return current.boxes.get(page)?.find(box => admitsInk(box, unitId) && box.id === boxId);
  };
  const refresh = () => {
    if (active && (!active.gesture.active() || !store.enabled || !currentFragment(active.wrapper, active.boxId, active.unitId)?.box.every((v, i) => v === active?.box[i]))) finish();
    const byPage = new Map<number, InkStroke[]>();
    const current = selection();
    for (const stroke of store.strokes()) {
      if (stroke.fragment.unitId !== current.selectedUnitId || !current.boxes.get(stroke.fragment.pageNumber)?.some(box =>
        admitsStoredInk(box, stroke.fragment))) continue;
      const page = stroke.fragment.pageNumber;
      const list = byPage.get(page) ?? []; list.push(stroke); byPage.set(page, list);
    }
    for (const [page, layer] of layers) if (!byPage.has(page)) {
      layer.canvas.width = layer.canvas.height = 0; layer.canvas.remove(); layers.delete(page);
    }
    for (const [page, strokes] of byPage) {
      const size = geometry.get(page); const wrapper = wrapperFor(page);
      if (!size || !wrapper) continue;
      let layer = layers.get(page);
      if (!layer || layer.canvas.parentElement !== wrapper) {
        layer?.canvas.remove();
        const canvas = document.createElement("canvas");
        const dimensions = inkPageSize(size.width, size.height, 1600);
        canvas.width = dimensions.width; canvas.height = dimensions.height;
        canvas.className = "pdf-handwriting-ink"; canvas.setAttribute("aria-hidden", "true");
        wrapper.append(canvas); layer = { canvas, strokes: [] }; layers.set(page, layer);
      }
      if (layer.strokes.length === strokes.length && layer.strokes.every((stroke, i) => stroke === strokes[i])) continue;
      const ctx = layer.canvas.getContext("2d");
      if (!ctx) continue;
      ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
      paintInk(ctx, strokes, layer.canvas.width, layer.canvas.height, inverted ? "inverted" : "normal"); layer.strokes = strokes;
    }
  };
  const down = (event: PointerEvent) => {
    if (!store.enabled || active || (event.pointerType !== "mouse" && event.pointerType !== "pen") || (event.button !== 0 && !(event.pointerType === "pen" && event.button === 5))) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(".pdf-overlay-box") : null;
    const wrapper = target?.closest<HTMLElement>(".pdf-page");
    if (!target || !wrapper || !target.dataset.boxId) return;
    const boxId = target.dataset.boxId;
    const source = selection().boxes.get(Number(wrapper.dataset.page))?.find(box => box.id === boxId);
    if (!source) return;
    const eraser = store.tool === "eraser" || event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
    // A shared stimulus never selects a question. Erasing never switches units.
    const currentUnit = selection().selectedUnitId;
    const unitId = source.stimulusUnitIds ? currentUnit : source.unitId;
    if (!unitId || !admitsInk(source, unitId)) return;
    if (unitId !== currentUnit && (eraser || !selectUnit(unitId))) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    const box = currentFragment(wrapper, boxId, unitId);
    const page = geometry.get(Number(wrapper.dataset.page));
    if (!box || !page) return;
    const gesture = store.begin({ unitId, pageNumber: page.pageNumber, box: box.box, width: page.width, height: page.height, ...(box.sourceId ? {sourceId:box.sourceId} : {}), ...(box.isAnswerSpace ? {trimTrailing: !box.requiresVisualGrading} : {}) }, point(event, wrapper), eraser);
    if (!gesture) { event.preventDefault(); event.stopPropagation(); return; }
    active = { pointerId: event.pointerId, wrapper, unitId, boxId, box: box.box, gesture };
    // A real drawing gesture moves keyboard focus from the text composer to the paper.
    if (target.isConnected) target.focus({ preventScroll: true });
    // The wrapper is not replaced by overlay polling or PDF bitmap eviction.
    event.preventDefault(); event.stopPropagation();
    try { wrapper.setPointerCapture(event.pointerId); } catch { finish(); }
  };
  const move = (event: PointerEvent) => {
    const stroke = active;
    if (!stroke || event.pointerId !== stroke.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (!store.enabled || !currentFragment(stroke.wrapper, stroke.boxId, stroke.unitId)?.box.every((v, i) => v === stroke.box[i])) { finish(); return; }
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [event]) {
      stroke.gesture.move(point(sample, stroke.wrapper));
      if (!stroke.gesture.active()) { finish(); break; }
    }
  };
  const up = (event: PointerEvent) => {
    const stroke = active;
    if (event.pointerId !== stroke?.pointerId) return;
    if (event.type === "pointerup") {
      event.preventDefault(); event.stopPropagation();
      if (store.enabled && currentFragment(stroke.wrapper, stroke.boxId, stroke.unitId)?.box.every((v, i) => v === stroke.box[i])) stroke.gesture.move(point(event, stroke.wrapper));
    }
    finish();
  };
  const click = (event: MouseEvent) => {
    // Mouse/pen activation is handled by pointerdown in Draw mode. Prevent a
    // rejected gesture (for example an eraser on a different unit) from
    // becoming a selection click. Preserve keyboard and touch activation.
    if (!store.enabled || !event.detail || (event as PointerEvent).pointerType === "touch") return;
    if (event.target instanceof Element && event.target.closest(".pdf-overlay-box:not([data-review])")) {
      event.preventDefault(); event.stopPropagation();
    }
  };
  const unsubscribe = store.subscribe(refresh);
  host.addEventListener("pointerdown", down, true);
  host.addEventListener("pointermove", move, true);
  host.addEventListener("pointerup", up, true);
  host.addEventListener("pointercancel", up, true);
  host.addEventListener("lostpointercapture", up, true);
  host.addEventListener("click", click, true);
  refresh();
  const dispose = () => {
    finish(); unsubscribe();
    host.removeEventListener("pointerdown", down, true); host.removeEventListener("pointermove", move, true);
    host.removeEventListener("pointerup", up, true); host.removeEventListener("pointercancel", up, true);
    host.removeEventListener("lostpointercapture", up, true);
    host.removeEventListener("click", click, true);
    for (const { canvas } of layers.values()) { canvas.width = canvas.height = 0; canvas.remove(); }
  };
  return { refresh, dispose };
}
