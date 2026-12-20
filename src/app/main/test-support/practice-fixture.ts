import { createHash } from "node:crypto";
import { type PracticeSnapshot, type PracticeSaveRequest } from "@shared/practice.js";
import type { ResolvedMarks, StoredGrade } from "@shared/analysis.js";
import type { Subject } from "@shared/types.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { practiceContentDigest } from "../practice-store.js";

export const subjectId = "a".repeat(32);
export const sessionId = "b".repeat(32);
export const runId = "c".repeat(32);
export const unitId = "3(c)";
export const settings = { schemaId: "spm-science-en", customModels: [], roleOverrides: {} } as const;
export const subject: Subject = { id: subjectId, name: "Biology", createdAt: "", settings, sessionCount: 0 };
export const request: PracticeSaveRequest = { subjectId, sessionId, runId, unitId };
export const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYtQAAAAASUVORK5CYII=", "base64");
export const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export function snapshot(): PracticeSnapshot {
  const marks: ResolvedMarks = { status: "resolved", maximum: 2, source: "agreement",
    questionMaximum: 2, schemeMaximum: 2, childrenMaximum: null, children: [], shared: false };
  const { children: _children, shared: _shared, ...resolution } = marks;
  return {
    practiceSubjectKey: subjectId, liveSubjectId: subjectId, subjectLabel: "Biology", settings, schemaDigest: "a".repeat(64), schemaLanguage: "en", schemaVisionGrading:false,
    source: { ...request, questionSha256: "e".repeat(64), schemeSha256: "f".repeat(64), sessionLabel: "Paper", locator: "A/3(c)/q:02/1" },
    unit: { ...emptyUnit(unitId), runId, questionText: "Explain.", questionMarks: 2, marks, requiresVisualGrading:false, rubric: { contractVersion: 3, unitId, schemeText: "**Evidence** [2]", completeness: "complete", fragments: [], marks: resolution } },
    stimuli: [{ pageKey: "q:01", text: "Shared stem" }],
    assets: [{ id: "asset-1", pageKey: "q:01", figureId: "fig1", box: [0.1,0.2,0.3,0.4],
      mimeType: "image/png", bytes: png, checksum: sha(png), visualDigest: sha(png) }],
    capture: "automatic", gradingBlock: null, originalGrade: { score: 1, max: 2 }, digest: "",
  };
}
export function grade(score: number): StoredGrade {
  return { items: [{ id: "P1", scope: null, availableMarks: 2, awardedMarks: score, reason: "Synthetic evidence" }],
    awardedMarks: score, finalMarks: score, schemeMaxMarks: 2, confidence: { source: "grader_estimate", value: 1 },
    gradingInputDigest: "x", route: { providerId: null, model: null, thinking: null }, committedAt: 1 };
}

export function structuredSnapshot(): PracticeSnapshot {
  const s = snapshot();
  s.snapshotVersion = 4;
  s.unit.structureRevision = "a".repeat(64);
  s.unit.requiresVisualGrading = true;
  const box = s.assets[0]!.box;
  const q = {pageKey:"q:01",partIndex:0,fragmentId:"qfragment",box};
  const region = {pageKey:"s:02",pageNumber:2,partIndex:0,fragmentId:"sfragment",box};
  s.unit.fragments = [q];
  s.unit.rubric = {...s.unit.rubric!,contractVersion:4,fragments:[region]};
  s.unit.schemeRegions = [region];
  s.stimuli = [{pageKey:"q:01",text:s.unit.questionText}];
  const base = s.assets[0]!;
  s.assets = [{...base,id:"question",figureId:"source-question-qfragment",evidenceKind:"question"},
    {...base,id:"scheme",figureId:"source-scheme-0",pageKey:"s:02",evidenceKind:"scheme"}];
  s.digest = practiceContentDigest(s);
  return s;
}
export function fullPages(locator: string) {
  const s = structuredSnapshot();
  s.source.locator = locator;
  s.assets = s.assets.map(a => ({ ...a, figureId: `source-page-${a.pageKey}`, box: [0,0,1,1] }));
  s.digest = practiceContentDigest(s);
  return s;
}

export function manualCard(id: string, locator: string, originalUnitId: string | null = null) {
  const s = fullPages(locator);
  s.source.unitId = s.unit.unitId = id;
  s.unit.printedUnitId = unitId;
  s.unit.rubric!.unitId = id;
  s.unit.questionText = s.stimuli[0]!.text = "Explain the second occurrence.";
  s.unit.manualQuestion = { revision: "repair", unitId: id, originalUnitId, contextComplete:true,
    content: { printedUnitId:unitId, questionText:s.unit.questionText, questionMarks:2 },
    regions:[{pageNumber:1,box:[.12,.6,.7,.1]}], stimulusRegions:[], requiresVisualGrading:false };
  s.digest = practiceContentDigest(s);
  return s;
}
export function identity(s: PracticeSnapshot) {
  return { practiceSubjectKey:subjectId, questionSha256:s.source.questionSha256,
    locator:s.source.locator, source:s.source };
}
