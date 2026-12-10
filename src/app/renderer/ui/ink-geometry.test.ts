import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { compileStroke, stabilizeStroke, toSvgPathData, paintCompiledStroke, strokeBounds } from "./ink-geometry.js";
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
