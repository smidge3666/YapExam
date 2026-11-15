import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";

/** Runtime surface returned by the pinned Pi Durable package. */
export interface DurableRuntime {
  readonly version: string;
  readonly Harness: unknown;
  readonly defineDoc: unknown;
  readonly createRegistry: unknown;
  readonly openNodeSqliteStorage: unknown;
}

let cached: Promise<DurableRuntime> | undefined;

/**
 * The single Pi Durable import boundary (spec §22.6).
 *
 * No other main module imports @earendil-works/pi-durable. Keeping this dynamic
 * also makes the experimental node:sqlite dependency lazy and gives upgrades a
 * single compatibility seam.
 */
export function loadDurable(): Promise<DurableRuntime> {
  cached ??= (async () => {
    const durable = await import("@earendil-works/pi-durable");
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
      createRegistry: durable.createRegistry,
      openNodeSqliteStorage: sqlite.openNodeSqliteStorage,
    };
  })();
  return cached;
}

/** Context is deliberately imported from Chord, not hidden in the loader. */
export type DurableContext = Context;
