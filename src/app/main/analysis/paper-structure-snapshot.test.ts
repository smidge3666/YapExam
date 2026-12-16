import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { Observation, PageObservation, PaperSlot } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type PageDoc } from "./analysis-docs.js";
import { bindPageObservation } from "./page-validation.js";
import { pageKeyFor } from "./run-manifest.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import type { StructureSnapshotArgs } from "./paper-structure-types.js";

const runId = "run-structure";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const fragment = (changes: Partial<Observation> = {}): Observation => ({
  printedLabel: "Ⅳ(a)", markdown: "Observe the colour.", box: [.12341, .2, .34561, .1],
  kind: "text", marks: { text: "[1]", amounts: [1] }, requiresVisualGrading: false, figureRefs: [], ...changes,
});
const wire = (fragments = [fragment()], figures: PageObservation["figures"] = []): PageObservation =>
  ({ version: 4, fragments, figures });

function page(slot: PaperSlot, pageNumber: number, value: PageObservation | null, attempt = 1): PageDoc {
  const pageKey = pageKeyFor(slot, pageNumber);
  const blank = value !== null && value.fragments.length === 0;
  return {
    ...PageAnalysisDoc.definition.initial(pageKey), pageKey, runId, slot, pageNumber,
    extractionVersion: 4, attempts: attempt, committedAt: 100,
    status: value === null ? "failed" : "committed", producer: blank ? "local_blank" : "vision",
    pageKind: value === null || blank ? "cover_or_blank" : slot,
    observation: value === null ? null : bindPageObservation(value, { runId, slot, pageNumber, attempt }),
    error: value === null ? { code: "page_failed", message: "Page failed." } : null,
  };
}

function fixture(): StructureSnapshotArgs {
  const pages = [
    page("question", 2, wire([
      fragment({ markdown: 'See <figure id="local" />.', figureRefs: ["local"], requiresVisualGrading: true }),
      fragment({ printedLabel: null, markdown: "", kind: "answer_space", marks: null,
        box: [.9999, .7, .00009, .0001], figureRefs: ["local"] }),
    ], [{ id: "local", caption: "Figure caption", box: [.1, .31, .2, .39999] }])),
    page("question", 4, wire([])),
    page("question", 5, null),
    page("scheme", 1, wire([fragment({ markdown: "Blue [1]" })])),
  ];
  return {
    manifest: {
      ...AnalysisManifestDoc.definition.initial(), runId, extractionVersion: 4,
      questionSha256: "question-hash", schemeSha256: "scheme-hash", status: "running",
      pageRanges: { question: "2,4-5", scheme: "1" }, selectedRanges: { question: "2,4-5", scheme: "1" },
      selectedRangesSaved: true, pageKeys: pages.map(p => p.pageKey),
      schemaSnapshot: { schemaId: "test", digest: "schema-hash", body: "Synthetic convention", language: "en", source: "bundled" },
    },
    pages, pageCounts: { question: 5, scheme: 2 }, promptHash: hash("structure-prompt"),
  };
}

describe("paper structure snapshots", () => {
  it("binds the schema defaults without putting them in the Formatter prompt", () => {
    const args = fixture();
    const before = buildStructureSnapshot(args);
    const configured = buildStructureSnapshot({ ...args, manifest: { ...args.manifest,
      schemaSnapshot: { ...args.manifest.schemaSnapshot!, defaultMcqMarks: 1 } } });
    expect(configured.input.inputDigest).not.toBe(before.input.inputDigest);
    expect(configured.markPolicy?.defaultMcqMarks).toBe(1);
    expect(configured.input.schema).toEqual(before.input.schema);
    const off = (defaults = {}) => buildStructureSnapshot({ ...args, manifest: { ...args.manifest,
      schemaSnapshot: { ...args.manifest.schemaSnapshot!, ...defaults, requireMaximumMarks: false } } });
    expect(off().input.inputDigest).toBe(before.input.inputDigest);
    expect(off({ defaultMcqMarks: 1 }).input.inputDigest).toBe(configured.input.inputDigest);
    const required = buildStructureSnapshot({ ...args, manifest: { ...args.manifest,
      schemaSnapshot: { ...args.manifest.schemaSnapshot!, requireMaximumMarks: true } } });
    expect(required.input.inputDigest).not.toBe(before.input.inputDigest);
  });
  it("keeps both physical inventories, explicit gaps, exact source boxes and a bijective wire alias map", () => {
    const args = fixture();
    const snapshot = buildStructureSnapshot(args);
    const { input, sources, aliases } = snapshot;
    expect(snapshot.promptHash).toBe(args.promptHash);
    expect(input.pages.map(p => [p.slot, p.pageNumber, p.state])).toEqual([
      ["question", 1, "unselected"], ["question", 2, "observed"], ["question", 3, "unselected"],
      ["question", 4, "proven_blank"], ["question", 5, "failed"], ["scheme", 1, "observed"], ["scheme", 2, "unselected"],
    ]);
    expect([...sources.keys()]).toEqual(["Q2.1", "Q2.2", "S1.1"]);
    expect(aliases.size).toBe(3);
    for (const [alias, source] of sources) {
      expect(aliases.get(source.observation.fragmentId)).toBe(alias);
      expect(JSON.stringify(input)).not.toContain(source.observation.fragmentId);
    }
    expect(sources.get("Q2.2")).toMatchObject({ pageKey: "q:02", pageNumber: 2, partIndex: 1, slot: "question" });
    const exact = args.pages[0]!.observation!;
    const q = input.pages[1]!;
    expect(q.fragments[0]).toMatchObject({ id: "Q2.1", printedLabel: "Ⅳ(a)",
      markdown: exact.fragments[0]!.markdown, figureRefs: [exact.figures[0]!.id], box: [123, 200, 346, 100] });
    expect(q.fragments[1]!.box).toEqual([999, 700, 1, 1]);
    expect(q.figures[0]).toEqual({ id: exact.figures[0]!.id, caption: "Figure caption", box: [100, 310, 200, 400] });
    expect(sources.get("Q2.1")!.observation).toEqual(exact.fragments[0]);
    expect(input.schema).toEqual({ id: "test", digest: "schema-hash", body: "Synthetic convention" });
    expect(() => { q.fragments[0]!.box[0] = 0; }).toThrow(TypeError);
    expect(() => { q.fragments[0]!.marks!.amounts[0] = 99; }).toThrow(TypeError);
    expect(() => { sources.get("Q2.1")!.observation.box[0] = 0; }).toThrow(TypeError);
    expect(() => { (sources as Map<string, unknown>).clear(); }).toThrow(TypeError);
    expect(() => { (aliases as Map<string, string>).set("forged", "Q2.1"); }).toThrow(TypeError);
    expect(() => { snapshot.promptHash = hash("other"); }).toThrow(TypeError);
    expect(sources.get("Q2.1")!.observation.box).toEqual([.12341, .2, .34561, .1]);
    expect(sources.get("Q2.1")!.observation.marks!.amounts).toEqual([1]);
    exact.fragments[0]!.box[0] = 0;
    expect(sources.get("Q2.1")!.observation.box[0]).toBe(.12341);
  });

  it("is stable on reordering persisted documents, and binds the exact scope, revision, PDFs, schema and prompt", () => {
    const args = fixture();
    const original = buildStructureSnapshot(args);
    const digest = (value: StructureSnapshotArgs) => buildStructureSnapshot(value).input.inputDigest;
    expect(buildStructureSnapshot({
      ...args, pages: [...args.pages].reverse(), manifest: { ...args.manifest, pageKeys: [...args.manifest.pageKeys].reverse() },
    })).toEqual(original);
    const s = args.pages[3]!;
    const slightlyDifferent = page("scheme", 1, wire([fragment({ markdown: "Blue [1]", box: [.12342, .2, .34561, .1] })]));
    const withPage = (updated: PageDoc): StructureSnapshotArgs => ({ ...args, pages: args.pages.map(p => p.pageKey === updated.pageKey ? updated : p) });
    const changed = buildStructureSnapshot(withPage(slightlyDifferent));
    expect(changed.input.pages[5]!.fragments[0]!.box).toEqual(original.input.pages[5]!.fragments[0]!.box);
    expect(changed.input.inputDigest).not.toBe(original.input.inputDigest);
    expect(digest(withPage(page("scheme", 1, wire([fragment({ markdown: "Blue [1]" })]), 2)))).not.toBe(original.input.inputDigest);
    for (const variation of [
      { ...args, promptHash: hash("other-prompt") },
      { ...args, manifest: { ...args.manifest, questionSha256: "other-question" } },
      { ...args, manifest: { ...args.manifest, schemeSha256: "other-scheme" } },
      { ...args, manifest: { ...args.manifest, schemaSnapshot: { ...args.manifest.schemaSnapshot!, body: "Different body" } } },
      { ...args, manifest: { ...args.manifest, schemaSnapshot: { ...args.manifest.schemaSnapshot!, visionGrading: true } } },
      { ...args, pageCounts: { question: 6, scheme: 2 } },
      withPage({ ...s, committedAt: 101 }),
      withPage(page("question", 4, wire([]), 2)),
      withPage(page("question", 5, null, 2)),
      withPage(page("question", 5, wire())),
    ]) expect(digest(variation)).not.toBe(original.input.inputDigest);
  });

  it("rejects mismatched manifests, duplicate pages and missing or foreign selected evidence", () => {
    const args = fixture();
    const manifest = args.manifest;
    for (const changed of [
      { ...manifest, extractionVersion: 3 as const },
      { ...manifest, runId: null },
      { ...manifest, questionSha256: null },
      { ...manifest, pageKeys: [...manifest.pageKeys, manifest.pageKeys[0]!] },
      { ...manifest, pageKeys: manifest.pageKeys.slice(1) },
      { ...manifest, selectedRanges: { ...manifest.selectedRanges, question: "2-5" } },
    ]) expect(() => buildStructureSnapshot({ ...args, manifest: changed })).toThrow(/Invalid structure snapshot/);
    for (const pages of [
      args.pages.slice(1),
      [...args.pages, args.pages[0]!],
      [...args.pages, page("question", 3, wire())],
      [{ ...args.pages[0]!, runId: "foreign-run" }, ...args.pages.slice(1)],
      [{ ...args.pages[0]!, extractionVersion: 3 as const }, ...args.pages.slice(1)],
      [{ ...args.pages[0]!, pageNumber: 3 }, ...args.pages.slice(1)],
      [{ ...args.pages[0]!, schemaDigest: "wrong-schema" }, ...args.pages.slice(1)],
    ]) expect(() => buildStructureSnapshot({ ...args, pages })).toThrow(/Invalid structure snapshot/);
    expect(() => buildStructureSnapshot({ ...args, pageCounts: { question: 3, scheme: 2 } })).toThrow(/page range/);
    expect(() => buildStructureSnapshot({ ...args, promptHash: "" })).toThrow(/prompt hash/);
    expect(() => buildStructureSnapshot({ ...args, promptHash: "z".repeat(64) })).toThrow(/prompt hash/);
    expect(() => buildStructureSnapshot({ ...args, pageCounts: { question: 9999, scheme: 2 } })).toThrow(/physical page count/);
  });

  it("rejects altered persisted IDs, source text/geometry/marks, figure provenance and revisions", () => {
    for (const corrupt of [
      (p: PageDoc) => { p.observation!.fragments[1] = { ...p.observation!.fragments[1]!, fragmentId: p.observation!.fragments[0]!.fragmentId }; },
      (p: PageDoc) => { p.observation!.fragments[0]!.markdown += " altered"; },
      (p: PageDoc) => { p.observation!.fragments[0]!.box[0] = .12342; },
      (p: PageDoc) => { p.observation!.fragments[0]!.marks!.amounts[0] = 2; },
      (p: PageDoc) => { p.observation!.figures[0]!.caption = "Changed"; },
      (p: PageDoc) => { p.observation!.fragments[0]!.figureRefs[0] = "unknown"; },
      (p: PageDoc) => { p.observation!.figures[0] = { ...p.observation!.figures[0]!, localId: "different-local" }; },
      (p: PageDoc) => { p.observation = { ...p.observation!, observationDigest: "stale" }; },
      (p: PageDoc) => { p.observation = { ...p.observation!, pageRecordId: "stale" }; },
      (p: PageDoc) => { Object.assign(p, { attempts: 2 }); },
      (p: PageDoc) => { Object.assign(p, { status: "failed" }); },
      (p: PageDoc) => { Object.assign(p, { producer: "local_blank", pageKind: "cover_or_blank" }); },
    ]) {
      const args = fixture();
      corrupt(args.pages[0]!);
      expect(() => buildStructureSnapshot(args)).toThrow(/Invalid structure snapshot/);
    }
  });

  it("does not treat an empty nonblank model response as a proven blank", () => {
    const args = fixture();
    const pages = args.pages.map(p => p.pageKey === "q:04" ? { ...p, producer: "vision" as const, pageKind: "question" as const } : p);
    expect(() => buildStructureSnapshot({ ...args, pages })).toThrow(/invalid persisted observation/);
  });
});
