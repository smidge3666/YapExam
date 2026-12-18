import { expect, it } from "vitest";
import { createWheelZoom } from "./pdf-wheel-zoom.js";

const wheel = (deltaY: number, timeStamp = 1, deltaMode = 0, ctrlKey = true) => ({ deltaY, deltaMode, timeStamp, ctrlKey });
it("normalizes pixel, line and page movement and ignores invalid or unmodified deltas", () => {
  const zoom = createWheelZoom();
  expect(zoom(1, wheel(-100), 500)).toBe(1.1);
  expect(zoom(1, wheel(-120), 500)).toBe(1.12);
  expect(zoom(1, wheel(1, 2, 1), 500)).toBe(.99);
  expect(zoom(1, wheel(1, 3, 2), 500)).toBe(.85);
  for (const e of [wheel(0), wheel(NaN), wheel(100, 1, 0, false)]) expect(zoom(1, e, 500)).toBe(1);
  expect(zoom(1.95, wheel(-120), 500)).toBe(2);
  expect(zoom(.55, wheel(120), 500)).toBe(.5);
});
it("accumulates trackpad substeps and resets at idle or direction changes", () => {
  const zoom = createWheelZoom();
  for (let i = 0; i < 19; i++) expect(zoom(2, wheel(.5, i), 500)).toBe(2);
  expect(zoom(2, wheel(.5, 19), 500)).toBe(1.99);
  expect(zoom(1, wheel(-9, 20), 500)).toBe(1);
  expect(zoom(1, wheel(9, 21), 500)).toBe(1);
  expect(zoom(1, wheel(9, 300), 500)).toBe(1);
  expect(zoom(1, wheel(1, 301), 500)).toBe(.99);
});
