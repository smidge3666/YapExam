import type { GradableUnit } from "@shared/gradable-unit.js";
import { structuredGradingNeedsReview } from "./mark-display.js";
import type { PageGeometry } from "../pdf/controller.js";
import { admitsInk, type OverlayBox } from "../pdf/overlay-evidence.js";
import { HandwritingController, inkColor, insideBox, type InkPoint, type InkStroke } from "./handwriting.js";
import { coverFragment, COVER_UNIT_ID, type CoverInkController } from "./cover-ink.js";

import { compileStroke, toSvgPathData } from "./ink-geometry.js";
import { questionTargets } from "./question-navigation.js";
import { TouchInkGuard } from "./touch-ink.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export type Selection = {
  selectedUnitId: string | null;
  boxes: ReadonlyMap<number, readonly OverlayBox[]>;
  units?: readonly GradableUnit[];
  answeredUnitIds?: ReadonlySet<string>;
};

function resolveStrokeRegion(points: readonly InkPoint[], { width, height }: Pick<PageGeometry, "width" | "height">,
  boxes: readonly OverlayBox[], preferredUnitId?: string, manual = false) {
  const start = points[0];
  if (!start) return;
  const hits = boxes.filter(box => insideBox(start, box.box));
  if (hits.length) {
    // Manual capture retains its original requested-unit precedence, including linked stimuli.
    if (manual && preferredUnitId) return hits.find(box => admitsInk(box, preferredUnitId)) ?? hits[0];
    return hits.find(box => box.unitId === preferredUnitId && !box.reviewRegion)
      ?? hits.find(box => box.unitId && !box.reviewRegion) ?? hits[0];
  }
  let region: OverlayBox | undefined;
  let left = start.x, right = start.x, top = start.y, bottom = start.y;
  for (const point of points) {
    left = Math.min(left, point.x); right = Math.max(right, point.x);
    top = Math.min(top, point.y); bottom = Math.max(bottom, point.y);
  }
  // Measure the gap between rectangles in page units so a long tail cannot pull the center away.
  let nearest = Infinity;
  for (const candidate of boxes) {
    const [bx, by, w, h] = candidate.box;
    const dx = Math.max(0, bx - right, left - bx - w) * width;
    const dy = Math.max(0, by - bottom, top - by - h) * height;
    if (dx > .25 * width || dy > .12 * height) continue;
    const distance = dx * dx + dy * dy;
    if (distance < nearest) { nearest = distance; region = candidate; }
  }
  return region;
}

function project(stroke: InkStroke, region: OverlayBox, unitId: string): InkStroke {
  const { pageNumber, width, height } = stroke.fragment;
  return { ...stroke, fragment: { unitId, pageNumber, width, height, box: region.box,
    ...(region.sourceId ? { sourceId: region.sourceId } : {}),
    ...(region.isAnswerSpace ? { trimTrailing: !region.requiresVisualGrading } : {}) } };
}

function stimulusCandidates(boxes: Selection["boxes"], page: number, linked: readonly string[],
  ordered: readonly string[], eligible: ReadonlyMap<string, GradableUnit>) {
  const here = new Set(boxes.get(page)?.filter(box => !box.isAnswerSpace && !box.reviewRegion).map(box => box.unitId));
  const ids = ordered.filter(id => linked.includes(id));
  const local = ids.filter(id => here.has(id) && eligible.has(id));
  const preferred = local.filter(id => !eligible.get(id)?.answerSpaces?.length);
  return { ids, local, preferred };
}

export function drawTarget({ boxes, selectedUnitId, units, answeredUnitIds }: Selection, page: PageGeometry, point: InkPoint) {
  const hit = resolveStrokeRegion([point], page, boxes.get(page.pageNumber) ?? [], selectedUnitId ?? undefined);
  if (!hit || hit.reviewRegion) return;
  if (hit.unitId) return hit.unitId;
  const linked = insideBox(point, hit.box)
    ? boxes.get(page.pageNumber)!.flatMap(box => !box.reviewRegion && insideBox(point, box.box) ? box.stimulusUnitIds ?? [] : [])
    : hit.stimulusUnitIds ?? [];
  const eligible = new Map(units?.filter(u => !u.choice && !u.structureReview && !answeredUnitIds?.has(u.unitId)).map(u => [u.unitId, u]));
  const { ids, preferred } = stimulusCandidates(boxes, page.pageNumber, linked, questionTargets(boxes).map(t => t.unitId), eligible);
  if (selectedUnitId && linked.includes(selectedUnitId) && (!preferred.length || preferred.includes(selectedUnitId))) return selectedUnitId;
  return preferred[0] ?? ids[0] ?? linked[0];
}

function strokePathLength({ points, fragment }: InkStroke) {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    length += Math.hypot((b.x - a.x) * fragment.width, (b.y - a.y) * fragment.height);
  }
  return length;
}

export type DetectedPaperInk = { readonly unitId: string; readonly strokes: readonly InkStroke[] };

export function detectPaperInkUnits({ units, paperStrokes, boxesByPage, answeredUnitIds, minStrokeLengthPt = 6 }: {
  units: readonly GradableUnit[];
  paperStrokes: readonly InkStroke[];
  boxesByPage: Selection["boxes"];
  answeredUnitIds: ReadonlySet<string>;
  minStrokeLengthPt?: number;
}): ReadonlyMap<string, readonly InkStroke[]> {
  // Resolve ownership before filtering saved answers so retained ink cannot move to a runner-up.
  const eligible = new Map(units.filter(u => !u.choice && !structuredGradingNeedsReview(u)).map(u => [u.unitId, u]));
  const direct = new Map<string, InkStroke[]>();
  const shared = new Map<OverlayBox, InkStroke[]>();
  for (const stroke of paperStrokes) {
    const page = stroke.fragment.pageNumber;
    if (page < 1) continue;
    const box = resolveStrokeRegion(stroke.points, stroke.fragment, boxesByPage.get(page) ?? []);
    if (!box || box.isChoice || box.reviewRegion) continue;
    if (box.stimulusUnitIds) {
      const group = shared.get(box) ?? [];
      group.push(stroke);
      shared.set(box, group);
    } else if (eligible.has(box.unitId) && !answeredUnitIds.has(box.unitId)) {
      const group = direct.get(box.unitId) ?? [];
      group.push(project(stroke, box, box.unitId));
      direct.set(box.unitId, group);
    }
  }
  const meaningful = (group: InkStroke[]) => group.reduce((sum, stroke) => sum + strokePathLength(stroke), 0) >= minStrokeLengthPt;
  const detected = new Map([...direct].filter(([, strokes]) => meaningful(strokes)));
  const order = questionTargets(boxesByPage).map(t => t.unitId);
  for (const [box, group] of shared) {
    if (!meaningful(group)) continue;
    const { ids, local, preferred } = stimulusCandidates(boxesByPage, group[0]!.fragment.pageNumber, box.stimulusUnitIds!, order, eligible);
    const winners = preferred.length ? preferred : local.length ? local.slice(0, 1) : ids.filter(id => eligible.has(id)).slice(0, 1);
    for (const id of winners) {
      if (answeredUnitIds.has(id)) continue;
      detected.set(id, [...detected.get(id) ?? [], ...group.map(stroke => project(stroke, box, id))]);
    }
  }
  return detected;
}

/** Project whole strokes onto current evidence without changing the persisted paper layer. */
export function captureUnitStrokes(unitId: string, paperStrokes: readonly InkStroke[], boxesByPage: Selection["boxes"]): InkStroke[] {
  const captured: InkStroke[] = [];
  for (const boxes of boxesByPage.values()) {
    if (boxes.some(box => box.unitId === unitId && box.isChoice)) return [];
  }
  for (const stroke of paperStrokes) {
    const { pageNumber } = stroke.fragment;
    const boxes = boxesByPage.get(pageNumber);
    const start = stroke.points[0];
    if (!start || !boxes?.length || pageNumber < 1) continue;
    const region = resolveStrokeRegion(stroke.points, stroke.fragment, boxes, unitId, true);
    if (!region || !admitsInk(region, unitId)) continue;
    captured.push(project(stroke, region, unitId));
  }
  return captured;
}

export function bindPaperHandwriting(host: HTMLElement, pages: readonly PageGeometry[], cover: CoverInkController, selection: () => Selection, selectUnit: (unitId: string) => boolean, inverted = false, drawingAllowed = true): { refresh: () => void; setInverted: (value: boolean) => void; dispose: () => void } {
  const geometry = new Map(pages.map(page => [page.pageNumber, page]));
  let frame: number | null = null, disposed = false;
  type Layer = { svg: SVGSVGElement; paths: Map<InkStroke, SVGPathElement> };
  const layers = new Map<number, Layer>();
  let active: { pointerId: number; pointerType: string; touchTarget?: string; wrapper: HTMLElement; point: (event: PointerEvent) => InkPoint; gesture: NonNullable<ReturnType<HandwritingController["begin"]>> } | null = null;
  const wrapperFor = (page: number) => host.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`);
  const pagePoint = (wrapper: HTMLElement) => {
    let last: { clientX: number; clientY: number; x: number; y: number } | undefined;
    return (event: PointerEvent): InkPoint => {
      const { clientX, clientY } = event;
      // A layout change between samples is not pointer motion. Keep pressure updates
      // at the same paper point until the pointer actually moves.
      if (!last || clientX !== last.clientX || clientY !== last.clientY) {
        const rect = wrapper.getBoundingClientRect();
        last = { clientX, clientY, x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
      }
      const p: InkPoint = { x: last.x, y: last.y };
      // Ignore zero pen-up pressure to avoid a false taper.
      if (event.pointerType === "pen" && event.type !== "pointerup" && Number.isFinite(event.pressure)) p.pressure = event.pressure;
      return p;
    };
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
  const drawing = cover.drawing;
  const refresh = () => {
    if (frame !== null) { cancelAnimationFrame(frame); frame = null; }
    if (disposed) return;
    if (active && (!active.gesture.active() || !drawing.enabled)) finish(false);
    const byPage = new Map<number, InkStroke[]>();
    const pageOne = geometry.get(1);
    const coverStrokes = cover && pageOne && cover.matches(pageOne) ? cover.drawing.draftStrokes(COVER_UNIT_ID) : [];
    for (const stroke of coverStrokes) {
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
        wrapper.append(svg);
        layer = { svg, paths: new Map() }; layers.set(page, layer);
      }
      const visible = new Set(strokes);
      // A growing stroke replaces its immutable object. Reuse just its old path,
      // while committed strokes retain both their geometry and DOM identity.
      const stale = [...layer.paths].filter(([stroke]) => !visible.has(stroke));
      for (const stroke of strokes) {
        if (layer.paths.has(stroke)) continue;
        const prior = stale.find(([old]) => old.fragment === stroke.fragment && old.points[0] === stroke.points[0] && old.points.length < stroke.points.length);
        const path = prior?.[1] ?? document.createElementNS(SVG_NS, "path");
        if (prior) { layer.paths.delete(prior[0]); stale.splice(stale.indexOf(prior), 1); }
        const compiled = compileStroke(stroke), color = inkColor(stroke, inverted);
        path.setAttribute("d", toSvgPathData(compiled));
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
      // Undo may restore earlier strokes; preserve chronological paint order.
      let previous: Element | null = null;
      for (const stroke of strokes) {
        const path = layer.paths.get(stroke)!;
        const next: Element | null = previous ? previous.nextElementSibling : layer.svg.firstElementChild;
        if (next !== path) layer.svg.insertBefore(path, next);
        previous = path;
      }
    }
  };
  const scheduleRefresh = () => {
    if (!disposed && frame === null) frame = requestAnimationFrame(refresh);
  };
  const down = (event: PointerEvent) => {
    if (!drawingAllowed || !drawing.enabled || active || !guard.admits(event, mobile && drawing.fingerDraw)) return;
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest("button, a, input, select, textarea, [role=button]");
    if (control && !control.matches(".pdf-overlay-box")) return;
    const wrapper = event.target instanceof Element ? event.target.closest<HTMLElement>(".pdf-page") : null;
    if (!wrapper) return;
    const page = geometry.get(Number(wrapper.dataset.page));
    if (!page) return;
    const point = pagePoint(wrapper);
    const initial = point(event);
    if (!cover.admit(page, geometry.get(1))) return;
    const eraser = drawing.tool === "eraser" || event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
    const gesture = drawing.begin(coverFragment(page), initial, eraser);
    if (!gesture) return;
    active = { pointerId: event.pointerId, pointerType: event.pointerType, wrapper, point, gesture };
    if (!eraser) {
      // Selection also covers MCQs, whose ink is never eligible for submission.
      const current = selection();
      const target = drawTarget(current, page, initial);
      if (target && target !== current.selectedUnitId) {
        // Wait for finger-up so a pinch cannot switch questions.
        if (event.pointerType === "touch") active.touchTarget = target;
        else selectUnit(target);
      }
    }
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
    if (stroke.pointerType === "touch" && !drawing.fingerDraw) { finish(true, true); return; }
    if (!drawing.enabled) { finish(); return; }
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [event]) {
      stroke.gesture.move(stroke.point(sample));
      if (!stroke.gesture.active()) { finish(); break; }
    }
  };
  const up = (event: PointerEvent) => {
    const stroke = active;
    if (event.pointerId !== stroke?.pointerId) return;
    if (stroke.pointerType === "touch" && !drawing.fingerDraw) { finish(true, true); return; }
    if (event.type === "pointerup") {
      event.preventDefault(); event.stopPropagation();
      if (drawing.enabled) stroke.gesture.move(stroke.point(event));
    }
    const selectTouch = event.type === "pointerup" && drawing.enabled && stroke.gesture.active() && stroke.touchTarget;
    finish(true, stroke.pointerType === "touch" && event.type === "pointercancel");
    if (selectTouch) selectUnit(selectTouch);
  };
  const click = (event: MouseEvent) => {
    if (!drawingAllowed || !drawing.enabled || !event.detail || ((event as PointerEvent).pointerType === "touch" && !drawing.fingerDraw)) return;
    if (event.target instanceof Element && event.target.closest(".pdf-overlay-box")) {
      event.preventDefault(); event.stopPropagation();
    }
  };
  const unsubscribe = drawing.subscribeInk(scheduleRefresh);
  host.addEventListener("pointerdown", down, true);
  host.addEventListener("pointermove", move, true);
  host.addEventListener("pointerup", up, true);
  host.addEventListener("pointercancel", up, true);
  host.addEventListener("lostpointercapture", up, true);
  host.addEventListener("click", click, true);
  refresh();
  const dispose = () => {
    disposed = true;
    finish(); unsubscribe(); unbindGuard?.();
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
