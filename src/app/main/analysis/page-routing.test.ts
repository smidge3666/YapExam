/**
 * Per-page routing on the real papers (contract §4.1, §6 `digitalTextRunMin`).
 *
 * The cutoff was justified at Gate 2 from `showText` counts over 95 pages, and Gate 3b-ii
 * is where a digital producer finally exists to route to. This suite re-measures the same
 * count on the same four papers and asserts the decision PER PAGE, so:
 *
 * - a watermark-only scan must never be routed to the digital path (it has 0–2 runs);
 * - every page of the digital scheme must be routed to the digital path;
 * - the mixed-document case is proven both ways in one run, because the four papers are
 *   one scanned question paper, one scanned question paper with a watermark, one scanned
 *   combined scheme, and one digital scheme.
 *
 * The owner's papers are gitignored, so the suite skips (and says so) without them.
 */

import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { decideApproach } from "./page-routing.js";

const PAPERS = [
  { path: "paper-pdfs/2026 Selangor Biologi K2 Skema.pdf", expect: "digital" as const, pages: 29 },
  { path: "paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf", expect: "vision" as const, pages: 29 },
  { path: "paper-pdfs/2026 Johor Muar Sejarah K2.pdf", expect: "vision" as const, pages: 12 },
  { path: "paper-pdfs/2026 Johor PG Sejarah K1 & K2 Skema.pdf", expect: "vision" as const, pages: 25 },
];

const hasPapers = PAPERS.every((paper) => existsSync(paper.path));

/** The renderer's own count: `showText` and `showSpacedText` operators per page. */
async function countTextRuns(path: string): Promise<number[]> {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)) });
  const document = await task.promise;
  const out: number[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const operators = await page.getOperatorList();
      let runs = 0;
      for (const fn of operators.fnArray) {
        if (fn === OPS.showText || fn === OPS.showSpacedText) runs += 1;
      }
      out.push(runs);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}

const producers = { vision: true, digital: true };

describe.skipIf(!hasPapers)("routing over the owner's four papers", () => {
  for (const paper of PAPERS) {
    it(`${paper.path.split("/").pop()} — ${paper.pages} pages all route to ${paper.expect}`, async () => {
      const runs = await countTextRuns(paper.path);
      expect(runs).toHaveLength(paper.pages);
      for (const [index, textRuns] of runs.entries()) {
        const decision = decideApproach({
          textRuns,
          digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
          producers,
        });
        expect(decision.approach, `page ${index + 1} with ${textRuns} text runs`).toBe(paper.expect);
      }
      // The measured band the cutoff sits in, restated so a reader does not have to trust
      // the historical table: digital pages are far above 20, watermarked scans far below.
      const lowest = Math.min(...runs);
      const highest = Math.max(...runs);
      if (paper.expect === "digital") {
        expect(lowest).toBeGreaterThan(ANALYSIS_CONFIG.digitalTextRunMin);
      } else {
        expect(highest).toBeLessThan(ANALYSIS_CONFIG.digitalTextRunMin);
      }
    }, 120_000);
  }

  it("a mixed run routes each paper its own way, with no page taking the wrong path", async () => {
    const decisions: { path: string; page: number; approach: string }[] = [];
    for (const paper of PAPERS) {
      const runs = await countTextRuns(paper.path);
      for (const [index, textRuns] of runs.entries()) {
        decisions.push({
          path: paper.path.split("/").pop() ?? paper.path,
          page: index + 1,
          approach: decideApproach({
            textRuns,
            digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
            producers,
          }).approach,
        });
      }
    }
    // 95 pages: 29 digital, 66 vision, measured. Neither group is empty, which is what makes
    // "mixed document" a measurement rather than a claim.
    expect(decisions).toHaveLength(95);
    expect(decisions.filter((decision) => decision.approach === "digital")).toHaveLength(29);
    expect(decisions.filter((decision) => decision.approach === "vision")).toHaveLength(66);
  }, 180_000);
});

describe("a build without a digital producer falls back, and says so", () => {
  it("a page above the threshold still routes to vision, with the reason recorded", () => {
    const decision = decideApproach({
      textRuns: 200,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      producers: { vision: true, digital: false },
    });
    expect(decision.approach).toBe("vision");
    expect(decision.reason).toBe("digital_path_not_built");
  });

  it("a page below the threshold routes to vision because it has no text layer", () => {
    const decision = decideApproach({
      textRuns: 2,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      producers,
    });
    expect(decision.approach).toBe("vision");
    expect(decision.reason).toBe("no_text_layer");
  });
});
