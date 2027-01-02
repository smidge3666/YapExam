import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { COVER_UNIT_ID } from "@shared/cover-preview.js";
import { AnalysisManifestDoc, GradableUnitDoc, PageAnalysisDoc, RunStateDocToken } from "./analysis/analysis-docs.js";
import { SessionAnalysisService } from "./analysis/session-analysis.js";
import { appPaths, sessionPdfFile, sessionsDir } from "./paths.js";
import type { ClientPeer, SessionArchiveHost } from "./router-host.js";
import { cleanupAbandonedSessionArchiveStaging, SessionArchiveService } from "./session-archive.js";
import {
  exportSqliteDurableSnapshot,
  importSqliteDurableSnapshot,
  inspectSqliteDurableSummary,
} from "./session-archive-sqlite.js";
import { extractSessionArchiveZip, writeSessionArchiveZip } from "./session-archive-zip.js";
import { SessionStore } from "./session-store.js";
import { SubjectStore } from "./subject-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { AnswerDoc, answerKey } from "./voice/answer-docs.js";

function makePdf(extraComment = ""): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>",
  ];
  let text = `%PDF-1.4\n${extraComment ? `% ${extraComment}\n` : ""}`;
  const offsets = objects.map((body, idx) => {
    const off = text.length;
    text += `${idx + 1} 0 obj\n${body}\nendobj\n`;
    return off;
  });
  const xref = text.length;
  text += "xref\n0 4\n0000000000 65535 f \n" + offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("");
  text += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text, "latin1");
}

function makePeer(live = true): ClientPeer {
  return {
    id: 1,
    ownerIdentity: {},
    isLive: () => live,
    isFocused: () => live,
    send: () => {},
    onReset: () => () => {},
  };
}

function createDesktopTestHost(
  userData: string,
  pickTarget: { exportPath: string | null; importPath: string | null },
): SessionArchiveHost {
  return {
    inspectDurableSummary: (_s, _ses, storagePath) => inspectSqliteDurableSummary(storagePath),
    exportDurable: (_s, _ses, storagePath) => exportSqliteDurableSnapshot(storagePath),
    importDurable: (_s, _ses, storagePath, snapshot) => importSqliteDurableSnapshot(storagePath, snapshot),
    async deleteDurable(_s, _ses, storagePath) {
      await rm(storagePath, { force: true }).catch(() => undefined);
    },
    async prepareExport() {
      if (!pickTarget.exportPath) return null;
      const dest = pickTarget.exportPath;
      let written = false;
      return {
        async write(entries, check) {
          await writeSessionArchiveZip(dest, userData, entries, check);
          written = true;
        },
        async finish() {
          return written ? "saved" : "canceled";
        },
        async abort() {},
      };
    },
    async pickArchive() {
      if (!pickTarget.importPath) return null;
      return { path: pickTarget.importPath, fileName: basename(pickTarget.importPath) };
    },
    extractArchive: (archivePath, stageDir) => extractSessionArchiveZip(archivePath, stageDir),
  };
}

async function seedAnalyzedSession(
  storagePath: string,
  questionSha: string,
  schemeSha: string,
): Promise<void> {
  const storage = await openNodeSqliteStorage(storagePath);
  const harness = await Harness.open(
    storage,
    {
      models: () => ({}) as never,
      registry: createRegistry(),
      onReport: () => {},
    },
    ctx,
  );
  try {
    const conv = await harness.root(ctx);
    await harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.runId = "run-offline-1";
      manifest.status = "complete";
      manifest.questionSha256 = questionSha;
      manifest.schemeSha256 = schemeSha;
      manifest.pageKeys = ["q:01", "s:01"];
      manifest.pairing = "paired";
      manifest.schemaSnapshot = {
        schemaId: "general",
        digest: "f".repeat(64),
        language: "en",
        markPolicy: { defaultObjectiveMarks: 1, defaultSubjectiveMarks: null },
        raw: "# General",
      } as never;

      const runState = await tx.doc(RunStateDocToken, conv.id);
      runState.runId = "run-offline-1";
      runState.status = "complete";
      runState.pageKeys = ["q:01", "s:01"];
      runState.pagesTotal = 2;
      runState.pagesDone = 2;

      const page = await tx.doc(PageAnalysisDoc, "run-offline-1/q:01", "q:01");
      page.runId = "run-offline-1";
      page.slot = "question";
      page.status = "committed";
      page.pageKind = "question";
      page.pageNumber = 1;
      page.units = [
        {
          unitId: "Q1",
          isContinuation: false,
          box: [0.1, 0.1, 0.4, 0.2],
          requiresVisualGrading: false,
          questionText: "Explain active transport.",
          questionMarks: 2,
          schemeMaxMarks: null,
          figureRefs: [],
        },
      ];

      const unit = await tx.doc(GradableUnitDoc, "run-offline-1/Q1", "Q1");
      unit.runId = "run-offline-1";
      unit.unitId = "Q1";
      unit.questionText = "Explain active transport.";

      const seed = { runId: "run-offline-1", unitId: "Q1" };
      const ans = await tx.doc(AnswerDoc, answerKey(seed), seed);
      ans.current = {
        runId: "run-offline-1",
        unitId: "Q1",
        revision: 1,
        text: "Movement against a concentration gradient using ATP.",
        finalText: "Movement against a concentration gradient using ATP.",
        answered: true,
        inputBasis: "typed",
        committedAt: 1_700_000_001_000,
      } as never;
    }, ctx);
  } finally {
    await harness.close(ctx);
  }
}

describe("SessionArchiveService end-to-end", () => {
  it("exports & imports unanalyzed, full analyzed, structure-only, and analyzed-as-unanalyzed sessions offline", async () => {
    const root = await trackTempDir("yapexam-archive-e2e-");
    const userData = join(root, "userData");
    const exportsDir = join(root, "exports");
    await Promise.all([mkdir(userData), mkdir(exportsDir)]);

    const paths = appPaths(userData);
    const subjects = new SubjectStore(paths);
    const sessions = new SessionStore(paths, subjects);
    const analysis = new SessionAnalysisService(paths);
    const picks = { exportPath: null as string | null, importPath: null as string | null };
    const service = new SessionArchiveService({
      paths,
      appVersion: "0.2.1",
      subjects,
      sessions,
      analysis,
      host: createDesktopTestHost(userData, picks),
    });

    const sourceSubject = await subjects.create("Biology");
    const targetSubject = await subjects.create("Biology Copy");

    const qSrc = join(root, "q.pdf");
    const sSrc = join(root, "s.pdf");
    await writeFile(qSrc, makePdf("question"));
    await writeFile(sSrc, makePdf("scheme"));
    const qPick = await sessions.pickPdf("question", async () => qSrc);
    const sPick = await sessions.pickPdf("scheme", async () => sSrc);
    const created = await sessions.create({
      subjectId: sourceSubject.id,
      name: "Trial Paper 1",
      pdfs: [
        { slot: "question", selectionId: qPick!.selectionId },
        { slot: "scheme", selectionId: sPick!.selectionId },
      ],
    });
    const peer = makePeer();

    try {
      // 1. Unanalyzed preview + export + import
      const unanalyzedPreview = await service.exportPreview({ subjectId: sourceSubject.id, sessionId: created.id });
      expect(unanalyzedPreview).toMatchObject({
        hasQuestionPdf: true,
        hasSchemePdf: true,
        hasAnalysis: false,
        hasAnswersOrGrades: false,
        hasCoverInk: false,
        busy: false,
      });

      const unanalyzedArchive = join(exportsDir, "unanalyzed.yapexam");
      picks.exportPath = unanalyzedArchive;
      expect(
        await service.exportSession(
          {
            subjectId: sourceSubject.id,
            sessionId: created.id,
            includeAnalysis: false,
            includeAnswersAndGrades: false,
            includeCoverInk: false,
          },
          peer,
        ),
      ).toEqual({ status: "saved" });

      picks.importPath = unanalyzedArchive;
      const inspectedUnanalyzed = await service.inspectArchive(peer);
      expect(inspectedUnanalyzed).not.toBeNull();
      expect(inspectedUnanalyzed!.includes).toEqual({
        questionPdf: true,
        schemePdf: true,
        coverInk: false,
        analysis: false,
        answersAndGrades: false,
      });
      const importedUnanalyzed = await service.importArchive({
        importToken: inspectedUnanalyzed!.importToken,
        subjectId: targetSubject.id,
        name: "Trial Paper 1",
      });
      expect(importedUnanalyzed.id).not.toBe(created.id);
      expect((await subjects.get(targetSubject.id))?.sessionCount).toBe(1);

      // 2. Add analysis + student answer + cover ink
      await seedAnalyzedSession(
        analysis.storagePathFor(sourceSubject.id, created.id),
        created.questionPdf!.sha256,
        created.schemePdf!.sha256,
      );
      await sessions.covers.saveInk({
        subjectId: sourceSubject.id,
        sessionId: created.id,
        sha256: created.questionPdf!.sha256,
        expectedRevision: 0,
        pageWidth: 300,
        pageHeight: 400,
        rotation: 0,
        strokes: [
          {
            fragment: { unitId: COVER_UNIT_ID, pageNumber: 1, box: [0, 0, 1, 1], width: 300, height: 400 },
            points: [
              { x: 0.1, y: 0.2, pressure: 0.5 },
              { x: 0.4, y: 0.5, pressure: 0.5 },
            ],
          },
        ],
      });

      const fullPreview = await service.exportPreview({ subjectId: sourceSubject.id, sessionId: created.id });
      expect(fullPreview).toMatchObject({
        hasAnalysis: true,
        hasAnswersOrGrades: true,
        hasCoverInk: true,
      });

      // 3. Full export & offline reopen through real SessionAnalysisService
      const fullArchive = join(exportsDir, "full.yapexam");
      picks.exportPath = fullArchive;
      expect(
        await service.exportSession(
          {
            subjectId: sourceSubject.id,
            sessionId: created.id,
            includeAnalysis: true,
            includeAnswersAndGrades: true,
            includeCoverInk: true,
          },
          peer,
        ),
      ).toEqual({ status: "saved" });

      picks.importPath = fullArchive;
      const inspectedFull = await service.inspectArchive(peer);
      expect(inspectedFull!.includes).toEqual({
        questionPdf: true,
        schemePdf: true,
        coverInk: true,
        analysis: true,
        answersAndGrades: true,
      });
      const importedFull = await service.importArchive({
        importToken: inspectedFull!.importToken,
        subjectId: targetSubject.id,
        name: "Trial Paper 1 (Full)",
      });

      await analysis.ensureOpenForRead(targetSubject.id, importedFull.id, true);
      const state = await analysis.state(targetSubject.id, importedFull.id);
      expect(state.runId).toBe("run-offline-1");
      expect(state.status).toBe("complete");
      expect(state.stale).toBe(false);
      const units = await analysis.readUnits(targetSubject.id, importedFull.id);
      expect(units.find(u => u.unitId === "Q1")?.questionText).toBe("Explain active transport.");
      const cover = await sessions.covers.get({
        subjectId: targetSubject.id,
        sessionId: importedFull.id,
        sha256: importedFull.questionPdf!.sha256,
      });
      expect(cover.ink?.strokes).toHaveLength(1);

      // 4. Structure-only export (no answers/grades, no cover ink)
      const structureArchive = join(exportsDir, "structure-only.yapexam");
      picks.exportPath = structureArchive;
      await service.exportSession(
        {
          subjectId: sourceSubject.id,
          sessionId: created.id,
          includeAnalysis: true,
          includeAnswersAndGrades: false,
          includeCoverInk: false,
        },
        peer,
      );
      picks.importPath = structureArchive;
      const inspectedStruct = await service.inspectArchive(peer);
      expect(inspectedStruct!.includes).toEqual({
        questionPdf: true,
        schemePdf: true,
        coverInk: false,
        analysis: true,
        answersAndGrades: false,
      });
      const importedStruct = await service.importArchive({
        importToken: inspectedStruct!.importToken,
        subjectId: targetSubject.id,
        name: "Structure Only",
      });
      const structSummary = await inspectSqliteDurableSummary(analysis.storagePathFor(targetSubject.id, importedStruct.id));
      expect(structSummary).toEqual({ hasAnalysis: true, hasAnswersOrGrades: false });

      // 5. Analyzed session exported as unanalyzed
      const strippedAllArchive = join(exportsDir, "as-unanalyzed.yapexam");
      picks.exportPath = strippedAllArchive;
      await service.exportSession(
        {
          subjectId: sourceSubject.id,
          sessionId: created.id,
          includeAnalysis: false,
          includeAnswersAndGrades: false,
          includeCoverInk: false,
        },
        peer,
      );
      picks.importPath = strippedAllArchive;
      const inspectedAsUn = await service.inspectArchive(peer);
      expect(inspectedAsUn!.includes.analysis).toBe(false);
      const importedAsUn = await service.importArchive({
        importToken: inspectedAsUn!.importToken,
        subjectId: targetSubject.id,
        name: "Clean Paper",
      });
      expect(await analysis.hasStoredAnalysis(targetSubject.id, importedAsUn.id)).toBe(false);
    } finally {
      await analysis.closeAll(true);
      await service.dispose();
    }
  });

  it("refuses export when busy, handles single-slot sessions, rolls back failed imports, and sweeps abandoned staging", async () => {
    const root = await trackTempDir("yapexam-archive-edge-");
    const userData = join(root, "userData");
    const exportsDir = join(root, "exports");
    await Promise.all([mkdir(userData), mkdir(exportsDir)]);

    const paths = appPaths(userData);
    const subjects = new SubjectStore(paths);
    const sessions = new SessionStore(paths, subjects);
    const analysis = new SessionAnalysisService(paths);
    const picks = { exportPath: null as string | null, importPath: null as string | null };
    const service = new SessionArchiveService({
      paths,
      appVersion: "0.2.1",
      subjects,
      sessions,
      analysis,
      host: createDesktopTestHost(userData, picks),
    });

    const sub = await subjects.create("Chemistry");
    const qSrc = join(root, "q.pdf");
    const sSrc = join(root, "s.pdf");
    await writeFile(qSrc, makePdf("chem-q"));
    await writeFile(sSrc, makePdf("chem-s"));
    const qp = await sessions.pickPdf("question", async () => qSrc);
    const sp = await sessions.pickPdf("scheme", async () => sSrc);
    const ses = await sessions.create({
      subjectId: sub.id,
      name: "Chem Partial",
      pdfs: [
        { slot: "question", selectionId: qp!.selectionId },
        { slot: "scheme", selectionId: sp!.selectionId },
      ],
    });
    const peer = makePeer();

    try {
      // Remove scheme PDF while keeping question PDF (partial session)
      await sessions.setPageRanges({ subjectId: sub.id, sessionId: ses.id, question: "1", scheme: "1" });
      await sessions.removePdf({ subjectId: sub.id, sessionId: ses.id, slot: "scheme" });

      // Busy refusal while another idle read/mutation holds the session
      let releaseHold!: () => void;
      const holdDone = new Promise<void>(resolve => { releaseHold = resolve; });
      let entered!: () => void;
      const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
      const holding = analysis.withIdleSessionRead(sub.id, ses.id, async () => {
        entered();
        await holdDone;
      });
      await enteredPromise;
      expect((await service.exportPreview({ subjectId: sub.id, sessionId: ses.id })).busy).toBe(true);
      picks.exportPath = join(exportsDir, "busy.yapexam");
      await expect(
        service.exportSession(
          { subjectId: sub.id, sessionId: ses.id, includeAnalysis: false, includeAnswersAndGrades: false, includeCoverInk: false },
          peer,
        ),
      ).rejects.toMatchObject({ code: "E_ANSWER_BUSY" });
      releaseHold();
      await holding;

      // Single-slot export succeeds and normalizes missing slot's pageRange
      const partialArchive = join(exportsDir, "partial.yapexam");
      picks.exportPath = partialArchive;
      expect(
        await service.exportSession(
          { subjectId: sub.id, sessionId: ses.id, includeAnalysis: false, includeAnswersAndGrades: false, includeCoverInk: false },
          peer,
        ),
      ).toEqual({ status: "saved" });
      picks.importPath = partialArchive;
      const inspected = await service.inspectArchive(peer);
      expect(inspected!.includes.questionPdf).toBe(true);
      expect(inspected!.includes.schemePdf).toBe(false);

      // Discard cleans up staging dir immediately
      await service.discardArchivePick(inspected!.importToken);
      const afterDiscard = await readdir(userData);
      expect(afterDiscard.some(name => name.startsWith(".session-import-"))).toBe(false);

      // Re-inspect and import into a deleted subject -> fail closed with zero persisted session
      const inspected2 = await service.inspectArchive(peer);
      await expect(
        service.importArchive({
          importToken: inspected2!.importToken,
          subjectId: "f".repeat(32),
          name: "Should Fail",
        }),
      ).rejects.toMatchObject({ code: "E_NOT_FOUND" });
      await service.discardArchivePick(inspected2!.importToken);

      // Cold-start sweep removes abandoned staging directories without touching real folders
      const abandoned = join(userData, `.session-import-${"1".repeat(32)}`);
      const abandonedPublish = join(userData, `.session-publish-${"2".repeat(32)}`);
      await Promise.all([mkdir(abandoned), mkdir(abandonedPublish)]);
      await cleanupAbandonedSessionArchiveStaging(paths);
      const remaining = await readdir(userData);
      expect(remaining.some(name => name.startsWith(".session-"))).toBe(false);
      expect(remaining).toContain("subjects");
      expect(await readFile(sessionPdfFile(paths, sub.id, ses.id, "question"))).toBeInstanceOf(Buffer);
    } finally {
      await analysis.closeAll(true);
      await service.dispose();
    }
  });

  it("exports a session held open by SessionAnalysisService (ensureOpenForRead) and re-imports cleanly", async () => {
    const root = await trackTempDir("yapexam-archive-open-read-");
    const userData = join(root, "userData");
    const exportsDir = join(root, "exports");
    await Promise.all([mkdir(userData), mkdir(exportsDir)]);

    const paths = appPaths(userData);
    const subjects = new SubjectStore(paths);
    const sessions = new SessionStore(paths, subjects);
    const analysis = new SessionAnalysisService(paths);
    const picks = { exportPath: null as string | null, importPath: null as string | null };
    const service = new SessionArchiveService({
      paths,
      appVersion: "0.2.1",
      subjects,
      sessions,
      analysis,
      host: createDesktopTestHost(userData, picks),
    });

    const sourceSubject = await subjects.create("Physics");
    const targetSubject = await subjects.create("Physics Imported");
    const qSrc = join(root, "q.pdf");
    const sSrc = join(root, "s.pdf");
    await writeFile(qSrc, makePdf("phys-q"));
    await writeFile(sSrc, makePdf("phys-s"));
    const qPick = await sessions.pickPdf("question", async () => qSrc);
    const sPick = await sessions.pickPdf("scheme", async () => sSrc);
    const created = await sessions.create({
      subjectId: sourceSubject.id,
      name: "Mechanics 1",
      pdfs: [
        { slot: "question", selectionId: qPick!.selectionId },
        { slot: "scheme", selectionId: sPick!.selectionId },
      ],
    });
    const peer = makePeer();

    try {
      await seedAnalyzedSession(
        analysis.storagePathFor(sourceSubject.id, created.id),
        created.questionPdf!.sha256,
        created.schemePdf!.sha256,
      );
      // Hold the durable SQLite handle open via SessionAnalysisService before exporting.
      await analysis.ensureOpenForRead(sourceSubject.id, created.id, true);

      const archivePath = join(exportsDir, "open-read.yapexam");
      picks.exportPath = archivePath;
      expect(
        await service.exportSession(
          {
            subjectId: sourceSubject.id,
            sessionId: created.id,
            includeAnalysis: true,
            includeAnswersAndGrades: true,
            includeCoverInk: false,
          },
          peer,
        ),
      ).toEqual({ status: "saved" });

      picks.importPath = archivePath;
      const inspected = await service.inspectArchive(peer);
      expect(inspected).not.toBeNull();
      const imported = await service.importArchive({
        importToken: inspected!.importToken,
        subjectId: targetSubject.id,
        name: "Mechanics 1 (Re-imported)",
      });

      await analysis.ensureOpenForRead(targetSubject.id, imported.id, true);
      const state = await analysis.state(targetSubject.id, imported.id);
      expect(state.status).toBe("complete");
      expect(state.stale).toBe(false);
      const units = await analysis.readUnits(targetSubject.id, imported.id);
      expect(units.find(u => u.unitId === "Q1")?.questionText).toBe("Explain active transport.");
    } finally {
      await analysis.closeAll(true);
      await service.dispose();
    }
  });

  it("removes finalDir and durable DB when subjects.adjustSessionCount fails after rename", async () => {
    const root = await trackTempDir("yapexam-archive-rollback-");
    const userData = join(root, "userData");
    const exportsDir = join(root, "exports");
    await Promise.all([mkdir(userData), mkdir(exportsDir)]);

    const paths = appPaths(userData);
    const subjects = new SubjectStore(paths);
    const sessions = new SessionStore(paths, subjects);
    const analysis = new SessionAnalysisService(paths);
    const picks = { exportPath: null as string | null, importPath: null as string | null };
    const service = new SessionArchiveService({
      paths,
      appVersion: "0.2.1",
      subjects,
      sessions,
      analysis,
      host: createDesktopTestHost(userData, picks),
    });

    const sourceSubject = await subjects.create("History");
    const targetSubject = await subjects.create("History Target");
    const qSrc = join(root, "q.pdf");
    const sSrc = join(root, "s.pdf");
    await writeFile(qSrc, makePdf("hist-q"));
    await writeFile(sSrc, makePdf("hist-s"));
    const qPick = await sessions.pickPdf("question", async () => qSrc);
    const sPick = await sessions.pickPdf("scheme", async () => sSrc);
    const created = await sessions.create({
      subjectId: sourceSubject.id,
      name: "Modern History",
      pdfs: [
        { slot: "question", selectionId: qPick!.selectionId },
        { slot: "scheme", selectionId: sPick!.selectionId },
      ],
    });
    const peer = makePeer();

    try {
      await seedAnalyzedSession(
        analysis.storagePathFor(sourceSubject.id, created.id),
        created.questionPdf!.sha256,
        created.schemePdf!.sha256,
      );
      const archivePath = join(exportsDir, "rollback.yapexam");
      picks.exportPath = archivePath;
      await service.exportSession(
        {
          subjectId: sourceSubject.id,
          sessionId: created.id,
          includeAnalysis: true,
          includeAnswersAndGrades: true,
          includeCoverInk: false,
        },
        peer,
      );

      picks.importPath = archivePath;
      const inspected = await service.inspectArchive(peer);
      expect(inspected).not.toBeNull();

      vi.spyOn(subjects, "adjustSessionCount").mockRejectedValueOnce(new Error("Simulated count update failure"));

      await expect(
        service.importArchive({
          importToken: inspected!.importToken,
          subjectId: targetSubject.id,
          name: "Should Roll Back",
        }),
      ).rejects.toThrow("Simulated count update failure");

      const targetEntries = await readdir(sessionsDir(paths, targetSubject.id)).catch(() => []);
      expect(targetEntries).toEqual([]);
      const rootEntries = await readdir(userData);
      expect(rootEntries.some(name => name.startsWith(".session-"))).toBe(false);
      expect((await subjects.get(targetSubject.id))?.sessionCount).toBe(0);
    } finally {
      await analysis.closeAll(true);
      await service.dispose();
    }
  });
});
