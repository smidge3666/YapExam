import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

const visible = (el: HTMLElement) => el.getClientRects().length > 0 && !el.matches(":disabled") && !el.closest("[inert]");
const outside = ({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLDialogElement>) => {
  if (target !== currentTarget) return false;
  const rect = currentTarget.getBoundingClientRect();
  return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
};

export function PaperOperationDialog({ busy = false, small = false, alert = false, initialFocus, onClose, children }: {
  busy?: boolean; small?: boolean; alert?: boolean; initialFocus?: string;
  onClose: () => void; children: (titleId: string) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdropDown = useRef(false);
  const wasBusy = useRef(busy);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    const target = initialFocus && !busy ? [...element.querySelectorAll<HTMLElement>(initialFocus)].find(visible) : undefined;
    (target ?? document.getElementById(titleId))?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (busy && !wasBusy.current) document.getElementById(titleId)?.focus({ preventScroll: true });
    wasBusy.current = busy;
  }, [busy, titleId]);
  return <dialog ref={dialog} className={`modal paper-operation-modal${small ? " small-modal" : ""}`} role={alert ? "alertdialog" : undefined}
    aria-labelledby={titleId} aria-describedby={alert ? titleId + "-body" : undefined} aria-busy={busy} closedby={busy ? "none" : "closerequest"} data-mobile-back-blocked={busy}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onPointerDown={event => { backdropDown.current = !busy && event.button === 0 && outside(event); }}
    onPointerCancel={() => { backdropDown.current = false; }}
    onClick={event => {
      const close = backdropDown.current && !busy && event.detail > 0 && outside(event);
      backdropDown.current = false;
      if (close) onClose();
    }}
    onKeyDown={event => {
      // Some native close-watcher requests aren't cancellable (e.g. repeated Escape
      // without a new pointer activation), so consume the key before requesting close.
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex]:not([tabindex="-1"])')].filter(el => el.tabIndex >= 0 && visible(el));
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (!edge || document.activeElement === edge || !stops.includes(document.activeElement as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    }}>
    {children(titleId)}
  </dialog>;
}
