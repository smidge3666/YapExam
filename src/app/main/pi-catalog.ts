import { getSupportedThinkingLevels, type Model, type Api } from "@earendil-works/pi-ai";
import type { PiCatalogModel } from "@shared/types.js";

let loading: Promise<readonly PiCatalogModel[]> | undefined;

function project(model: Model<Api>): PiCatalogModel {
  return { provider: model.provider, id: model.id, name: model.name,
    inputModalities: [...model.input], contextLength: model.contextWindow,
    thinkingLevels: getSupportedThinkingLevels(model), source: "pi" };
}

/** Lazy static catalog read; never constructs providers or performs discovery. */
export async function loadPiCatalog(): Promise<readonly PiCatalogModel[]> {
  loading ??= import("@earendil-works/pi-ai/providers/all").then(({ getBuiltinProviders, getBuiltinModels }) => {
    const rows: PiCatalogModel[] = [];
    for (const provider of getBuiltinProviders()) {
      for (const model of getBuiltinModels(provider)) {
        if (model.type === "chat") rows.push(project(model));
      }
    }
    return rows;
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}
