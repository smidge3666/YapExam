import { isPaperType } from "@shared/types.js";
import { randomBytes } from "node:crypto";
import type {
  CreateSessionInput,
  PdfPairingStatus,
  PdfRef,
  PdfSlot,
  SessionStatusDot,
  SessionSummary,
} from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { assertId, sessionDir, sessionFile, sessionsDir } from "./paths.js";
import { copyPdfAtomic, ensureDir, newId, pdfInfo, readJson, writeJsonAtomic } from "./fs.js";
import { SubjectStore } from "./subject-store.js";
import { parsePageRange } from "./analysis/page-range.js";
import { countPdfPages } from "./analysis/pdf-page-count.js";
import { CoverPreviewStore } from "./cover-preview-store.js";
import type { PickedPdfFile } from "./router-host.js";

interface StoredSession extends SessionSummary { version: 1; }

interface PendingSelection {
  readonly slot: PdfSlot;
  readonly path: string;
  readonly fileName: string;
  readonly createdAt: number;
  readonly release?: () => Promise<void>;
}

const SELECTION_TTL_MS = 10 * 60 * 1000;

export class SessionStore {
  readonly #pending = new Map<string, PendingSelection>();
  readonly #inUse = new Set<string>();
  readonly covers: CoverPreviewStore;
  constructor(private readonly paths: AppPaths, private readonly subjects: SubjectStore) {
    this.covers = new CoverPreviewStore(paths);
  }

  async pickPdf(slot: PdfSlot, pickFile: () => Promise<PickedPdfFile | null>): Promise<{ selectionId: string; fileName: string; bytes: number } | null> {
    const picked = await pickFile();
    if (picked === null) return null;
    const path = typeof picked === "string" ? picked : picked.path;
    const release = typeof picked === "string" ? undefined : picked.release;
    try {
      const info = await pdfInfo(path);
      const fileName = typeof picked === "string" ? info.fileName : picked.fileName.trim() || info.fileName;
      const selectionId = randomBytes(18).toString("hex");
      this.#pending.set(selectionId, { slot, path, fileName, createdAt: Date.now(), ...(release ? { release } : {}) });
      this.#prune();
      return { selectionId, fileName, bytes: info.bytes };
    } catch (error) {
      try { await release?.(); } catch {}
      throw error;
    }
  }

  async list(subjectId: string): Promise<readonly SessionSummary[]> {
    assertId(subjectId, "subjectId");
    const dir = sessionsDir(this.paths, subjectId);
    const { readdir } = await import("node:fs/promises");
    // Explorer refreshes may outlive subject deletion. Reading must never
    // recreate the deleted subject's directory or confuse journal recovery.
    const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    });
    const result: SessionSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[0-9a-f]{32}$/.test(entry.name)) continue;
      const manifest = await readJson<StoredSession | null>(sessionFile(this.paths, subjectId, entry.name), null);
      if (manifest) result.push(manifest);
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  async create(input: CreateSessionInput): Promise<SessionSummary> {
    return this.#usePicks(input.pdfs.map(pdf => pdf.selectionId), () => this.#create(input));
  }

  async #create(input: CreateSessionInput): Promise<SessionSummary> {
    const subject = await this.subjects.get(input.subjectId);
    if (!subject) throw Object.assign(new Error("Subject not found"), { code: "E_NOT_FOUND" });
    if (input.paperType !== undefined && !isPaperType(input.paperType))
      throw Object.assign(new Error("Invalid paper type"), { code: "E_INVALID" });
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
    const [qStat, sStat] = await Promise.all([pdfInfo(question.path), pdfInfo(scheme.path)]);
    if (qStat.dev === sStat.dev && qStat.ino === sStat.ino) {
      throw Object.assign(new Error("Question and scheme must be different files"), { code: "E_SAME_FILE" });
    }

    const id = newId();
    const destination = sessionDir(this.paths, input.subjectId, id);
    await ensureDir(destination);
    try {
      // The copies are independent, but both must settle before failure
      // cleanup can safely remove the new session directory.
      const [q, s] = await Promise.allSettled([
        copyPdfAtomic(qStat, `${destination}/question.pdf`),
        copyPdfAtomic(sStat, `${destination}/scheme.pdf`),
      ]);
      if (q.status === "rejected") throw q.reason;
      if (s.status === "rejected") throw s.reason;
      // Slot assignment is explicit; filenames are never guessed or used to warn.
      const pairing = { status: "unknown" as const, note: null };
      const session: StoredSession = {
        version: 1,
        id,
        subjectId: input.subjectId,
        name: input.name.trim(),
        paperType: input.paperType ?? "auto",
        createdAt: new Date().toISOString(),
        questionPdf: { fileName: "question.pdf", ...q.value },
        schemePdf: { fileName: "scheme.pdf", ...s.value },
        pairing: pairing.status,
        pairingNote: pairing.note,
        // Default selection is All pages, which is a real selection and the value the analysis
        // path compares against (owner §15b.3). Storing it explicitly means a later change is
        // detectable as staleness without inferring anything from an absent field.
        pageRanges: { question: null, scheme: null },
      };
      await writeJsonAtomic(sessionFile(this.paths, input.subjectId, id), session);
      await this.subjects.update(input.subjectId, { sessionCount: subject.sessionCount + 1 });
      return session;
    } catch (error) {
      await import("node:fs/promises").then(({ rm }) => rm(destination, { recursive: true, force: true }));
      throw error;
    }
  }

  async rename(subjectId: string, sessionId: string, name: string): Promise<SessionSummary> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    if (typeof name !== "string" || !name.trim()) throw Object.assign(new Error("Session name is required"), { code: "E_INVALID" });
    const path = sessionFile(this.paths, subjectId, sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) throw Object.assign(new Error("Session not found"), { code: "E_NOT_FOUND" });
    const updated = { ...session, name: name.trim() };
    await writeJsonAtomic(path, updated);
    return updated;
  }

  async setDone(subjectId: string, sessionId: string, done: boolean): Promise<SessionSummary> {
    if (typeof done !== "boolean") throw Object.assign(new Error("Invalid done value"), { code: "E_INVALID" });
    return this.setStatusDot(subjectId, sessionId, done ? "done" : null);
  }

  async setStatusDot(subjectId: string, sessionId: string, statusDot: SessionStatusDot | null): Promise<SessionSummary> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    if (statusDot !== null && statusDot !== "grey" && statusDot !== "red" && statusDot !== "done") {
      throw Object.assign(new Error("Invalid status dot value"), { code: "E_INVALID" });
    }
    const path = sessionFile(this.paths, subjectId, sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) throw Object.assign(new Error("Session not found"), { code: "E_NOT_FOUND" });
    const { statusDot: _ignored, ...rest } = session;
    const updated: StoredSession = statusDot === null
      ? { ...rest, done: false }
      : { ...rest, done: statusDot === "done", statusDot };
    await writeJsonAtomic(path, updated);
    return updated;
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
    pairing: { readonly status: PdfPairingStatus; readonly note: string | null; readonly paperType?: SessionSummary["paperType"] },
  ): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const path = sessionFile(this.paths, subjectId, sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) return;
    await writeJsonAtomic(path, { ...session, pairing: pairing.status, pairingNote: pairing.note,
      ...(pairing.paperType ? { paperType: pairing.paperType } : {}) });
  }

  async remove(subjectId: string, sessionId: string): Promise<void> {
    return this.covers.mutate(() => this.#remove(subjectId, sessionId));
  }

  async #remove(subjectId: string, sessionId: string): Promise<void> {
    assertId(subjectId, "subjectId"); assertId(sessionId, "sessionId");
    const old = await readJson<StoredSession | null>(sessionFile(this.paths, subjectId, sessionId), null);
    await import("node:fs/promises").then(({ rm }) => rm(sessionDir(this.paths, subjectId, sessionId), { recursive: true, force: true }));
    const subject = await this.subjects.get(subjectId);
    if (subject && old) await this.subjects.update(subjectId, { sessionCount: Math.max(0, subject.sessionCount - 1) });
  }

  /**
   * Register a picked file without the OS dialog, for tests that drive the real import path.
   *
   * The dialog is the only untestable part of `pickPdf` (it needs a window and a person). This
   * registers the SAME pending-selection token, through the SAME validation, so a test exercises
   * the copy, the digest, the size cap and the PDF-header check rather than a second copy of them.
   * Named `ForTest` and deliberately not used by any product path.
   */
  async registerSelectionForTest(slot: PdfSlot, path: string): Promise<string> {
    const info = await pdfInfo(path);
    const selectionId = randomBytes(18).toString("hex");
    this.#pending.set(selectionId, { slot, path, fileName: info.fileName, createdAt: Date.now() });
    this.#prune();
    return selectionId;
  }

  /**
   * Put a chosen PDF into one slot of an existing session (Gate 4, contract §7/§10.2).
   *
   * The renderer only ever holds a picker token, so the path never crosses to the sandbox. The
   * file is copied **atomically** onto the slot's fixed name, the manifest records the new byte
   * count and digest, and nothing else happens: no analysis, no staleness check, no model call.
   * Staleness is derived on the next `analysis:state` read from the recorded hash versus the file
   * on disk (contract §10.2, one rule).
   *
   * The OLD file is not deleted before the new one is in place. A failed copy therefore leaves a
   * working session rather than a session with no paper in it.
   */
  async setPdf(input: { subjectId: string; sessionId: string; slot: PdfSlot; selectionId: string }): Promise<SessionSummary> {
    return this.covers.mutate(() => this.#usePicks([input.selectionId], () => this.#setPdf(input)));
  }

  async #setPdf(input: { subjectId: string; sessionId: string; slot: PdfSlot; selectionId: string }): Promise<SessionSummary> {
    assertId(input.subjectId, "subjectId");
    assertId(input.sessionId, "sessionId");
    const path = sessionFile(this.paths, input.subjectId, input.sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) throw Object.assign(new Error("Session not found"), { code: "E_NOT_FOUND" });

    const selection = this.#pending.get(input.selectionId);
    if (!selection || selection.slot !== input.slot || Date.now() - selection.createdAt > SELECTION_TTL_MS) {
      throw Object.assign(new Error("PDF selection expired; choose the file again"), { code: "E_INVALID" });
    }
    // Re-validated at the moment of use, not just when the dialog closed: a file can be replaced
    // between the pick and the copy, and an over-size or non-PDF file must be refused either way.
    const source = await pdfInfo(selection.path);

    const destination = sessionDir(this.paths, input.subjectId, input.sessionId);
    await ensureDir(destination);
    const target = `${destination}/${input.slot}.pdf`;
    // Check the exact private copy that would be installed. Until it opens,
    // do not publish new bytes, update metadata or invalidate saved cover ink.
    const info = await copyPdfAtomic(source, target, async staged => {
      if (await countPdfPages(staged, { requireFirstPage: true }) === null) {
        throw Object.assign(new Error("This PDF could not be opened. Choose a readable, unlocked PDF."), { code: "E_INVALID" });
      }
    });

    const ref: PdfRef = { fileName: `${input.slot}.pdf`, bytes: info.bytes, sha256: info.sha256 };
    if (input.slot === "question")
      await this.covers.invalidate(input.subjectId, input.sessionId);
    const updated: StoredSession = input.slot === "question"
      ? { ...session, questionPdf: ref }
      : { ...session, schemePdf: ref };
    await writeJsonAtomic(path, updated);
    return updated;
  }

  /**
   * Remove one slot's PDF from a session (Gate 4).
   *
   * **The session copy only.** The path is derived here from validated ids and the slot name, so
   * there is no caller-supplied path to get wrong, and the original the user imported is outside
   * this folder by construction.
   *
   * The manifest's recorded digest for that slot is **left in place**. `analysis:state` derives
   * staleness by comparing the recorded digest with the file on disk (contract §10.2), so a
   * missing file is reported as `stale` — the honest answer, and the one that keeps the old
   * evidence readable while hiding an overlay that no longer describes the session.
   *
   * The shipped caller awaits release of visible and analysis PDF.js readers before IPC;
   * main reserves the idle analysis boundary before calling this method. Unmount alone does not
   * establish release (Gate 5).
   */
  async removePdf(input: { subjectId: string; sessionId: string; slot: PdfSlot }): Promise<SessionSummary> {
    return this.covers.mutate(() => this.#removePdf(input));
  }

  async #removePdf(input: { subjectId: string; sessionId: string; slot: PdfSlot }): Promise<SessionSummary> {
    assertId(input.subjectId, "subjectId");
    assertId(input.sessionId, "sessionId");
    const path = sessionFile(this.paths, input.subjectId, input.sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) throw Object.assign(new Error("Session not found"), { code: "E_NOT_FOUND" });

    if (input.slot !== "question" && input.slot !== "scheme") {
      throw Object.assign(new Error("Invalid PDF slot"), { code: "E_INVALID" });
    }
    const fileName = input.slot === "question" ? "question.pdf" : "scheme.pdf";
    const target = `${sessionDir(this.paths, input.subjectId, input.sessionId)}/${fileName}`;
    await import("node:fs/promises").then(({ rm }) => rm(target, { force: true }));
    if (input.slot === "question") await this.covers.invalidate(input.subjectId, input.sessionId);

    const updated: StoredSession = input.slot === "question"
      ? { ...session, questionPdf: null }
      : { ...session, schemePdf: null };
    await writeJsonAtomic(path, updated);
    return updated;
  }

  /**
   * Persist the per-slot page selection (Gate 4; owner §15b.3, contract §16f).
   *
   * Two validations, both here because both need the real document: every selection index must
   * be inside that PDF's page count, and no selection may be empty. An out-of-range index is
   * **refused**, never clamped, and an empty selection is refused rather than silently widened to
   * "all pages" — both are the contract's rules, and both are the kind of quiet repair that makes
   * a user's scope disagree with what they asked for.
   *
   * The page count comes from parsing the PDF, not from the renderer's claim and not from a byte
   * scan (contract §16g-ter): a self-consistent claim is not evidence.
   */
  async setPageRanges(input: {
    subjectId: string;
    sessionId: string;
    question: string | null;
    scheme: string | null;
  }): Promise<SessionSummary> {
    assertId(input.subjectId, "subjectId");
    assertId(input.sessionId, "sessionId");
    const path = sessionFile(this.paths, input.subjectId, input.sessionId);
    const session = await readJson<StoredSession | null>(path, null);
    if (!session) throw Object.assign(new Error("Session not found"), { code: "E_NOT_FOUND" });

    const dir = sessionDir(this.paths, input.subjectId, input.sessionId);
    for (const slot of ["question", "scheme"] as const) {
      const spec = slot === "question" ? input.question : input.scheme;
      // `null` means "all pages" here, so there is no claim to verify — only the file's own count
      // matters. Passing the claim would compare a caller's number against itself.
      const count = await countPdfPages(`${dir}/${slot}.pdf`);
      if (count === null) {
        throw Object.assign(new Error(`${slot}: the PDF's page count could not be verified`), { code: "E_INVALID" });
      }
      const parsed = parsePageRange(spec, count);
      if (!parsed.ok) throw Object.assign(new Error(`${slot} pages: ${parsed.message}`), { code: "E_INVALID" });
    }

    const updated: StoredSession = {
      ...session,
      pageRanges: { question: input.question, scheme: input.scheme },
    };
    await writeJsonAtomic(path, updated);
    return updated;
  }

  async discardPdfPick(selectionId: string): Promise<void> {
    if (!this.#inUse.has(selectionId)) await this.#releasePick(selectionId);
  }

  async #releasePick(selectionId: string): Promise<void> {
    const pick = this.#pending.get(selectionId);
    if (!pick) return;
    this.#pending.delete(selectionId);
    // Cleanup is best-effort; a failure cannot undo a successful import.
    // Only Android stages a private copy. Never unlink a desktop source.
    try { await pick.release?.(); } catch {}
  }

  async #usePicks<T>(ids: readonly string[], copy: () => Promise<T>): Promise<T> {
    if (ids.some(id => this.#inUse.has(id))) {
      throw Object.assign(new Error("This PDF selection is already being imported."), { code: "E_BUSY" });
    }
    for (const id of ids) this.#inUse.add(id);
    try {
      const result = await copy();
      await Promise.all(ids.map(id => this.#releasePick(id)));
      return result;
    } finally {
      // Failed writes leave the original picker tokens available for a retry.
      for (const id of ids) this.#inUse.delete(id);
    }
  }

  #prune(): void {
    const now = Date.now();
    for (const [id, value] of this.#pending) if (now - value.createdAt > SELECTION_TTL_MS) void this.discardPdfPick(id);
  }
}
