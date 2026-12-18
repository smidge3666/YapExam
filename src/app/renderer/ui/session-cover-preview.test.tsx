import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { COVER_UNIT_ID } from "@shared/cover-preview.js";
import { CoverInkOverlay } from "./SessionCoverPreview.js";
import type { InkStroke } from "./handwriting.js";
import { compileStroke, toSvgPathData } from "./ink-geometry.js";

const stroke: InkStroke = {
  fragment: { unitId: COVER_UNIT_ID, pageNumber: 1, box: [0, 0, 1, 1], width: 800, height: 500 },
  points: [{ x: .2, y: .2 }, { x: .8, y: .6 }],
  color: "#dd2222",
  nib: .01,
};

describe("sidebar cover ink", () => {
  it("uses the original landscape page geometry and the same compiled stroke as the viewer", () => {
    const markup = renderToStaticMarkup(<CoverInkOverlay width={800} height={500} strokes={[stroke, { ...stroke, fragment: { ...stroke.fragment, pageNumber: 2 } }]} />);
    expect(markup.match(/<path/g)).toHaveLength(1);
    expect(markup).toContain('viewBox="0 0 800 500"');
    expect(markup).toContain(`d="${toSvgPathData(compileStroke(stroke))}"`);
    expect(markup).toContain('stroke="#dd2222"');
    expect(markup).toContain('stroke-linecap="round"');
  });

  it("paints pressure ink as filled geometry and excludes answer ink and mismatched pages", () => {
    const pressure: InkStroke = { ...stroke, points: [{ x: .1, y: .2, pressure: .1 }, { x: .5, y: .3, pressure: .9 }] };
    const answer: InkStroke = { ...stroke, fragment: { ...stroke.fragment, unitId: "question" }, color: "#abcdef" };
    const mismatched: InkStroke = { ...stroke, fragment: { ...stroke.fragment, width: 500, height: 800 }, color: "#123456" };
    const markup = renderToStaticMarkup(<CoverInkOverlay width={800} height={500} strokes={[pressure, answer, mismatched]} />);
    expect(markup).toContain('fill="#dd2222"');
    expect(markup).not.toContain("#abcdef");
    expect(markup).not.toContain("#123456");
    expect(renderToStaticMarkup(<CoverInkOverlay width={800} height={500} strokes={[]} />)).toBe("");
  });
});
