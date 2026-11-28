import type { Role, RoleRouting, RoleRoutingTable } from "@shared/types.js";
import { ROLES } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { readJson, writeJsonAtomic } from "./fs.js";

interface SettingsFile { version: 1; roleRouting: RoleRoutingTable; }
const EMPTY: SettingsFile = { version: 1, roleRouting: {} };

export class SettingsStore {
  #value: RoleRoutingTable = {};
  constructor(private readonly paths: AppPaths) {}
  async load(): Promise<void> {
    const stored = (await readJson<SettingsFile>(this.paths.settingsFile, EMPTY)).roleRouting;
    // Unknown role keys are dropped rather than carried (contract §14). A file
    // written before v4.18 may hold a `checker` entry: the role no longer exists
    // (owner decision §32), and an unlisted key reaching the renderer would offer
    // the user a role no code path resolves. Dropping in memory, never by
    // rewriting the file, keeps the load tolerant and the user's file untouched.
    const routing: Partial<Record<Role, RoleRouting>> = {};
    for (const role of ROLES) {
      const entry = stored?.[role];
      if (entry) routing[role] = entry;
    }
    this.#value = routing as RoleRoutingTable;
  }
  get roleRouting(): RoleRoutingTable { return { ...this.#value }; }
  async update(roleRouting: RoleRoutingTable): Promise<RoleRoutingTable> {
    this.#value = { ...roleRouting };
    await writeJsonAtomic(this.paths.settingsFile, { version: 1, roleRouting: this.#value });
    return this.roleRouting;
  }
}
