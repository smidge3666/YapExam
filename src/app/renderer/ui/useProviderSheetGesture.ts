import { useLayoutEffect, useRef, type RefObject } from "react";
import { bindInteractiveSwipe, resistSwipe, shouldCommitSwipe } from "./useInteractiveSwipe.js";

const CONTROL = 'button, input, textarea, select, summary, [contenteditable], [role="slider"], [role="textbox"]';

export function bindProviderSheetGesture(dialog: HTMLDialogElement, enabled: () => boolean, dismiss: () => void, prepare: () => boolean | Promise<boolean> = () => true): () => void {
  let height = 1;
  let settling = false, disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    clearTimeout(timer);
    settling = false;
    dialog.removeAttribute("data-sheet-motion");
    dialog.style.removeProperty("--provider-drag");
  };
  const setOffset = (value: number) => dialog.style.setProperty("--provider-drag", `${value}px`);
  const dispose = bindInteractiveSwipe(dialog, {
    axis: "y",
    enabled: () => dialog.open && enabled(),
    allow: target => {
      if (target.closest(CONTROL)) return false;
      // A scrolled body keeps native vertical scrolling. Only the fixed
      // header/handle may dismiss when body content is not at its top.
      if (target.closest(".modal-header, .provider-sheet-handle")) return true;
      for (let node: Element | null = target; node && node !== dialog; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowY)) return false;
      }
      return !target.closest(".modal-actions");
    },
    start: direction => {
      if (settling || direction < 0) return false;
      height = Math.max(1, dialog.offsetHeight);
      dialog.setAttribute("data-sheet-motion", "drag");
      setOffset(0);
      return true;
    },
    move: offset => setOffset(resistSwipe(Math.max(0, offset), height)),
    end: result => {
      settling = true;
      dialog.setAttribute("data-sheet-motion", "settle");
      const commit = !result.cancelled && result.offset > 0 && shouldCommitSwipe(result.offset, result.velocity, Math.max(64, height * .24));
      const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 240;
      const finish = (accepted: boolean) => {
        if (disposed) return;
        setOffset(accepted ? height + 48 : 0);
        timer = setTimeout(() => {
          if (accepted && dialog.open) dismiss();
          reset();
        }, duration);
      };
      if (!commit || !enabled()) { finish(false); return; }
      // Do not slide a live login out of sight until cancellation is confirmed.
      try { Promise.resolve(prepare()).then(finish, () => finish(false)); }
      catch { finish(false); }
    },
  });
  return () => { disposed = true; dispose(); reset(); };
}

export function useProviderSheetGesture(dialog: RefObject<HTMLDialogElement | null>, enabled: () => boolean, dismiss: () => void, prepare: () => boolean | Promise<boolean> = () => true) {
  const latest = useRef({ enabled, dismiss, prepare });
  latest.current = { enabled, dismiss, prepare };
  useLayoutEffect(() => {
    if (document.documentElement.dataset.mobile !== "true" || !dialog.current) return;
    return bindProviderSheetGesture(dialog.current, () => latest.current.enabled(), () => latest.current.dismiss(), () => latest.current.prepare());
  }, [dialog]);
}
