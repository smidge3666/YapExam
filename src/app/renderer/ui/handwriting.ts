import { useMemo, useSyncExternalStore } from "react";
import type { Box } from "@shared/analysis.js";

export type InkPoint = { x: number; y: number };
export type InkFragment = { unitId: string; pageNumber: number; box: Box; width: number; height: number };
export type InkStroke = { fragment: InkFragment; points: readonly InkPoint[] };
type Gesture = { move(point: InkPoint): void; finish(): void; active(): boolean };
type InkCanvas = Pick<HTMLCanvasElement, "width" | "height" | "getContext" | "toBlob">;
type CanvasFactory = (width: number, height: number) => InkCanvas;
const MAX_EDGE = 2048;
const MAX_BYTES = 4 * 1024 * 1024;
const NIB = 0.0035;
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
  return { x: from.x + dx * t, y: from.y + dy * t };
}

function sameFragment(a: InkFragment, b: InkFragment): boolean {
  return a.unitId === b.unitId && a.pageNumber === b.pageNumber && a.box.every((v, i) => v === b.box[i]);
}

function pointSegmentDistance(p: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Stroke eraser: an intersected pen stroke is removed as a whole; undo restores it. */
function touches(stroke: InkStroke, from: InkPoint, to: InkPoint): boolean {
  const { width, height } = stroke.fragment;
  const longest = Math.max(width, height);
  const scale = (p: InkPoint) => ({ x: p.x * width / longest, y: p.y * height / longest });
  const a = scale(from), b = scale(to);
  const radius = ERASER + NIB / 2;
  let previous = scale(stroke.points[0]!);
  for (const point of stroke.points) {
    const next = scale(point);
    // Sample the moving eraser segment so a quick diagonal movement still hits a crossing stroke.
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / radius));
    for (let i = 0; i <= steps; i++) {
      if (pointSegmentDistance({ x: a.x + (b.x - a.x) * i / steps, y: a.y + (b.y - a.y) * i / steps }, previous, next) <= radius) return true;
    }
    previous = next;
  }
  return false;
}

export function inkPageSize(width: number, height: number, edge = MAX_EDGE) {
  const scale = edge / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Render only ink and clip the entire nib to its originating question box. */
export function paintInk(ctx: CanvasRenderingContext2D, strokes: readonly InkStroke[], width: number, height: number): void {
  const nib = NIB * Math.max(width, height);
  for (const { fragment, points } of strokes) {
    const first = points[0];
    if (!first) continue;
    const [x, y, w, h] = fragment.box;
    ctx.save();
    ctx.beginPath(); ctx.rect(x * width, y * height, w * width, h * height); ctx.clip();
    ctx.fillStyle = ctx.strokeStyle = "#111111";
    ctx.lineWidth = nib; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.arc(first.x * width, first.y * height, nib / 2, 0, Math.PI * 2); ctx.fill();
    if (points.length > 1) {
      ctx.beginPath(); ctx.moveTo(first.x * width, first.y * height);
      for (const p of points.slice(1)) ctx.lineTo(p.x * width, p.y * height);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function defaultCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; return canvas;
}

/** Calculate page-local crop only from the requested unit's surviving ink. */
export async function exportInk(strokes: readonly InkStroke[], unitId: string, makeCanvas: CanvasFactory = defaultCanvas): Promise<ArrayBuffer> {
  const pages = new Map<number, InkStroke[]>();
  for (const stroke of strokes) {
    if (stroke.fragment.unitId !== unitId) continue;
    const list = pages.get(stroke.fragment.pageNumber) ?? [];
    list.push(stroke); pages.set(stroke.fragment.pageNumber, list);
  }
  if (!pages.size) throw new Error("No handwriting to read");
  const crops = [...pages.entries()].sort(([a], [b]) => a - b).map(([, list]) => {
    const { width, height } = inkPageSize(list[0]!.fragment.width, list[0]!.fragment.height);
    let left = width, top = height, right = 0, bottom = 0;
    const padding = Math.ceil(NIB * Math.max(width, height) * 2);
    for (const { fragment, points } of list) {
      const [x, y, w, h] = fragment.box;
      for (const p of points) {
        left = Math.min(left, Math.max(x * width, p.x * width - padding));
        top = Math.min(top, Math.max(y * height, p.y * height - padding));
        right = Math.max(right, Math.min((x + w) * width, p.x * width + padding));
        bottom = Math.max(bottom, Math.min((y + h) * height, p.y * height + padding));
      }
    }
    // Preserve a white margin around boundary-clipped nibs as well.
    left = Math.max(0, Math.floor(left) - padding); top = Math.max(0, Math.floor(top) - padding);
    right = Math.min(width, Math.ceil(right) + padding); bottom = Math.min(height, Math.ceil(bottom) + padding);
    return { list, width, height, left, top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
  });
  const gap = 16;
  const stackWidth = Math.max(...crops.map(c => c.w));
  const stackHeight = crops.reduce((sum, c) => sum + c.h, 0) + gap * (crops.length - 1);
  const scale = Math.min(1, MAX_EDGE / Math.max(stackWidth, stackHeight));
  const output = makeCanvas(Math.min(MAX_EDGE, Math.max(1, Math.ceil(stackWidth * scale))), Math.min(MAX_EDGE, Math.max(1, Math.ceil(stackHeight * scale))));
  const ctx = output.getContext("2d"); if (!ctx) throw new Error("Cannot render handwriting");
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, output.width, output.height);
  // Replay each page directly into its separate crop on the final canvas. No PDF pixels,
  // intermediate full-page allocations, display filters, or other units ever enter the PNG.
  let y = 0;
  for (const c of crops) {
    ctx.save(); ctx.scale(scale, scale); ctx.translate(0, y);
    ctx.beginPath(); ctx.rect(0, 0, c.w, c.h); ctx.clip();
    ctx.translate(-c.left, -c.top); paintInk(ctx, c.list, c.width, c.height); ctx.restore();
    y += c.h + gap;
  }
  const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(blob => blob ? resolve(blob) : reject(new Error("Cannot encode handwriting")), "image/png"));
  if (blob.size > MAX_BYTES) throw new Error("Handwriting image exceeds 4 MiB");
  return blob.arrayBuffer();
}

export class HandwritingController {
  enabled = false;
  tool: "pen" | "eraser" = "pen";
  #version = 0;
  #strokes = new Map<string, readonly InkStroke[]>();
  #history = new Map<string, (readonly InkStroke[])[]>();
  #revisions = new Map<string, number>();
  #listeners = new Set<() => void>();
  #gesture: symbol | null = null;
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  getSnapshot = () => this.#version;
  #notify() { this.#version++; for (const listener of this.#listeners) listener(); }
  #change(unitId: string, next: readonly InkStroke[]) {
    this.#strokes.set(unitId, next); this.#revisions.set(unitId, this.revision(unitId) + 1); this.#notify();
  }
  #remember(unitId: string, previous: readonly InkStroke[]) {
    const history = this.#history.get(unitId) ?? [];
    history.push(previous); this.#history.set(unitId, history);
  }
  setEnabled = (enabled: boolean) => { if (this.enabled !== enabled) { this.#gesture = null; this.enabled = enabled; this.#notify(); } };
  setTool = (tool: "pen" | "eraser") => { if (this.tool !== tool) { this.#gesture = null; this.tool = tool; this.#notify(); } };
  revision = (unitId: string): number => this.#revisions.get(unitId) ?? 0;
  hasInk = (unitId: string): boolean => !!this.#strokes.get(unitId)?.length;
  hasAnyInk = (): boolean => [...this.#strokes.values()].some(strokes => strokes.length > 0);
  strokes = (): readonly InkStroke[] => [...this.#strokes.values()].flat();
  canUndo = (unitId: string): boolean => !!this.#history.get(unitId)?.length;
  undo = (unitId: string): void => {
    this.#gesture = null;
    const previous = this.#history.get(unitId)?.pop(); if (previous) this.#change(unitId, previous);
  };
  clear = (unitId: string, expectedRevision?: number): boolean => {
    if (expectedRevision !== undefined && expectedRevision !== this.revision(unitId)) return false;
    this.#gesture = null;
    const previous = this.#strokes.get(unitId) ?? [];
    if (expectedRevision !== undefined) this.#history.delete(unitId);
    else if (previous.length) this.#remember(unitId, previous);
    if (previous.length) this.#change(unitId, []);
    return true;
  };
  clearAll = (): void => {
    this.#gesture = null;
    for (const [unitId, strokes] of this.#strokes) if (strokes.length) this.#revisions.set(unitId, this.revision(unitId) + 1);
    this.#strokes.clear(); this.#history.clear(); this.#notify();
  };
  exportPng = (unitId: string): Promise<ArrayBuffer> => exportInk(this.#strokes.get(unitId) ?? [], unitId);
  begin(fragment: InkFragment, point: InkPoint, eraser = this.tool === "eraser"): Gesture | null {
    if (!this.enabled || !insideBox(point, fragment.box) || this.#gesture) return null;
    const id = Symbol(); this.#gesture = id;
    const unit = fragment.unitId;
    const original = this.#strokes.get(unit) ?? [];
    let points: readonly InkPoint[] = [];
    let previous = point;
    let remembered = false;
    const active = () => this.#gesture === id;
    const finish = () => { if (active()) this.#gesture = null; };
    const move = (next: InkPoint) => {
      if (!active() || !Number.isFinite(next.x) || !Number.isFinite(next.y)) return;
      const inside = insideBox(next, fragment.box);
      const end = inside ? next : boundaryPoint(previous, next, fragment.box);
      const current = this.#strokes.get(unit) ?? [];
      if (!eraser && points.length && end.x === previous.x && end.y === previous.y) { if (!inside) finish(); return; }
      const updated = eraser ? current.filter(s => !sameFragment(s.fragment, fragment) || !touches(s, previous, end)) : [...original, { fragment, points: points = [...points, end] }];
      if (!eraser || updated.length !== current.length) {
        if (!remembered) { this.#remember(unit, original); remembered = true; }
        this.#change(unit, updated);
      }
      previous = end;
      if (!inside) finish();
    };
    move(point);
    return { active, move, finish };
  }
}

/** App owns the scope; page viewers subscribe to the same in-memory controller. */
export function useHandwriting(scopeKey: string): HandwritingController {
  const store = useMemo(() => new HandwritingController(), [scopeKey]);
  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return store;
}
