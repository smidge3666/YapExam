import type { InkStroke } from "./handwriting.js";
// Preserve the historical rendering of saved strokes that predate per-stroke smoothing.
const LEGACY_STROKE_SMOOTHING = 50;

export type Vec2 = { readonly x: number; readonly y: number };
type PathSegment = (Vec2 & { readonly kind: "line" }) | (Vec2 & { readonly kind: "quad"; readonly cx: number; readonly cy: number });
type DiskPrimitive = { readonly kind: "disk"; readonly x: number; readonly y: number; readonly r: number };
type CapsulePrimitive = {
  readonly kind: "capsule";
  readonly ax: number; readonly ay: number; readonly ra: number;
  readonly bx: number; readonly by: number; readonly rb: number;
  readonly theta: number; readonly alpha: number;
};
type OutlinePrimitive = DiskPrimitive | CapsulePrimitive;
type Common = { readonly maxRadius: number };
export type CompiledStroke = Common & (
  | { readonly kind: "dot"; readonly x: number; readonly y: number; readonly radius: number }
  | { readonly kind: "fixed"; readonly width: number; readonly start: Vec2; readonly segments: readonly PathSegment[] }
  | { readonly kind: "outline"; readonly primitives: readonly OutlinePrimitive[]; readonly spine: readonly Vec2[] }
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
  const s = clamp(stroke.smoothing ?? LEGACY_STROKE_SMOOTHING, 0, 100) / 100;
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
// Each convex subpath has the same winding, so overlapping ink cannot cancel.
const CONTAIN_EPS = 1e-4;
const MIN_TANGENT_CHORD = .02;
function buildOutlinePrimitives(p: readonly Vec2[], radii: readonly number[]): OutlinePrimitive[] {
  const primitives: OutlinePrimitive[] = [];
  const covered = new Uint8Array(p.length), needed = new Uint8Array(p.length);
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i]!, b = p[i + 1]!, ra = radii[i]!, rb = radii[i + 1]!;
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d <= Math.abs(ra - rb) + CONTAIN_EPS) {
      needed[ra >= rb ? i : i + 1] = 1;
      continue;
    }
    const alpha = Math.acos(clamp((ra - rb) / d, -1, 1));
    // Only discard a near-contained sliver. A very small nib alone is not containment.
    if (Math.min(ra, rb) * Math.sin(alpha) < MIN_TANGENT_CHORD &&
        d - Math.abs(ra - rb) < MIN_TANGENT_CHORD) {
      needed[ra >= rb ? i : i + 1] = 1;
      continue;
    }
    primitives.push({ kind: "capsule", ax: a.x, ay: a.y, ra, bx: b.x, by: b.y, rb, theta: Math.atan2(dy, dx), alpha });
    covered[i] = covered[i + 1] = 1;
  }
  for (let i = 0; i < p.length; i++) {
    if (needed[i] && !covered[i] && radii[i]! > 0)
      primitives.push({ kind: "disk", ...p[i]!, r: radii[i]! });
  }
  if (!primitives.length) {
    const i = radii.reduce((largest, r, j) => r > radii[largest]! ? j : largest, 0);
    primitives.push({ kind: "disk", ...p[i]!, r: radii[i]! });
  }
  return primitives;
}
function circlePoint(x: number, y: number, r: number, angle: number): Vec2 {
  return { x: x + r * Math.cos(angle), y: y + r * Math.sin(angle) };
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
  const smooth = (stroke.smoothing ?? LEGACY_STROKE_SMOOTHING) > 0;
  let compiled: CompiledStroke;
  if (p.length === 1) {
    compiled = { kind: "dot", x: first.x, y: first.y, radius: maxRadius, maxRadius };
  } else if (radii.every(r => r === radii[0])) {
    const segments = smooth
      ? [...p.slice(1, -1).map((v, i) => quad(v, mid(v, p[i + 2]!))), line(last)]
      : p.slice(1).map(line);
    compiled = { kind: "fixed", width: radii[0]! * 2, start: first, segments, maxRadius };
  } else {
    compiled = { kind: "outline", primitives: buildOutlinePrimitives(p, radii), spine: p, maxRadius };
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
  else if (compiled.kind === "outline") {
    for (const pr of compiled.primitives) {
      if (pr.kind === "disk") include(pr, pr.r);
      else {
        include({ x: pr.ax, y: pr.ay }, pr.ra);
        include({ x: pr.bx, y: pr.by }, pr.rb);
      }
    }
  } else {
    const pad = compiled.maxRadius;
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
function svgDisk(x: number, y: number, radius: number): string {
  const l = xy({ x: x - radius, y }), r = xy({ x: x + radius, y });
  const arc = " A " + fmt(radius) + " " + fmt(radius) + " 0 1 0 ";
  return "M " + l + arc + r + arc + l + " Z";
}
const outlineFmt = (n: number) => String(Number(n.toFixed(4)));
const outlineXY = (p: Vec2) => outlineFmt(p.x) + " " + outlineFmt(p.y);
function svgArc(x: number, y: number, r: number, start: number, sweep: number): string {
  // Split near-semicircles and long arcs to avoid rounded endpoints collapsing
  // a nearly full circle or ambiguously choosing its center.
  const steps = Math.abs(sweep) > Math.PI * .99 ? 2 : 1;
  let path = "";
  for (let i = 1; i <= steps; i++)
    path += " A " + outlineFmt(r) + " " + outlineFmt(r) + " 0 0 0 " + outlineXY(circlePoint(x, y, r, start + sweep * i / steps));
  return path;
}
export function toSvgPathData(c: CompiledStroke): string {
  if (c.kind === "dot") return svgDisk(c.x, c.y, c.radius);
  if (c.kind === "outline") return c.primitives.map(pr => {
    if (pr.kind === "disk") return "M " + outlineXY(circlePoint(pr.x, pr.y, pr.r, 0)) +
      svgArc(pr.x, pr.y, pr.r, 0, -Math.PI) +
      svgArc(pr.x, pr.y, pr.r, -Math.PI, -Math.PI) + " Z";
    const plus = pr.theta + pr.alpha, minus = pr.theta - pr.alpha;
    return "M " + outlineXY(circlePoint(pr.ax, pr.ay, pr.ra, plus)) +
      " L " + outlineXY(circlePoint(pr.bx, pr.by, pr.rb, plus)) +
      svgArc(pr.bx, pr.by, pr.rb, plus, -2 * pr.alpha) +
      " L " + outlineXY(circlePoint(pr.ax, pr.ay, pr.ra, minus)) +
      svgArc(pr.ax, pr.ay, pr.ra, minus, 2 * pr.alpha - 2 * Math.PI) + " Z";
  }).join(" ");
  return "M " + xy(c.start) + c.segments.map(q => q.kind === "line" ? " L " + xy(q) : " Q " + fmt(q.cx) + " " + fmt(q.cy) + " " + xy(q)).join("");
}
export function paintCompiledStroke(ctx: CanvasRenderingContext2D, c: CompiledStroke, color: string, scaleX = 1, scaleY = 1): void {
  ctx.save(); ctx.scale(scaleX, scaleY); ctx.fillStyle = ctx.strokeStyle = color;
  ctx.beginPath();
  if (c.kind === "dot") { ctx.arc(c.x, c.y, c.radius, 0, 2 * Math.PI); ctx.fill(); }
  else if (c.kind === "outline") {
    for (const pr of c.primitives) {
      if (pr.kind === "disk") {
        ctx.moveTo(pr.x + pr.r, pr.y);
        ctx.arc(pr.x, pr.y, pr.r, 0, -2 * Math.PI, true);
      } else {
        const plus = pr.theta + pr.alpha, minus = pr.theta - pr.alpha;
        const a = circlePoint(pr.ax, pr.ay, pr.ra, plus);
        const b = circlePoint(pr.bx, pr.by, pr.rb, plus);
        const end = circlePoint(pr.ax, pr.ay, pr.ra, minus);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.arc(pr.bx, pr.by, pr.rb, plus, minus, true);
        ctx.lineTo(end.x, end.y);
        ctx.arc(pr.ax, pr.ay, pr.ra, minus, plus - 2 * Math.PI, true);
      }
      ctx.closePath();
    }
    ctx.fill("nonzero");
  } else {
    ctx.moveTo(c.start.x, c.start.y);
    for (const q of c.segments) {
      if (q.kind === "line") ctx.lineTo(q.x, q.y);
      else ctx.quadraticCurveTo(q.cx, q.cy, q.x, q.y);
    }
    ctx.lineWidth = c.width; ctx.lineCap = ctx.lineJoin = "round"; ctx.stroke();
  }
  ctx.restore();
}
