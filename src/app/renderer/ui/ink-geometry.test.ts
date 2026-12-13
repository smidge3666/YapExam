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
  it("keeps historical rendering for saved strokes lacking a smoothing field", () => {
    const points = [{x:.1,y:.2},{x:.2,y:.3},{x:.4,y:.2},{x:.5,y:.4}];
    const historical = stroke(points, 50);
    const legacy = { ...historical, smoothing: undefined };
    expect(stabilizeStroke(legacy)).toEqual(stabilizeStroke(historical));
    expect(toSvgPathData(compileStroke(legacy))).toBe(toSvgPathData(compileStroke(historical)));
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
    expect(path).toMatch(/^M .* A .* Z$/); expect(path).not.toMatch(/NaN|Infinity/);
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

// Independent swept-disk oracle: minimize |pixel - center(t)|² - radius(t)²
// on each linear segment. A one-pixel inset excludes antialiasing boundaries.
const pixelStroke = (points: readonly (readonly [number, number, number])[], smoothing = 0) =>
  stroke(points.map(([x,y,pressure]) => ({ x: x / 600, y: y / 800, pressure })), smoothing);

async function checkSweptInk(input: InkStroke, label: string) {
  const compiled = compileStroke(input);
  expect(compiled.kind, label).toBe("outline");
  const spine = stabilizeStroke(input);
  const disks = spine.map(p => ({ x: p.x, y: p.y, r: 6 * (.3 + 1.4 * p.pressure!) }));
  const bounds = strokeBounds(compiled);
  expect(Object.values(bounds).every(Number.isFinite), label).toBe(true);
  const path = toSvgPathData(compiled);
  expect(path, label).not.toMatch(/NaN|Infinity/);
  const ctx = createCanvas(600, 800).getContext("2d");
  paintCompiledStroke(ctx as unknown as CanvasRenderingContext2D, compiled, "#111");
  const svgCtx = createCanvas(600, 800).getContext("2d");
  svgCtx.drawImage(await loadImage(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path fill="#111" fill-rule="nonzero" d="' + path + '"/></svg>'
  )), 0, 0);
  const minX = Math.floor(Math.min(...disks.map(p => p.x-p.r))) - 2;
  const minY = Math.floor(Math.min(...disks.map(p => p.y-p.r))) - 2;
  const maxX = Math.ceil(Math.max(...disks.map(p => p.x+p.r))) + 2;
  const maxY = Math.ceil(Math.max(...disks.map(p => p.y+p.r))) + 2;
  const width = maxX-minX, height = maxY-minY;
  const canvas = ctx.getImageData(minX,minY,width,height).data;
  const svg = svgCtx.getImageData(minX,minY,width,height).data;
  let interior = 0, canvasHoles = 0, svgHoles = 0, painted = 0, mismatch = 0, outsideBounds = 0;
  for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
    const i = ((y-minY)*width+x-minX)*4+3;
    const ca = canvas[i]!, sa = svg[i]!;
    if (ca > 128 || sa > 128) {
      painted++;
      if (x < Math.floor(bounds.minX) || x >= Math.ceil(bounds.maxX) || y < Math.floor(bounds.minY) || y >= Math.ceil(bounds.maxY))
        outsideBounds++;
    }
    if ((ca > 128) !== (sa > 128)) mismatch++;
    const inside = disks.slice(1).some((b,j) => {
      const a = disks[j]!, dx=b.x-a.x, dy=b.y-a.y, dr=b.r-a.r;
      const px=x+.5-a.x, py=y+.5-a.y, r=a.r-1;
      const aa=dx*dx+dy*dy-dr*dr;
      const bb=-2*(px*dx+py*dy+r*dr), cc=px*px+py*py-r*r;
      const t=aa>0 ? Math.max(0,Math.min(1,-bb/(2*aa))) : 0;
      return Math.min(cc,aa+bb+cc,(aa*t+bb)*t+cc) < 0;
    });
    if (inside) {
      interior++;
      if (ca < 128) canvasHoles++;
      if (sa < 128) svgHoles++;
    }
  }
  expect(interior, label).toBeGreaterThan(0);
  expect(canvasHoles, label + " Canvas interior holes").toBe(0);
  expect(svgHoles, label + " SVG interior holes").toBe(0);
  expect(outsideBounds, label + " pixels outside bounds").toBe(0);
  // For very small shapes a handful of boundary pixels can exceed 2% at 1x.
  // Compare subpixel coverage at 4x if necessary; the interior checks above remain 1x.
  if (mismatch / painted >= .02) {
    const scale = 4;
    const c = createCanvas(width*scale,height*scale).getContext("2d");
    c.translate(-minX*scale,-minY*scale);
    paintCompiledStroke(c as unknown as CanvasRenderingContext2D,compiled,"#111",scale,scale);
    const v = createCanvas(width*scale,height*scale).getContext("2d");
    v.drawImage(await loadImage(Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="'+width*scale+'" height="'+height*scale+'" viewBox="'+minX+' '+minY+' '+width+' '+height+'"><path fill="#111" fill-rule="nonzero" d="'+path+'"/></svg>'
    )),0,0);
    const a = c.getImageData(0,0,width*scale,height*scale).data, b = v.getImageData(0,0,width*scale,height*scale).data;
    painted = mismatch = 0;
    for (let i=3;i<a.length;i+=4) {
      if (a[i]!>128 || b[i]!>128) painted++;
      if ((a[i]!>128)!==(b[i]!>128)) mismatch++;
    }
  }
  expect(mismatch / painted, label + " raster parity").toBeLessThan(.02);
}

describe("issue #7 swept stylus ink", () => {
  it.each([0,50])("fills overlapping pressure strokes at smoothing %i", async smoothing => {
    const spiral = Array.from({length:32}, (_,i) => {
      const t=i*.42, r=3+i*.12;
      return [280+r*Math.cos(t), 240+r*Math.sin(t), .4+.6*(i%5)/4] as const;
    });
    const figureEight = Array.from({length:42}, (_,i) => {
      const t=i*2*Math.PI/41;
      return [280+22*Math.sin(t),240+12*Math.sin(2*t),i%2 ? 1 : .1] as const;
    });
    const scribble = Array.from({length:32}, (_,i) =>
      [260+(i%2)*34,230+i*.6,i%3 ? .9 : .15] as const);
    for (const [label, points] of [["spiral",spiral],["figure eight",figureEight],["scribble",scribble]] as const)
      await checkSweptInk(pixelStroke(points,smoothing), label);
    for (const angle of [140,170]) {
      const t=angle*Math.PI/180;
      await checkSweptInk(pixelStroke([[270,240,1],[280,240,1],[280+7*Math.cos(t),240+7*Math.sin(t),.4]],smoothing), "hairpin "+angle);
    }
  });
  it("paints complete disks during containment and near-containment pressure jumps", async () => {
    await checkSweptInk(pixelStroke([[270,240,0],[273,240,1]]), "growing");
    await checkSweptInk(pixelStroke([[270,240,1],[273,240,0],[276,240,1]]), "pressure wave");
    for (const gap of [8.40001,8.401,8.41,8.5]) {
      await checkSweptInk(pixelStroke([[270,240,0],[270+gap,240,1]]), "near containment "+gap);
      await checkSweptInk(pixelStroke([[270,240,1],[270+gap,240,0]]), "reverse near containment "+gap);
    }
  });
  it("retains solid ink across 50 deterministic randomized strokes", async () => {
    let seed = 0x713ab9;
    const random = () => ((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 2**32);
    for (let n=0;n<50;n++) {
      let x=280,y=240;
      const points = Array.from({length:18}, () => {
        const theta=random()*Math.PI*2, d=.2+random()*12;
        x+=d*Math.cos(theta); y+=d*Math.sin(theta);
        return [x,y,random()] as const;
      });
      await checkSweptInk(pixelStroke(points,n%2 ? 50 : 0), "seeded stroke "+n);
    }
  });
});
