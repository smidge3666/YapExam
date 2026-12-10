import { getSupportedThinkingLevels, type Model, type Api } from "@earendil-works/pi-ai";
import type { DiscoveredModel, PiCatalogModel, ThinkingLevel, ThinkingLevelMap, ThinkingSetting } from "@shared/types.js";
import { PlanTransportFault, validatePlanOptions, type PlanOptions } from "./chatgpt-plan-transport.js";

type PlanMetadata = { row: PiCatalogModel; map: ThinkingLevelMap; maxOutputTokens: number };
type Catalog = { rows: readonly PiCatalogModel[]; openai: ReadonlyMap<string, PlanMetadata> };
let loading: Promise<Catalog> | undefined;
let loaded: Catalog | undefined;
const validEffort = (effort: string) => ["none", "minimal", "low", "medium", "high", "xhigh"].includes(effort);

function project(model: Model<Api>): PiCatalogModel {
  return { provider: model.provider, id: model.id, name: model.name,
    inputModalities: [...model.input], contextLength: model.contextWindow,
    thinkingLevels: getSupportedThinkingLevels(model), source: "pi" };
}

/** Lazy static catalog read; never constructs providers or performs discovery. */
export async function loadPiCatalog(): Promise<readonly PiCatalogModel[]> {
  loading ??= import("@earendil-works/pi-ai/providers/all").then(({ getBuiltinProviders, getBuiltinModels }) => {
    const rows: PiCatalogModel[] = [];
    const openai = new Map<string, PlanMetadata>();
    for (const provider of getBuiltinProviders()) {
      for (const model of getBuiltinModels(provider)) {
        if (model.type !== "chat") continue;
        const row = project(model);
        rows.push(row);
        if (provider !== "openai" || model.provider !== "openai" || model.api !== "openai-responses") continue;
        const map = model.thinkingLevelMap ?? {};
        const thinkingLevels = row.thinkingLevels.filter(level => {
          const mapped = map[level];
          return mapped !== null && (level === "off" && mapped === undefined || validEffort(mapped ?? level));
        });
        openai.set(row.id, { row: { ...row, thinkingLevels }, map, maxOutputTokens: model.maxTokens });
      }
    }
    return loaded = { rows, openai };
  }).catch(error => { loading = undefined; throw error; });
  return (await loading).rows;
}

/** Preserve the account's visible rows; only project static metadata at read time. */
export function enrichPlanCatalog(models: readonly DiscoveredModel[]): readonly DiscoveredModel[] {
  return models.map(model => {
    const match = loaded?.openai.get(model.id);
    return match ? { ...model, inputModalities: match.row.inputModalities, contextLength: match.row.contextLength,
      thinkingLevels: match.row.thinkingLevels, metadataSource: "pi", maxOutputTokens: match.maxOutputTokens } : model;
  });
}

/** Plan wire effort must be supported by the exact model as well as the transport. */
export function validatePlanModelOptions(modelId: string,
  input: { thinking: ThinkingSetting; temperature: number | null; maxOutputTokens: number | null }): PlanOptions {
  const match = loaded?.openai.get(modelId);
  if (match && input.thinking.kind === "preset" && !match.row.thinkingLevels.includes(input.thinking.level)) {
    throw new PlanTransportFault("unsupported");
  }
  const options = validatePlanOptions(input, match?.map);
  assertPlanModelOptions(modelId, options);
  return options;
}

export function assertPlanModelOptions(modelId: string, options: PlanOptions): void {
  const match = loaded?.openai.get(modelId);
  if (!match || options.reasoningEffort === undefined) return;
  if (!match.row.thinkingLevels.some((level: ThinkingLevel) => (match.map[level] ?? (level === "off" ? undefined : level)) === options.reasoningEffort)) {
    throw new PlanTransportFault("unsupported");
  }
}
