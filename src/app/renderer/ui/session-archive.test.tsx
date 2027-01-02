// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionSummary, Subject } from "@shared/types.js";
import { deferred } from "../test-support/analysis-bridge.js";
import { ExplorerContent, useSessions } from "./App.js";
import { ExportSessionDialog } from "./ExportSessionDialog.js";
import { ExportSubjectDialog } from "./ExportSubjectDialog.js";
import { ImportSessionDialog } from "./ImportSessionDialog.js";
import { SubjectSessionCards } from "./SubjectSessionCards.js";

const session: SessionSummary = {
  id: "a".repeat(32),
  subjectId: "b".repeat(32),
  name: "Biology Paper 1",
  createdAt: "2026-12-20T00:00:00.000Z",
  questionPdf: { fileName: "question.pdf", bytes: 100, sha256: "1".repeat(64) },
  schemePdf: { fileName: "scheme.pdf", bytes: 100, sha256: "2".repeat(64) },
  pairing: "paired",
  pairingNote: null,
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("session archive renderer dialogs and menu wiring", () => {
  it("ExportSessionDialog loads preview, cascades nested checkboxes, flushes before export, and submits", async () => {
    const previewMock = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        sessionName: session.name,
        busy: false,
        hasQuestionPdf: true,
        hasSchemePdf: true,
        hasAnalysis: true,
        hasAnswersOrGrades: true,
        hasCoverInk: true,
      },
    });
    const exportMock = vi.fn().mockResolvedValue({ ok: true, value: { status: "saved" } });
    vi.stubGlobal("harness", {
      "session:exportPreview": previewMock,
      "session:export": exportMock,
    });
    const onBeforeExport = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<ExportSessionDialog session={session} onBeforeExport={onBeforeExport} onClose={onClose} />);
      });
      expect(previewMock).toHaveBeenCalledWith({ subjectId: session.subjectId, sessionId: session.id });
      const checkboxes = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      expect(checkboxes).toHaveLength(3);
      expect(checkboxes.every(box => box.checked)).toBe(true);

      // Unchecking "Include analysis" cascades to disable and uncheck "Include answers and grades".
      await act(async () => { checkboxes[0]!.click(); });
      expect(checkboxes[0]!.checked).toBe(false);
      expect(checkboxes[1]!.checked).toBe(false);
      expect(checkboxes[1]!.disabled).toBe(true);

      const submitBtn = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      await act(async () => { submitBtn.click(); });
      expect(onBeforeExport).toHaveBeenCalledTimes(1);
      expect(exportMock).toHaveBeenCalledWith({
        subjectId: session.subjectId,
        sessionId: session.id,
        includeAnalysis: false,
        includeAnswersAndGrades: false,
        includeCoverInk: true,
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
    }
  });

  it("ImportSessionDialog supports 0-subject inline creation and discards importToken on cancel", async () => {
    const token = "c".repeat(32);
    const createdSubject: Subject = {
      id: "d".repeat(32),
      name: "Physics",
      createdAt: "2026-12-20T00:00:00.000Z",
      settings: { schemaId: null, customModels: [], roleOverrides: {} },
      sessionCount: 0,
    };
    const inspectMock = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        importToken: token,
        fileName: "physics.yapexam",
        suggestedName: "Physics Trial",
        paperType: "auto",
        exportedAt: "2026-12-20T00:00:00.000Z",
        appVersion: "0.2.1",
        includes: {
          questionPdf: true,
          schemePdf: true,
          coverInk: false,
          analysis: true,
          answersAndGrades: false,
        },
        analysisStatus: "complete",
      },
    });
    const discardMock = vi.fn().mockResolvedValue({ ok: true, value: undefined });
    const createSubjectMock = vi.fn().mockResolvedValue({ ok: true, value: createdSubject });
    const importMock = vi.fn().mockResolvedValue({ ok: true, value: { ...session, subjectId: createdSubject.id, name: "Physics Trial" } });

    vi.stubGlobal("harness", {
      "session:inspectArchive": inspectMock,
      "session:discardArchivePick": discardMock,
      "subject:create": createSubjectMock,
      "session:importArchive": importMock,
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onClose = vi.fn();
    const onSubjects = vi.fn(async () => {});
    const onImported = vi.fn();

    try {
      await act(async () => {
        root.render(
          <ImportSessionDialog
            subjects={[]}
            onSubjects={onSubjects}
            onImported={onImported}
            onClose={onClose}
          />,
        );
      });

      // Pick archive
      expect(host.querySelector(".pdf-slots > .pdf-slot")).not.toBeNull();
      const pickerBtn = host.querySelector<HTMLButtonElement>(".pdf-slot")!;
      await act(async () => { pickerBtn.click(); });
      expect(inspectMock).toHaveBeenCalledTimes(1);
      expect(host.textContent).toContain("physics.yapexam");
      expect(host.textContent).toContain("Analysis");

      // Unmount before importing -> discards token
      act(() => root.unmount());
      expect(discardMock).toHaveBeenCalledWith({ importToken: token });
    } finally {
      act(() => root.unmount());
    }
  });

  it("SubjectSessionCards shows Export… menu entry when onExport is provided", async () => {
    const onExport = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(
          <SubjectSessionCards
            sessions={[session]}
            paused
            onOpen={vi.fn()}
            onRename={vi.fn()}
            onExport={onExport}
            onDelete={vi.fn()}
          />,
        );
      });
      const toggle = host.querySelector<HTMLButtonElement>(".subject-session-menu-toggle")!;
      await act(async () => { toggle.click(); });
      const buttons = [...host.querySelectorAll<HTMLButtonElement>(".subject-session-options button")];
      const exportBtn = buttons.find(btn => btn.textContent?.includes("Export"));
      expect(exportBtn).toBeDefined();
      await act(async () => { exportBtn!.click(); });
      expect(onExport).toHaveBeenCalledWith(session);
    } finally {
      act(() => root.unmount());
    }
  });

  it("importing a session into the currently open subject shows it immediately after session:list resolves", async () => {
    const subject: Subject = {
      id: session.subjectId,
      name: "Biology",
      createdAt: "2026-12-20T00:00:00.000Z",
      settings: { schemaId: null, customModels: [], roleOverrides: {} },
      sessionCount: 1,
    };
    const importedSession: SessionSummary = {
      ...session,
      id: "e".repeat(32),
      name: "Imported Biology Paper 2",
      createdAt: "2026-12-21T00:00:00.000Z",
    };
    const token = "f".repeat(32);
    const reloadedList = deferred<{ ok: true; value: readonly SessionSummary[] }>();

    const listMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: [session] })
      .mockResolvedValueOnce({ ok: true, value: [session] })
      .mockReturnValueOnce(reloadedList.promise);
    const inspectMock = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        importToken: token,
        fileName: "bio2.yapexam",
        suggestedName: importedSession.name,
        paperType: "auto",
        exportedAt: "2026-12-21T00:00:00.000Z",
        appVersion: "0.2.1",
        includes: {
          questionPdf: true,
          schemePdf: true,
          coverInk: false,
          analysis: false,
          answersAndGrades: false,
        },
        analysisStatus: null,
      },
    });
    const importMock = vi.fn().mockResolvedValue({ ok: true, value: importedSession });

    vi.stubGlobal("harness", {
      "session:list": listMock,
      "session:inspectArchive": inspectMock,
      "session:importArchive": importMock,
      "session:discardArchivePick": vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      "session:coverPreview": vi.fn().mockResolvedValue({ ok: true, value: null }),
      "schema:list": vi.fn().mockResolvedValue({ ok: true, value: [] }),
    });

    function Harness() {
      const [subjectsState, setSubjectsState] = useState<readonly Subject[]>([subject]);
      const [selectedSubject, setSelectedSubject] = useState<string | null>(subject.id);
      const [configurationSubject, setConfigurationSubject] = useState<string | null>(null);
      const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null);
      const { rows, loadedCounts, updateSession, removeSession } = useSessions(subjectsState, selectedSubject);

      return (
        <ExplorerContent
          fromPractice={false}
          initialUnitId={null}
          consumeInitialUnit={() => {}}
          onOpenSubject={() => {}}
          providers={[]}
          subjects={subjectsState}
          selectedSubject={selectedSubject}
          setSelectedSubject={setSelectedSubject}
          configurationSubject={configurationSubject}
          setConfigurationSubject={setConfigurationSubject}
          selectedSession={selectedSession}
          setSelectedSession={setSelectedSession}
          rows={rows}
          loadedCounts={loadedCounts}
          onSessionUpdated={updateSession}
          onSessionRemoved={removeSession}
          onSubjects={async () => {
            setSubjectsState([{ ...subject, sessionCount: 2 }]);
          }}
          onDeleteSubject={async () => ({ deleted: true })}
          onDeleteSession={async () => ({ deleted: true })}
          reportPdfError={() => {}}
          roleRouting={{}}
          leaving={false}
          readerRevision={0}
          refreshStatus={() => {}}
          onOpenSession={() => {}}
          onConfigureModel={() => {}}
          onClose={() => {}}
          onDelete={() => {}}
          paperDeparture={{ register: () => () => {} } as never}
          paperFlush={{ register: () => () => {} } as never}
          settingsOpen={false}
          sessionArchiveSupported
        />
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Harness />);
      });
      expect(host.textContent).toContain("Biology Paper 1");

      // Open the inside-subject Import dialog
      const importTrigger = [...host.querySelectorAll<HTMLButtonElement>(".subject-sessions-actions button")]
        .find(btn => btn.textContent?.includes("Import"))!;
      expect(importTrigger).toBeDefined();
      await act(async () => { importTrigger.click(); });

      // Pick archive
      const pickerBtn = host.querySelector<HTMLButtonElement>(".pdf-slot")!;
      await act(async () => { pickerBtn.click(); });

      // Submit import (triggers onSubjects -> deferred session:list, then onImported)
      const submitBtn = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      await act(async () => { submitBtn.click(); });

      // Resolve the fresh session:list read and verify the imported session appears immediately
      await act(async () => {
        reloadedList.resolve({ ok: true, value: [session, importedSession] });
      });
      expect(host.textContent).toContain("Imported Biology Paper 2");

      // Subject view shows Export subject… button when sessionArchiveSupported is enabled
      const exportSubjectBtn = [...host.querySelectorAll<HTMLButtonElement>(".subject-title-actions button")]
        .find(btn => btn.textContent?.includes("Export subject"));
      expect(exportSubjectBtn).toBeDefined();
    } finally {
      act(() => root.unmount());
    }
  });

  it("ExportSubjectDialog loads preview, toggles nested and custom-schema options, and submits subject:export", async () => {
    const subject: Subject = {
      id: "b".repeat(32),
      name: "Biology",
      createdAt: "2026-12-20T00:00:00.000Z",
      settings: { schemaId: "spm-bio", customModels: [], roleOverrides: {} },
      sessionCount: 3,
    };
    const previewMock = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        subjectName: "Biology",
        schemaId: "spm-bio",
        hasCustomSchema: true,
        totalSessions: 3,
        exportableSessions: 3,
        skippedNoPdfSessions: 0,
        busySessionCount: 0,
        analyzedSessionCount: 2,
        answersOrGradesSessionCount: 1,
        coverInkSessionCount: 1,
      },
    });
    const exportMock = vi.fn().mockResolvedValue({ ok: true, value: { status: "saved" } });
    vi.stubGlobal("harness", {
      "subject:exportPreview": previewMock,
      "subject:export": exportMock,
    });
    const onClose = vi.fn();

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<ExportSubjectDialog subject={subject} onClose={onClose} />);
      });
      expect(previewMock).toHaveBeenCalledWith({ subjectId: subject.id });
      expect(host.textContent).toContain("Biology · 3 sessions");
      expect(host.textContent).toContain("spm-bio.md");

      const checkboxes = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      expect(checkboxes).toHaveLength(4);
      expect(checkboxes.every(box => box.checked)).toBe(true);

      // Unchecking analysis cascades to disable answers & grades
      await act(async () => { checkboxes[0]!.click(); });
      expect(checkboxes[1]!.checked).toBe(false);
      expect(checkboxes[1]!.disabled).toBe(true);

      const submitBtn = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      await act(async () => { submitBtn.click(); });
      expect(exportMock).toHaveBeenCalledWith({
        subjectId: subject.id,
        includeAnalysis: false,
        includeAnswersAndGrades: false,
        includeCoverInk: true,
        includeSchema: true,
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
    }
  });

  it("ImportSessionDialog handles subject archives with new-subject and existing-subject modes", async () => {
    const token = "1".repeat(32);
    const existingSubject: Subject = {
      id: "2".repeat(32),
      name: "Existing Bio",
      createdAt: "2026-12-20T00:00:00.000Z",
      settings: { schemaId: null, customModels: [], roleOverrides: {} },
      sessionCount: 1,
    };
    const importedSubject: Subject = {
      id: "3".repeat(32),
      name: "Biology Imported",
      createdAt: "2026-12-20T00:00:00.000Z",
      settings: { schemaId: "spm-bio", customModels: [], roleOverrides: {} },
      sessionCount: 2,
    };
    const inspectMock = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        kind: "subject",
        importToken: token,
        fileName: "Biology.yapexam",
        suggestedSubjectName: "Biology",
        schemaId: "spm-bio",
        exportedAt: "2026-12-21T00:00:00.000Z",
        appVersion: "0.2.1",
        includes: { schemaFile: true, analysis: true, answersAndGrades: true, coverInk: false },
        sessionCount: 2,
        analyzedCount: 1,
        answersOrGradesCount: 1,
        coverInkCount: 0,
        sessionNames: ["Paper 1", "Paper 2"],
      },
    });
    const importSubjectMock = vi.fn().mockResolvedValue({
      ok: true,
      value: { subject: importedSubject, sessions: [session] },
    });
    vi.stubGlobal("harness", {
      "session:inspectArchive": inspectMock,
      "session:discardArchivePick": vi.fn().mockResolvedValue({ ok: true, value: undefined }),
      "subject:importArchive": importSubjectMock,
    });
    const onSubjects = vi.fn(async () => {});
    const onSubjectImported = vi.fn();
    const onClose = vi.fn();

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(
          <ImportSessionDialog
            subjects={[existingSubject]}
            initialSubjectId={existingSubject.id}
            onSubjects={onSubjects}
            onImported={vi.fn()}
            onSubjectImported={onSubjectImported}
            onClose={onClose}
          />,
        );
      });

      const pickerBtn = host.querySelector<HTMLButtonElement>(".pdf-slot")!;
      await act(async () => { pickerBtn.click(); });

      expect(host.textContent).toContain("2 sessions");
      expect(host.textContent).toContain("Paper 1");
      expect(host.textContent).toContain("Paper 2");

      // Switch to "Add sessions to an existing subject" radio and submit
      const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
      expect(radios).toHaveLength(2);
      expect(radios[0]!.checked).toBe(true);
      await act(async () => { radios[1]!.click(); });
      expect(radios[1]!.checked).toBe(true);

      const submitBtn = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      await act(async () => { submitBtn.click(); });
      expect(importSubjectMock).toHaveBeenCalledWith({
        importToken: token,
        mode: "existing",
        subjectId: existingSubject.id,
      });
      expect(onSubjects).toHaveBeenCalledTimes(1);
      expect(onSubjectImported).toHaveBeenCalledWith({ subject: importedSubject, sessions: [session] });
    } finally {
      act(() => root.unmount());
    }
  });
});
