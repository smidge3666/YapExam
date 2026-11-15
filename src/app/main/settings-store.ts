import type { RoleRoutingTable } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { readJson, writeJsonAtomic } from "./fs.js";

interface SettingsFile { version: 1; roleRouting: RoleRoutingTable; }
const EMPTY: SettingsFile = { version: 1, roleRouting: {} };

export class SettingsStore {
  #value: RoleRoutingTable = {};
  constructor(private readonly paths: AppPaths) {}
  async load(): Promise<void> { this.#value = (await readJson<SettingsFile>(this.paths.settingsFile, EMPTY)).roleRouting ?? {}; }
  get roleRouting(): RoleRoutingTable { return { ...this.#value }; }
  async update(roleRouting: RoleRoutingTable): Promise<RoleRoutingTable> {
    this.#value = { ...roleRouting };
    await writeJsonAtomic(this.paths.settingsFile, { version: 1, roleRouting: this.#value });
    return this.roleRouting;
  }
}
