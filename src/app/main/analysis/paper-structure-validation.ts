import { choiceEvidence } from "./choice-evidence.js";
import type { Alias, ReviewRegion, SourceFragment, StructureError, StructureOutput,
  StructureSnapshot, StructureUnit, StructureVerification, VerifiedStructure } from "./paper-structure-types.js";

const MAX_REPLY_BYTES = 2 * 1024 * 1024;
const MAX_UNITS = 1024;
type Obj = Record<string, unknown>;
const object = (value: unknown): value is Obj =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const unique = <T>(values: readonly T[]) => [...new Set(values)];
const region = (source: SourceFragment, reason: string): ReviewRegion => ({
  fragmentId: source.observation.fragmentId, slot: source.slot, pageKey: source.pageKey,
  box: [...source.observation.box], reason, candidateUnitIds: [],
});

export function quarantineStructure(snapshot: StructureSnapshot, reason: string): VerifiedStructure {
  return {
    proposal: { version: 5, inputDigest: snapshot.input.inputDigest, units: [] },
    reviewRegions: [...snapshot.sources.values()].map(source => region(source, reason)),
  };
}

class UnitFault extends Error {
  constructor(readonly code: string, readonly path: string, readonly aliases: Alias[] = []) {
    super(code);
  }
}
const referenceFields = ["question", "stimulus", "answerSpace", "scheme"] as const;

function normalize(snapshot: StructureSnapshot, raw: unknown, path: string): StructureUnit {
  if (!object(raw)) throw new UnitFault("shape", path);
  const allowed = ["label", ...referenceFields, "marks", "note", "choice"];
  if (Object.keys(raw).some(k => !allowed.includes(k))) throw new UnitFault("shape", path);
  if (typeof raw.label !== "string" || !raw.label.trim() || Buffer.byteLength(raw.label.trim()) > 512)
    throw new UnitFault("invalid_label", path + ".label");
  const refs = (field: typeof referenceFields[number], optional = false): Alias[] => {
    const value = raw[field];
    if (optional && value === undefined) return [];
    if (!Array.isArray(value)) throw new UnitFault("shape", path + "." + field);
    const slot = field === "scheme" ? "scheme" : "question";
    for (const alias of value) {
      if (typeof alias !== "string" || !snapshot.sources.has(alias))
        throw new UnitFault("unknown_alias", path + "." + field, typeof alias === "string" ? [alias.slice(0, 64)] : []);
      if (snapshot.sources.get(alias)!.slot !== slot)
        throw new UnitFault("wrong_slot", path + "." + field, [alias]);
    }
    return unique(value as Alias[]);
  };
  const q = refs("question"), a = refs("answerSpace", true), s = refs("stimulus", true);
  const scheme = refs("scheme");
  const isAnswer = (alias: Alias) => snapshot.sources.get(alias)!.observation.kind === "answer_space";
  const question = unique([...q, ...a]).filter(alias => !isAnswer(alias));
  const answerSpace = unique([...q, ...a, ...s]).filter(isAnswer);
  const stimulus = s.filter(alias => !isAnswer(alias) && !question.includes(alias));
  if (!question.length) throw new UnitFault("missing_question", path + ".question", q);
  const marks = raw.marks ?? null;
  if (marks !== null && (typeof marks !== "number" || !Number.isFinite(marks) || marks < 0 || marks > 1000))
    throw new UnitFault("invalid_marks", path + ".marks");
  const note = raw.note;
  if (note !== undefined && (typeof note !== "string" || Buffer.byteLength(note) > 512))
    throw new UnitFault("invalid_note", path + ".note");
  const choice = choiceEvidence(snapshot, raw.choice, [...question, ...stimulus], scheme);
  return { ...(choice ? { choice } : {}), label: raw.label.trim(), question, stimulus, answerSpace, scheme, marks,
    ...(typeof note === "string" && note.trim() ? { note: note.trim() } : {}) };
}

/** Validate the envelope globally and isolate grounding failures to their own
 * unit. Shared scheme and stimulus aliases never imply shared ownership. */
export function verifyStructure(snapshot: StructureSnapshot, text: string): StructureVerification {
  let parsed: unknown = null;
  const global = (code: string, path: string): StructureVerification => ({
    parsed, errors: [{ code, path, aliases: [], keys: [], global: true }],
    verified: quarantineStructure(snapshot, code === "shape" ? "invalid_structure" : code),
  });
  if (Buffer.byteLength(text) > MAX_REPLY_BYTES) return global("oversize", "$");
  try { parsed = JSON.parse(text); } catch { return global("shape", "$"); }
  if (!object(parsed) || Object.keys(parsed).length !== 3 || parsed.version !== 5 ||
      !Array.isArray(parsed.units) || parsed.units.length > MAX_UNITS ||
      !Object.hasOwn(parsed, "inputDigest")) return global("shape", "$");
  if (parsed.inputDigest !== snapshot.input.inputDigest) return global("stale_digest", "$.inputDigest");

  const rows = parsed.units;
  const errors: StructureError[] = [];
  const units = new Map<number, StructureUnit>();
  const claims = new Map<Alias, Set<number>>();
  const blocked = new Set<number>();
  const referenced = (row: unknown): Alias[] => !object(row) ? [] : unique(referenceFields.flatMap(field =>
    Array.isArray(row[field]) ? (row[field] as unknown[]).filter((alias): alias is Alias =>
      typeof alias === "string" && snapshot.sources.has(alias)) : []));
  const fail = (index: number, code: string, path: string, aliases: Alias[]) => {
    blocked.add(index);
    errors.push({ code, path, aliases, keys: [String(index)], global: false });
  };
  rows.forEach((row: unknown, i: number) => {
    const path = "$.units[" + i + "]";
    try { units.set(i, normalize(snapshot, row, path)); }
    catch (error) {
      if (!(error instanceof UnitFault)) throw error;
      fail(i, error.code, error.path, error.aliases);
    }
    // Even a malformed row can claim ownership of known question sources.
    // Do not let a healthy-looking neighbor silently inherit a disputed area.
    if (object(row)) for (const alias of unique(["question", "answerSpace", "stimulus"].flatMap(field =>
      Array.isArray(row[field]) ? (row[field] as unknown[]).filter((a): a is Alias =>
        typeof a === "string" && snapshot.sources.get(a)?.slot === "question" &&
        (field !== "stimulus" || snapshot.sources.get(a)!.observation.kind === "answer_space")) : []))) {
      const owners = claims.get(alias) ?? new Set<number>();
      owners.add(i); claims.set(alias, owners);
    }
  });
  const conflicts = new Map<number, Alias[]>();
  for (const [alias, owners] of claims) if (owners.size > 1) for (const index of owners)
    conflicts.set(index, [...conflicts.get(index) ?? [], alias]);
  for (const [index, aliases] of conflicts)
    fail(index, "ownership_conflict", "$.units[" + index + "]", aliases);

  const healthy = [...units].filter(([i]) => !blocked.has(i)).map(([, unit]) => unit);
  const healthyRefs = new Set(healthy.flatMap(unit => [
    ...unit.question, ...unit.stimulus ?? [], ...unit.answerSpace ?? [], ...unit.scheme,
  ]));
  const reviewRegions = unique([...blocked].flatMap(i => referenced(rows[i])))
    .filter(alias => !healthyRefs.has(alias))
    .map(alias => region(snapshot.sources.get(alias)!, "invalid_unit"));
  const toId = (alias: Alias) => snapshot.sources.get(alias)!.observation.fragmentId;
  const proposal: StructureOutput = { version: 5, inputDigest: snapshot.input.inputDigest, units: healthy.map(unit => ({
    ...unit, question: unit.question.map(toId), stimulus: unit.stimulus?.map(toId),
    answerSpace: unit.answerSpace?.map(toId), scheme: unit.scheme.map(toId),
  })) };
  return { parsed, errors, verified: { proposal, reviewRegions } };
}
