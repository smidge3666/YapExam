import { randomUUID } from "node:crypto";
import type { Harness, Tx } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { ManualScheme, SchemeContent, SchemeRead, SchemeRegion } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { E, appError } from "@shared/errors.js";
import { loadDefinitionHelpers } from "../durable.js";
import type { ManifestDoc } from "./analysis-docs.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { pageKeyFor } from "./run-manifest.js";
import { rubricIssue } from "./rubric-capacity.js";
import { resolveMarks } from "./marks.js";
import { isCriterionScope } from "./page-validation.js";

const { defineDocFamily } = await loadDefinitionHelpers();
type RepairDoc = { correction: ManualScheme | null; questionSha256: string | null; schemeSha256: string | null };
export const ManualSchemeDoc = defineDocFamily<RepairDoc, string>({
  kind: "spm.analysis.manualScheme", version: 1, scope: "session", family: true,
  initial: () => ({ correction: null, questionSha256: null, schemeSha256: null }), checkpointWhen: () => true,
});
export const repairKey = (runId: string, unitId: string) => JSON.stringify([runId, unitId]);
export const repairError = (message: string) => appError(E.INVALID, message);
/** Model-backed actions may only use a finalized analysis. Stopped work can still own paused tasks. */
export function isFinalAnalysis(manifest: Pick<ManifestDoc, "status"> | undefined | null): boolean {
  return manifest?.status === "complete" || manifest?.status === "complete_with_failures";
}
function check(ok: unknown, message: string): asserts ok { if (!ok) throw repairError(message); }
const isMark = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000;
const validText = (s: unknown, cap: number): s is string => typeof s === "string" && !!s.trim() && s.length <= cap;
export function validateSchemeContent(raw: unknown): SchemeContent {
  const message = "The selected area has no usable marking scheme. Check the criteria and printed marks.";
  check(raw && typeof raw === "object", message);
  const v = raw as SchemeContent;
  check(Array.isArray(v.criteria) && v.criteria.length > 0 && v.criteria.length <= 256, message);
  check(["unknown", "sum_all", "any_k_of_n", "alternative_branches", "banded_rubric"].includes(v.scoringRule), message);
  check(v.schemeMaxMarks === null || isMark(v.schemeMaxMarks), message);
  check(v.selectionInstruction === null || validText(v.selectionInstruction, 16000), message);
  check(v.scoringRule !== "any_k_of_n" || v.selectionInstruction !== null, message);
  const ids = new Set<string>();
  const criteria = v.criteria.map(c => {
    check(c && validText(c.id, 128) && !ids.has(c.id) && validText(c.text, 16000) && isMark(c.marks), message);
    check(c.scope === undefined || isCriterionScope(c.scope), message);
    ids.add(c.id);
    return { id: c.id, text: c.text, marks: c.marks, ...(c.scope === undefined ? {} : { scope: c.scope }) };
  });
  check(Buffer.byteLength(JSON.stringify(criteria)) <= 512_000, message);
  return { criteria, scoringRule: v.scoringRule, selectionInstruction: v.selectionInstruction, schemeMaxMarks: v.schemeMaxMarks };
}
/** Scope is source evidence, never an editable renderer field. A changed row is
 * unresolved because the host can no longer establish its printed identity. */
export function validateEditedScheme(raw: unknown, preview: SchemeContent): SchemeContent {
  const edited = validateSchemeContent(raw);
  const scoped = preview.criteria.some(c => c.scope !== undefined);
  return {
    ...edited,
    criteria: edited.criteria.map(({ id, text, marks }) => {
      const original = preview.criteria.find(c => c.id === id && c.text === text && c.marks === marks);
      const scope = original ? original.scope : scoped ? null : undefined;
      return { id, text, marks, ...(scope === undefined ? {} : { scope }) };
    }),
  };
}
export function parseSchemeReply(text: string, unitId: string): SchemeContent {
  let raw: unknown;
  try { check(text.length <= 512_000, "Vision result is too large."); raw = JSON.parse(text); }
  catch { throw repairError("Vision did not return a readable marking scheme."); }
  check(raw && typeof raw === "object" && (raw as {unitId?: unknown}).unitId === unitId,
    "The selected area could not be matched to this question.");
  return validateSchemeContent(raw);
}
export function validatePieces(pieces: SchemeRead["pieces"], manifest: ManifestDoc): SchemeRegion[] {
  const msg = "Select a continuous area inside the analysed scheme pages.";
  check(Array.isArray(pieces) && pieces.length > 0 && pieces.length <= manifest.pageKeys.length, msg);
  let bytes = 0;
  return pieces.map((p, i) => {
    check(p && Number.isSafeInteger(p.pageNumber) && p.pageNumber > 0 && manifest.pageKeys.includes(pageKeyFor("scheme", p.pageNumber)), msg);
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
export async function activeScheme(unit: GradableUnit, manifest: ManifestDoc, harness: Harness, context: Context, tx?: Tx): Promise<GradableUnit> {
  if (!unit.fragments.length) return resolveMarks(unit);
  const key = repairKey(unit.runId, unit.unitId);
  const doc = tx ? await tx.doc(ManualSchemeDoc, key, key) : await harness.snapshot(ManualSchemeDoc, key, context);
  if (!doc?.correction || doc.questionSha256 !== manifest.questionSha256 || doc.schemeSha256 !== manifest.schemeSha256) return resolveMarks(unit);
  const manualScheme = JSON.parse(JSON.stringify(doc.correction)) as ManualScheme;
  const { markGroups: _groups, ...base } = unit;
  const active: GradableUnit = { ...base, ...manualScheme.content, manualScheme,
    driftFlags: unit.driftFlags.filter(f => f !== "group_unresolved" && f !== "rubric_undercoverage") };
  const issue = rubricIssue(active);
  if (issue) active.driftFlags.push(issue);
  return resolveMarks(active);
}
export async function saveScheme(tx: Tx, manifest: ManifestDoc, unitId: string, content: SchemeContent | null, regions: SchemeRegion[]) {
  const key = repairKey(manifest.runId!, unitId);
  const doc = await tx.doc(ManualSchemeDoc, key, key);
  doc.questionSha256 = manifest.questionSha256;
  doc.schemeSha256 = manifest.schemeSha256;
  doc.correction = content ? { revision: randomUUID(), content, regions } : null;
}
