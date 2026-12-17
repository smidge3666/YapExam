import { defaultMarksFor } from "@shared/mark-policy.js";
import { randomUUID } from "node:crypto";
import type { Harness, Tx } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { ExtractionVersion, ManualScheme, MaximumResolution, SchemeContent, SchemeRead, SchemeRegion } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { E, appError } from "@shared/errors.js";
import { loadDefinitionHelpers } from "../durable.js";
import type { ManifestDoc } from "./analysis-docs.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { pageKeyFor } from "./run-manifest.js";
import { resolveMarks } from "./marks.js";
import { visualRequirement } from "./pairing.js";

const { defineDocFamily } = await loadDefinitionHelpers();
type RepairDoc = { correction: ManualScheme | null; questionSha256: string | null; schemeSha256: string | null };
export const ManualSchemeDoc = defineDocFamily<RepairDoc, string>({
  kind: "spm.analysis.manualScheme", version: 2, scope: "session", family: true,
  initial: () => ({ correction: null, questionSha256: null, schemeSha256: null }), checkpointWhen: () => true,
});
export const repairKey = (runId: string, unitId: string) => JSON.stringify([runId, unitId]);
export const repairError = (message: string) => appError(E.INVALID, message);
/** Model-backed actions may only use a finalized analysis. Stopped work can still own paused tasks. */
export function isFinalAnalysis(manifest: Pick<ManifestDoc, "status" | "extractionVersion" | "structure"> | undefined | null): boolean {
  if (manifest?.status !== "complete" && manifest?.status !== "complete_with_failures") return false;
  return manifest.extractionVersion !== 4 || manifest.structure?.state === "ready" || manifest.structure?.state === "review";
}
function check(ok: unknown, message: string): asserts ok { if (!ok) throw repairError(message); }
const isMark = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1000;
const validText = (s: unknown, cap: number): s is string => typeof s === "string" && !!s.trim() && s.length <= cap;
export function validateSchemeContent(raw: unknown, version: ExtractionVersion = 3): SchemeContent {
  const message = "The marking scheme is invalid. Check the Markdown and printed marks.";
  check(raw && typeof raw === "object", message);
  const v = raw as SchemeContent;
  check(validText(v.schemeText, 128000) && Buffer.byteLength(v.schemeText) <= 512000, message);
  if (version === 4 && typeof v.schemeMaxMarks === "number" && !isMark(v.schemeMaxMarks))
    throw repairError("Manual grading currently supports whole-number maxima from 0 to 1000 marks only.");
  check(v.schemeMaxMarks === null || isMark(v.schemeMaxMarks), message);
  return { schemeText: v.schemeText, schemeMaxMarks: v.schemeMaxMarks };
}
export function parseSchemeReply(text: string, unitId: string, version: ExtractionVersion = 3): SchemeContent & { requiresVisualGrading: boolean } {
  let raw: unknown;
  try { check(text.length <= 512_000, "Vision result is too large."); raw = JSON.parse(text); }
  catch { throw repairError("Vision did not return a readable marking scheme."); }
  check(raw && typeof raw === "object" && (raw as {unitId?: unknown}).unitId === unitId,
    "The selected area could not be matched to this question.");
  const classification = (raw as {requiresVisualGrading?: unknown}).requiresVisualGrading;
  check(typeof classification === 'boolean', 'Vision did not classify the selected marking scheme. Read it again.');
  return { ...validateSchemeContent(raw, version), requiresVisualGrading: classification };
}
export function validatePieces(pieces: SchemeRead["pieces"], manifest: ManifestDoc, slot: "question" | "scheme" = "scheme"): SchemeRegion[] {
  const msg = `Select a continuous area inside the analysed ${slot} pages.`;
  check(Array.isArray(pieces) && pieces.length > 0 && pieces.length <= manifest.pageKeys.length, msg);
  let bytes = 0;
  return pieces.map((p, i) => {
    check(p && Number.isSafeInteger(p.pageNumber) && p.pageNumber > 0 && manifest.pageKeys.includes(pageKeyFor(slot, p.pageNumber)), msg);
    check(i === 0 || p.pageNumber === pieces[i - 1]!.pageNumber + 1, msg);
    check(Array.isArray(p.box) && p.box.length === 4 && p.box.every(Number.isFinite), msg);
    const [x,y,w,h] = p.box;
    check(x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= 1.000000001 && y+h <= 1.000000001, msg);
    check(p.bytes instanceof ArrayBuffer && p.bytes.byteLength >= 24 && Number.isSafeInteger(p.pixelWidth) && Number.isSafeInteger(p.pixelHeight) && p.pixelWidth > 0 && p.pixelHeight > 0 && Math.max(p.pixelWidth,p.pixelHeight) <= ANALYSIS_CONFIG.renderLongEdgePx, msg);
    const png = Buffer.from(p.bytes);
    check(png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && png.toString("ascii",12,16) === "IHDR" && png.readUInt32BE(16) === p.pixelWidth && png.readUInt32BE(20) === p.pixelHeight, msg);
    bytes += png.byteLength;
    check(bytes <= ANALYSIS_CONFIG.imageBytesCap, "The selection is too large to read in one request. Select a smaller area.");
    return { pageNumber: p.pageNumber, box: [x,y,Math.min(w,1-x),Math.min(h,1-y)] };
  });
}
/** Reconcile only the explicit manual maximum against verified v4 evidence. */
function resolveManualV4(unit: GradableUnit, fallback: number | null): GradableUnit {
  const evidence = unit.marks ?? unit.rubric?.marks;
  const questionMaximum = evidence?.questionMaximum ?? (unit.manualQuestion?.contextComplete ? unit.manualQuestion.content.questionMarks : null);
  const childrenMaximum = evidence?.childrenMaximum ?? null;
  const schemeMaximum = unit.manualScheme!.content.schemeMaxMarks;
  // Verified v4 evidence may contain fractional maxima. Keep it in conflict
  // checks even though the current manual grading UI accepts whole marks only.
  const observations = [questionMaximum, childrenMaximum, schemeMaximum].filter((n): n is number =>
    typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER);
  const conflict = evidence?.status === "conflict" || new Set(observations).size > 1;
  const override = unit.manualScheme!.confirmMaximumConflict === true && isMark(schemeMaximum);
  const maximum = conflict && !override ? null : override ? schemeMaximum : observations[0] ?? fallback;
  const status = conflict && !override ? "conflict" : maximum === null ? "unknown" : "resolved";
  const marks: MaximumResolution = { status, maximum, questionMaximum, schemeMaximum, childrenMaximum,
    source: status !== "resolved" ? "unknown" : override ? "manual" : observations.length > 1 ? "agreement" :
      schemeMaximum !== null ? "manual" : questionMaximum !== null ? "question" : childrenMaximum !== null ? "children" : "schema" };
  const active: GradableUnit = { ...unit, marks: { ...marks, children: unit.marks?.children ?? [], shared: unit.marks?.shared ?? false },
    rubric: { ...unit.rubric!, marks } };
  if (active.rubric?.completeness === "complete" && status === "resolved" && isMark(maximum)) {
    active.driftFlags = active.driftFlags.filter(f => f !== "scheme_incomplete" && f !== "mark_mismatch");
    if (active.structureReview === "manual_scheme_required" && active.manualQuestion?.contextComplete === true)
      delete active.structureReview;
  }
  return active;
}
export async function activeScheme(unit: GradableUnit, manifest: ManifestDoc, harness: Harness, context: Context, tx?: Tx, unresolvedPrintedMaximum = false): Promise<GradableUnit> {
  const v4 = manifest.extractionVersion === 4;
  const unchanged = () => v4 ? unit : resolveMarks(unit);
  if (!unit.fragments.length) return unchanged();
  const key = repairKey(unit.runId, unit.unitId);
  const doc = tx ? await tx.doc(ManualSchemeDoc, key, key) : await harness.snapshot(ManualSchemeDoc, key, context);
  if (!doc?.correction || doc.questionSha256 !== manifest.questionSha256 || doc.schemeSha256 !== manifest.schemeSha256) return unchanged();
  const manualScheme = JSON.parse(JSON.stringify(doc.correction)) as ManualScheme;
  const marks = unit.rubric?.marks ?? unit.marks ?? {
    status: "unknown" as const, maximum: null, source: "unknown" as const,
    questionMaximum: null, schemeMaximum: null, childrenMaximum: null,
  };
  const active: GradableUnit = { ...unit, manualScheme, schemeRegions: manualScheme.regions,
    rubric: { contractVersion: v4 ? 4 : 3, unitId: unit.unitId,
      schemeText: manualScheme.content.schemeText, fragments: v4 ? [] : unit.rubric?.fragments ?? [],
      completeness: /\[unreadable\]/i.test(manualScheme.content.schemeText) ? "incomplete" : "complete", marks },
    driftFlags: unit.driftFlags.filter(f => f !== "group_unresolved" && f !== "rubric_undercoverage") };
  const visual = visualRequirement([unit.questionRequiresVisualGrading, manualScheme.requiresVisualGrading]);
  if (visual === undefined) delete active.requiresVisualGrading;
  else active.requiresVisualGrading = visual;
  if (v4) {
    // A letter-only edit has not resolved an unreadable or disputed allocation.
    const fallback = manualScheme.entry === "choice" && unresolvedPrintedMaximum ? null :
      defaultMarksFor(manifest.schemaSnapshot, !!unit.choice || manifest.paperType === "objective");
    return resolveManualV4(active, fallback);
  }
  const resolved = resolveMarks(active);
  if (resolved.rubric?.completeness === "complete" && resolved.marks?.status === "resolved") {
    return { ...resolved, driftFlags: resolved.driftFlags.filter(f => f !== "scheme_incomplete" && f !== "mark_mismatch") };
  }
  return resolved;
}
export async function saveScheme(tx: Tx, manifest: ManifestDoc, unitId: string, content: SchemeContent | null, regions: SchemeRegion[], confirmMaximumConflict = false, requiresVisualGrading?: boolean, entry?: ManualScheme["entry"]) {
  const key = repairKey(manifest.runId!, unitId);
  const doc = await tx.doc(ManualSchemeDoc, key, key);
  doc.questionSha256 = manifest.questionSha256;
  doc.schemeSha256 = manifest.schemeSha256;
  doc.correction = content ? { revision: randomUUID(), content, regions, ...(entry ? { entry } : {}), ...(requiresVisualGrading === undefined ? {} : {requiresVisualGrading}), ...(confirmMaximumConflict ? { confirmMaximumConflict: true } : {}) } : null;
}
