import { createHash } from "node:crypto";
import type { Box } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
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
  v.every(n => numberIn(n, 0, 1)) && v[2]! > 0 && v[3]! > 0 && v[0]! + v[2]! <= 1 && v[1]! + v[3]! <= 1;
const sameBox = (a: Box, b: Box) => a.every((n, i) => n === b[i]);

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

type Region = { pageNumber: number; box: Box; sourceId?: string; trimTrailing?: boolean };
function regions(unit: GradableUnit): Region[] {
  const v4 = !!unit.structureRevision || unit.rubric?.contractVersion === 4;
  const result: Region[] = [];
  const append = (pageNumber: number, box: Box, sourceId?: string, trimTrailing?: boolean) => {
    if (Number.isSafeInteger(pageNumber) && pageNumber > 0 && boxValid(box))
      result.push({ pageNumber, box, sourceId, trimTrailing });
  };
  const page = (key: string) => /^q:\d+$/.test(key) ? Number(key.slice(2)) : 0;
  const manual = unit.manualQuestion;
  if (manual) {
    const occurrences = new Map<string, number>();
    for (const { pageNumber, box } of manual.regions) {
      const key = JSON.stringify([unit.runId, unit.unitId, pageNumber, box, null, manual.revision]);
      const n = occurrences.get(key) ?? 0;
      occurrences.set(key, n + 1);
      append(pageNumber, box, v4 ? `${key}:${n}` : undefined);
    }
  } else for (const f of unit.fragments) {
    if (!v4 || f.fragmentId) append(page(f.pageKey), f.box, v4 ? f.fragmentId : undefined);
  }
  if (manual?.stimulusRegions.length) {
    for (const [i, r] of manual.stimulusRegions.entries())
      append(r.pageNumber, r.box, v4 ? JSON.stringify([unit.runId, unit.unitId, "manual-stimulus", manual.revision, i]) : undefined);
  } else for (const r of unit.stimulusSources ?? []) {
    if (r.box && (!v4 || r.fragmentId)) append(page(r.pageKey), r.box, v4 ? r.fragmentId : undefined);
  }
  if (manual?.answerSpaceRegions !== undefined) {
    for (const [i, r] of manual.answerSpaceRegions.entries()) {
      const visual = unit.answerSpaces?.find(s => page(s.pageKey) === r.pageNumber && sameBox(s.box, r.box))?.requiresVisualGrading ?? manual.requiresVisualGrading;
      append(r.pageNumber, r.box, JSON.stringify([unit.runId, unit.unitId, "manual-answer-space", manual.revision, i]), !visual);
    }
  } else for (const [i, r] of (unit.answerSpaces ?? []).entries()) {
    if (!v4 || r.fragmentId)
      append(page(r.pageKey), r.box, r.fragmentId ?? JSON.stringify([unit.runId, unit.unitId, "answer-space", page(r.pageKey), i, r.box]), !r.requiresVisualGrading);
  }
  result.push({ pageNumber: 0, box: [0, 0, 1, 1], sourceId: "answer-sheet", trimTrailing: true });
  return result;
}

export function draftStructureRevision(unit: GradableUnit, questionSha256: string | null): string {
  return createHash("sha256").update(JSON.stringify([questionSha256, unit.runId, unit.unitId, unit.structureRevision,
    unit.questionRepairRevision, unit.manualQuestion?.revision, unit.questionText, regions(unit)])).digest("hex");
}

export function validateDraftOwnership(ink: readonly DraftInkStroke[], unit: GradableUnit) {
  const allowed = regions(unit);
  for (const { fragment: f } of ink) {
    if (f.unitId !== unit.unitId || (f.pageNumber === 0 && (f.width !== 1200 || f.height !== 1600)) ||
        !allowed.some(r => r.pageNumber === f.pageNumber && r.sourceId === f.sourceId &&
          r.trimTrailing === f.trimTrailing && sameBox(r.box, f.box))) throw invalid();
  }
}
