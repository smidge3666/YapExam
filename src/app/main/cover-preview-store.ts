import { randomBytes } from "node:crypto";
import { readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { COVER_UNIT_ID, type CoverAddress, type CoverInk, type CoverInkSave, type CoverPreview, type CoverThumbSave } from "@shared/cover-preview.js";
import { E, appError } from "@shared/errors.js";
import type { SessionSummary } from "@shared/types.js";
import { coverInkFile, coverThumbFile, coverThumbIdentityFile, sessionFile, sessionPdfFile, sessionsDir, type AppPaths } from "./paths.js";
import { readJson, writeJsonAtomic } from "./fs.js";
import { validateDraftInk } from "./voice/draft-ink.js";
import { validateInk } from "./voice/handwriting.js";

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{32}$/;
const MAX_THUMB_BYTES = 512 * 1024;
const MAX_THUMB_EDGE = 512;
export const MAX_INK_FILE_BYTES = 24 * 1024 * 1024; // Bound reads even for older, indented JSON.
const empty = (): CoverPreview => ({ ink: null, thumb: null });
const invalid = () => appError(E.INVALID, "Invalid cover preview.");
const conflict = () => appError(E.CONFLICT, "The cover changed. Reopen the paper and try again.");

export function validateCoverInkDocument(value: unknown, expectedSha256: string): CoverInk {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const doc = value as Partial<CoverInk>;
  if (
    doc.version !== 1 ||
    typeof doc.sha256 !== "string" ||
    !HASH.test(doc.sha256) ||
    doc.sha256 !== expectedSha256 ||
    !Number.isSafeInteger(doc.revision) ||
    (doc.revision as number) < 1 ||
    !validGeometry(doc as Pick<CoverInk, "pageWidth" | "pageHeight" | "rotation">) ||
    !Array.isArray(doc.strokes) ||
    !validStrokes(doc as Pick<CoverInk, "pageWidth" | "pageHeight" | "strokes">)
  ) {
    throw invalid();
  }
  return {
    version: 1,
    sha256: doc.sha256,
    revision: doc.revision as number,
    pageWidth: doc.pageWidth as number,
    pageHeight: doc.pageHeight as number,
    rotation: doc.rotation as CoverInk["rotation"],
    strokes: doc.strokes,
  };
}

function validAddress(value: unknown): value is CoverAddress {
  if (!value || typeof value !== "object") return false;
  const { subjectId, sessionId, sha256 } = value as Partial<CoverAddress>;
  return typeof subjectId === "string" && ID.test(subjectId) && typeof sessionId === "string" && ID.test(sessionId) && typeof sha256 === "string" && HASH.test(sha256);
}

function validGeometry(value: Pick<CoverInk, "pageWidth" | "pageHeight" | "rotation">): boolean {
  return [value.pageWidth, value.pageHeight].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0.01 && n <= 100000) &&
    [0, 90, 180, 270].includes(value.rotation);
}

function validStrokes(value: Pick<CoverInk, "pageWidth" | "pageHeight" | "strokes">): boolean {
  try { validateDraftInk(value.strokes); } catch { return false; }
  return value.strokes.every(({ fragment: f }) => f.unitId === COVER_UNIT_ID && f.pageNumber >= 1 &&
    f.box.every((v, i) => v === [0, 0, 1, 1][i]) && f.sourceId === undefined && f.trimTrailing === undefined &&
    (f.pageNumber !== 1 || f.width === value.pageWidth && f.height === value.pageHeight));
}

function validThumb(bytes: ArrayBuffer): boolean {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 57 || bytes.byteLength > MAX_THUMB_BYTES) return false;
  const png = Buffer.from(bytes);
  if (png.readUInt32BE(16) > MAX_THUMB_EDGE || png.readUInt32BE(20) > MAX_THUMB_EDGE) return false;
  try { validateInk(bytes); return true; } catch { return false; }
}

// No mkdir: a stale operation must never resurrect a deleted session directory.
async function atomic(path: string, data: string | Buffer): Promise<void> {
  const temp = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(temp, data, { mode: 0o600, flag: "wx" });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }).catch(() => undefined); }
}

/** Session-owned display data, independent of the analysis Harness and answer drafts. */
export class CoverPreviewStore {
  #tail: Promise<void> = Promise.resolve();
  constructor(private readonly paths: AppPaths) {}

  // Source replacement/deletion and cover writes share this queue. Recheck identity only
  // after entering it, so delayed renderer requests cannot restore old source data.
  mutate<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(action);
    this.#tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async #matches(address: CoverAddress): Promise<boolean> {
    const { subjectId, sessionId, sha256 } = address;
    const session = await readJson<SessionSummary | null>(sessionFile(this.paths, subjectId, sessionId), null);
    if (session?.id !== sessionId || session.subjectId !== subjectId || session.questionPdf?.sha256 !== sha256) return false;
    try {
      const pdf = await stat(sessionPdfFile(this.paths, subjectId, sessionId, "question"));
      return pdf.isFile() && pdf.size === session.questionPdf.bytes;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async #ink(address: CoverAddress): Promise<CoverInk | null> {
    const path = coverInkFile(this.paths, address.subjectId, address.sessionId);
    let value: CoverInk | null;
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > MAX_INK_FILE_BYTES) throw invalid();
      value = await readJson<CoverInk | null>(path, null);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    if (!value || value.sha256 !== address.sha256) return null;
    if (value.version !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 1 || !validGeometry(value) || !validStrokes(value)) throw invalid();
    return value;
  }

  async #thumb(address: CoverAddress): Promise<Omit<CoverPreview, "ink">> {
    const { subjectId, sessionId, sha256 } = address;
    try {
      const identity = await readJson<{ sha256: string; composed?: boolean } | null>(coverThumbIdentityFile(this.paths, subjectId, sessionId), null);
      if (identity?.sha256 !== sha256) return { thumb: null };
      const path = coverThumbFile(this.paths, subjectId, sessionId);
      const info = await stat(path);
      if (!info.isFile() || info.size > MAX_THUMB_BYTES) return { thumb: null };
      const bytes = new Uint8Array(await readFile(path)).buffer;
      if (!validThumb(bytes)) return { thumb: null };
      return identity.composed === true ? { thumb: bytes, composed: true } : { thumb: bytes };
    } catch { return { thumb: null }; } // A thumbnail is disposable; regenerate a cache miss.
  }

  get(request: CoverAddress): Promise<CoverPreview> {
    if (!validAddress(request)) return Promise.resolve(empty());
    return this.mutate(async () => {
      if (!await this.#matches(request)) return empty();
      return { ink: await this.#ink(request), ...await this.#thumb(request) };
    });
  }

  saveInk(request: CoverInkSave): Promise<CoverInk> {
    if (!validAddress(request) || !Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0 ||
        request.expectedRevision >= Number.MAX_SAFE_INTEGER || !validGeometry(request) || !validStrokes(request)) return Promise.reject(invalid());
    return this.mutate(async () => {
      if (!await this.#matches(request)) throw conflict();
      const old = await this.#ink(request);
      if ((old?.revision ?? 0) !== request.expectedRevision) throw conflict();
      const { sha256, pageWidth, pageHeight, rotation, strokes } = request;
      // An empty vector document is a durable clear, with its own revision.
      const value: CoverInk = { version: 1, sha256, revision: request.expectedRevision + 1, pageWidth, pageHeight, rotation, strokes };
      await writeJsonAtomic(coverInkFile(this.paths, request.subjectId, request.sessionId), value);
      return value;
    });
  }

  saveThumb(request: CoverThumbSave): Promise<boolean> {
    if (!validAddress(request) || !validThumb(request.bytes)) return Promise.resolve(false);
    return this.mutate(async () => {
      if (!await this.#matches(request)) return false;
      const { subjectId, sessionId, sha256 } = request;
      const identity = coverThumbIdentityFile(this.paths, subjectId, sessionId);
      // Remove the old identity first: an interrupted replacement is a cache miss.
      await rm(identity, { force: true });
      await atomic(coverThumbFile(this.paths, subjectId, sessionId), Buffer.from(request.bytes));
      await atomic(identity, JSON.stringify({ sha256, composed: request.composed === true }));
      return true;
    });
  }

  /** Called inside mutate(), after a question slot is removed/replaced. */
  async invalidate(subjectId: string, sessionId: string): Promise<void> {
    await this.#removeThumb(subjectId, sessionId);
    await rm(coverInkFile(this.paths, subjectId, sessionId), { force: true });
  }

  async #removeThumb(subjectId: string, sessionId: string): Promise<void> {
    await rm(coverThumbIdentityFile(this.paths, subjectId, sessionId), { force: true });
    await rm(coverThumbFile(this.paths, subjectId, sessionId), { force: true });
  }

  /** The explicit PDF-cache clear discards display pixels, never durable ink. */
  clearThumbs(): Promise<void> {
    return this.mutate(async () => {
      const dirs = async (path: string) => (await readdir(path, { withFileTypes: true }).catch(error => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      })).filter(entry => entry.isDirectory() && ID.test(entry.name));
      for (const subject of await dirs(this.paths.subjectsDir)) {
        for (const session of await dirs(sessionsDir(this.paths, subject.name))) {
          await this.#removeThumb(subject.name, session.name);
        }
      }
    });
  }
}
