import type { Role, RoleRouting, RoleRoutingTable } from "@shared/types.js";
import { ROLES } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { readJson, writeJsonAtomic } from "./fs.js";
import { PAGE_TIMEOUT_DEFAULT_SECONDS, validPageTimeoutSeconds } from "@shared/analysis-preferences.js";
import { E, appError } from "@shared/errors.js";

interface SettingsFile { version: 1; roleRouting: RoleRoutingTable; pageTimeoutSeconds?: number; }
const EMPTY: SettingsFile = { version: 1, roleRouting: {} };

export class SettingsStore {
  #value: RoleRoutingTable = {};
  #pageTimeoutSeconds = PAGE_TIMEOUT_DEFAULT_SECONDS;
  #writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly paths: AppPaths) {}
  async load(): Promise<void> {
    const file = await readJson<SettingsFile>(this.paths.settingsFile, EMPTY);
    const stored = file.roleRouting;
    this.#pageTimeoutSeconds = validPageTimeoutSeconds(file.pageTimeoutSeconds) ? file.pageTimeoutSeconds : PAGE_TIMEOUT_DEFAULT_SECONDS;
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
  get pageTimeoutSeconds(): number { return this.#pageTimeoutSeconds; }
  #enqueue<T>(write: () => Promise<T>): Promise<T> {
    const result = this.#writes.then(write);
    this.#writes = result.catch(() => undefined);
    return result;
  }
  async update(roleRouting: RoleRoutingTable): Promise<RoleRoutingTable> {
    return this.#enqueue(async () => {
      const next = { ...roleRouting };
      await writeJsonAtomic(this.paths.settingsFile, { version: 1, roleRouting: next, pageTimeoutSeconds: this.#pageTimeoutSeconds });
      this.#value = next;
      return this.roleRouting;
    });
  }
  async updatePageTimeout(seconds: unknown): Promise<number> {
    if (!validPageTimeoutSeconds(seconds)) throw appError(E.INVALID, "Page timeout must be a whole number from 5 to 600 seconds.");
    return this.#enqueue(async () => {
      await writeJsonAtomic(this.paths.settingsFile, { version: 1, roleRouting: this.#value, pageTimeoutSeconds: seconds });
      this.#pageTimeoutSeconds = seconds;
      return seconds;
    });
  }
}
