import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";

type Core = typeof import("@earendil-works/pi-durable");
export type DefinitionHelpers = Pick<Core, "defineDoc" | "defineDocFamily" | "defineTask" | "createRegistry">;

/** Definition modules share one lazy core import; only the storage owner loads SQLite. */
let core: Promise<Core> | undefined;
export function loadDefinitionHelpers(): Promise<DefinitionHelpers> {
  return core ??= import("@earendil-works/pi-durable");
}

/** Runtime surface returned by the pinned Pi Durable package. */
export interface DurableRuntime extends DefinitionHelpers {
  readonly version: string;
  readonly Harness: Core["Harness"];
  readonly openStorage: (storagePath: string) => Promise<unknown>;
  readonly openNodeSqliteStorage: typeof import("@earendil-works/pi-durable/storage/sqlite/node").openNodeSqliteStorage;
}

let cached: Promise<DurableRuntime> | undefined;
let runtimeFactory: () => Promise<DurableRuntime> = openDefaultRuntime;

export function registerDurableRuntimeFactory(factory: () => Promise<DurableRuntime>): void {
  runtimeFactory = factory;
  cached = undefined;
}

/**
 * The single Pi Durable import boundary (spec §22.6).
 *
 * No other main module imports @earendil-works/pi-durable. Keeping this dynamic
 * also makes the experimental node:sqlite dependency lazy and gives upgrades a
 * single compatibility seam.
 */
export function loadDurable(): Promise<DurableRuntime> {
  return cached ??= runtimeFactory();
}

async function openDefaultRuntime(): Promise<DurableRuntime> {
  const durable = await (core ??= import("@earendil-works/pi-durable"));
  const sqlite = await import("@earendil-works/pi-durable/storage/sqlite/node");
  const packageJsonPath = join(process.cwd(), "node_modules", "@earendil-works", "pi-durable", "package.json");
  let version = "unknown";
  try {
    const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8")) as { version?: string };
    version = packageJson.version ?? version;
  } catch {
    // The package's runtime exports are more important than the display value.
  }
  return {
    version,
    Harness: durable.Harness,
    defineDoc: durable.defineDoc,
    defineDocFamily: durable.defineDocFamily,
    defineTask: durable.defineTask,
    createRegistry: durable.createRegistry,
    openStorage: sqlite.openNodeSqliteStorage,
    openNodeSqliteStorage: sqlite.openNodeSqliteStorage,
  };
}

/** Context is deliberately imported from Chord, not hidden in the loader. */
export type DurableContext = Context;
