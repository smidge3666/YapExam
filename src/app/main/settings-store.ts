import type { Role, RoleRouting, RoleRoutingTable } from "@shared/types.js";
import { ROLES } from "@shared/types.js";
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
  roleRouting: RoleRoutingTable;
  pageTimeoutSeconds?: number;
  visionPagesPerCall?: VisionPagesPerCall;
  visionConcurrency?: number;
  analysisImageFormat?: AnalysisImageFormat;
}
const EMPTY: SettingsFile = { version: 1, roleRouting: {} };

export class SettingsStore {
  #value: RoleRoutingTable = {};
  #pageTimeoutSeconds = PAGE_TIMEOUT_DEFAULT_SECONDS;
  #visionPagesPerCall: VisionPagesPerCall = VISION_PAGES_PER_CALL_DEFAULT;
  #visionConcurrency = VISION_CONCURRENCY_DEFAULT;
  #analysisImageFormat: AnalysisImageFormat = ANALYSIS_IMAGE_FORMAT_DEFAULT;
  #writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly paths: AppPaths) {}
  async load(): Promise<void> {
    const file = await readJson<SettingsFile>(this.paths.settingsFile, EMPTY);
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
      roleRouting: overrides?.roleRouting ?? this.#value,
      pageTimeoutSeconds: overrides?.pageTimeoutSeconds ?? this.#pageTimeoutSeconds,
      visionPagesPerCall: overrides?.visionPagesPerCall ?? this.#visionPagesPerCall,
      visionConcurrency: overrides?.visionConcurrency ?? this.#visionConcurrency,
      analysisImageFormat: overrides?.analysisImageFormat ?? this.#analysisImageFormat,
    };
  }
  async update(roleRouting: RoleRoutingTable): Promise<RoleRoutingTable> {
    return this.#enqueue(async () => {
      const next = { ...roleRouting };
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
