import { describe, expect, it } from "vitest";
import { regionHorizontalScroll, regionRevealOffset, regionRevealOffsetForSpan } from "./region-framing.js";

describe("regionRevealOffset", () => {
  it("centres a fitting region and top-aligns tall and explicitly top-aligned regions with live dimensions", () => {
    const region = { bottom: .5, bottomOffset: 200 };
    expect(regionRevealOffset(.3, 20, region, 1000, 800)).toBeCloseTo(210);
    expect(regionRevealOffset(.3, 20, region, 2000, 800)).toBeCloseTo(110);
    expect(regionRevealOffset(.3, 20, region, 1000, 600)).toBeCloseTo(110);
    expect(regionRevealOffset(.3, 20, region, 4000, 800)).toBe(20);
    expect(regionRevealOffset(.3, 20, {...region, align:"top"}, 1000, 800)).toBe(20);
    expect(regionRevealOffset(.3, 100, {bottom:.5,bottomOffset:1000}, 1000, 120)).toBe(100);
    for (const bottom of [NaN, Infinity, .2]) expect(regionRevealOffset(.3, 20, {bottom}, 1000, 800)).toBe(20);
    expect(regionRevealOffset(.3, 20, region, 0, 800)).toBe(20);
    expect(regionRevealOffset(.3, 20, region, 1000, -1)).toBe(20);
    expect(regionRevealOffset(undefined, 20, region, 1000, 800)).toBe(20);
    expect(regionRevealOffset(.3, 20, undefined, 1000, 800)).toBe(20);
  });
  it("centres fitting spans and pins overflowing choices to the bottom clearance", () => {
    const region = {bottom:.875, bottomOffset:150, overflow:"bottom"} as const;
    for (const height of [400, 800, 1200]) {
      const y = regionRevealOffset(.125, 50, region, height, 800);
      const bottom = y + .75 * height;
      if (height === 400) expect(y - 50).toBe(650 - bottom);
      else expect(bottom).toBe(650);
    }
    expect(regionRevealOffset(.125, 50, {...region, align:"top"}, 1200, 800)).toBe(50);
    expect(regionRevealOffset(.125, 50, {...region, bottomOffset:999}, 1200, 800)).toBe(320 - 900);
  });
  it("preserves written offsets and fails safely on nonfinite geometry", () => {
    expect(regionRevealOffset(.25, 400, {left:.2,right:.5}, 1000, 800)).toBe(400);
    for (const bad of [NaN, Infinity]) {
      expect(regionRevealOffset(.25, 40, {bottom:.5}, bad, 800)).toBe(40);
      expect(regionRevealOffset(.25, 40, {bottom:.5}, 1000, bad)).toBe(40);
      expect(regionRevealOffset(bad, 40, {bottom:.5}, 1000, 800)).toBe(40);
    }
  });
  it("centres a cross-page pixel span when it fits and respects top/bottom overflow when tall", () => {
    expect(regionRevealOffsetForSpan(300, 40, { bottomOffset: 100, overflow: "bottom" }, 740)).toBe(190);
    expect(regionRevealOffsetForSpan(700, 40, { bottomOffset: 100, overflow: "bottom" }, 740)).toBe(-60);
    expect(regionRevealOffsetForSpan(700, 40, { bottomOffset: 100, overflow: "top" }, 740)).toBe(40);
  });
});

describe("regionHorizontalScroll", () => {
  it("uses page-specific origins and widths and clamps to both edges", () => {
    expect(regionHorizontalScroll(216, 800, 400, 832, .25, .5)).toBe(316);
    expect(regionHorizontalScroll(16, 1200, 400, 832, 0, .1)).toBe(0);
    expect(regionHorizontalScroll(16, 1200, 400, 832, .9, 1)).toBe(832);
    expect(regionHorizontalScroll(16, 368, 400, 0, .9, 1)).toBe(0);
  });
  it("skips absent, inverted or invalid targets", () => {
    const x = regionHorizontalScroll;
    for (const value of [x(0,100,50,50), x(0,100,50,50,.1), x(0,100,50,50,.6,.4),
      x(0,100,50,50,NaN,.5), x(0,100,50,50,.5,Infinity), x(NaN,100,50,50,0,1),
      x(0,0,50,50,0,1), x(0,100,0,50,0,1), x(0,100,50,-1,0,1)]) expect(value).toBeNull();
  });
});
