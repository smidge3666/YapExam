import { useMemo, useSyncExternalStore } from "react";
import type { Box } from "@shared/analysis.js";
import { answerSheetFragment, isAnswerSheetFragment } from "@shared/ink-regions.js";
import { DEFAULT_PEN_PREFERENCES, resolvePenPreferences, type PenPreferences } from "./pen-preferences.js";

import { compileStroke, paintCompiledStroke, strokeBounds, strokeCenterline } from "./ink-geometry.js";
export { pressureWidth } from "./ink-geometry.js";
export { answerSheetFragment, isAnswerSheetFragment };

export type InkPoint = { x: number; y: number; pressure?: number };
export type InkFragment = { unitId: string; pageNumber: number; box: Box; width: number; height: number; sourceId?: string; trimTrailing?: boolean };
export type InkStroke = { fragment: InkFragment; points: readonly InkPoint[]; nib?: number; color?: string; smoothing?: number };

type Gesture = { move(point: InkPoint): void; finish(): void; cancel(): void; active(): boolean };
type InkCanvas = Pick<HTMLCanvasElement, "width" | "height" | "getContext" | "toBlob">;
type CanvasFactory = (width: number, height: number) => InkCanvas;
export type InkSourcePage = { image: CanvasImageSource; width: number; height: number; dispose?: () => void };
export type InkSourceRenderer = (pageNumber: number, longEdge: number) => Promise<InkSourcePage>;
const MAX_EDGE = 2048;
const MAX_BYTES = 4 * 1024 * 1024;
const ERASER = 0.018;

export function insideBox(point: InkPoint, box: Box): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= box[0] && point.x <= box[0] + box[2] && point.y >= box[1] && point.y <= box[1] + box[3];
}

/** The exact crossing point, not a diagonal clamp to a different edge. */
export function boundaryPoint(from: InkPoint, to: InkPoint, box: Box): InkPoint {
  let t = 1;
  const dx = to.x - from.x, dy = to.y - from.y;
  if (dx > 0) t = Math.min(t, (box[0] + box[2] - from.x) / dx);
  if (dx < 0) t = Math.min(t, (box[0] - from.x) / dx);
  if (dy > 0) t = Math.min(t, (box[1] + box[3] - from.y) / dy);
  if (dy < 0) t = Math.min(t, (box[1] - from.y) / dy);
  const result: InkPoint = { x: from.x + dx * t, y: from.y + dy * t };
  if (from.pressure !== undefined || to.pressure !== undefined) {
    const start = from.pressure ?? .5, end = to.pressure ?? start;
    result.pressure = start + (end - start) * t;
  }
  return result;
}

function sameFragment(a: InkFragment, b: InkFragment): boolean {
  return a.unitId === b.unitId && a.pageNumber === b.pageNumber && a.sourceId === b.sourceId && a.box.every((v, i) => v === b.box[i]);
}

function sameDraftStroke(a: InkStroke, b: InkStroke): boolean {
  if (a === b) return true;
  const x = a.fragment, y = b.fragment;
  return a.nib === b.nib && a.color === b.color && a.smoothing === b.smoothing &&
    sameFragment(x, y) && x.width === y.width && x.height === y.height && x.trimTrailing === y.trimTrailing &&
    a.points.length === b.points.length && a.points.every((p, i) => {
      const q = b.points[i]!;
      return p.x === q.x && p.y === q.y && p.pressure === q.pressure;
    });
}

function sameInkStrokes(a: readonly InkStroke[], b: readonly InkStroke[]): boolean {
  return a === b || (a.length === b.length && a.every((stroke, i) => sameDraftStroke(stroke, b[i]!)));
}

function pointSegmentDistance(p: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Stroke eraser: an intersected pen stroke is removed as a whole; undo restores it. */
function touches(stroke: InkStroke, from: InkPoint, to: InkPoint): boolean {
  const { width, height } = stroke.fragment;
  const scale = (p: InkPoint) => ({ x: p.x * width, y: p.y * height });
  const a = scale(from), b = scale(to), compiled = compileStroke(stroke);
  const eraser = ERASER * Math.max(width, height), radius = eraser + compiled.maxRadius;
  const bounds = strokeBounds(compiled);
  if (Math.max(a.x, b.x) + eraser < bounds.minX || Math.min(a.x, b.x) - eraser > bounds.maxX ||
      Math.max(a.y, b.y) + eraser < bounds.minY || Math.min(a.y, b.y) - eraser > bounds.maxY) return false;
  const cross = (p: InkPoint, q: InkPoint, r: InkPoint) => (q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
  const centerline = strokeCenterline(compiled);
  let prev = centerline[0]!;
  for (const next of centerline) {
    if (Math.min(pointSegmentDistance(a, prev, next), pointSegmentDistance(b, prev, next),
      pointSegmentDistance(prev, a, b), pointSegmentDistance(next, a, b)) <= radius) return true;
    if (cross(a,b,prev)*cross(a,b,next) < 0 && cross(prev,next,a)*cross(prev,next,b) < 0) return true;
    prev = next;
  }
  return false;
}

export function inkColor(stroke: InkStroke, inverted = false): string {
  const color = stroke.color ?? DEFAULT_PEN_PREFERENCES.color;
  return inverted && (color === "#111111" || color === "#000000") ? "#eeeeee" : color;
}

export function inkPageSize(width: number, height: number, edge = MAX_EDGE) {
  const scale = edge / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Render only ink and clip at page edges. */
export function paintInk(ctx: CanvasRenderingContext2D, strokes: readonly InkStroke[], width: number, height: number, mode: "normal" | "inverted" = "normal"): void {
  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    const { fragment } = stroke;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
    paintCompiledStroke(ctx, compileStroke(stroke), inkColor(stroke, mode === "inverted"), width / fragment.width, height / fragment.height);
    ctx.restore();
  }
}

function defaultCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; return canvas;
}

/** Compose the complete ink-bearing source boxes in physical page and reading order. */
export async function exportInk(strokes: readonly InkStroke[], unitId: string, renderSource: InkSourceRenderer, makeCanvas: CanvasFactory = defaultCanvas): Promise<ArrayBuffer> {
  const boxes: InkStroke[][] = [];
  for (const stroke of strokes) {
    if (stroke.fragment.unitId !== unitId || !stroke.points.length) continue;
    const list = boxes.find(list => sameFragment(list[0]!.fragment, stroke.fragment));
    if (list) list.push(stroke);
    else boxes.push([stroke]);
  }
  if (!boxes.length) throw new Error("No handwriting to save");
  const crops = boxes.map(list => {
    const fragment = list[0]!.fragment;
    const { width, height } = inkPageSize(fragment.width, fragment.height);
    const [x, y, w, h] = fragment.box;
    if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) throw new Error("Invalid handwriting source box");
    if (fragment.pageNumber === 0 && !isAnswerSheetFragment(fragment)) throw new Error("Invalid answer sheet source");
    const pad = 8;
    let left = x * width, top = y * height, right = (x + w) * width, lowest = 0;
    for (const stroke of list) {
      const bounds = strokeBounds(compileStroke(stroke));
      const sx = width / stroke.fragment.width, sy = height / stroke.fragment.height;
      left = Math.min(left, bounds.minX * sx);
      top = Math.min(top, bounds.minY * sy);
      right = Math.max(right, bounds.maxX * sx);
      lowest = Math.max(lowest, bounds.maxY * sy);
    }
    const trim = fragment.trimTrailing || isAnswerSheetFragment(fragment);
    let bottom = Math.max((y + h) * height, lowest);
    if (trim) bottom = Math.min(bottom, lowest + Math.max(48, h * height * .08));
    left = Math.max(0, left - pad); top = Math.max(0, top - pad);
    right = Math.min(width, right + pad); bottom = Math.min(height, bottom + pad);
    return { list, fragment, width, height, left, top, w: right - left, h: bottom - top };
  });
  crops.sort((a, b) => Number(a.fragment.pageNumber === 0) - Number(b.fragment.pageNumber === 0) || a.fragment.pageNumber - b.fragment.pageNumber || a.top - b.top || a.left - b.left);
  const gap = 16;
  const stackWidth = Math.max(...crops.map(c => c.w));
  const stackHeight = crops.reduce((sum, c) => sum + c.h, 0) + gap * (crops.length - 1);
  const scale = Math.min(1, MAX_EDGE / Math.max(stackWidth, stackHeight));
  const output = makeCanvas(Math.min(MAX_EDGE, Math.max(1, Math.ceil(stackWidth * scale))), Math.min(MAX_EDGE, Math.max(1, Math.ceil(stackHeight * scale))));
  const ctx = output.getContext("2d"); if (!ctx) throw new Error("Cannot render handwriting");
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, output.width, output.height);
  let y = 0;
  let source: InkSourcePage | undefined, sourcePage = -1;
  try {
    for (const c of crops) {
      const virtual = isAnswerSheetFragment(c.fragment);
      if (!virtual && sourcePage !== c.fragment.pageNumber) {
        source?.dispose?.(); source = undefined;
        source = await renderSource(c.fragment.pageNumber, MAX_EDGE);
        sourcePage = c.fragment.pageNumber;
        if (!source.width || !source.height || Math.abs(source.width / source.height - c.width / c.height) > .005) throw new Error("Invalid handwriting source page");
      }
      if ((!virtual && !source) || c.w * scale < 1 || c.h * scale < 1) throw new Error("Handwriting source cannot fit in the image");
      ctx.save(); ctx.scale(scale, scale); ctx.translate(0, y);
      ctx.beginPath(); ctx.rect(0, 0, c.w, c.h); ctx.clip();
      if (!virtual && source) ctx.drawImage(source.image, c.left / c.width * source.width, c.top / c.height * source.height, c.w / c.width * source.width, c.h / c.height * source.height, 0, 0, c.w, c.h);
      ctx.translate(-c.left, -c.top); paintInk(ctx, c.list, c.width, c.height); ctx.restore();
      y += c.h + gap;
    }
  } finally {
    source?.dispose?.();
  }
  const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(blob => blob ? resolve(blob) : reject(new Error("Cannot encode handwriting")), "image/png"));
  if (blob.size > MAX_BYTES) throw new Error("Handwriting image exceeds 4 MiB");
  return blob.arrayBuffer();
}

export type BatchInkExporter = (
  entries: readonly import("./paper-handwriting.js").DetectedPaperInk[],
  onExported: (unitId: string, pngBytes: ArrayBuffer) => Promise<void>,
  signal: AbortSignal,
) => Promise<void>;

export class HandwritingController {
  #batchExporter?: BatchInkExporter;
  registerBatchExporter(exporter: BatchInkExporter) {
    this.#batchExporter = exporter;
    return () => { if (this.#batchExporter === exporter) this.#batchExporter = undefined; };
  }
  exportBatch: BatchInkExporter = async (entries, onExported, signal) => {
    signal.throwIfAborted();
    if (!this.#batchExporter) throw new Error("Question source unavailable");
    await this.#batchExporter(entries, onExported, signal);
  };
  enabled = false;
  tool: "pen" | "eraser" = "pen";
  #penPreferences: Readonly<PenPreferences> = DEFAULT_PEN_PREFERENCES;
  setPenPreferences = (value: PenPreferences): void => { this.#penPreferences = resolvePenPreferences(value); };
  get fingerDraw(): boolean { return this.#penPreferences.fingerDraw; }
  #version = 0;
  #strokes = new Map<string, readonly InkStroke[]>();
  #history = new Map<string, (readonly InkStroke[])[]>();
  #revisions = new Map<string, number>();
  #listeners = new Set<() => void>();
  #inkListeners = new Set<() => void>();
  #draftListeners = new Set<(unitId: string) => void>();
  #gesture: symbol | null = null;
  #gestureUnit: string | null = null;
  #finishGesture: (() => void) | null = null;
  #editAdmission: ((unitId: string) => boolean) | null = null;
  #exporter: ((strokes: readonly InkStroke[], unitId: string) => Promise<ArrayBuffer>) | null = null;
  registerExporter = (exporter: (strokes: readonly InkStroke[], unitId: string) => Promise<ArrayBuffer>): (() => void) => {
    this.#exporter = exporter;
    return () => { if (this.#exporter === exporter) this.#exporter = null; };
  };
  registerEditAdmission = (admit: (unitId: string) => boolean): (() => void) => {
    this.#editAdmission = admit;
    return () => { if (this.#editAdmission === admit) this.#editAdmission = null; };
  };
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  subscribeInk = (listener: () => void) => { this.#inkListeners.add(listener); return () => { this.#inkListeners.delete(listener); }; };
  /** Durable snapshots are emitted on editing boundaries, not pointer samples. */
  subscribeDraft = (listener: (unitId: string) => void) => { this.#draftListeners.add(listener); return () => { this.#draftListeners.delete(listener); }; };
  #notifyDraft(unitId: string) { for (const listener of this.#draftListeners) listener(unitId); }
  finishGesture = () => { this.#finishGesture?.(); };
  #notifyInk() { for (const listener of this.#inkListeners) listener(); }
  getSnapshot = () => this.#version;
  #notify() { this.#version++; for (const listener of this.#listeners) listener(); this.#notifyInk(); }
  #change(unitId: string, next: readonly InkStroke[], inkOnly = false) {
    this.#strokes.set(unitId, next);
    // Even an in-flight export must become stale on a new pointer sample.
    this.#revisions.set(unitId, this.revision(unitId) + 1);
    if (inkOnly) this.#notifyInk(); else this.#notify();
  }
  #remember(unitId: string, previous: readonly InkStroke[]) {
    const history = this.#history.get(unitId) ?? [];
    history.push(previous); this.#history.set(unitId, history);
  }
  setEnabled = (enabled: boolean) => { if (this.enabled !== enabled) { this.finishGesture(); this.enabled = enabled; this.#notify(); } };
  setTool = (tool: "pen" | "eraser") => { if (this.tool !== tool) { this.finishGesture(); this.tool = tool; this.#notify(); } };
  revision = (unitId: string): number => this.#revisions.get(unitId) ?? 0;
  // Derived paper ink is never written to the per-unit draft or its undo history.
  #paper: readonly InkStroke[] = [];
  #paperRevision = 0;
  setPaperCapture = (strokes: readonly InkStroke[]) => {
    if (sameInkStrokes(this.#paper, strokes)) return;
    this.#paper = strokes;
    this.#paperRevision++;
    this.#notify();
  };
  submissionRevision = (unitId: string) => this.revision(unitId) + this.#paperRevision;
  hasInk = (unitId: string): boolean => !!this.#strokes.get(unitId)?.length || this.#paper[0]?.fragment.unitId === unitId;
  hasAnyInk = (): boolean => [...this.#strokes.values()].some(strokes => strokes.length > 0);
  strokes = (): readonly InkStroke[] => [...this.#strokes.values()].flat();
  draftStrokes = (unitId: string): readonly InkStroke[] => this.#strokes.get(unitId) ?? [];
  /** Restore without producing another save. A late load may not replace local edits. */
  restoreDraft = (unitId: string, strokes: readonly InkStroke[], expectedRevision: number): boolean => {
    if (expectedRevision !== this.revision(unitId) || strokes.some(stroke => stroke.fragment.unitId !== unitId)) return false;
    this.#history.delete(unitId);
    this.#change(unitId, strokes);
    return true;
  };
  /** Coordinator hydration is authoritative only when no newer gesture is in progress. */
  syncDraft = (unitId: string, strokes: readonly InkStroke[]): boolean => {
    if (this.#gestureUnit === unitId) return false;
    if (sameInkStrokes(this.draftStrokes(unitId), strokes)) return true;
    return this.restoreDraft(unitId, strokes, this.revision(unitId));
  };
  canUndo = (unitId: string): boolean => !!this.#history.get(unitId)?.length;
  undo = (unitId: string): void => {
    if (this.#editAdmission && !this.#editAdmission(unitId)) return;
    this.finishGesture();
    const previous = this.#history.get(unitId)?.pop(); if (previous) { this.#change(unitId, previous); this.#notifyDraft(unitId); }
  };
  clearPage = (unitId: string, pageNumber: number): void => {
    if (this.#editAdmission && !this.#editAdmission(unitId)) return;
    this.finishGesture();
    const previous = this.draftStrokes(unitId);
    const next = previous.filter(stroke => stroke.fragment.pageNumber !== pageNumber);
    if (previous.length === next.length) return;
    this.#remember(unitId, previous);
    this.#change(unitId, next);
    this.#notifyDraft(unitId);
  };
  clear = (unitId: string, expectedRevision?: number): boolean => {
    if (expectedRevision === undefined && this.#editAdmission && !this.#editAdmission(unitId)) return false;
    if (expectedRevision !== undefined && expectedRevision !== this.revision(unitId)) return false;
    this.finishGesture();
    const previous = this.#strokes.get(unitId) ?? [];
    if (expectedRevision !== undefined) this.#history.delete(unitId);
    else if (previous.length) this.#remember(unitId, previous);
    if (previous.length) {
      this.#change(unitId, []);
      if (expectedRevision === undefined) this.#notifyDraft(unitId);
    }
    return true;
  };
  clearAll = (): void => {
    this.finishGesture();
    const cleared = [...this.#strokes].filter(([, strokes]) => strokes.length).map(([unitId]) => unitId);
    for (const unitId of cleared) this.#revisions.set(unitId, this.revision(unitId) + 1);
    this.#strokes.clear(); this.#history.clear(); this.#notify();
    for (const unitId of cleared) this.#notifyDraft(unitId);
  };
  exportPng = (unitId: string): Promise<ArrayBuffer> => {
    if (!this.#exporter) return Promise.reject(new Error("Question source unavailable"));
    return this.#exporter([...this.#paper.filter(s => s.fragment.unitId === unitId), ...this.draftStrokes(unitId).filter(s => isAnswerSheetFragment(s.fragment))], unitId);
  };
  begin(fragment: InkFragment, point: InkPoint, eraser = this.tool === "eraser"): Gesture | null {
    if (!this.enabled || !insideBox(point, fragment.box) || this.#gesture) return null;
    if (this.#editAdmission && !this.#editAdmission(fragment.unitId)) return null;
    const id = Symbol(); this.#gesture = id;
    const unit = fragment.unitId; this.#gestureUnit = unit;
    const original = this.#strokes.get(unit) ?? [];
    const pen = this.#penPreferences;
    const nib = pen.size / Math.max(fragment.width, fragment.height);
    const color = pen.color;
    const usePressure = pen.pressure && Number.isFinite(point.pressure);
    const normalize = (p: InkPoint, fallback = .5): InkPoint => usePressure
      ? { x: p.x, y: p.y, pressure: Number.isFinite(p.pressure) ? Math.max(0, Math.min(1, p.pressure!)) : fallback }
      : { x: p.x, y: p.y };
    let points: readonly InkPoint[] = [];
    let previous = normalize(point);
    let remembered = false;
    const active = () => this.#gesture === id;
    const finish = () => {
      if (!active()) return;
      this.#gesture = null; this.#gestureUnit = null;
      this.#finishGesture = null;
      if (!eraser && points.length > 1) {
        this.#revisions.set(unit, this.revision(unit) + 1);
        this.#notify();
      }
      if (remembered) this.#notifyDraft(unit);
    };
    // A second finger turns an in-progress stroke into a pinch. Restore the
    // pre-gesture ink (including erased strokes) without adding an undo step.
    const cancel = () => {
      if (!active()) return;
      this.#gesture = null; this.#gestureUnit = null;
      this.#finishGesture = null;
      if (remembered) {
        this.#history.get(unit)?.pop();
        this.#change(unit, original);
      }
    };
    const move = (next: InkPoint) => {
      if (!active() || !Number.isFinite(next.x) || !Number.isFinite(next.y)) return;
      next = normalize(next, previous.pressure);
      const inside = insideBox(next, fragment.box);
      const end = inside ? next : boundaryPoint(previous, next, fragment.box);
      const current = this.#strokes.get(unit) ?? [];
      if (!eraser && points.length && end.x === previous.x && end.y === previous.y && end.pressure === previous.pressure) { if (!inside) finish(); return; }
      const updated = eraser ? current.filter(s => s.fragment.pageNumber !== fragment.pageNumber || !touches(s, previous, end)) : [...original, { fragment, nib, color, smoothing: pen.smoothing, points: points = [...points, end] }];
      if (!eraser || updated.length !== current.length) {
        if (!remembered) { this.#remember(unit, original); remembered = true; }
        this.#change(unit, updated, !eraser && points.length > 1);
      }
      previous = end;
      if (!inside) finish();
    };
    this.#finishGesture = finish;
    move(point);
    return { active, move, finish, cancel };
  }
}

/** App owns the scope; page viewers subscribe to the same in-memory controller. */
export function useHandwriting(scopeKey: string): HandwritingController {
  const store = useMemo(() => new HandwritingController(), [scopeKey]);
  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return store;
}
