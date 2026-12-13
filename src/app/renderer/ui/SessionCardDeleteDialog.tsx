import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { SessionSummary } from "@shared/types.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";

/** Real modal isolation, including the busy interval when the app shell is inert. */
export function SessionCardDeleteDialog({ session, active, busy, error, onCancel, onConfirm }: {
  session: SessionSummary;
  active: boolean;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const t = APP_STRINGS[currentAppLanguage()];
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);
  useLayoutEffect(() => {
    (busy ? heading.current : cancel.current)?.focus({ preventScroll: true });
  }, [busy]);

  return createPortal(<dialog ref={dialog} className="modal small-modal card-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="card-delete-title" aria-describedby="card-delete-name card-delete-message"
    aria-busy={busy} data-mobile-back-blocked={busy}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
    onClick={event => {
      if (busy || event.target !== event.currentTarget) return;
      const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onCancel();
    }}
    onKeyDown={event => {
      if (event.key !== "Tab") return;
      // Two actions, or only the focused heading while both actions are disabled.
      // Explicit wrapping also keeps focus out of browser chrome.
      event.preventDefault();
      if (busy) heading.current?.focus();
      else if (event.shiftKey) (document.activeElement === confirm.current ? cancel.current : confirm.current)?.focus();
      else (document.activeElement === cancel.current ? confirm.current : cancel.current)?.focus();
    }}>
    <div className="modal-header"><h2 id="card-delete-title" ref={heading} tabIndex={-1}>{t[active ? "session.close.deleteWarning" : "session.delete.title"]}</h2></div>
    <p className="hint" id="card-delete-name">{session.name}</p>
    <p className="modal-body" id="card-delete-message">{t[active ? "session.close.deleteBody" : "session.delete.body"]}</p>
    {busy && <p className="hint" role="status">{t["session.close.closing"]}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button ref={cancel} type="button" className="secondary-button" data-mobile-back disabled={busy} onClick={onCancel}>{t["session.pages.cancel"]}</button>
      <button ref={confirm} type="button" className="danger-link" disabled={busy} onClick={onConfirm}>{t[active ? "session.close.stopDelete" : "session.delete.confirm"]}</button>
    </div>
  </dialog>, document.body);
}
