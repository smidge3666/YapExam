import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export function PaperOperationDialog({ busy = false, small = false, alert = false, initialFocus, onClose, children }: {
  busy?: boolean; small?: boolean; alert?: boolean; initialFocus?: string;
  onClose: () => void; children: (titleId: string) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const target = initialFocus && !busy ? element.querySelector<HTMLElement>(initialFocus) : null;
    (target ?? document.getElementById(titleId))?.focus({ preventScroll: true });
  }, [busy, initialFocus, titleId]);
  return <dialog ref={dialog} className={`modal paper-operation-modal${small ? " small-modal" : ""}`} role={alert ? "alertdialog" : undefined}
    aria-labelledby={titleId} aria-describedby={alert ? titleId + "-body" : undefined} aria-busy={busy} closedby={busy ? "none" : "closerequest"} data-mobile-back-blocked={busy}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => {
      if (busy || event.currentTarget !== event.target) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}
    onKeyDown={event => {
      // Some native close-watcher requests aren't cancellable (e.g. repeated Escape
      // without a new pointer activation), so consume the key before requesting close.
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, input:enabled, select:enabled")];
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (!edge || document.activeElement === edge || !stops.includes(document.activeElement as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    }}>
    {children(titleId)}
  </dialog>;
}
