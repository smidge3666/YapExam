import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { AnalysisManifestDoc, GradableUnitDoc, PageAnalysisDoc, RunStateDocToken } from "../../app/main/analysis/analysis-docs.js";
import { SessionAnalysisService } from "../../app/main/analysis/session-analysis.js";
import { normalizeDurableSnapshotForArchive, validateSessionArchiveDurableSnapshot } from "../../app/main/durable-snapshot.js";
import { appPaths, sessionDir } from "../../app/main/paths.js";
import type { ClientPeer, SessionArchiveHost } from "../../app/main/router-host.js";
import { SessionArchiveService } from "../../app/main/session-archive.js";
import {
  exportSqliteDurableSnapshot,
  importSqliteDurableSnapshot,
  inspectSqliteDurableSummary,
} from "../../app/main/session-archive-sqlite.js";
import { extractSessionArchiveZip, writeSessionArchiveZip } from "../../app/main/session-archive-zip.js";
import { SessionStore } from "../../app/main/session-store.js";
import { SubjectStore } from "../../app/main/subject-store.js";
import { trackTempDir } from "../../app/main/test-support/temp-dirs.js";
import { AnswerDoc, answerKey } from "../../app/main/voice/answer-docs.js";
import { exportDurableIdb, importDurableIdb, inspectDurableIdbSummary } from "./durable-backup.js";
import { INDEXED_DB_MARKER } from "./durable-mobile.js";

function makePdf(label: string): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>",
  ];
  let text = `%PDF-1.4\n% ${label}\n`;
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

function makePeer(): ClientPeer {
  return {
    id: 1,
    ownerIdentity: {},
    isLive: () => true,
    isFocused: () => true,
    send: () => {},
    onReset: () => () => {},
  };
}

const prevKeyRange = globalThis.IDBKeyRange;
afterEach(() => {
  if (prevKeyRange === undefined) Reflect.deleteProperty(globalThis, "IDBKeyRange");
  else globalThis.IDBKeyRange = prevKeyRange;
});

describe("cross-platform Desktop SQLite <-> Mobile IndexedDB session archive", () => {
  it("exports from Desktop SQLite, imports into Mobile IndexedDB, re-exports, and reopens on Desktop offline", async () => {
    globalThis.IDBKeyRange = IDBKeyRange;
    const root = await trackTempDir("yapexam-xplat-");
    const desktopData = join(root, "desktop");
    const mobileData = join(root, "mobile");
    const transferDir = join(root, "transfer");
    await Promise.all([mkdir(desktopData), mkdir(mobileData), mkdir(transferDir)]);

    const dPicks = { exportPath: null as string | null, importPath: null as string | null };
    const mPicks = { exportPath: null as string | null, importPath: null as string | null };
    const mFactory = new IDBFactory();

    const dHost: SessionArchiveHost = {
      inspectDurableSummary: (_s, _ses, storagePath) => inspectSqliteDurableSummary(storagePath),
      exportDurable: (_s, _ses, storagePath) => exportSqliteDurableSnapshot(storagePath),
      importDurable: (_s, _ses, storagePath, snapshot) => importSqliteDurableSnapshot(storagePath, snapshot),
      async deleteDurable(_s, _ses, storagePath) {
        await rm(storagePath, { force: true }).catch(() => undefined);
      },
      async prepareExport() {
        if (!dPicks.exportPath) return null;
        const dest = dPicks.exportPath;
        let written = false;
        return {
          async write(entries, check) {
            await writeSessionArchiveZip(dest, desktopData, entries, check);
            written = true;
          },
          async finish() { return written ? "saved" : "canceled"; },
          async abort() {},
        };
      },
      async pickArchive() {
        return dPicks.importPath ? { path: dPicks.importPath, fileName: basename(dPicks.importPath) } : null;
      },
      extractArchive: (archivePath, stageDir) => extractSessionArchiveZip(archivePath, stageDir),
    };

    const dbName = (sub: string, ses: string) => `yapexam-v3-${sub}-${ses}`;
    const mHost: SessionArchiveHost = {
      inspectDurableSummary: (sub, ses) => inspectDurableIdbSummary(dbName(sub, ses), mFactory),
      exportDurable: (sub, ses) => exportDurableIdb(dbName(sub, ses), mFactory),
      async importDurable(sub, ses, storagePath, snapshot) {
        await importDurableIdb(dbName(sub, ses), snapshot, mFactory);
        await writeFile(storagePath, INDEXED_DB_MARKER, { flag: "wx", mode: 0o600 });
      },
      async deleteDurable(sub, ses) {
        await IndexedDbStorage.delete(dbName(sub, ses), { indexedDB: mFactory });
      },
      async prepareExport() {
        if (!mPicks.exportPath) return null;
        const dest = mPicks.exportPath;
        let written = false;
        return {
          async write(entries, check) {
            await writeSessionArchiveZip(dest, mobileData, entries, check);
            written = true;
          },
          async finish(canLaunch) { return written && canLaunch() ? "shared" : "canceled"; },
          async abort() {},
        };
      },
      async pickArchive() {
        return mPicks.importPath ? { path: mPicks.importPath, fileName: basename(mPicks.importPath) } : null;
      },
      extractArchive: (archivePath, stageDir) => extractSessionArchiveZip(archivePath, stageDir),
    };

    const dPaths = appPaths(desktopData);
    const dSubjects = new SubjectStore(dPaths);
    const dSessions = new SessionStore(dPaths, dSubjects);
    const dAnalysis = new SessionAnalysisService(dPaths);
    const desktopArchive = new SessionArchiveService({
      paths: dPaths,
      appVersion: "0.2.1",
      subjects: dSubjects,
      sessions: dSessions,
      analysis: dAnalysis,
      host: dHost,
    });

    const mPaths = appPaths(mobileData);
    const mSubjects = new SubjectStore(mPaths);
    const mSessions = new SessionStore(mPaths, mSubjects);
    const mAnalysis = new SessionAnalysisService(mPaths);
    const mobileArchive = new SessionArchiveService({
      paths: mPaths,
      appVersion: "0.2.1",
      subjects: mSubjects,
      sessions: mSessions,
      analysis: mAnalysis,
      host: mHost,
    });

    const peer = makePeer();
    try {
      const dSub = await dSubjects.create("Physics");
      const mSub = await mSubjects.create("Physics Mobile");
      const qSrc = join(root, "q.pdf");
      const sSrc = join(root, "s.pdf");
      await writeFile(qSrc, makePdf("phys-q"));
      await writeFile(sSrc, makePdf("phys-s"));
      const qp = await dSessions.pickPdf("question", async () => qSrc);
      const sp = await dSessions.pickPdf("scheme", async () => sSrc);
      const dSes = await dSessions.create({
        subjectId: dSub.id,
        name: "Physics Paper 2",
        pdfs: [
          { slot: "question", selectionId: qp!.selectionId },
          { slot: "scheme", selectionId: sp!.selectionId },
        ],
      });

      const storage = await openNodeSqliteStorage(dAnalysis.storagePathFor(dSub.id, dSes.id));
      const harness = await Harness.open(
        storage,
        { models: () => ({}) as never, registry: createRegistry(), onReport: () => {} },
        ctx,
      );
      try {
        const conv = await harness.root(ctx);
        await harness.commit(async tx => {
          const manifest = await tx.doc(AnalysisManifestDoc);
          manifest.runId = "run-xplat";
          manifest.status = "complete";
          manifest.questionSha256 = dSes.questionPdf!.sha256;
          manifest.schemeSha256 = dSes.schemePdf!.sha256;
          manifest.pageKeys = ["q:01", "s:01"];
          manifest.pairing = "paired";
          const rs = await tx.doc(RunStateDocToken, conv.id);
          rs.runId = "run-xplat";
          rs.status = "complete";
          rs.pageKeys = ["q:01", "s:01"];
          rs.pagesTotal = 2;
          rs.pagesDone = 2;
          const page = await tx.doc(PageAnalysisDoc, "run-xplat/q:01", "q:01");
          page.runId = "run-xplat";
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
              questionText: "State Newton's second law.",
              questionMarks: 2,
              schemeMaxMarks: null,
              figureRefs: [],
            },
          ];
          const unit = await tx.doc(GradableUnitDoc, "run-xplat/Q1", "Q1");
          unit.runId = "run-xplat";
          unit.unitId = "Q1";
          unit.questionText = "State Newton's second law.";
          const ansSeed = { runId: "run-xplat", unitId: "Q1" };
          const ans = await tx.doc(AnswerDoc, answerKey(ansSeed), ansSeed);
          ans.current = {
            runId: "run-xplat",
            unitId: "Q1",
            revision: 1,
            text: "F = ma",
            finalText: "F = ma",
            answered: true,
            inputBasis: "typed",
            committedAt: 1_700_000_001_000,
          } as never;
          await tx.appendEntry(conv.id, { kind: "spm.reset", head: "self" });
        }, ctx);
      } finally {
        await harness.close(ctx);
      }

      // Desktop SQLite -> .yapexam -> Mobile IndexedDB
      const toMobile = join(transferDir, "to-mobile.yapexam");
      dPicks.exportPath = toMobile;
      await desktopArchive.exportSession(
        { subjectId: dSub.id, sessionId: dSes.id, includeAnalysis: true, includeAnswersAndGrades: true, includeCoverInk: false },
        peer,
      );

      mPicks.importPath = toMobile;
      const mInspected = await mobileArchive.inspectArchive(peer);
      if (!mInspected || mInspected.kind !== "session") throw new Error("Expected session archive");
      const mSes = await mobileArchive.importArchive({
        importToken: mInspected.importToken,
        subjectId: mSub.id,
        name: mInspected.suggestedName,
      });
      expect(await readFile(join(sessionDir(mPaths, mSub.id, mSes.id), "analysis-v5.sqlite"), "utf8")).toBe(INDEXED_DB_MARKER);

      const mPreview = await mobileArchive.exportPreview({ subjectId: mSub.id, sessionId: mSes.id });
      expect(mPreview).toMatchObject({ hasAnalysis: true, hasAnswersOrGrades: true });

      // Verify IDB snapshot opens cleanly through real IndexedDbStorage + Harness
      const idbStorage = await IndexedDbStorage.open(dbName(mSub.id, mSes.id), { indexedDB: mFactory });
      const idbHarness = await Harness.open(
        idbStorage,
        { models: () => ({}) as never, registry: createRegistry(), onReport: () => {} },
        ctx,
      );
      try {
        expect((await idbHarness.snapshot(AnalysisManifestDoc, ctx))?.runId).toBe("run-xplat");
        expect((await idbHarness.snapshot(AnswerDoc, answerKey({ runId: "run-xplat", unitId: "Q1" }), ctx))?.current?.finalText).toBe("F = ma");
      } finally {
        await idbHarness.close(ctx);
      }

      // Mobile IndexedDB -> .yapexam -> Desktop SQLite
      const rawIdbSnap = normalizeDurableSnapshotForArchive(await exportDurableIdb(dbName(mSub.id, mSes.id), mFactory));
      validateSessionArchiveDurableSnapshot(rawIdbSnap, { allowStudentWork: true });

      const toDesktop = join(transferDir, "to-desktop.yapexam");
      mPicks.exportPath = toDesktop;
      const mExportRes = await mobileArchive.exportSession(
        { subjectId: mSub.id, sessionId: mSes.id, includeAnalysis: true, includeAnswersAndGrades: true, includeCoverInk: false },
        peer,
      );
      expect(mExportRes).toEqual({ status: "shared" });

      dPicks.importPath = toDesktop;
      const dInspected = await desktopArchive.inspectArchive(peer);
      const dImported = await desktopArchive.importArchive({
        importToken: dInspected!.importToken,
        subjectId: dSub.id,
        name: "Physics Returned",
      });
      await dAnalysis.ensureOpenForRead(dSub.id, dImported.id, true);
      const state = await dAnalysis.state(dSub.id, dImported.id);
      expect(state.runId).toBe("run-xplat");
      expect(state.status).toBe("complete");
      expect(state.stale).toBe(false);

      // Entire subject transfer: Desktop SQLite -> Mobile IndexedDB -> Desktop SQLite
      const q2 = join(root, "q2.pdf");
      const s2 = join(root, "s2.pdf");
      await Promise.all([writeFile(q2, makePdf("xplat-q2")), writeFile(s2, makePdf("xplat-s2"))]);
      const p2q = await dSessions.pickPdf("question", async () => q2);
      const p2s = await dSessions.pickPdf("scheme", async () => s2);
      await dSessions.create({
        subjectId: dSub.id,
        name: "Waves Paper 2",
        pdfs: [
          { slot: "question", selectionId: p2q!.selectionId },
          { slot: "scheme", selectionId: p2s!.selectionId },
        ],
      });

      const subjectToMobile = join(transferDir, "physics-subject-to-mobile.yapexam");
      dPicks.exportPath = subjectToMobile;
      expect(
        await desktopArchive.exportSubject(
          { subjectId: dSub.id, includeAnalysis: true, includeAnswersAndGrades: true, includeCoverInk: false, includeSchema: false },
          peer,
        ),
      ).toEqual({ status: "saved" });

      mPicks.importPath = subjectToMobile;
      const mSubInspected = await mobileArchive.inspectArchive(peer);
      expect(mSubInspected?.kind).toBe("subject");
      if (!mSubInspected || mSubInspected.kind !== "subject") throw new Error("Expected subject archive");
      expect(mSubInspected.sessionCount).toBe(3);

      const mImportedSub = await mobileArchive.importSubjectArchive({
        importToken: mSubInspected.importToken,
        mode: "new",
        subjectName: "Physics Mobile",
      });
      expect(mImportedSub.sessions).toHaveLength(3);
      const mAnalyzedSes = mImportedSub.sessions.find(s => s.name === "Physics Paper 2")!;
      const mIdb = await IndexedDbStorage.open(dbName(mImportedSub.subject.id, mAnalyzedSes.id), { indexedDB: mFactory });
      const mHarness = await Harness.open(
        mIdb,
        { models: () => ({}) as never, registry: createRegistry(), onReport: () => {} },
        ctx,
      );
      try {
        expect((await mHarness.snapshot(AnalysisManifestDoc, ctx))?.runId).toBe("run-xplat");
      } finally {
        await mHarness.close(ctx);
      }

      // Re-export whole subject from Mobile IndexedDB -> import back onto Desktop SQLite
      const subjectToDesktop = join(transferDir, "physics-subject-to-desktop.yapexam");
      mPicks.exportPath = subjectToDesktop;
      expect(
        await mobileArchive.exportSubject(
          { subjectId: mImportedSub.subject.id, includeAnalysis: true, includeAnswersAndGrades: true, includeCoverInk: false, includeSchema: false },
          peer,
        ),
      ).toEqual({ status: "shared" });

      dPicks.importPath = subjectToDesktop;
      const dSubInspected = await desktopArchive.inspectArchive(peer);
      expect(dSubInspected?.kind).toBe("subject");
      const dRoundTripped = await desktopArchive.importSubjectArchive({
        importToken: dSubInspected!.importToken,
        mode: "new",
        subjectName: "Physics Back on Desktop",
      });
      expect(dRoundTripped.subject.sessionCount).toBe(3);
      const dBackP1 = dRoundTripped.sessions.find(s => s.name === "Physics Paper 2")!;
      await dAnalysis.ensureOpenForRead(dRoundTripped.subject.id, dBackP1.id, true);
      expect((await dAnalysis.state(dRoundTripped.subject.id, dBackP1.id)).status).toBe("complete");
    } finally {
      await dAnalysis.closeAll(true);
      await mAnalysis.closeAll(true);
      await desktopArchive.dispose();
      await mobileArchive.dispose();
    }
  });
});
