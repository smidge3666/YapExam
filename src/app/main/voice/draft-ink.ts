import { createHash } from "node:crypto";
import type { Box } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { ANSWER_SHEET_HEIGHT, ANSWER_SHEET_WIDTH, isValidUnitBox, sameUnitBox, unitInkRegions } from "@shared/ink-regions.js";
import type { DraftInkStroke } from "@shared/voice.js";
import { E } from "@shared/errors.js";
import { VoiceFault } from "./voice-config.js";

const invalid = () => new VoiceFault(E.ANSWER_STALE);
const numberIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const record = (v: unknown, required: string[], optional: string[] = []): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v) && required.every(k => Object.hasOwn(v, k)) &&
  Object.keys(v).every(k => required.includes(k) || optional.includes(k));
const boxValid = (v: unknown): v is Box => Array.isArray(v) && v.length === 4 &&
  v.every(n => numberIn(n, 0, 1)) && isValidUnitBox(v as Box);

/** Validate the bounded vector payload before it reaches durable storage. */
export function validateDraftInk(value: unknown): asserts value is readonly DraftInkStroke[] {
  if (!Array.isArray(value) || value.length > 4096) throw invalid();
  let points = 0;
  for (const s of value) {
    if (!record(s, ["fragment", "points"], ["nib", "color", "smoothing"]) ||
        !record(s.fragment, ["unitId", "pageNumber", "box", "width", "height"], ["sourceId", "trimTrailing"])) throw invalid();
    const f = s.fragment;
    if (typeof f.unitId !== "string" || f.unitId.length > 128 || !numberIn(f.pageNumber, 0, 100000) || !Number.isInteger(f.pageNumber) ||
        !boxValid(f.box) || !numberIn(f.width, 0.01, 100000) || !numberIn(f.height, 0.01, 100000) ||
        (f.sourceId !== undefined && (typeof f.sourceId !== "string" || f.sourceId.length > 1024)) ||
        (f.trimTrailing !== undefined && typeof f.trimTrailing !== "boolean") ||
        (s.nib !== undefined && (!numberIn(s.nib, 0, 1) || s.nib === 0)) ||
        (s.color !== undefined && (typeof s.color !== "string" || !/^#[0-9a-f]{6}$/i.test(s.color))) ||
        (s.smoothing !== undefined && !numberIn(s.smoothing, 0, 100))) throw invalid();
    if (!Array.isArray(s.points) || !s.points.length || (points += s.points.length) > 100000) throw invalid();
    const [x, y, w, h] = f.box;
    for (const p of s.points) {
      if (!record(p, ["x", "y"], ["pressure"]) || !numberIn(p.x, Math.max(0, x - 1e-9), Math.min(1, x + w + 1e-9)) ||
          !numberIn(p.y, Math.max(0, y - 1e-9), Math.min(1, y + h + 1e-9)) ||
          (p.pressure !== undefined && !numberIn(p.pressure, 0, 1))) throw invalid();
    }
  }
  if (Buffer.byteLength(JSON.stringify(value)) > 8 * 1024 * 1024) throw invalid();
}

export function draftStructureRevision(unit: GradableUnit, questionSha256: string | null, hasStructure = false): string {
  return createHash("sha256").update(JSON.stringify([questionSha256, unit.runId, unit.unitId, unit.structureRevision,
    unit.questionRepairRevision, unit.manualQuestion?.revision, unit.questionText, unitInkRegions(unit, hasStructure)])).digest("hex");
}

export function validateDraftOwnership(ink: readonly DraftInkStroke[], unit: GradableUnit, hasStructure = false) {
  const allowed = unitInkRegions(unit, hasStructure);
  for (const { fragment: f } of ink) {
    if (f.unitId !== unit.unitId || (f.pageNumber === 0 && (f.width !== ANSWER_SHEET_WIDTH || f.height !== ANSWER_SHEET_HEIGHT)) ||
        !allowed.some(r => r.pageNumber === f.pageNumber && r.sourceId === f.sourceId &&
          r.trimTrailing === f.trimTrailing && sameUnitBox(r.box, f.box))) throw invalid();
  }
}

export function sameDraftStroke(a: DraftInkStroke, b: DraftInkStroke): boolean {
  if (a.nib !== b.nib || a.color !== b.color || a.smoothing !== b.smoothing || a.points.length !== b.points.length) return false;
  const fa = a.fragment, fb = b.fragment;
  if (fa.unitId !== fb.unitId || fa.pageNumber !== fb.pageNumber || fa.width !== fb.width || fa.height !== fb.height ||
      fa.sourceId !== fb.sourceId || fa.trimTrailing !== fb.trimTrailing || !sameUnitBox(fa.box, fb.box)) return false;
  for (let i = 0; i < a.points.length; i++) {
    const pa = a.points[i]!, pb = b.points[i]!;
    if (pa.x !== pb.x || pa.y !== pb.y || pa.pressure !== pb.pressure) return false;
  }
  return true;
}
