import type { DiscoveredModel } from "@shared/types.js";
import { PlanTransportFault, planAbort, planFetch, planRecord, readPlanBody, validPlanSlug } from "./chatgpt-plan-transport.js";

const CATALOG_BYTES = 2 * 1024 * 1024;
const invalid = (): never => { throw new PlanTransportFault("bad_response"); };

/** Account catalog only; do not infer capabilities or import a bundled model list. */
export function parsePlanCatalog(payload: unknown): readonly DiscoveredModel[] {
  const models = planRecord(payload)?.models;
  if (!Array.isArray(models) || models.length > 4096) return invalid();
  const seen = new Set<string>();
  const result: DiscoveredModel[] = [];
  for (const item of models) {
    const record = planRecord(item);
    if (!record || !validPlanSlug(record.slug) || typeof record.visibility !== "string" ||
      !record.visibility || record.visibility.length > 64 || typeof record.display_name !== "string" ||
      !record.display_name.trim() || record.display_name.length > 256 || /[\p{Cc}\p{Cf}]/u.test(record.display_name) ||
      seen.has(record.slug)) return invalid();
    seen.add(record.slug);
    if (record.visibility === "list") result.push({
      id: record.slug, displayName: record.display_name, ownedBy: null, contextLength: null,
      inputModalities: [], reportedThinkingLevelMap: null,
    });
  }
  return result;
}

export async function fetchPlanCatalog(input: { accessToken: string; signal: AbortSignal; fetch?: typeof fetch }): Promise<readonly DiscoveredModel[]> {
  const response = await planFetch("/v1/models", input.accessToken, input.signal, input.fetch);
  const text = await readPlanBody(response, input.signal, CATALOG_BYTES);
  try {
    const result = parsePlanCatalog(JSON.parse(text));
    // Catalog metadata may reach the renderer; do not publish an echoed credential.
    if (result.some(m => m.id.includes(input.accessToken) || m.displayName?.includes(input.accessToken))) invalid();
    planAbort(input.signal);
    return result;
  } catch (cause) {
    planAbort(input.signal);
    if (cause instanceof PlanTransportFault) throw cause;
    return invalid();
  }
}
