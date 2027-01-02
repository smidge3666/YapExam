import { useEffect, useRef, useState } from "react";
import type { InspectedArchive, SubjectImportResult } from "@shared/session-archive.js";
import type { SessionSummary, Subject } from "@shared/types.js";
import { currentAppLanguage, SESSION_ARCHIVE_STRINGS } from "../i18n.js";
import { PaperOperationDialog } from "./PaperOperationDialog.js";

function discardArchivePick(importToken?: string) {
  if (importToken) void window.harness["session:discardArchivePick"]({ importToken }).catch(() => undefined);
}

const MAX_PREVIEW_SESSIONS = 5;

export interface ImportSessionDialogProps {
  readonly subjects: readonly Subject[];
  readonly initialSubjectId?: string | null;
  readonly onSubjects: () => Promise<void>;
  readonly onImported: (session: SessionSummary) => Promise<void> | void;
  readonly onSubjectImported?: (result: SubjectImportResult) => Promise<void> | void;
  readonly onClose: () => void;
}

export function ImportSessionDialog({
  subjects,
  initialSubjectId,
  onSubjects,
  onImported,
  onSubjectImported,
  onClose,
}: ImportSessionDialogProps) {
  const copy = SESSION_ARCHIVE_STRINGS[currentAppLanguage()];
  const [createdSubjects, setCreatedSubjects] = useState<Subject[]>([]);
  const allSubjects = [
    ...subjects,
    ...createdSubjects.filter(created => !subjects.some(existing => existing.id === created.id)),
  ];
  const defaultSubject =
    (initialSubjectId && allSubjects.some(subject => subject.id === initialSubjectId) ? initialSubjectId : null) ??
    allSubjects[0]?.id ??
    "";

  const [subjectId, setSubjectId] = useState(defaultSubject);
  const [addingSubject, setAddingSubject] = useState(allSubjects.length === 0);
  const [newSubjectName, setNewSubjectName] = useState("");
  const [creatingSubject, setCreatingSubject] = useState(false);

  const [inspected, setInspected] = useState<InspectedArchive | null>(null);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState("");
  const [subjectImportMode, setSubjectImportMode] = useState<"new" | "existing">("new");
  const [importSubjectName, setImportSubjectName] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeToken = useRef<string | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discardArchivePick(activeToken.current);
      activeToken.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (!subjectId && allSubjects.length > 0) {
      setSubjectId(allSubjects[0]!.id);
    }
  }, [subjectId, allSubjects]);

  const busy = picking || importing || creatingSubject;
  const isSubjectArchive = inspected?.kind === "subject";

  const chooseArchive = async () => {
    if (busy) return;
    setPicking(true);
    setError(null);
    try {
      const result = await window.harness["session:inspectArchive"](undefined);
      if (!mounted.current) {
        if (result.ok && result.value) discardArchivePick(result.value.importToken);
        return;
      }
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (!result.value) return;
      discardArchivePick(activeToken.current);
      activeToken.current = result.value.importToken;
      setInspected(result.value);
      if (result.value.kind === "subject") {
        setSubjectImportMode("new");
        setImportSubjectName(result.value.suggestedSubjectName);
      } else {
        setName(result.value.suggestedName);
      }
    } catch {
      if (mounted.current) setError(copy.inspectFailed);
    } finally {
      if (mounted.current) setPicking(false);
    }
  };

  const createInlineSubject = async () => {
    if (busy || !newSubjectName.trim()) return;
    setCreatingSubject(true);
    setError(null);
    try {
      const result = await window.harness["subject:create"]({
        name: newSubjectName.trim(),
        settings: { schemaId: null, customModels: [], roleOverrides: {} },
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setCreatedSubjects(previous => [...previous, result.value]);
      setSubjectId(result.value.id);
      setNewSubjectName("");
      setAddingSubject(false);
      await onSubjects();
    } catch {
      setError(copy.createSubjectFailed);
    } finally {
      setCreatingSubject(false);
    }
  };

  const canSubmit = (() => {
    if (busy || !inspected) return false;
    if (inspected.kind === "subject") {
      return subjectImportMode === "new" ? Boolean(importSubjectName.trim()) : Boolean(subjectId);
    }
    return Boolean(subjectId && name.trim());
  })();

  const submit = async () => {
    if (!canSubmit || !inspected) return;
    setImporting(true);
    setError(null);
    try {
      if (inspected.kind === "subject") {
        const result = await window.harness["subject:importArchive"](
          subjectImportMode === "new"
            ? { importToken: inspected.importToken, mode: "new", subjectName: importSubjectName.trim() }
            : { importToken: inspected.importToken, mode: "existing", subjectId },
        );
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        activeToken.current = undefined;
        await onSubjects();
        if (onSubjectImported) {
          await onSubjectImported(result.value);
        } else if (result.value.sessions[0]) {
          await onImported(result.value.sessions[0]);
        } else {
          onClose();
        }
        return;
      }

      const result = await window.harness["session:importArchive"]({
        importToken: inspected.importToken,
        subjectId,
        name: name.trim(),
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      activeToken.current = undefined;
      await onSubjects();
      await onImported(result.value);
    } catch {
      setError(copy.importFailed);
    } finally {
      setImporting(false);
    }
  };

  const badges: string[] = [];
  if (inspected) {
    if (inspected.kind === "subject") {
      badges.push(copy.subjectSessionCount(inspected.sessionCount));
      if (inspected.includes.schemaFile && inspected.schemaId) {
        badges.push(copy.badgeCustomSchema(inspected.schemaId));
      } else if (inspected.schemaId) {
        badges.push(copy.badgeCustomSchema(inspected.schemaId));
      }
      if (inspected.analyzedCount > 0) badges.push(copy.badgeAnalysisCount(inspected.analyzedCount));
      if (inspected.answersOrGradesCount > 0) badges.push(copy.badgeAnswersAndGradesCount(inspected.answersOrGradesCount));
      if (inspected.coverInkCount > 0) badges.push(copy.badgeCoverInkCount(inspected.coverInkCount));
    } else {
      if (inspected.includes.questionPdf) badges.push(copy.badgeQuestionPdf);
      if (inspected.includes.schemePdf) badges.push(copy.badgeSchemePdf);
      if (inspected.includes.analysis) badges.push(copy.badgeAnalysis);
      if (inspected.includes.answersAndGrades) badges.push(copy.badgeAnswersAndGrades);
      if (inspected.includes.coverInk) badges.push(copy.badgeCoverInk);
    }
  }

  const submitLabel = importing
    ? copy.importing
    : inspected?.kind === "subject"
      ? subjectImportMode === "new"
        ? copy.importSubjectAction
        : copy.importSessionsIntoSubjectAction(inspected.sessionCount)
      : copy.importAction;

  return (
    <PaperOperationDialog busy={busy} initialFocus=".pdf-slot" onClose={onClose}>
      {titleId => (
        <form
          className="paper-operation-form"
          onSubmit={event => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="modal-header">
            <div>
              <div className="section-label">{copy.importSection}</div>
              <h2 id={titleId} tabIndex={-1}>{copy.importTitle}</h2>
            </div>
            <button type="button" className="close-button" disabled={busy} onClick={onClose} aria-label={copy.close}>×</button>
          </div>

          <div className="pdf-slots">
            <button
              type="button"
              className={`pdf-slot ${inspected ? "chosen" : ""}`}
              disabled={busy}
              onClick={() => void chooseArchive()}
            >
              <span className="pdf-icon">ZIP</span>
              <span className="pdf-slot-text">
                <strong>{copy.archiveLabel}</strong>
                <small>{picking ? copy.inspecting : inspected ? inspected.fileName : copy.chooseArchivePrompt}</small>
              </span>
              <span className="slot-action">{inspected ? copy.change : copy.choose}</span>
            </button>
          </div>

          {inspected && (
            <div className="session-archive-summary" aria-label={copy.archiveContents}>
              <div className="session-archive-badges">
                {badges.map(badge => <span key={badge} className="schema-pill">{badge}</span>)}
              </div>
              {inspected.kind === "subject" && inspected.sessionNames.length > 0 && (
                <ul className="session-archive-session-list">
                  {inspected.sessionNames.slice(0, MAX_PREVIEW_SESSIONS).map((sessionName, idx) => (
                    <li key={`${idx}-${sessionName}`}>{sessionName}</li>
                  ))}
                  {inspected.sessionNames.length > MAX_PREVIEW_SESSIONS && (
                    <li>{copy.moreSessions(inspected.sessionNames.length - MAX_PREVIEW_SESSIONS)}</li>
                  )}
                </ul>
              )}
              <p className="hint">{copy.archiveMeta(inspected.appVersion, inspected.exportedAt.slice(0, 10))}</p>
            </div>
          )}

          {isSubjectArchive ? (
            <>
              {allSubjects.length > 0 && (
                <fieldset className="session-archive-mode-group" disabled={busy}>
                  <legend>{copy.importDestinationLabel}</legend>
                  <label className="session-archive-mode-option">
                    <input
                      type="radio"
                      name={`${titleId}-mode`}
                      checked={subjectImportMode === "new"}
                      onChange={() => setSubjectImportMode("new")}
                    />
                    <span>{copy.importAsNewSubject}</span>
                  </label>
                  <label className="session-archive-mode-option">
                    <input
                      type="radio"
                      name={`${titleId}-mode`}
                      checked={subjectImportMode === "existing"}
                      onChange={() => setSubjectImportMode("existing")}
                    />
                    <span>{copy.importIntoExistingSubject}</span>
                  </label>
                </fieldset>
              )}

              {subjectImportMode === "new" || allSubjects.length === 0 ? (
                <label className="field">
                  {copy.newSubjectNameLabel}
                  <input
                    value={importSubjectName}
                    disabled={busy}
                    placeholder={copy.newSubjectPlaceholder}
                    onChange={event => setImportSubjectName(event.target.value)}
                  />
                </label>
              ) : (
                <div className="field">
                  <label htmlFor={titleId + "-existing-subject"}>{copy.subjectLabel}</label>
                  <select
                    id={titleId + "-existing-subject"}
                    value={subjectId}
                    disabled={busy}
                    onChange={event => setSubjectId(event.target.value)}
                  >
                    {allSubjects.map(subject => (
                      <option key={subject.id} value={subject.id}>{subject.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <p className="hint">{copy.subjectNoOverwriteNote}</p>
            </>
          ) : (
            <>
              <div className="field">
                <div className="section-head">
                  <label htmlFor={titleId + "-subject"}>{copy.subjectLabel}</label>
                  {allSubjects.length > 0 && !addingSubject && (
                    <button type="button" className="link-button" disabled={busy} onClick={() => setAddingSubject(true)}>
                      {copy.newSubject}
                    </button>
                  )}
                </div>
                {allSubjects.length > 0 && !addingSubject ? (
                  <select
                    id={titleId + "-subject"}
                    value={subjectId}
                    disabled={busy}
                    onChange={event => setSubjectId(event.target.value)}
                  >
                    {allSubjects.map(subject => (
                      <option key={subject.id} value={subject.id}>{subject.name}</option>
                    ))}
                  </select>
                ) : (
                  <div className="session-archive-new-subject">
                    <input
                      id={titleId + "-subject"}
                      value={newSubjectName}
                      disabled={busy}
                      placeholder={copy.newSubjectPlaceholder}
                      onChange={event => setNewSubjectName(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void createInlineSubject();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy || !newSubjectName.trim()}
                      onClick={() => void createInlineSubject()}
                    >
                      {creatingSubject ? copy.creatingSubject : copy.createSubject}
                    </button>
                    {allSubjects.length > 0 && (
                      <button type="button" className="link-button" disabled={busy} onClick={() => setAddingSubject(false)}>
                        {copy.cancel}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <label className="field">
                {copy.sessionNameLabel}
                <input
                  value={name}
                  disabled={busy || !inspected}
                  placeholder={copy.sessionNamePlaceholder}
                  onChange={event => setName(event.target.value)}
                />
              </label>

              <p className="hint">{copy.noOverwriteNote}</p>
            </>
          )}

          {error && <div className="inline-error" role="alert">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
              {copy.cancel}
            </button>
            <button type="submit" className="primary-button" disabled={!canSubmit}>
              {submitLabel}
            </button>
          </div>
        </form>
      )}
    </PaperOperationDialog>
  );
}
