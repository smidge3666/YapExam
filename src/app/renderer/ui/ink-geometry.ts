import type { InkStroke } from "./handwriting.js";
import { DEFAULT_PEN_PREFERENCES } from "./pen-preferences.js";

export type Vec2 = { readonly x: number; readonly y: number };
export type QuadraticSegment = { readonly cx: number; readonly cy: number; readonly x: number; readonly y: number };
type Common = { readonly centerline: readonly Vec2[]; readonly maxRadius: number };
export type CompiledStroke = Common & (
  | { readonly kind: "dot"; readonly x: number; readonly y: number; readonly radius: number }
  | { readonly kind: "fixed"; readonly width: number; readonly start: Vec2; readonly quads: readonly QuadraticSegment[]; readonly end: Vec2 }
  | { readonly kind: "outline"; readonly start: Vec2; readonly quads: readonly QuadraticSegment[] }
);
type Sample = Vec2 & { pressure?: number };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const cache = new WeakMap<InkStroke, CompiledStroke>();
const bounds = new WeakMap<CompiledStroke, Bounds>();
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const mid = (a: Vec2, b: Vec2) => lerp(a, b, .5);
const quad = (control: Vec2, end: Vec2): QuadraticSegment => ({ cx: control.x, cy: control.y, ...end });
const direction = (a: Vec2, b: Vec2): Vec2 => { const d = dist(a, b); return d ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d } : { x: 1, y: 0 }; };
const normal = (t: Vec2): Vec2 => ({ x: -t.y, y: t.x });
const offset = (p: Vec2, n: Vec2, r: number): Vec2 => ({ x: p.x + n.x * r, y: p.y + n.y * r });
export function pressureWidth(pressure?: number): number {
  return Number.isFinite(pressure) ? .3 + 1.4 * clamp(pressure!, 0, 1) : 1;
}
export function stabilizeStroke(stroke: InkStroke): Sample[] {
  const { width, height } = stroke.fragment;
  const s = clamp(stroke.smoothing ?? DEFAULT_PEN_PREFERENCES.smoothing, 0, 100) / 100;
  const raw = stroke.points.map(p => ({ x: p.x * width, y: p.y * height, pressure: p.pressure }));
  if (!raw.length) return [];
  const minDist = s ? Math.max(.35, (stroke.nib ?? .0035) * Math.max(width, height) * .12) : 0;
  const kept = [raw[0]!];
  for (let i = 1; i < raw.length; i++) {
    const p = raw[i]!, last = kept.at(-1)!;
    if (i === raw.length - 1 || (dist(p, last) > minDist)) {
      if (dist(p, last) === 0) {
        if (kept.length > 1) kept[kept.length - 1] = p;
        else if (p.pressure !== last.pressure) kept.push(p);
      }
      else kept.push(p);
    }
  }
  if (!s || kept.length <= 2) return kept;
  const result = [kept[0]!], alpha = 1 - .65 * s, pAlpha = 1 - .5 * s;
  for (let i = 1; i < kept.length; i++) {
    const p = kept[i]!, prev = result.at(-1)!;
    const position = i === kept.length - 1 ? p : lerp(prev, p, alpha);
    const pressure = p.pressure === undefined ? undefined : (prev.pressure ?? p.pressure) + (p.pressure - (prev.pressure ?? p.pressure)) * pAlpha;
    result.push({ ...position, pressure });
  }
  return result;
}
function arc(p: Vec2, r: number, start: number, sweep: number, steps = 8): Vec2[] {
  return Array.from({ length: steps + 1 }, (_, i) => offset(p, { x: Math.cos(start + sweep * i / steps), y: Math.sin(start + sweep * i / steps) }, r));
}
// Flatten the actual midpoint curves for eraser intersection, not raw pointer samples.
function flatten(start: Vec2, quads: readonly QuadraticSegment[], end: Vec2): Vec2[] {
  const result = [start];
  let a = start;
  for (const q of quads) {
    const c = { x: q.cx, y: q.cy };
    const steps = Math.max(1, Math.ceil(Math.sqrt(dist(c, mid(a, q)) / .1)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      result.push(lerp(lerp(a, c, t), lerp(c, q, t), t));
    }
    a = q;
  }
  if (dist(result.at(-1)!, end)) result.push(end);
  return result;
}
export function compileStroke(stroke: InkStroke): CompiledStroke {
  const cached = cache.get(stroke); if (cached) return cached;
  const p = stabilizeStroke(stroke);
  if (!p.length) throw new Error("Cannot compile empty ink stroke");
  const first = p[0]!, last = p.at(-1)!;
  const nib = (stroke.nib ?? .0035) * Math.max(stroke.fragment.width, stroke.fragment.height);
  const radii = p.map(v => nib * pressureWidth(v.pressure) / 2);
  const maxRadius = radii.reduce((a, b) => Math.max(a, b), 0);
  const smooth = (stroke.smoothing ?? DEFAULT_PEN_PREFERENCES.smoothing) > 0;
  const quads = p.slice(1, -1).map((v, i) => quad(smooth ? v : mid(p[i]!, v), smooth ? mid(v, p[i + 2]!) : v));
  const centerline = flatten(first, quads, last);
  let compiled: CompiledStroke;
  if (p.length === 1 || p.every(v => !dist(first, v))) {
    compiled = { kind: "dot", x: first.x, y: first.y, radius: maxRadius, centerline, maxRadius };
  } else if (radii.every(r => r === radii[0])) {
    compiled = { kind: "fixed", width: radii[0]! * 2, start: first, quads, end: last, centerline, maxRadius };
  } else {
    const left: Vec2[] = [], right: Vec2[] = [];
    const firstT = direction(first, p[1]!), lastT = direction(p[p.length - 2]!, last);
    for (let i = 0; i < p.length; i++) {
      const v = p[i]!, r = radii[i]!;
      const incoming = i ? direction(p[i - 1]!, v) : firstT;
      const outgoing = i + 1 < p.length ? direction(v, p[i + 1]!) : lastT;
      const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
      if (dot < -.2) {
        const angle = Math.atan2(incoming.y, incoming.x);
        const turn = Math.atan2(incoming.x * outgoing.y - incoming.y * outgoing.x, dot);
        left.push(...arc(v, r, angle + Math.PI / 2, turn));
        right.push(...arc(v, r, angle - Math.PI / 2, turn));
      } else {
        const tangent = direction({ x: 0, y: 0 }, { x: incoming.x + outgoing.x, y: incoming.y + outgoing.y });
        const n = normal(tangent);
        left.push(offset(v, n, r)); right.push(offset(v, n, -r));
      }
    }
    const tail = arc(last, radii.at(-1)!, Math.atan2(lastT.y, lastT.x) + Math.PI / 2, -Math.PI).slice(1, -1);
    const head = arc(first, radii[0]!, Math.atan2(firstT.y, firstT.x) - Math.PI / 2, -Math.PI).slice(1, -1);
    const vertices = [...left, ...tail, ...right.reverse(), ...head];
    compiled = { kind: "outline", start: mid(vertices.at(-1)!, vertices[0]!), quads: vertices.map((v, i) => quad(v, mid(v, vertices[(i + 1) % vertices.length]!))), centerline, maxRadius };
  }
  cache.set(stroke, compiled);
  return compiled;
}
export function strokeBounds(compiled: CompiledStroke): Bounds {
  const cached = bounds.get(compiled); if (cached) return cached;
  const r = compiled.maxRadius;
  const result = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of compiled.centerline) {
    result.minX = Math.min(result.minX, p.x - r); result.minY = Math.min(result.minY, p.y - r);
    result.maxX = Math.max(result.maxX, p.x + r); result.maxY = Math.max(result.maxY, p.y + r);
  }
  // Outline control points are conservative bounds even at very sharp joins.
  if (compiled.kind === "outline" || compiled.kind === "fixed") for (const q of compiled.quads) {
    const pad = compiled.kind === "fixed" ? r : 0;
    result.minX = Math.min(result.minX, q.cx-pad, q.x-pad); result.minY = Math.min(result.minY, q.cy-pad, q.y-pad);
    result.maxX = Math.max(result.maxX, q.cx+pad, q.x+pad); result.maxY = Math.max(result.maxY, q.cy+pad, q.y+pad);
  }
  bounds.set(compiled, result); return result;
}
const fmt = (n: number) => String(Number(n.toFixed(2)));
const xy = (p: Vec2) => fmt(p.x) + " " + fmt(p.y);
export function toSvgPathData(c: CompiledStroke): string {
  if (c.kind === "dot") {
    const l = xy({ x: c.x - c.radius, y: c.y }), r = xy({ x: c.x + c.radius, y: c.y });
    const arc = " A " + fmt(c.radius) + " " + fmt(c.radius) + " 0 1 0 ";
    return "M " + l + arc + r + arc + l + " Z";
  }
  return "M " + xy(c.start) + c.quads.map(q => " Q " + fmt(q.cx) + " " + fmt(q.cy) + " " + xy(q)).join("") + (c.kind === "fixed" ? " L " + xy(c.end) : " Z");
}
export function paintCompiledStroke(ctx: CanvasRenderingContext2D, c: CompiledStroke, color: string, scaleX = 1, scaleY = 1): void {
  ctx.save(); ctx.scale(scaleX, scaleY); ctx.fillStyle = ctx.strokeStyle = color;
  ctx.beginPath();
  if (c.kind === "dot") { ctx.arc(c.x, c.y, c.radius, 0, 2 * Math.PI); ctx.fill(); }
  else {
    ctx.moveTo(c.start.x, c.start.y);
    for (const q of c.quads) ctx.quadraticCurveTo(q.cx, q.cy, q.x, q.y);
    if (c.kind === "fixed") { ctx.lineTo(c.end.x, c.end.y); ctx.lineWidth = c.width; ctx.lineCap = ctx.lineJoin = "round"; ctx.stroke(); }
    else { ctx.closePath(); ctx.fill("nonzero"); }
  }
  ctx.restore();
}
