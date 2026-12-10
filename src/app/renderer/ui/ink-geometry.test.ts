import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { compileStroke, stabilizeStroke, toSvgPathData, paintCompiledStroke, strokeBounds, strokeCenterline } from "./ink-geometry.js";
import type { InkStroke, InkPoint } from "./handwriting.js";

const stroke = (points: InkPoint[], smoothing = 50): InkStroke => ({
  fragment: { unitId: "a", pageNumber: 1, box: [0, 0, 1, 1], width: 600, height: 800 },
  nib: 12 / 800, points, smoothing,
});
describe("shared vector geometry", () => {
  it("preserves exact endpoints and reduces jitter, with zero smoothing passing through", () => {
    const points = [{x:.1,y:.2},{x:.1001,y:.2001},{x:.2,y:.22},{x:.3,y:.18},{x:.4,y:.22},{x:.5,y:.2}];
    const raw = stabilizeStroke(stroke(points, 0));
    expect(raw.map(({x,y})=>[x,y])).toEqual(points.map(p=>[p.x*600,p.y*800]));
    const jitter = (p: ReturnType<typeof stabilizeStroke>) => p.reduce((n,v,i)=>n+(i?Math.abs(v.y-p[i-1]!.y):0),0);
    const medium = stabilizeStroke(stroke(points, 50)), high = stabilizeStroke(stroke(points, 100));
    for (const result of [medium, high]) {
      expect(result[0]).toEqual(raw[0]); expect(result.at(-1)).toEqual(raw.at(-1));
      expect(result.length).toBeLessThan(raw.length);
    }
    expect(jitter(medium)).toBeLessThan(jitter(raw));
    expect(jitter(high)).toBeLessThan(jitter(medium));
  });
  it("compiles a circle and fixed quadratic curves, caching immutable strokes", () => {
    const dot = compileStroke(stroke([{x:.2,y:.3}]));
    expect(dot.kind).toBe("dot"); expect(toSvgPathData(dot)).toMatch(/^M .* A .* Z$/);
    const line = stroke([{x:.2,y:.3},{x:.3,y:.4},{x:.4,y:.3}]);
    const fixed = compileStroke(line);
    expect(fixed.kind).toBe("fixed"); expect(toSvgPathData(fixed)).toContain(" Q ");
    expect(compileStroke(line)).toBe(fixed);
  });
  it("produces a finite closed tapered outline even at a reversal", () => {
    const hairpin = compileStroke(stroke([{x:.2,y:.3,pressure:0},{x:.5,y:.3,pressure:.5},{x:.2,y:.3,pressure:1}],0));
    expect(hairpin.kind).toBe("outline");
    const path = toSvgPathData(hairpin);
    expect(path).toMatch(/^M .* Q .* Z$/); expect(path).not.toMatch(/NaN|Infinity/);
    const b = strokeBounds(hairpin);
    expect(b.maxY-b.minY).toBeLessThan(30);
    expect(b.maxX-b.minX).toBeLessThan(205);
  });
  it.each([
    [120, 240, 300, 240],
    [300, 240, 120, 240],
    [240, 120, 240, 300],
    [240, 300, 240, 120],
  ])("fills the exact reversal tip from (%i,%i) to (%i,%i)", async (sx, sy, x, y) => {
    const input = stroke([{x:sx/600,y:sy/800,pressure:0},
      {x:x/600,y:y/800,pressure:.5},{x:sx/600,y:sy/800,pressure:1}],0);
    const c = compileStroke(input);
    const canvas = createCanvas(600,800), ctx = canvas.getContext("2d");
    paintCompiledStroke(ctx as unknown as CanvasRenderingContext2D,c,"#111111");
    const dx = Math.sign(x-sx), dy = Math.sign(y-sy);
    const image = await loadImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path d="'+toSvgPathData(c)+'" fill="#111111"/></svg>'));
    const svgCtx = createCanvas(600,800).getContext("2d");
    svgCtx.drawImage(image,0,0);
    for (const renderer of [ctx,svgCtx]) {
      for (let d=-4;d<=4;d++) {
        expect(renderer.getImageData(x+dx*d,y+dy*d,1,1).data[3], "tip offset "+d).toBeGreaterThan(128);
      }
    }
  });
  it("preserves sparse pressure corners on both sides of the old turn threshold", () => {
    const canvas = createCanvas(600,800), ctx = canvas.getContext("2d");
    let previousArea: number | undefined;
    for (const degrees of [90, 95, 100, 101, 102, 104, 106, 120, 180]) {
      const angle = degrees * Math.PI / 180;
      const input = stroke([{x:120/600,y:240/800,pressure:.2},
        {x:300/600,y:240/800,pressure:.65},
        {x:(300+160*Math.cos(angle))/600,y:(240+160*Math.sin(angle))/800,pressure:1}],0);
      const c = compileStroke(input);
      expect(c.kind).toBe("outline");
      expect(toSvgPathData(c)).toContain(" L ");
      expect(strokeCenterline(c).map(({x,y})=>[x,y])).toEqual(input.points.map(p=>[p.x*600,p.y*800]));
      ctx.clearRect(0,0,600,800);
      paintCompiledStroke(ctx as unknown as CanvasRenderingContext2D,c,"#111111");
      // Sample the corner and the approach/departure, not just the bounding box.
      for (let d=0;d<=40;d+=2) {
        expect(ctx.getImageData(300-d,240,1,1).data[3], "approach "+degrees+" / "+d).toBeGreaterThan(128);
        expect(ctx.getImageData(Math.round(300+d*Math.cos(angle)),Math.round(240+d*Math.sin(angle)),1,1).data[3], "departure "+degrees+" / "+d).toBeGreaterThan(128);
      }
      const local=ctx.getImageData(288,228,25,25).data;
      const area=[...local].filter((v,i)=>i%4===3&&v>128).length;
      if (previousArea !== undefined && degrees <= 106) expect(Math.abs(area-previousArea)).toBeLessThan(35);
      previousArea=area;
    }
  });
  it("keeps smoothed sparse outline corners on the stabilized spine", () => {
    const canvas = createCanvas(600,800), ctx=canvas.getContext("2d");
    for (const smoothing of [50,100]) {
      const input=stroke([{x:.2,y:.2,pressure:.2},{x:.6,y:.2,pressure:.8},{x:.6,y:.6,pressure:1}],smoothing);
      const c=compileStroke(input);
      const center=strokeCenterline(c);
      expect(center).toEqual(stabilizeStroke(input));
      ctx.clearRect(0,0,600,800);
      paintCompiledStroke(ctx as unknown as CanvasRenderingContext2D,c,"#111111");
      for(const p of center) expect(ctx.getImageData(Math.round(p.x),Math.round(p.y),1,1).data[3]).toBeGreaterThan(128);
    }
  });
  it("deduplicates coincident stabilized points and keeps stationary pressure finite", () => {
    const input = stroke([{x:0,y:0,pressure:0},{x:.5,y:0,pressure:.5},{x:.175,y:0,pressure:1}],100);
    const center = stabilizeStroke(input);
    expect(center).toHaveLength(2);
    expect(center.at(-1)?.x).toBeCloseTo(105);
    expect(toSvgPathData(compileStroke(input))).not.toMatch(/NaN|Infinity/);
    const dot=compileStroke(stroke([{x:.2,y:.3,pressure:0},{x:.2,y:.3,pressure:1}],0));
    expect(dot.kind).toBe("dot");
    expect(dot.maxRadius).toBeCloseTo(10.2);
  });
  it("uses compact line commands at zero smoothing and caches lazy fixed centerlines", () => {
    const points=[{x:.2,y:.3},{x:.3,y:.4},{x:.4,y:.3}];
    const raw=compileStroke(stroke(points,0));
    expect(toSvgPathData(raw)).not.toContain(" Q ");
    expect(strokeCenterline(raw).map(({x,y})=>[x,y])).toEqual(points.map(p=>[p.x*600,p.y*800]));
    const smooth=compileStroke(stroke(points,50));
    expect(toSvgPathData(smooth)).toContain(" Q ");
    const flattened=strokeCenterline(smooth);
    expect(flattened.length).toBeGreaterThan(points.length);
    expect(strokeCenterline(smooth)).toBe(flattened);
  });
  it("renders the same taper and bounds via SVG and Canvas", async () => {
    const c = compileStroke(stroke([{x:.2,y:.3,pressure:0},{x:.6,y:.3,pressure:1}]));
    const canvas = createCanvas(600,800), ctx = canvas.getContext("2d");
    paintCompiledStroke(ctx as unknown as CanvasRenderingContext2D,c,"#cc2222");
    const count = (x:number) => [...ctx.getImageData(x,220,1,40).data].filter((v,i)=>i%4===3&&v>128).length;
    expect(count(355)).toBeGreaterThan(count(125)+5);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path fill="#cc2222" d="'+toSvgPathData(c)+'"/></svg>';
    const image = await loadImage(Buffer.from(svg));
    const other = createCanvas(600,800), otherCtx = other.getContext("2d"); otherCtx.drawImage(image,0,0);
    const pixels = ctx.getImageData(0,0,600,800).data, svgPixels = otherCtx.getImageData(0,0,600,800).data;
    let painted=0, differences=0;
    const b=strokeBounds(c);
    for(let i=3;i<pixels.length;i+=4){
      if(pixels[i]!>128){painted++; const x=((i-3)/4)%600,y=Math.floor((i-3)/4/600);expect(x).toBeGreaterThanOrEqual(Math.floor(b.minX));expect(x).toBeLessThanOrEqual(Math.ceil(b.maxX));expect(y).toBeGreaterThanOrEqual(Math.floor(b.minY));expect(y).toBeLessThanOrEqual(Math.ceil(b.maxY));}
      if((pixels[i]!>128)!==(svgPixels[i]!>128)) differences++;
    }
    expect(painted).toBeGreaterThan(100); expect(differences/painted).toBeLessThan(.03);
  });
});
