import { describe, expect, it } from "vitest";
import type { Observation, PaperSlot, Box } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type ManifestDoc, type PageDoc } from "./analysis-docs.js";
import { bindPageObservation } from "./page-validation.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { verifyStructure } from "./paper-structure-validation.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import { linksForVisual, paperSchemeContext } from "../grading/grade-task.js";
import { pageKeyFor } from "./run-manifest.js";

const runId = "addmath-v5-regression";
const observation = (printedLabel: string | null, markdown: string, box: Box,
  options: Partial<Observation> = {}): Observation => ({
  printedLabel, markdown, box, kind: "text", marks: null,
  requiresVisualGrading: false, figureRefs: [], ...options,
});
function page(slot: PaperSlot, pageNumber: number, fragments: Observation[]): PageDoc {
  const pageKey = pageKeyFor(slot, pageNumber);
  return {
    ...PageAnalysisDoc.definition.initial(pageKey),
    pageKey, slot, pageNumber, runId, attempts: 1,
    status: "committed", committedAt: 100, producer: fragments.length ? "vision" : "local_blank",
    pageKind: fragments.length ? slot : "cover_or_blank",
    extractionVersion: 4, error: null,
    observation: bindPageObservation({ version: 4, fragments, figures: [] },
      { runId, slot, pageNumber, attempt: 1 }),
  };
}

describe("Stage 2 v5 Addmath-pattern regression", () => {
  it("includes only committed scheme Markdown from this run in physical page order", () => {
    const first = page("scheme", 2, [
      observation(null, "Shared instructions", [.1,.1,.8,.1]),
      observation(null, "Accept equivalent values.", [.1,.3,.8,.1]),
    ]);
    const last = page("scheme", 10, [observation(null, "General footnote", [.1,.8,.8,.1])]);
    const legacy = { ...page("scheme", 5, []), extractionVersion: undefined, observation: undefined, transcript: "Legacy Markdown" };
    const failed = { ...page("scheme", 3, [observation(null, "Failed", [.1,.1,.8,.1])]), status: "failed" as const };
    const stale = { ...page("scheme", 4, [observation(null, "Old run", [.1,.1,.8,.1])]), runId: "old" };
    const question = page("question", 1, [observation(null, "Question only", [.1,.1,.8,.1])]);
    const blank = page("scheme", 1, []);
    const legacyBlank = {...page("scheme", 6, []),extractionVersion:undefined,observation:undefined,transcript:"  \n"};
    expect(paperSchemeContext(runId, [blank,legacyBlank])).toBe("");
    expect(paperSchemeContext(runId, [last, failed, stale, question, legacy, first, blank, legacyBlank])).toBe(
      "## s:02\nShared instructions\nAccept equivalent values.\n\n## s:05\nLegacy Markdown\n\n## s:10\nGeneral footnote",
    );
  });

  it("accepts bilingual marks, coded ticks and a shared detached answer space inside selected scheme scope", () => {
    const q8 = page("question", 8, [
      observation("3(a)", "Cari nilai x. / Find x.", [.11,.12,.71,.12]),
      observation("3(b)", "Cari nilai y. / Find y.", [.11,.26,.71,.12], { requiresVisualGrading: true }),
      observation(null, "[3 markah] [3 marks]", [.72,.41,.19,.05],
        { kind: "mark_badge", marks: { text: "[3 markah] [3 marks]", amounts: [3,3] } }),
    ]);
    const q9 = page("question", 9, [
      observation(null, "Jawapan / Answer:", [.1,.1,.8,.7], { kind: "answer_space" }),
    ]);
    const s3 = page("scheme", 3, [
      observation("3(a)", "P1: x = 2", [.11,.12,.62,.1]),
      observation("3(b)", "K1: y = 3", [.11,.23,.62,.1]),
      observation(null, "N1: 5", [.11,.34,.62,.1]),
      observation(null, "3", [.8,.34,.09,.1], { kind: "mark_badge", marks: { text: "3", amounts: [3] } }),
    ]);
    const pages = [q8, q9, ...Array.from({ length: 8 }, (_, i) => i === 2 ? s3 : page("scheme", i+1, []))];
    const manifest: ManifestDoc = {
      ...AnalysisManifestDoc.definition.initial(), runId, extractionVersion: 4, status: "complete",
      questionSha256: "qhash", schemeSha256: "shash", pageRanges: { question: "8-9", scheme: "1-8" },
      pageKeys: pages.map(p => p.pageKey),
    };
    const snapshot = buildStructureSnapshot({
      manifest, pages, pageCounts: { question: 9, scheme: 18 }, promptHash: "a".repeat(64),
    });
    expect(snapshot.input.pages.filter(p => p.slot === "scheme" && p.state === "unselected")).toHaveLength(10);
    const verification = verifyStructure(snapshot, JSON.stringify({
      version: 5, inputDigest: snapshot.input.inputDigest,
      units: [{ label: "3", question: ["Q8.2","Q8.1","Q8.3","Q9.1"],
        stimulus: ["Q8.1"], scheme: ["S3.4","S3.1","S3.3","S3.2"], marks: 3 }],
    }));
    expect(verification.errors).toEqual([]);
    const result = assembleStructure(snapshot, verification.verified);
    expect(result).toMatchObject({ version: 4, pairing: "paired", groups: [], reviewRegions: [] });
    expect(result.units).toHaveLength(1);
    const unit = result.units[0]!;
    expect(unit).toMatchObject({
      printedUnitId: "3", marks: { status: "resolved", maximum: 3 },
      rubric: { contractVersion: 4, schemeText: "P1: x = 2\nK1: y = 3\nN1: 5\n3", completeness: "complete" },
      requiresVisualGrading: true, duplicateSources: [],
      answerSpaces: [{ pageKey: "q:09", box: [.1,.1,.8,.7], requiresVisualGrading: false }],
    });
    expect(unit.structureReview).toBeUndefined();
    expect(unit.questionText).toBe("Cari nilai x. / Find x.\nCari nilai y. / Find y.\n[3 markah] [3 marks]");
    expect(unit.fragments.map(f => f.box)).toEqual(q8.observation!.fragments.map(f => f.box));
    // Every source region is verified before projecting to matched full pages.
    // The blank detached answer area on q:09 requires no visual evidence.
    expect(linksForVisual(unit, pages).map(l => [l.pageKey, l.box])).toEqual([
      ["q:08", [0, 0, 1, 1]],
      ["s:03", [0, 0, 1, 1]],
    ]);
  });
});
