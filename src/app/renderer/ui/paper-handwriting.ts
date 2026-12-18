import type { PageGeometry } from "../pdf/controller.js";
import { admitsInk, admitsStoredInk, type OverlayBox } from "../pdf/overlay-evidence.js";
import { HandwritingController, inkColor, insideBox, type InkPoint, type InkStroke } from "./handwriting.js";
import { coverFragment, COVER_UNIT_ID, type CoverInkController } from "./cover-ink.js";

import { compileStroke, toSvgPathData } from "./ink-geometry.js";
import { TouchInkGuard } from "./touch-ink.js";

const SVG_NS = "http://www.w3.org/2000/svg";
let nextViewer = 0;
type Selection = { selectedUnitId: string | null; boxes: ReadonlyMap<number, readonly OverlayBox[]> };

/** Shared source ink follows its owner; exclusive regions remain visible on their page. */
export function visiblePaperInk(strokes: readonly InkStroke[], current: Selection): InkStroke[] {
  return strokes.filter(stroke => {
    const admitted = current.boxes.get(stroke.fragment.pageNumber)?.find(box => admitsStoredInk(box, stroke.fragment));
    return !!admitted && (!admitted.stimulusUnitIds || stroke.fragment.unitId === current.selectedUnitId);
  });
}

/** Native pointer admission on the existing selection control; the ink overlay itself never
 * intercepts a click, wheel, touch gesture, or another question's selection. */
export function bindPaperHandwriting(host: HTMLElement, pages: readonly PageGeometry[], store: HandwritingController | undefined, selection: () => Selection, selectUnit: (unitId: string) => boolean, inverted = false, cover?: CoverInkController, onDrawTarget?: (target: "cover" | "question") => void, drawingAllowed = true): { refresh: () => void; setInverted: (value: boolean) => void; dispose: () => void } {
  const geometry = new Map(pages.map(page => [page.pageNumber, page]));
  const prefix = "ink-clip-" + ++nextViewer;
  let nextClip = 0, frame: number | null = null, disposed = false;
  type Layer = { svg: SVGSVGElement; defs: SVGDefsElement; clips: Map<string, SVGClipPathElement>; paths: Map<InkStroke, SVGPathElement> };
  const layers = new Map<number, Layer>();
  let active: { pointerId: number; pointerType: string; wrapper: HTMLElement; unitId: string; boxId: string; box: OverlayBox["box"]; gesture: NonNullable<ReturnType<HandwritingController["begin"]>>; cover?: boolean } | null = null;
  const wrapperFor = (page: number) => host.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`);
  const point = (event: PointerEvent, wrapper: HTMLElement): InkPoint => {
    const rect = wrapper.getBoundingClientRect();
    const p: InkPoint = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
    // A pen-up pressure of zero is not an actual drawing sample; retain the
    // previous pressure on the final coordinate instead of creating a false taper.
    if (event.pointerType === "pen" && event.type !== "pointerup" && Number.isFinite(event.pressure)) p.pressure = event.pressure;
    return p;
  };
  const finish = (flush = true, cancel = false) => {
    const old = active; active = null;
    if (!old) return;
    if (cancel) old.gesture.cancel(); else old.gesture.finish();
    if (old.wrapper.hasPointerCapture(old.pointerId)) old.wrapper.releasePointerCapture(old.pointerId);
    if (!disposed && flush) refresh();
  };
  const mobile = document.documentElement?.dataset.mobile === "true";
  const guard = new TouchInkGuard(() => { if (active?.pointerType === "touch") finish(true, true); });
  const unbindGuard = mobile ? guard.bind() : undefined;
  const currentFragment = (wrapper: HTMLElement, boxId: string, unitId: string) => {
    const page = Number(wrapper.dataset.page);
    const current = selection();
    if (current.selectedUnitId !== unitId) return undefined;
    return current.boxes.get(page)?.find(box => admitsInk(box, unitId) && box.id === boxId);
  };
  const activeAdmitted = (stroke: NonNullable<typeof active>) => stroke.cover
    ? !!cover?.drawing.enabled && !!geometry.get(1) && cover.matches(geometry.get(1)!)
    : !!store?.enabled && !!currentFragment(stroke.wrapper, stroke.boxId, stroke.unitId)?.box.every((v, i) => v === stroke.box[i]);
  const refresh = () => {
    if (frame !== null) { cancelAnimationFrame(frame); frame = null; }
    if (disposed) return;
    if (active && (!active.gesture.active() || !activeAdmitted(active))) finish(false);
    const byPage = new Map<number, InkStroke[]>();
    const current = selection();
    const pageOne = geometry.get(1);
    const coverStrokes = cover && pageOne && cover.matches(pageOne) ? cover.drawing.draftStrokes(COVER_UNIT_ID) : [];
    for (const stroke of [...coverStrokes, ...visiblePaperInk(store?.strokes() ?? [], current)]) {
      const page = stroke.fragment.pageNumber;
      const list = byPage.get(page) ?? []; list.push(stroke); byPage.set(page, list);
    }
    for (const [page, layer] of layers) if (!byPage.has(page)) {
      layer.svg.remove(); layers.delete(page);
    }
    for (const [page, strokes] of byPage) {
      const size = geometry.get(page); const wrapper = wrapperFor(page);
      if (!size || !wrapper) continue;
      let layer = layers.get(page);
      if (!layer || layer.svg.parentElement !== wrapper) {
        layer?.svg.remove();
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", "pdf-handwriting-ink");
        svg.setAttribute("viewBox", `0 0 ${size.width} ${size.height}`);
        svg.setAttribute("preserveAspectRatio", "none");
        svg.setAttribute("aria-hidden", "true");
        const defs = document.createElementNS(SVG_NS, "defs");
        svg.append(defs); wrapper.append(svg);
        layer = { svg, defs, clips: new Map(), paths: new Map() }; layers.set(page, layer);
      }
      const visible = new Set(strokes), usedClips = new Set<string>();
      // A growing stroke replaces its immutable object. Reuse just its old path,
      // while committed strokes retain both their geometry and DOM identity.
      const stale = [...layer.paths].filter(([stroke]) => !visible.has(stroke));
      for (const stroke of strokes) {
        const key = stroke.fragment.box.join(",");
        usedClips.add(key);
        let clip = layer.clips.get(key);
        if (!clip) {
          clip = document.createElementNS(SVG_NS, "clipPath");
          clip.id = prefix + "-" + page + "-" + ++nextClip;
          const rect = document.createElementNS(SVG_NS, "rect");
          const [x, y, w, h] = stroke.fragment.box;
          rect.setAttribute("x", String(x * size.width)); rect.setAttribute("y", String(y * size.height));
          rect.setAttribute("width", String(w * size.width)); rect.setAttribute("height", String(h * size.height));
          clip.append(rect); layer.defs.append(clip); layer.clips.set(key, clip);
        }
        if (layer.paths.has(stroke)) continue;
        const prior = stale.find(([old]) => old.fragment === stroke.fragment && old.points[0] === stroke.points[0] && old.points.length < stroke.points.length);
        const path = prior?.[1] ?? document.createElementNS(SVG_NS, "path");
        if (prior) { layer.paths.delete(prior[0]); stale.splice(stale.indexOf(prior), 1); }
        const compiled = compileStroke(stroke), color = inkColor(stroke, inverted);
        path.setAttribute("d", toSvgPathData(compiled));
        path.setAttribute("clip-path", `url(#${clip.id})`);
        path.setAttribute("fill", compiled.kind === "fixed" ? "none" : color);
        path.setAttribute("stroke", compiled.kind === "fixed" ? color : "none");
        if (compiled.kind === "fixed") {
          path.setAttribute("stroke-width", String(compiled.width));
          path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round");
        } else {
          path.removeAttribute("stroke-width"); path.removeAttribute("stroke-linecap"); path.removeAttribute("stroke-linejoin");
          path.setAttribute("fill-rule", "nonzero");
        }
        if (!prior) layer.svg.append(path);
        layer.paths.set(stroke, path);
      }
      for (const [stroke, path] of stale) { path.remove(); layer.paths.delete(stroke); }
      for (const [key, clip] of layer.clips) if (!usedClips.has(key)) { clip.remove(); layer.clips.delete(key); }
      // Undo may restore earlier strokes; preserve chronological paint order.
      let previous: Element = layer.defs;
      for (const stroke of strokes) {
        const path = layer.paths.get(stroke)!;
        if (previous.nextElementSibling !== path) previous.after(path);
        previous = path;
      }
    }
  };
  const scheduleRefresh = () => {
    if (!disposed && frame === null) frame = requestAnimationFrame(refresh);
  };
  const down = (event: PointerEvent) => {
    if (!drawingAllowed || (!store?.enabled && !cover?.drawing.enabled) || active) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(".pdf-overlay-box") : null;
    if (!guard.admits(event, mobile && !!(target ? store?.fingerDraw : cover?.drawing.fingerDraw))) return;
    const wrapper = event.target instanceof Element ? event.target.closest<HTMLElement>(".pdf-page") : null;
    if (!wrapper) return;
    const page = geometry.get(Number(wrapper.dataset.page));
    if (!page) return;
    const initial = point(event, wrapper);
    // Any detected region takes precedence over cover ink, including an
    // unselectable shared or review region. Never turn a rejected question gesture into cover ink.
    if (!target) {
      if (!cover?.drawing.enabled || page.pageNumber !== 1 ||
          (selection().boxes.get(1) ?? []).some(box => insideBox(initial, box.box)) ||
          !(event.target instanceof Element) || !(event.target === wrapper || event.target.closest(".pdf-page-inner, .pdf-overlay-layer")) ||
          event.target.closest("button, a, input, select, textarea, [role=button]") || !cover.admit(page)) return;
      const fragment = coverFragment(page);
      const eraser = cover.drawing.tool === "eraser" || event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
      const gesture = cover.drawing.begin(fragment, initial, eraser);
      if (!gesture) return;
      onDrawTarget?.("cover");
      active = { pointerId: event.pointerId, pointerType: event.pointerType, wrapper, unitId: COVER_UNIT_ID, boxId: "", box: fragment.box, gesture, cover: true };
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      event.preventDefault(); event.stopPropagation();
      try { wrapper.setPointerCapture(event.pointerId); } catch { finish(); }
      return;
    }
    if (!store?.enabled || !target.dataset.boxId) return;
    const boxId = target.dataset.boxId;
    const source = selection().boxes.get(Number(wrapper.dataset.page))?.find(box => box.id === boxId);
    if (!source) return;
    const eraser = store.tool === "eraser" || event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
    // A shared stimulus never selects a question. Erasing never switches units.
    const currentUnit = selection().selectedUnitId;
    const unitId = source.stimulusUnitIds ? currentUnit : source.unitId;
    if (!unitId || !admitsInk(source, unitId)) return;
    if (event.pointerType === "touch" && unitId !== currentUnit) return;
    if (unitId !== currentUnit && (eraser || !selectUnit(unitId))) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    const box = currentFragment(wrapper, boxId, unitId);
    if (!box) return;
    const gesture = store.begin({ unitId, pageNumber: page.pageNumber, box: box.box, width: page.width, height: page.height, ...(box.sourceId ? {sourceId:box.sourceId} : {}), ...(box.isAnswerSpace ? {trimTrailing: !box.requiresVisualGrading} : {}) }, point(event, wrapper), eraser);
    if (!gesture) { event.preventDefault(); event.stopPropagation(); return; }
    onDrawTarget?.("question");
    active = { pointerId: event.pointerId, pointerType: event.pointerType, wrapper, unitId, boxId, box: box.box, gesture };
    // A real drawing gesture moves keyboard focus from the text composer to the paper.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // The wrapper is not replaced by overlay polling or PDF bitmap eviction.
    event.preventDefault(); event.stopPropagation();
    try { wrapper.setPointerCapture(event.pointerId); } catch { finish(); }
  };
  const move = (event: PointerEvent) => {
    const stroke = active;
    if (!stroke || event.pointerId !== stroke.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (stroke.pointerType === "touch" && !(stroke.cover ? cover?.drawing.fingerDraw : store?.fingerDraw)) { finish(true, true); return; }
    if (!activeAdmitted(stroke)) { finish(); return; }
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [event]) {
      stroke.gesture.move(point(sample, stroke.wrapper));
      if (!stroke.gesture.active()) { finish(); break; }
    }
  };
  const up = (event: PointerEvent) => {
    const stroke = active;
    if (event.pointerId !== stroke?.pointerId) return;
    if (stroke.pointerType === "touch" && !(stroke.cover ? cover?.drawing.fingerDraw : store?.fingerDraw)) { finish(true, true); return; }
    if (event.type === "pointerup") {
      event.preventDefault(); event.stopPropagation();
      if (activeAdmitted(stroke)) stroke.gesture.move(point(event, stroke.wrapper));
    }
    finish(true, stroke.pointerType === "touch" && event.type === "pointercancel");
  };
  const click = (event: MouseEvent) => {
    // Mouse/pen activation is handled by pointerdown in Draw mode. Prevent a
    // rejected gesture (for example an eraser on a different unit) from
    // becoming a selection click. Preserve keyboard and touch activation.
    if (!drawingAllowed || !store?.enabled || !event.detail || (event as PointerEvent).pointerType === "touch") return;
    if (event.target instanceof Element && event.target.closest(".pdf-overlay-box:not([data-review])")) {
      event.preventDefault(); event.stopPropagation();
    }
  };
  const unsubscribe = store?.subscribeInk(scheduleRefresh);
  const unsubscribeCover = cover?.drawing.subscribeInk(scheduleRefresh);
  host.addEventListener("pointerdown", down, true);
  host.addEventListener("pointermove", move, true);
  host.addEventListener("pointerup", up, true);
  host.addEventListener("pointercancel", up, true);
  host.addEventListener("lostpointercapture", up, true);
  host.addEventListener("click", click, true);
  refresh();
  const dispose = () => {
    disposed = true;
    finish(); unsubscribe?.(); unsubscribeCover?.(); unbindGuard?.();
    if (frame !== null) cancelAnimationFrame(frame);
    host.removeEventListener("pointerdown", down, true); host.removeEventListener("pointermove", move, true);
    host.removeEventListener("pointerup", up, true); host.removeEventListener("pointercancel", up, true);
    host.removeEventListener("lostpointercapture", up, true);
    host.removeEventListener("click", click, true);
    for (const { svg } of layers.values()) svg.remove();
    layers.clear();
  };
  const setInverted = (value: boolean) => {
    if (inverted === value) return;
    inverted = value;
    for (const layer of layers.values()) for (const [stroke, path] of layer.paths) {
      path.setAttribute(compileStroke(stroke).kind === "fixed" ? "stroke" : "fill", inkColor(stroke, inverted));
    }
  };
  return { refresh, setInverted, dispose };
}
