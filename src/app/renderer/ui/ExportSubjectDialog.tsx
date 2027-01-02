import { useEffect, useState } from "react";
import type { SubjectExportPreview } from "@shared/session-archive.js";
import type { Subject } from "@shared/types.js";
import { currentAppLanguage, SESSION_ARCHIVE_STRINGS } from "../i18n.js";
import { isMobile } from "../mobile-lifecycle.js";
import { PaperOperationDialog } from "./PaperOperationDialog.js";

export interface ExportSubjectDialogProps {
  readonly subject: Subject;
  readonly onClose: () => void;
}

export function ExportSubjectDialog({ subject, onClose }: ExportSubjectDialogProps) {
  const copy = SESSION_ARCHIVE_STRINGS[currentAppLanguage()];
  const mobile = isMobile();
  const [preview, setPreview] = useState<SubjectExportPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [includeAnalysis, setIncludeAnalysis] = useState(false);
  const [includeAnswersAndGrades, setIncludeAnswersAndGrades] = useState(false);
  const [includeCoverInk, setIncludeCoverInk] = useState(false);
  const [includeSchema, setIncludeSchema] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void window.harness["subject:exportPreview"]({ subjectId: subject.id })
      .then(result => {
        if (!active) return;
        if (!result.ok) {
          setLoadError(result.error.message);
          return;
        }
        setPreview(result.value);
        setIncludeAnalysis(result.value.analyzedSessionCount > 0);
        setIncludeAnswersAndGrades(result.value.analyzedSessionCount > 0 && result.value.answersOrGradesSessionCount > 0);
        setIncludeCoverInk(result.value.coverInkSessionCount > 0);
        setIncludeSchema(result.value.hasCustomSchema);
      })
      .catch(() => {
        if (active) setLoadError(copy.subjectPreviewFailed);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [subject.id, copy.subjectPreviewFailed]);

  const busy = (preview?.busySessionCount ?? 0) > 0;
  const hasAnalysis = (preview?.analyzedSessionCount ?? 0) > 0;
  const hasAnswersOrGrades = (preview?.answersOrGradesSessionCount ?? 0) > 0;
  const hasCoverInk = (preview?.coverInkSessionCount ?? 0) > 0;

  const canExport =
    !loading &&
    !exporting &&
    preview !== null &&
    !busy &&
    preview.exportableSessions > 0;

  const submit = async () => {
    if (!canExport || !preview) return;
    setExporting(true);
    setError(null);
    try {
      const result = await window.harness["subject:export"]({
        subjectId: subject.id,
        includeAnalysis: hasAnalysis && includeAnalysis,
        includeAnswersAndGrades: hasAnalysis && includeAnalysis && hasAnswersOrGrades && includeAnswersAndGrades,
        includeCoverInk: hasCoverInk && includeCoverInk,
        includeSchema: preview.hasCustomSchema && includeSchema,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (result.value.status === "saved" || result.value.status === "shared") {
        onClose();
      }
    } catch {
      setError(copy.subjectExportFailed);
    } finally {
      setExporting(false);
    }
  };

  return (
    <PaperOperationDialog small busy={exporting} initialFocus="input:not(:disabled), button.primary-button" onClose={onClose}>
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
              <div className="section-label">{copy.exportSubjectSection}</div>
              <h2 id={titleId} tabIndex={-1}>{copy.exportSubjectTitle}</h2>
            </div>
            <button type="button" className="close-button" disabled={exporting} onClick={onClose} aria-label={copy.close}>×</button>
          </div>

          <p className="session-archive-target">
            {subject.name}
            {preview ? ` · ${copy.subjectSessionCount(preview.exportableSessions)}` : ""}
          </p>

          {loading && <p className="hint" role="status">{copy.checkingSubject}</p>}
          {loadError && <div className="inline-error" role="alert">{loadError}</div>}

          {preview && !loading && (
            <>
              {busy && <div className="inline-error" role="alert">{copy.subjectBusyWarning(preview.busySessionCount)}</div>}
              {preview.exportableSessions === 0 && (
                <div className="inline-error" role="alert">{copy.subjectNoSessionsWarning}</div>
              )}
              {preview.skippedNoPdfSessions > 0 && (
                <p className="hint">{copy.subjectSkippedNoPdfNote(preview.skippedNoPdfSessions)}</p>
              )}

              <div className="session-archive-options">
                <label className={`session-archive-toggle${!hasAnalysis ? " disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={hasAnalysis && includeAnalysis}
                    disabled={exporting || busy || !hasAnalysis}
                    onChange={event => {
                      const checked = event.target.checked;
                      setIncludeAnalysis(checked);
                      if (!checked) setIncludeAnswersAndGrades(false);
                    }}
                  />
                  <span>
                    <strong>{copy.includeAnalysis}</strong>
                    <small>
                      {hasAnalysis
                        ? copy.subjectIncludeAnalysisHint(preview.analyzedSessionCount, preview.exportableSessions)
                        : copy.subjectUnanalyzedHint}
                    </small>
                  </span>
                </label>

                <label className={`session-archive-toggle nested${!hasAnalysis || !includeAnalysis || !hasAnswersOrGrades ? " disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={hasAnalysis && includeAnalysis && hasAnswersOrGrades && includeAnswersAndGrades}
                    disabled={exporting || busy || !hasAnalysis || !includeAnalysis || !hasAnswersOrGrades}
                    onChange={event => setIncludeAnswersAndGrades(event.target.checked)}
                  />
                  <span>
                    <strong>{copy.includeAnswersAndGrades}</strong>
                    <small>
                      {hasAnswersOrGrades
                        ? copy.subjectIncludeAnswersAndGradesHint(preview.answersOrGradesSessionCount)
                        : copy.subjectNoAnswersHint}
                    </small>
                  </span>
                </label>

                <label className={`session-archive-toggle${!hasCoverInk ? " disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={hasCoverInk && includeCoverInk}
                    disabled={exporting || busy || !hasCoverInk}
                    onChange={event => setIncludeCoverInk(event.target.checked)}
                  />
                  <span>
                    <strong>{copy.includeCoverInk}</strong>
                    <small>
                      {hasCoverInk
                        ? copy.subjectIncludeCoverInkHint(preview.coverInkSessionCount)
                        : copy.subjectNoCoverInkHint}
                    </small>
                  </span>
                </label>

                {preview.hasCustomSchema && preview.schemaId && (
                  <label className="session-archive-toggle">
                    <input
                      type="checkbox"
                      checked={includeSchema}
                      disabled={exporting || busy}
                      onChange={event => setIncludeSchema(event.target.checked)}
                    />
                    <span>
                      <strong>{copy.includeSchema(preview.schemaId)}</strong>
                      <small>{copy.includeSchemaHint}</small>
                    </span>
                  </label>
                )}
              </div>

              <p className="hint">{copy.privacyNote}</p>
            </>
          )}

          {error && <div className="inline-error" role="alert">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="secondary-button" disabled={exporting} onClick={onClose}>
              {copy.cancel}
            </button>
            <button type="submit" className="primary-button" disabled={!canExport}>
              {exporting ? copy.exporting : mobile ? copy.shareSubjectAction : copy.exportSubjectAction}
            </button>
          </div>
        </form>
      )}
    </PaperOperationDialog>
  );
}
