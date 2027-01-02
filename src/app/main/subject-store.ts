import { rm } from "node:fs/promises";
import type {
  CustomModel,
  Role,
  RoleOverride,
  Subject,
  SubjectSettings,
  ThinkingLevel,
} from "@shared/types.js";
import { PLUGIN_ROLE_KEY_PATTERN } from "@shared/plugin-paths.js";
import { ROLES, THINKING_LEVELS } from "@shared/types.js";
import { normaliseOverrideInput } from "./analysis/role-resolution.js";
import type { AppPaths } from "./paths.js";
import { sessionsDir, subjectDir, subjectFile } from "./paths.js";
import { ensureDir, newId, readJson, writeJsonAtomic } from "./fs.js";

interface StoredSubject extends Subject { version: 1; }

const defaultSettings = (): SubjectSettings => ({
  schemaId: null,
  customModels: [],
  roleOverrides: {},
});

const isThinkingLevel = (value: unknown): value is ThinkingLevel =>
  typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);

function normalizeCustomModels(models: unknown): readonly CustomModel[] {
  if (!Array.isArray(models)) return [];
  const out: CustomModel[] = [];
  for (const raw of models) {
    if (!raw || typeof raw !== "object") continue;
    const value = raw as Record<string, unknown>;
    // Old Phase 1 records used { id, label }. Keep them readable as a custom
    // model entry without inventing a provider association.
    if (typeof value.id === "string" && typeof value.providerId !== "string") continue;
    if (typeof value.providerId === "string" && typeof value.modelId === "string") {
      out.push({
        providerId: value.providerId,
        modelId: value.modelId,
        thinkingLevel: isThinkingLevel(value.thinkingLevel) ? value.thinkingLevel : "off",
      });
    }
  }
  return out;
}

/**
 * Normalise `roleOverrides` for storage, per contract §14.
 *
 * The rule the first version got wrong: a `model: null` entry is **normalised to
 * "override absent"**, not persisted. "Use global (default)" therefore has exactly
 * one representation — a missing key — and the store never holds two.
 *
 * Also per §14: unknown role keys are dropped, a malformed entry is dropped rather
 * than crashing a subject load, and absent thinking/temperature/output-limit become
 * `null` (meaning "inherit from global field by field"), **not** an `off` preset.
 * Defaulting thinking to `off` here would silently disable reasoning for a role the
 * user only wanted to point at a different model.
 */
function normalizeRoleOverrides(value: unknown): Partial<Record<Role, RoleOverride>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Partial<Record<Role, RoleOverride>> = {};
  for (const role of ROLES) {
    const normalised = normaliseOverrideInput((value as Record<string, unknown>)[role]);
    // `undefined` means "use global" — the key is omitted, not stored as null.
    if (normalised) out[role] = normalised;
  }
  return out;
}

function normalizeSettings(settings: SubjectSettings | undefined): SubjectSettings {
  const base = settings ?? defaultSettings();
  const pluginRoleOverrides: Record<string, RoleOverride> = {};
  for (const [key, entry] of Object.entries(base.pluginRoleOverrides ?? {})) {
    const value = normaliseOverrideInput(entry);
    if (value && PLUGIN_ROLE_KEY_PATTERN.test(key)) pluginRoleOverrides[key] = value;
  }
  return {
    ...(Object.keys(pluginRoleOverrides).length && { pluginRoleOverrides }),
    schemaId: base.schemaId,
    customModels: normalizeCustomModels(base.customModels),
    roleOverrides: normalizeRoleOverrides(base.roleOverrides),
  };
}

function normalizeSubject(subject: StoredSubject): StoredSubject {
  return { ...subject, settings: normalizeSettings(subject.settings) };
}

export class SubjectStore {
  // Settings, rename and session-count patches all replace the same JSON file.
  // Serialize read/modify/write so metadata updates cannot resurrect an old schema.
  private updates: Promise<unknown> = Promise.resolve();

  constructor(private readonly paths: AppPaths) {}

  async list(): Promise<Subject[]> {
    await ensureDir(this.paths.subjectsDir);
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(this.paths.subjectsDir, { withFileTypes: true });
    const out: Subject[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const subject = await readJson<StoredSubject | null>(subjectFile(this.paths, entry.name), null);
      if (subject) out.push(normalizeSubject(subject));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<Subject | undefined> {
    const subject = await readJson<StoredSubject | null>(subjectFile(this.paths, id), null);
    return subject ? normalizeSubject(subject) : undefined;
  }

  async create(name: string, settings?: SubjectSettings): Promise<Subject> {
    const id = newId();
    const subject: StoredSubject = {
      version: 1,
      id,
      name: name.trim(),
      createdAt: new Date().toISOString(),
      settings: normalizeSettings(settings),
      sessionCount: 0,
    };
    await ensureDir(sessionsDir(this.paths, id));
    await writeJsonAtomic(subjectFile(this.paths, id), subject);
    return subject;
  }

  async update(id: string, patch: Partial<Pick<Subject, "name" | "settings" | "sessionCount">>): Promise<Subject> {
    const next = this.updates.then(async () => {
      const old = await this.get(id);
      if (!old) throw Object.assign(new Error("Subject not found"), { code: "E_NOT_FOUND" });
      const subject: StoredSubject = {
        version: 1,
        ...old,
        ...patch,
        settings: patch.settings ? normalizeSettings(patch.settings) : old.settings,
      };
      await writeJsonAtomic(subjectFile(this.paths, id), subject);
      return subject;
    });
    this.updates = next.catch(() => undefined);
    return next;
  }

  async adjustSessionCount(id: string, delta: number): Promise<Subject | null> {
    const next = this.updates.then(async () => {
      const old = await this.get(id);
      if (!old) return null;
      const subject: StoredSubject = {
        version: 1,
        ...old,
        sessionCount: Math.max(0, old.sessionCount + delta),
      };
      await writeJsonAtomic(subjectFile(this.paths, id), subject);
      return subject;
    });
    this.updates = next.catch(() => undefined);
    return next;
  }

  async remove(id: string): Promise<void> {
    await rm(subjectDir(this.paths, id), { recursive: true, force: true });
  }
}
