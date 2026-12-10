import type { InkStroke } from "./handwriting.js";
import { DEFAULT_PEN_PREFERENCES } from "./pen-preferences.js";

export type Vec2 = { readonly x: number; readonly y: number };
type PathSegment = (Vec2 & { readonly kind: "line" }) | (Vec2 & { readonly kind: "quad"; readonly cx: number; readonly cy: number });
type Common = { readonly maxRadius: number };
export type CompiledStroke = Common & (
  | { readonly kind: "dot"; readonly x: number; readonly y: number; readonly radius: number }
  | { readonly kind: "fixed"; readonly width: number; readonly start: Vec2; readonly segments: readonly PathSegment[] }
  | { readonly kind: "outline"; readonly start: Vec2; readonly segments: readonly PathSegment[]; readonly spine: readonly Vec2[] }
);
type Sample = Vec2 & { pressure?: number };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const cache = new WeakMap<InkStroke, CompiledStroke>();
const bounds = new WeakMap<CompiledStroke, Bounds>();
const centerlines = new WeakMap<CompiledStroke, readonly Vec2[]>();
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const mid = (a: Vec2, b: Vec2) => lerp(a, b, .5);
const line = (end: Vec2): PathSegment => ({ kind: "line", x: end.x, y: end.y });
const quad = (control: Vec2, end: Vec2): PathSegment => ({ kind: "quad", cx: control.x, cy: control.y, x: end.x, y: end.y });
const direction = (a: Vec2, b: Vec2): Vec2 => { const d = dist(a, b); return d ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d } : { x: 1, y: 0 }; };
const normal = (t: Vec2): Vec2 => ({ x: -t.y, y: t.x });
const offset = (p: Vec2, n: Vec2, r: number): Vec2 => ({ x: p.x + n.x * r, y: p.y + n.y * r });
export function pressureWidth(pressure?: number): number {
  return Number.isFinite(pressure) ? .3 + 1.4 * clamp(pressure!, 0, 1) : 1;
}
// Stationary pressure changes can widen a dot, but must never introduce a zero tangent.
function appendDistinct(points: Sample[], p: Sample): void {
  const last = points.at(-1);
  if (!last || dist(last, p) > 0) points.push(p);
  else if (pressureWidth(p.pressure) > pressureWidth(last.pressure)) points[points.length - 1] = { ...last, pressure: p.pressure };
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
    if (i === raw.length - 1 || dist(p, last) > minDist || dist(p, last) === 0) appendDistinct(kept, p);
  }
  if (!s || kept.length <= 2) return kept;
  const result = [kept[0]!], alpha = 1 - .65 * s, pAlpha = 1 - .5 * s;
  for (let i = 1; i < kept.length; i++) {
    const p = kept[i]!, prev = result.at(-1)!;
    const position = i === kept.length - 1 ? p : lerp(prev, p, alpha);
    const pressure = p.pressure === undefined ? undefined : (prev.pressure ?? p.pressure) + (p.pressure - (prev.pressure ?? p.pressure)) * pAlpha;
    appendDistinct(result, { ...position, pressure });
  }
  return result;
}
// Round caps and joins use short quadratic arcs. Long spans remain straight:
// midpoint fitting across an entire sparse outline corner would cut off the ink.
function unit(angle: number): Vec2 { return { x: Math.cos(angle), y: Math.sin(angle) }; }
function appendArc(segments: PathSegment[], p: Vec2, r: number, start: number, sweep: number): void {
  if (Math.abs(sweep) < 1e-9) return;
  const steps = Math.ceil(Math.abs(sweep) / (Math.PI / 8));
  for (let i = 0; i < steps; i++) {
    const a = start + sweep * i / steps, b = start + sweep * (i + 1) / steps;
    const control = offset(p, unit((a + b) / 2), r / Math.cos((b - a) / 2));
    segments.push(quad(control, offset(p, unit(b), r)));
  }
}
function appendSide(segments: PathSegment[], p: readonly Vec2[], radii: readonly number[]): void {
  for (let i = 1; i < p.length; i++) {
    const v = p[i]!, r = radii[i]!, incoming = direction(p[i - 1]!, v);
    segments.push(line(offset(v, normal(incoming), r)));
    if (i < p.length - 1) {
      const outgoing = direction(v, p[i + 1]!);
      const cross = incoming.x * outgoing.y - incoming.y * outgoing.x;
      const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
      // At a reversal, signed zero must not choose the opposite cap winding.
      const turn = Math.abs(cross) < 1e-9 && dot < 0 ? -Math.PI : Math.atan2(cross, dot);
      appendArc(segments, v, r, Math.atan2(incoming.y, incoming.x) + Math.PI / 2, turn);
    }
  }
}
// Flatten fixed midpoint curves only when an eraser actually needs them.
function flatten(start: Vec2, segments: readonly PathSegment[]): Vec2[] {
  const result = [start];
  let a = start;
  for (const q of segments) {
    if (q.kind === "line") result.push(q);
    else {
      const c = { x: q.cx, y: q.cy };
      const steps = Math.max(1, Math.ceil(Math.sqrt(dist(c, mid(a, q)) / .1)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        result.push(lerp(lerp(a, c, t), lerp(c, q, t), t));
      }
    }
    a = q;
  }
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
  let compiled: CompiledStroke;
  if (p.length === 1) {
    compiled = { kind: "dot", x: first.x, y: first.y, radius: maxRadius, maxRadius };
  } else if (radii.every(r => r === radii[0])) {
    const segments = smooth
      ? [...p.slice(1, -1).map((v, i) => quad(v, mid(v, p[i + 2]!))), line(last)]
      : p.slice(1).map(line);
    compiled = { kind: "fixed", width: radii[0]! * 2, start: first, segments, maxRadius };
  } else {
    // Sweep the stabilized centerline with a tapered ribbon. Each vertex has
    // a round join for its actual turn angle, without a sharp angle threshold.
    const firstT = direction(first, p[1]!), lastT = direction(p[p.length - 2]!, last);
    const start = offset(first, normal(firstT), radii[0]!);
    const segments: PathSegment[] = [];
    appendSide(segments, p, radii);
    appendArc(segments, last, radii.at(-1)!, Math.atan2(lastT.y, lastT.x) + Math.PI / 2, -Math.PI);
    appendSide(segments, [...p].reverse(), [...radii].reverse());
    appendArc(segments, first, radii[0]!, Math.atan2(firstT.y, firstT.x) - Math.PI / 2, -Math.PI);
    compiled = { kind: "outline", start, segments, spine: p, maxRadius };
  }
  cache.set(stroke, compiled);
  return compiled;
}
export function strokeCenterline(compiled: CompiledStroke): readonly Vec2[] {
  if (compiled.kind === "outline") return compiled.spine;
  const cached = centerlines.get(compiled); if (cached) return cached;
  const result = compiled.kind === "dot" ? [{ x: compiled.x, y: compiled.y }] : flatten(compiled.start, compiled.segments);
  centerlines.set(compiled, result);
  return result;
}
export function strokeBounds(compiled: CompiledStroke): Bounds {
  const cached = bounds.get(compiled); if (cached) return cached;
  const result = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const include = (p: Vec2, pad: number) => {
    result.minX = Math.min(result.minX, p.x - pad); result.minY = Math.min(result.minY, p.y - pad);
    result.maxX = Math.max(result.maxX, p.x + pad); result.maxY = Math.max(result.maxY, p.y + pad);
  };
  if (compiled.kind === "dot") include(compiled, compiled.radius);
  else {
    const pad = compiled.kind === "fixed" ? compiled.maxRadius : 0;
    // A quadratic is contained by its control hull. No flattening for AABB rejection.
    include(compiled.start, pad);
    for (const q of compiled.segments) {
      include(q, pad);
      if (q.kind === "quad") include({ x: q.cx, y: q.cy }, pad);
    }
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
  return "M " + xy(c.start) + c.segments.map(q => q.kind === "line" ? " L " + xy(q) : " Q " + fmt(q.cx) + " " + fmt(q.cy) + " " + xy(q)).join("") + (c.kind === "outline" ? " Z" : "");
}
export function paintCompiledStroke(ctx: CanvasRenderingContext2D, c: CompiledStroke, color: string, scaleX = 1, scaleY = 1): void {
  ctx.save(); ctx.scale(scaleX, scaleY); ctx.fillStyle = ctx.strokeStyle = color;
  ctx.beginPath();
  if (c.kind === "dot") { ctx.arc(c.x, c.y, c.radius, 0, 2 * Math.PI); ctx.fill(); }
  else {
    ctx.moveTo(c.start.x, c.start.y);
    for (const q of c.segments) {
      if (q.kind === "line") ctx.lineTo(q.x, q.y);
      else ctx.quadraticCurveTo(q.cx, q.cy, q.x, q.y);
    }
    if (c.kind === "fixed") { ctx.lineWidth = c.width; ctx.lineCap = ctx.lineJoin = "round"; ctx.stroke(); }
    else { ctx.closePath(); ctx.fill("nonzero"); }
  }
  ctx.restore();
}
