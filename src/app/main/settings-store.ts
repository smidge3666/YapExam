import { PLUGIN_ROLE_KEY_PATTERN } from "@shared/plugin-paths.js";
import type { PluginRoleRoutingTable, Role, RoleRouting, RoleRoutingTable, Subject } from "@shared/types.js";
import { ANTIGRAVITY_PROVIDER_ID, ROLES, THINKING_LEVELS } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { readJson, writeJsonAtomic } from "./fs.js";
import {
  ANALYSIS_IMAGE_FORMAT_DEFAULT,
  PAGE_TIMEOUT_DEFAULT_SECONDS,
  PAGE_TIMEOUT_MAX_SECONDS,
  PAGE_TIMEOUT_MIN_SECONDS,
  VISION_PAGES_PER_CALL_DEFAULT,
  validVisionPagesPerCall,
  type VisionPagesPerCall,
  VISION_CONCURRENCY_DEFAULT,
  VISION_CONCURRENCY_MAX,
  VISION_CONCURRENCY_MIN,
  validAnalysisImageFormat,
  validPageTimeoutSeconds,
  validVisionConcurrency,
  type AnalysisImageFormat,
  type AnalysisPreferences,
} from "@shared/analysis-preferences.js";
import { E, appError } from "@shared/errors.js";

const ALLOWED_ANALYSIS_PREFERENCE_KEYS = new Set([
  "pageTimeoutSeconds",
  "visionPagesPerCall",
  "visionConcurrency",
  "analysisImageFormat",
]);

interface SettingsFile {
  version: 1;
  antigravityAdded?: boolean;
  roleRouting: RoleRoutingTable;
  pluginRoleRouting?: PluginRoleRoutingTable;
  pageTimeoutSeconds?: number;
  visionPagesPerCall?: VisionPagesPerCall;
  visionConcurrency?: number;
  analysisImageFormat?: AnalysisImageFormat;
}
const EMPTY: SettingsFile = { version: 1, roleRouting: {} };

function pluginRoutes(table?: PluginRoleRoutingTable): PluginRoleRoutingTable {
  const routes: PluginRoleRoutingTable = {};
  for (const [key, entry] of Object.entries(table ?? {})) {
    if (!PLUGIN_ROLE_KEY_PATTERN.test(key) || !entry) continue;
    const { model, thinking, temperature, maxOutputTokens } = entry;
    if (model !== null && (typeof model?.providerId !== "string" || !model.providerId ||
        typeof model.modelId !== "string" || !model.modelId)) continue;
    if (!(thinking?.kind === "preset" && THINKING_LEVELS.includes(thinking.level) ||
        thinking?.kind === "custom" && typeof thinking.json === "string")) continue;
    if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) ||
        maxOutputTokens !== null && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1)) continue;
    routes[key] = { model, thinking, temperature, maxOutputTokens };
  }
  return routes;
}

export class SettingsStore {
  #pluginRoutes: PluginRoleRoutingTable = {};
  get pluginRoleRouting() { return structuredClone(this.#pluginRoutes); }
  async updatePluginRoleRouting(table: PluginRoleRoutingTable) {
    return this.#enqueue(async () => {
      const next = pluginRoutes(table);
      if (!table || typeof table !== "object" || Array.isArray(table) || Object.keys(next).length !== Object.keys(table).length)
        throw appError(E.INVALID, "Invalid plugin role routing.");
      await writeJsonAtomic(this.paths.settingsFile, this.#snapshot({ pluginRoleRouting: next }));
      this.#pluginRoutes = next;
      return this.pluginRoleRouting;
    });
  }
  #acpAdded?: boolean;
  get antigravityAdded() { return this.#acpAdded === true; }
  /** Before opt-in existed, only a saved model choice (not the automatic row) was evidence of use. */
  restoreLegacyAntigravity(subjects: readonly Subject[]) {
    if (this.#acpAdded !== undefined) return;
    const usesAcp = (ref?: { providerId: string } | null) => ref?.providerId === ANTIGRAVITY_PROVIDER_ID;
    this.#acpAdded = [...Object.values(this.#value), ...Object.values(this.#pluginRoutes)].some(r => usesAcp(r?.model)) ||
      subjects.some(({ settings }) => settings.customModels.some(usesAcp) ||
        [...Object.values(settings.roleOverrides), ...Object.values(settings.pluginRoleOverrides ?? {})].some(r => usesAcp(r?.model)));
  }
  async setAntigravityAdded(added: boolean) {
    await this.#enqueue(async () => {
      if (this.#acpAdded === added) return;
      await writeJsonAtomic(this.paths.settingsFile, this.#snapshot({ antigravityAdded: added }));
      this.#acpAdded = added;
    });
  }
  #value: RoleRoutingTable = {};
  #pageTimeoutSeconds = PAGE_TIMEOUT_DEFAULT_SECONDS;
  #visionPagesPerCall: VisionPagesPerCall = VISION_PAGES_PER_CALL_DEFAULT;
  #visionConcurrency = VISION_CONCURRENCY_DEFAULT;
  #analysisImageFormat: AnalysisImageFormat = ANALYSIS_IMAGE_FORMAT_DEFAULT;
  #writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly paths: AppPaths) {}
  async load(): Promise<void> {
    const file = await readJson<SettingsFile>(this.paths.settingsFile, EMPTY);
    this.#acpAdded = typeof file.antigravityAdded === "boolean" ? file.antigravityAdded : undefined;
    this.#pluginRoutes = pluginRoutes(file.pluginRoleRouting);
    const stored = file.roleRouting;
    this.#pageTimeoutSeconds = validPageTimeoutSeconds(file.pageTimeoutSeconds) ? file.pageTimeoutSeconds : PAGE_TIMEOUT_DEFAULT_SECONDS;
    this.#visionPagesPerCall = validVisionPagesPerCall(file.visionPagesPerCall) ? file.visionPagesPerCall : VISION_PAGES_PER_CALL_DEFAULT;
    this.#visionConcurrency = validVisionConcurrency(file.visionConcurrency) ? file.visionConcurrency : VISION_CONCURRENCY_DEFAULT;
    this.#analysisImageFormat = validAnalysisImageFormat(file.analysisImageFormat) ? file.analysisImageFormat : ANALYSIS_IMAGE_FORMAT_DEFAULT;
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
  get visionPagesPerCall() { return this.#visionPagesPerCall; }
  get visionConcurrency(): number { return this.#visionConcurrency; }
  get analysisImageFormat(): AnalysisImageFormat { return this.#analysisImageFormat; }
  get analysisPreferences(): AnalysisPreferences {
    return {
      pageTimeoutSeconds: this.#pageTimeoutSeconds,
      visionPagesPerCall: this.#visionPagesPerCall,
      visionConcurrency: this.#visionConcurrency,
      analysisImageFormat: this.#analysisImageFormat,
    };
  }
  #enqueue<T>(write: () => Promise<T>): Promise<T> {
    const result = this.#writes.then(write);
    this.#writes = result.catch(() => undefined);
    return result;
  }
  #snapshot(overrides?: Partial<SettingsFile>): SettingsFile {
    return {
      version: 1,
      antigravityAdded: overrides?.antigravityAdded ?? this.#acpAdded,
      pluginRoleRouting: overrides?.pluginRoleRouting ?? this.#pluginRoutes,
      roleRouting: overrides?.roleRouting ?? this.#value,
      pageTimeoutSeconds: overrides?.pageTimeoutSeconds ?? this.#pageTimeoutSeconds,
      visionPagesPerCall: overrides?.visionPagesPerCall ?? this.#visionPagesPerCall,
      visionConcurrency: overrides?.visionConcurrency ?? this.#visionConcurrency,
      analysisImageFormat: overrides?.analysisImageFormat ?? this.#analysisImageFormat,
    };
  }
  async update(roleRouting: RoleRoutingTable): Promise<RoleRoutingTable> {
    return this.#enqueue(async () => {
      const next: RoleRoutingTable = {};
      for (const role of ROLES) if (roleRouting[role]) next[role] = roleRouting[role];
      await writeJsonAtomic(this.paths.settingsFile, this.#snapshot({ roleRouting: next }));
      this.#value = next;
      return this.roleRouting;
    });
  }
  async updatePageTimeout(seconds: unknown): Promise<number> {
    if (!validPageTimeoutSeconds(seconds)) {
      throw appError(E.INVALID, `Page timeout must be a whole number from ${PAGE_TIMEOUT_MIN_SECONDS} to ${PAGE_TIMEOUT_MAX_SECONDS} seconds.`);
    }
    return this.#enqueue(async () => {
      await writeJsonAtomic(this.paths.settingsFile, this.#snapshot({ pageTimeoutSeconds: seconds }));
      this.#pageTimeoutSeconds = seconds;
      return seconds;
    });
  }
  async updateAnalysisPreferences(patch: unknown): Promise<AnalysisPreferences> {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw appError(E.INVALID, "Analysis preferences must be an object.");
    }
    const raw = patch as Record<string, unknown>;
    const keys = Object.keys(raw);
    if (keys.length === 0) {
      throw appError(E.INVALID, "At least one analysis preference must be provided.");
    }
    for (const key of keys) {
      if (!ALLOWED_ANALYSIS_PREFERENCE_KEYS.has(key)) {
        throw appError(E.INVALID, `Unknown analysis preference: ${key}.`);
      }
    }
    let nextTimeout: number | undefined;
    let nextConcurrency: number | undefined;
    let nextPages: VisionPagesPerCall | undefined;
    if (Object.hasOwn(raw, "visionPagesPerCall")) {
      if (!validVisionPagesPerCall(raw.visionPagesPerCall)) throw appError(E.INVALID, "Choose one or two pages per Vision request.");
      nextPages = raw.visionPagesPerCall;
    }
    let nextFormat: AnalysisImageFormat | undefined;
    if (Object.hasOwn(raw, "pageTimeoutSeconds")) {
      if (!validPageTimeoutSeconds(raw.pageTimeoutSeconds)) {
        throw appError(E.INVALID, `Page timeout must be a whole number from ${PAGE_TIMEOUT_MIN_SECONDS} to ${PAGE_TIMEOUT_MAX_SECONDS} seconds.`);
      }
      nextTimeout = raw.pageTimeoutSeconds;
    }
    if (Object.hasOwn(raw, "visionConcurrency")) {
      if (!validVisionConcurrency(raw.visionConcurrency)) {
        throw appError(E.INVALID, `Parallel Vision pages must be a whole number from ${VISION_CONCURRENCY_MIN} to ${VISION_CONCURRENCY_MAX}.`);
      }
      nextConcurrency = raw.visionConcurrency;
    }
    if (Object.hasOwn(raw, "analysisImageFormat")) {
      if (!validAnalysisImageFormat(raw.analysisImageFormat)) {
        throw appError(E.INVALID, "Page scan image format must be WebP or PNG.");
      }
      nextFormat = raw.analysisImageFormat;
    }
    return this.#enqueue(async () => {
      const pageTimeoutSeconds = nextTimeout ?? this.#pageTimeoutSeconds;
      const visionPagesPerCall = nextPages ?? this.#visionPagesPerCall;
      const visionConcurrency = nextConcurrency ?? this.#visionConcurrency;
      const analysisImageFormat = nextFormat ?? this.#analysisImageFormat;
      await writeJsonAtomic(this.paths.settingsFile, this.#snapshot({
        pageTimeoutSeconds,
        visionPagesPerCall,
        visionConcurrency,
        analysisImageFormat,
      }));
      this.#pageTimeoutSeconds = pageTimeoutSeconds;
      this.#visionPagesPerCall = visionPagesPerCall;
      this.#visionConcurrency = visionConcurrency;
      this.#analysisImageFormat = analysisImageFormat;
      return this.analysisPreferences;
    });
  }
}
