import { rm } from "node:fs/promises";
import type { CustomModel, Role, RoleRouting, Subject, SubjectSettings, ThinkingLevel } from "@shared/types.js";
import { ROLES, THINKING_LEVELS } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { sessionsDir, subjectDir, subjectFile } from "./paths.js";
import { ensureDir, newId, readJson, writeJsonAtomic } from "./fs.js";

interface StoredSubject extends Subject { version: 1; }

const defaultSettings = (): SubjectSettings => ({
  medium: "BM",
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
 * Normalise `roleOverrides` defensively, the same way `customModels` is handled.
 *
 * Unknown role keys are dropped (not preserved and not treated as an error), and
 * a malformed entry is dropped rather than crashing a subject load. An empty or
 * absent map is the documented "use global" state, so this function losing
 * nothing is the normal case for legacy files written before the field existed.
 */
function normalizeRoleOverrides(value: unknown): Partial<Record<Role, RoleRouting>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Partial<Record<Role, RoleRouting>> = {};
  for (const role of ROLES) {
    const raw = (value as Record<string, unknown>)[role];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const model = entry.model;
    // `model: null` is a legal "unassigned" value and must survive normalisation.
    let normalisedModel: RoleRouting["model"] = null;
    if (model && typeof model === "object" && !Array.isArray(model)) {
      const ref = model as Record<string, unknown>;
      if (typeof ref.providerId === "string" && typeof ref.modelId === "string") {
        normalisedModel = { providerId: ref.providerId, modelId: ref.modelId };
      }
    }
    const thinking = entry.thinking;
    const normalisedThinking: RoleRouting["thinking"] =
      thinking && typeof thinking === "object" && !Array.isArray(thinking)
        ? (thinking as RoleRouting["thinking"])
        : { kind: "preset", level: "off" };
    out[role] = {
      model: normalisedModel,
      thinking: normalisedThinking,
      temperature: typeof entry.temperature === "number" ? entry.temperature : null,
      maxOutputTokens: typeof entry.maxOutputTokens === "number" ? entry.maxOutputTokens : null,
    };
  }
  return out;
}

function normalizeSettings(settings: SubjectSettings | undefined): SubjectSettings {
  const base = settings ?? defaultSettings();
  return {
    ...base,
    customModels: normalizeCustomModels(base.customModels),
    roleOverrides: normalizeRoleOverrides(base.roleOverrides),
  };
}

function normalizeSubject(subject: StoredSubject): StoredSubject {
  return { ...subject, settings: normalizeSettings(subject.settings) };
}

export class SubjectStore {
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
  }

  async remove(id: string): Promise<void> {
    await rm(subjectDir(this.paths, id), { recursive: true, force: true });
  }
}
