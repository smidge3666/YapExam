import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Box, PageObservation, StoredPageObservation } from "@shared/analysis.js";
import type { PageDoc } from "./analysis-docs.js";
import { parsePageRange } from "./page-range.js";
import { bindPageObservation, parsePageObservation } from "./page-validation.js";
import { pageKeyFor } from "./run-manifest.js";
import type { SourceFragment, StructureInput, StructureSnapshot, StructureSnapshotArgs } from "./paper-structure-types.js";

const slots = ["question", "scheme"] as const;
const MAX_PHYSICAL_PAGES = 10_000;

function requireEvidence(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(`Invalid structure snapshot: ${reason}.`);
}

function freezeTree<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

// Map's internal slots remain mutable even after Object.freeze. Seal ordinary
// mutation methods as well; this is a host programming invariant, not a
// security boundary against arbitrary code executing in the main process.
function freezeMap<K, V>(map: Map<K, V>): ReadonlyMap<K, V> {
  for (const value of map.values()) freezeTree(value);
  const immutable = () => { throw new TypeError("Structure snapshot is immutable."); };
  Object.defineProperties(map, {
    set: { value: immutable },
    delete: { value: immutable },
    clear: { value: immutable },
  });
  return Object.freeze(map);
}

// Round edges rather than independent widths, so a thin fragment stays visible
// and the rounded rectangle never extends beyond the page.
function quantize([x, y, w, h]: Box): Box {
  const left = Math.min(999, Math.round(x * 1000));
  const top = Math.min(999, Math.round(y * 1000));
  const right = Math.max(left + 1, Math.round((x + w) * 1000));
  const bottom = Math.max(top + 1, Math.round((y + h) * 1000));
  return [left, top, right - left, bottom - top];
}

/** Reconstruct the canonical pre-namespace wire observation and bind it again.
 * This catches a changed source rectangle, text, figure reference, attempt or
 * ordinal even when the persisted digest/record ID was left untouched.
 */
function verifyObservation(page: PageDoc): StoredPageObservation {
  const stored = page.observation;
  requireEvidence(stored?.version === 4 && Array.isArray(stored.fragments) && Array.isArray(stored.figures), "missing committed observation");
  const localIds = new Map(stored.figures.map(f => [f.id, f.localId]));
  requireEvidence(localIds.size === stored.figures.length, "duplicate figure identity");
  const local = (id: string): string => {
    const result = localIds.get(id);
    requireEvidence(result !== undefined, "unknown bound figure");
    return result;
  };
  const wire: PageObservation = {
    version: 4,
    fragments: stored.fragments.map(({ fragmentId: _id, ...f }) => ({
      ...f,
      markdown: f.markdown.replace(/(<figure id=")([^"<>]+)("\s*\/>)/g, (_match, start, id, end) => start + local(id) + end),
      figureRefs: f.figureRefs.map(local),
    })),
    figures: stored.figures.map(({ localId, ...f }) => ({ ...f, id: localId })),
  };
  const blank = page.producer === "local_blank";
  let value: PageObservation;
  if (blank) {
    requireEvidence(page.pageKind === "cover_or_blank" && wire.fragments.length === 0 && wire.figures.length === 0, "invalid locally proven blank");
    value = wire;
  } else {
    requireEvidence(page.producer === "vision" && page.pageKind === page.slot, "invalid observed page provenance");
    const parsed = parsePageObservation(JSON.stringify(wire));
    requireEvidence(parsed.ok, "invalid persisted observation");
    value = parsed.value;
  }
  const rebound = bindPageObservation(value, {
    runId: page.runId, slot: page.slot, pageNumber: page.pageNumber, attempt: page.attempts,
  });
  requireEvidence(isDeepStrictEqual(stored, rebound), "committed observation binding mismatch");
  return rebound;
}

/** Freeze the logical input to one selected, settled v4 extraction. Only the
 * wire copy is quantized; sources keep the exact host-bound observations.
 */
export function buildStructureSnapshot({ manifest, pages, pageCounts, promptHash }: StructureSnapshotArgs): StructureSnapshot {
  const runId = manifest.runId;
  requireEvidence(manifest.extractionVersion === 4 && typeof runId === "string" && runId.length > 0, "expected a v4 run");
  requireEvidence(typeof promptHash === "string" && /^[a-f0-9]{64}$/.test(promptHash), "invalid structuring prompt hash");
  requireEvidence(typeof manifest.questionSha256 === "string" && manifest.questionSha256.length > 0 &&
    typeof manifest.schemeSha256 === "string" && manifest.schemeSha256.length > 0, "missing PDF hashes");
  const schema = manifest.schemaSnapshot;
  const selected = new Set<string>();
  requireEvidence(slots.every(slot => Number.isSafeInteger(pageCounts[slot]) && pageCounts[slot] > 0) &&
    pageCounts.question + pageCounts.scheme <= MAX_PHYSICAL_PAGES, "invalid physical page count");
  for (const slot of slots) {
    const range = parsePageRange(manifest.pageRanges[slot], pageCounts[slot]);
    requireEvidence(range.ok, "invalid recorded page range");
    if (manifest.selectedRangesSaved) {
      const current = parsePageRange(manifest.selectedRanges[slot], pageCounts[slot]);
      requireEvidence(current.ok && isDeepStrictEqual(current.pages, range.pages), "selected page range changed");
    }
    for (const pageNumber of range.pages) selected.add(pageKeyFor(slot, pageNumber));
  }
  const recordedKeys = new Set(manifest.pageKeys);
  requireEvidence(recordedKeys.size === manifest.pageKeys.length &&
    recordedKeys.size === selected.size && [...selected].every(key => recordedKeys.has(key)), "manifest page scope mismatch");

  const byKey = new Map<string, PageDoc>();
  for (const page of pages) {
    requireEvidence(page.extractionVersion === 4 && page.runId === runId &&
      slots.includes(page.slot) && Number.isSafeInteger(page.pageNumber) && page.pageNumber > 0 &&
      page.pageKey === pageKeyFor(page.slot, page.pageNumber) && selected.has(page.pageKey), "page provenance mismatch");
    requireEvidence(!byKey.has(page.pageKey), "duplicate page record");
    requireEvidence(Number.isSafeInteger(page.attempts) && page.attempts > 0 &&
      Number.isFinite(page.committedAt) && page.committedAt >= 0, "invalid page revision");
    requireEvidence(page.status === "committed" || page.status === "failed", "invalid page status");
    requireEvidence(page.units.length === 0 && page.figures.length === 0, "unexpected legacy page evidence");
    if (page.schemaId !== undefined || page.schemaDigest !== undefined) {
      requireEvidence((page.schemaId ?? null) === (schema?.schemaId ?? null) &&
        (page.schemaDigest ?? null) === (schema?.digest ?? null), "page schema provenance mismatch");
    }
    byKey.set(page.pageKey, page);
  }
  requireEvidence(byKey.size === selected.size, "selected pages have not settled");

  const wirePages: StructureInput["pages"] = [];
  const sources = new Map<string, SourceFragment>();
  const aliases = new Map<string, string>();
  const figureIds = new Set<string>();
  const revisions: unknown[] = [];
  for (const slot of slots) {
    for (let pageNumber = 1; pageNumber <= pageCounts[slot]; pageNumber++) {
      const pageKey = pageKeyFor(slot, pageNumber);
      const page = byKey.get(pageKey);
      const wire: StructureInput["pages"][number] = {
        slot, pageNumber, state: "unselected", fragments: [], figures: [],
      };
      wirePages.push(wire);
      if (!page) {
        revisions.push([pageKey, "unselected"]);
        continue;
      }
      const provenance = [page.attempts, page.committedAt, page.producer,
        page.prompt?.promptHash ?? null, page.prompt?.promptSource ?? null,
        page.modelId, page.providerId, page.schemaId ?? null, page.schemaDigest ?? null];
      if (page.status === "failed") {
        requireEvidence(page.observation == null, "failed page contains committed observation");
        wire.state = "failed";
        revisions.push([pageKey, wire.state, provenance, page.error?.code ?? null]);
        continue;
      }
      requireEvidence(page.error === null, "committed page has a failure");
      const observation = verifyObservation(page);
      wire.state = page.producer === "local_blank" ? "proven_blank" : "observed";
      revisions.push([pageKey, wire.state, provenance, observation.pageRecordId, observation.observationDigest]);
      for (const f of observation.figures) {
        requireEvidence(!figureIds.has(f.id), "duplicate source figure ID");
        figureIds.add(f.id);
        wire.figures.push({ id: f.id, caption: f.caption, box: quantize(f.box) });
      }
      for (const [partIndex, f] of observation.fragments.entries()) {
        const alias = `${slot === "question" ? "Q" : "S"}${pageNumber}.${partIndex + 1}`;
        requireEvidence(!aliases.has(f.fragmentId) && !sources.has(alias), "duplicate source fragment ID");
        aliases.set(f.fragmentId, alias);
        sources.set(alias, { alias, slot, pageKey, pageNumber, partIndex, observation: f });
        const { fragmentId: _id, ...fragment } = f;
        wire.fragments.push({ ...structuredClone(fragment), id: alias, box: quantize(f.box) });
      }
    }
  }

  // Never hash the lossy model view as the source authority. Include the physical
  // page inventory and exact committed observation identities in physical order.
  const inputDigest = createHash("sha256").update(JSON.stringify([
    4, runId, manifest.questionSha256, manifest.schemeSha256, promptHash,
    schema === null ? null : [schema.schemaId, schema.digest, schema.body, schema.language, schema.source, schema.visionGrading ?? null],
    ...(schema && (schema.requireMaximumMarks !== undefined || schema.defaultMarks !== undefined || schema.defaultMcqMarks !== undefined)
      ? [[schema.requireMaximumMarks ?? null, schema.defaultMarks ?? null, schema.defaultMcqMarks ?? null]] : []),
    ...(manifest.paperType ? [manifest.paperType] : []),
    revisions,
  ])).digest("hex");
  const input: StructureInput = {
    version: 4, inputDigest,
    ...(manifest.paperType ? { paperType: manifest.paperType } : {}),
    schema: schema === null ? null : { id: schema.schemaId, digest: schema.digest, body: schema.body },
    pages: wirePages,
  };
  return Object.freeze({ runId, promptHash, ...(schema ? { markPolicy: Object.freeze({
    requireMaximumMarks: schema.requireMaximumMarks, defaultMarks: schema.defaultMarks, defaultMcqMarks: schema.defaultMcqMarks,
  }) } : {}), input: freezeTree(input), sources: freezeMap(sources), aliases: freezeMap(aliases) });
}
