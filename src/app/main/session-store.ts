import { createHash, randomBytes } from "node:crypto";
import { extname } from "node:path";
import { dialog } from "electron";
import type { BrowserWindow } from "electron";
import type {
  CreateSessionInput,
  PdfPairingStatus,
  PdfSlot,
  SessionSummary,
} from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { assertId, sessionDir, sessionFile, sessionsDir } from "./paths.js";
import { copyAtomic, ensureDir, newId, pdfInfo, readJson, writeJsonAtomic } from "./fs.js";
import { SubjectStore } from "./subject-store.js";

interface StoredSession extends SessionSummary { version: 1; }

interface PendingSelection {
  readonly slot: PdfSlot;
  readonly path: string;
  readonly fileName: string;
  readonly createdAt: number;
}

const MAX_PDF_BYTES = 200 * 1024 * 1024;
const SELECTION_TTL_MS = 10 * 60 * 1000;

export class SessionStore {
  readonly #pending = new Map<string, PendingSelection>();
  constructor(private readonly paths: AppPaths, private readonly subjects: SubjectStore) {}

  async pickPdf(window: BrowserWindow, slot: PdfSlot): Promise<{ selectionId: string; fileName: string; bytes: number } | null> {
    const result = await dialog.showOpenDialog(window, {
      title: slot === "question" ? "Choose question paper PDF" : "Choose answer scheme PDF",
      properties: ["openFile"],
      filters: [{ name: "PDF documents", extensions: ["pdf"] }],
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    const path = result.filePaths[0]!;
    const info = await pdfInfoChecked(path);
    const selectionId = randomBytes(18).toString("hex");
    this.#pending.set(selectionId, { slot, path, fileName: info.fileName, createdAt: Date.now() });
    this.prune();
    return { selectionId, fileName: info.fileName, bytes: info.bytes };
  }

  async list(subjectId: string): Promise<readonly SessionSummary[]> {
    assertId(subjectId, "subjectId");
    const dir = sessionsDir(this.paths, subjectId);
    await ensureDir(dir);
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(dir, { withFileTypes: true });
    const result: SessionSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = await readJson<StoredSession | null>(sessionFile(this.paths, subjectId, entry.name), null);
      if (manifest) result.push(manifest);
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  async create(input: CreateSessionInput): Promise<SessionSummary> {
    const subject = await this.subjects.get(input.subjectId);
    if (!subject) throw Object.assign(new Error("Subject not found"), { code: "E_NOT_FOUND" });
    if (!input.name.trim()) throw Object.assign(new Error("Session name is required"), { code: "E_INVALID" });
    if (input.pdfs.length !== 2) throw Object.assign(new Error("Choose one PDF for each slot"), { code: "E_SLOT_MISSING" });
    const bySlot = new Map<PdfSlot, PendingSelection>();
    for (const pdf of input.pdfs) {
      if (bySlot.has(pdf.slot)) throw Object.assign(new Error("Each PDF slot may be selected only once"), { code: "E_SLOT_DUPLICATE" });
      const selection = this.#pending.get(pdf.selectionId);
      if (!selection || selection.slot !== pdf.slot || Date.now() - selection.createdAt > SELECTION_TTL_MS) {
        throw Object.assign(new Error("PDF selection expired; choose the file again"), { code: "E_INVALID" });
      }
      bySlot.set(pdf.slot, selection);
    }
    if (!bySlot.has("question") || !bySlot.has("scheme")) {
      throw Object.assign(new Error("Choose both a question paper and an answer scheme"), { code: "E_SLOT_MISSING" });
    }

    const question = bySlot.get("question")!;
    const scheme = bySlot.get("scheme")!;
    const questionInfo = await pdfInfoChecked(question.path);
    const schemeInfo = await pdfInfoChecked(scheme.path);
    const qStat = await import("node:fs/promises").then(({ stat }) => stat(question.path));
    const sStat = await import("node:fs/promises").then(({ stat }) => stat(scheme.path));
    if (qStat.dev === sStat.dev && qStat.ino === sStat.ino) {
      throw Object.assign(new Error("Question and scheme must be different files"), { code: "E_SAME_FILE" });
    }

    const id = newId();
    const destination = sessionDir(this.paths, input.subjectId, id);
    await ensureDir(destination);
    try {
      await copyAtomic(question.path, `${destination}/question.pdf`);
      await copyAtomic(scheme.path, `${destination}/scheme.pdf`);
      // Slot assignment is explicit; filenames are never guessed or used to warn.
      const pairing = { status: "unknown" as const, note: null };
      const session: StoredSession = {
        version: 1,
        id,
        subjectId: input.subjectId,
        name: input.name.trim(),
        createdAt: new Date().toISOString(),
        questionPdf: { fileName: "question.pdf", bytes: questionInfo.bytes, sha256: questionInfo.sha256 },
        schemePdf: { fileName: "scheme.pdf", bytes: schemeInfo.bytes, sha256: schemeInfo.sha256 },
        pairing: pairing.status,
        pairingNote: pairing.note,
      };
      await writeJsonAtomic(sessionFile(this.paths, input.subjectId, id), session);
      await this.subjects.update(input.subjectId, { sessionCount: subject.sessionCount + 1 });
      this.#pending.delete(input.pdfs[0]!.selectionId);
      this.#pending.delete(input.pdfs[1]!.selectionId);
      return session;
    } catch (error) {
      await import("node:fs/promises").then(({ rm }) => rm(destination, { recursive: true, force: true }));
      throw error;
    }
  }

  /**
   * Mirror a derived pair verdict onto the session summary.
   *
   * The manifest is the source of truth (contract §16c: "stored in the manifest and mirrored to
   * `SessionSummary.pairing`"). This writes the mirror, so the explorer's session list can show
   * a suspicious pair without opening a Harness per row.
   *
   * Deliberately best-effort: a summary that cannot be written must not fail the analysis that
   * produced the verdict. The caller logs, and the manifest still holds the truth.
   */
  async setPairing(
    subjectId: string,
    sessionId: string,
    pairing: { readonly status: PdfPairingStatus; readonly note: string | null },
  ): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const path = sessionFile(this.paths, subjectId, sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) return;
    await writeJsonAtomic(path, { ...session, pairing: pairing.status, pairingNote: pairing.note });
  }

  async remove(subjectId: string, sessionId: string): Promise<void> {    assertId(subjectId, "subjectId"); assertId(sessionId, "sessionId");
    const old = await readJson<StoredSession | null>(sessionFile(this.paths, subjectId, sessionId), null);
    await import("node:fs/promises").then(({ rm }) => rm(sessionDir(this.paths, subjectId, sessionId), { recursive: true, force: true }));
    const subject = await this.subjects.get(subjectId);
    if (subject && old) await this.subjects.update(subjectId, { sessionCount: Math.max(0, subject.sessionCount - 1) });
  }

  prune(): void {
    const now = Date.now();
    for (const [id, value] of this.#pending) if (now - value.createdAt > SELECTION_TTL_MS) this.#pending.delete(id);
  }
}

async function pdfInfoChecked(path: string) {
  if (extname(path).toLowerCase() !== ".pdf") throw Object.assign(new Error("Choose a PDF file"), { code: "E_NOT_A_PDF" });
  const info = await pdfInfo(path);
  if (info.bytes <= 0 || info.bytes > MAX_PDF_BYTES) throw Object.assign(new Error("PDF must be smaller than 200 MB"), { code: "E_PDF_TOO_LARGE" });
  return info;
}

