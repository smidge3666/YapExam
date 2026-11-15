import { rm } from "node:fs/promises";
import type { Subject, SubjectSettings } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { sessionsDir, subjectDir, subjectFile } from "./paths.js";
import { ensureDir, newId, readJson, writeJsonAtomic } from "./fs.js";

interface StoredSubject extends Subject { version: 1; }

const defaultSettings = (): SubjectSettings => ({ medium: "BM", schemaId: null, routing: {} });

export class SubjectStore {
  constructor(private readonly paths: AppPaths) {}
  async list(): Promise<Subject[]> {
    await ensureDir(this.paths.subjectsDir);
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(this.paths.subjectsDir, { withFileTypes: true });
    const out: Subject[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const id = entry.name;
      const subject = await readJson<StoredSubject | null>(subjectFile(this.paths, id), null);
      if (subject) out.push(subject);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  async get(id: string): Promise<Subject | undefined> {
    return (await readJson<StoredSubject | null>(subjectFile(this.paths, id), null)) ?? undefined;
  }
  async create(name: string, settings?: SubjectSettings): Promise<Subject> {
    const id = newId(); const now = new Date().toISOString();
    const subject: StoredSubject = { version: 1, id, name: name.trim(), createdAt: now, settings: settings ?? defaultSettings(), sessionCount: 0 };
    await ensureDir(sessionsDir(this.paths, id)); await writeJsonAtomic(subjectFile(this.paths, id), subject); return subject;
  }
  async update(id: string, patch: Partial<Pick<Subject, "name" | "settings" | "sessionCount">>): Promise<Subject> {
    const old = await this.get(id); if (!old) throw Object.assign(new Error("Subject not found"), { code: "E_NOT_FOUND" });
    const subject: StoredSubject = { version: 1, ...old, ...patch }; await writeJsonAtomic(subjectFile(this.paths, id), subject); return subject;
  }
  async remove(id: string): Promise<void> { await rm(subjectDir(this.paths, id), { recursive: true, force: true }); }
}
