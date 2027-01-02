import { useEffect, useState } from "react";
import type { SessionExportPreview } from "@shared/session-archive.js";
import type { SessionSummary } from "@shared/types.js";
import { currentAppLanguage, SESSION_ARCHIVE_STRINGS } from "../i18n.js";
import { isMobile } from "../mobile-lifecycle.js";
import { PaperOperationDialog } from "./PaperOperationDialog.js";

export interface ExportSessionDialogProps {
  readonly session: SessionSummary;
  readonly onBeforeExport?: () => Promise<boolean>;
  readonly onClose: () => void;
}

export function ExportSessionDialog({ session, onBeforeExport, onClose }: ExportSessionDialogProps) {
  const copy = SESSION_ARCHIVE_STRINGS[currentAppLanguage()];
  const mobile = isMobile();
  const [preview, setPreview] = useState<SessionExportPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [includeAnalysis, setIncludeAnalysis] = useState(false);
  const [includeAnswersAndGrades, setIncludeAnswersAndGrades] = useState(false);
  const [includeCoverInk, setIncludeCoverInk] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void window.harness["session:exportPreview"]({ subjectId: session.subjectId, sessionId: session.id })
      .then(result => {
        if (!active) return;
        if (!result.ok) {
          setLoadError(result.error.message);
          return;
        }
        setPreview(result.value);
        setIncludeAnalysis(result.value.hasAnalysis);
        setIncludeAnswersAndGrades(result.value.hasAnalysis && result.value.hasAnswersOrGrades);
        setIncludeCoverInk(result.value.hasCoverInk);
      })
      .catch(() => {
        if (active) setLoadError(copy.previewFailed);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [session.subjectId, session.id, copy.previewFailed]);

  const canExport =
    !loading &&
    !exporting &&
    preview !== null &&
    !preview.busy &&
    (preview.hasQuestionPdf || preview.hasSchemePdf);

  const submit = async () => {
    if (!canExport || !preview) return;
    setExporting(true);
    setError(null);
    try {
      if (onBeforeExport) {
        const flushed = await onBeforeExport();
        if (!flushed) {
          setError(copy.flushFailed);
          return;
        }
      }
      const result = await window.harness["session:export"]({
        subjectId: session.subjectId,
        sessionId: session.id,
        includeAnalysis: preview.hasAnalysis && includeAnalysis,
        includeAnswersAndGrades: preview.hasAnalysis && includeAnalysis && preview.hasAnswersOrGrades && includeAnswersAndGrades,
        includeCoverInk: preview.hasCoverInk && includeCoverInk,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      if (result.value.status === "saved" || result.value.status === "shared") {
        onClose();
      }
    } catch {
      setError(copy.exportFailed);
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
              <div className="section-label">{copy.exportSection}</div>
              <h2 id={titleId} tabIndex={-1}>{copy.exportTitle}</h2>
            </div>
            <button type="button" className="close-button" disabled={exporting} onClick={onClose} aria-label={copy.close}>×</button>
          </div>

          <p className="session-archive-target">{session.name}</p>

          {loading && <p className="hint" role="status">{copy.checkingSession}</p>}
          {loadError && <div className="inline-error" role="alert">{loadError}</div>}

          {preview && !loading && (
            <>
              {preview.busy && <div className="inline-error" role="alert">{copy.busyWarning}</div>}
              {!preview.hasQuestionPdf && !preview.hasSchemePdf && (
                <div className="inline-error" role="alert">{copy.noPdfsWarning}</div>
              )}

              <div className="session-archive-options">
                <label className={`session-archive-toggle${!preview.hasAnalysis ? " disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={preview.hasAnalysis && includeAnalysis}
                    disabled={exporting || preview.busy || !preview.hasAnalysis}
                    onChange={event => {
                      const checked = event.target.checked;
                      setIncludeAnalysis(checked);
                      if (!checked) setIncludeAnswersAndGrades(false);
                    }}
                  />
                  <span>
                    <strong>{copy.includeAnalysis}</strong>
                    <small>{preview.hasAnalysis ? copy.includeAnalysisHint : copy.unanalyzedHint}</small>
                  </span>
                </label>

                <label className={`session-archive-toggle nested${!preview.hasAnalysis || !includeAnalysis || !preview.hasAnswersOrGrades ? " disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={preview.hasAnalysis && includeAnalysis && preview.hasAnswersOrGrades && includeAnswersAndGrades}
                    disabled={exporting || preview.busy || !preview.hasAnalysis || !includeAnalysis || !preview.hasAnswersOrGrades}
                    onChange={event => setIncludeAnswersAndGrades(event.target.checked)}
                  />
                  <span>
                    <strong>{copy.includeAnswersAndGrades}</strong>
                    <small>{preview.hasAnswersOrGrades ? copy.includeAnswersAndGradesHint : copy.noAnswersHint}</small>
                  </span>
                </label>

                <label className={`session-archive-toggle${!preview.hasCoverInk ? " disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={preview.hasCoverInk && includeCoverInk}
                    disabled={exporting || preview.busy || !preview.hasCoverInk}
                    onChange={event => setIncludeCoverInk(event.target.checked)}
                  />
                  <span>
                    <strong>{copy.includeCoverInk}</strong>
                    <small>{preview.hasCoverInk ? copy.includeCoverInkHint : copy.noCoverInkHint}</small>
                  </span>
                </label>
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
              {exporting ? copy.exporting : mobile ? copy.shareAction : copy.exportAction}
            </button>
          </div>
        </form>
      )}
    </PaperOperationDialog>
  );
}
