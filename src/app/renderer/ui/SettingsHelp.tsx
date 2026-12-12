import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { currentAppLanguage } from "../i18n.js";
import { dismissSettingsHelp } from "./settings-help-dismiss.js";
import "./settings-help.css";

export function settingsHelpPosition(anchor: Pick<DOMRect, "left" | "right" | "top" | "bottom">, height: number,
  viewport: { left: number; top: number; width: number; height: number }) {
  const margin = 12;
  const width = Math.max(0, Math.min(300, viewport.width - margin * 2));
  const maxHeight = Math.max(0, viewport.height - margin * 2);
  const boxHeight = Math.min(height, maxHeight);
  const right = viewport.left + viewport.width - margin;
  const bottom = viewport.top + viewport.height - margin;
  const left = Math.max(viewport.left + margin, Math.min(right - width, (anchor.left + anchor.right - width) / 2));
  const top = Math.max(viewport.top + margin, Math.min(bottom - boxHeight,
    anchor.bottom + 6 + boxHeight <= bottom ? anchor.bottom + 6 : anchor.top - 6 - boxHeight));
  return { left, top, width, maxHeight };
}

/** The visible popup is portaled above scroll clipping; its description stays
 * beside the trigger in the Settings dialog for assistive technology. */
export function SettingsHelp({ label, children }: { label: string; children: string }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [mode, setMode] = useState<"preview" | "pinned" | null>(null);
  const open = mode !== null;
  const cancelTimer = () => clearTimeout(closeTimer.current);
  const close = () => { cancelTimer(); setMode(null); };
  const preview = () => {
    cancelTimer();
    dismissSettingsHelp(document, trigger.current);
    setMode(current => current ?? "preview");
  };
  const leave = () => {
    cancelTimer();
    closeTimer.current = setTimeout(() => {
      if (trigger.current?.matches(":focus-visible") || trigger.current?.matches(":hover") || popup.current?.matches(":hover")) return;
      setMode(current => current === "preview" ? null : current);
    }, 180);
  };
  useEffect(() => {
    const button = trigger.current;
    const dismiss = () => close();
    button?.addEventListener("yapexam:settings-help-dismiss", dismiss);
    return () => { cancelTimer(); button?.removeEventListener("yapexam:settings-help-dismiss", dismiss); };
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current, panel = popup.current;
    if (!button || !panel) return;
    const visual = window.visualViewport;
    const position = () => {
      const rect = button.getBoundingClientRect();
      const viewport = { left: visual?.offsetLeft ?? 0, top: visual?.offsetTop ?? 0,
        width: visual?.width ?? window.innerWidth, height: visual?.height ?? window.innerHeight };
      const scroller = button.closest(".settings-content");
      const bounds = scroller?.getBoundingClientRect();
      if (rect.bottom <= (bounds?.top ?? viewport.top) || rect.top >= (bounds?.bottom ?? viewport.top + viewport.height)) { close(); return; }
      const initial = settingsHelpPosition(rect, 0, viewport);
      panel.style.width = `${initial.width}px`;
      panel.style.maxHeight = `${initial.maxHeight}px`;
      const result = settingsHelpPosition(rect, panel.getBoundingClientRect().height, viewport);
      panel.style.left = `${result.left}px`;
      panel.style.top = `${result.top}px`;
    };
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || button.contains(target) || panel.contains(target)) return;
      // The Settings Back control and backdrop run the same one-layer
      // dismissal helper; leave this popup open until that action arrives.
      if (target instanceof Element && (target.matches(".settings-backdrop") || target.closest(".settings-window > .page-bar > button"))) return;
      close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopImmediatePropagation(); close();
    };
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    visual?.addEventListener("resize", position);
    visual?.addEventListener("scroll", position);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("yapexam:mobile-pause", close);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      visual?.removeEventListener("resize", position);
      visual?.removeEventListener("scroll", position);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("yapexam:mobile-pause", close);
    };
  }, [open]);
  return <span className="settings-help">
    <button ref={trigger} type="button" className="settings-help-trigger"
      aria-label={`${currentAppLanguage() === "ms" ? "Bantuan" : "Help"}: ${label}`}
      aria-describedby={id} aria-expanded={open} data-settings-help-open={open ? "" : undefined}
      onPointerEnter={event => { if (event.pointerType === "mouse") preview(); }}
      onPointerLeave={leave}
      onFocus={event => { if (event.currentTarget.matches(":focus-visible")) preview(); }}
      onBlur={event => {
        if (event.relatedTarget instanceof Element && event.relatedTarget.closest(".settings-window > .page-bar > button")) return;
        if (event.relatedTarget) close(); else leave();
      }}
      onClick={() => {
        cancelTimer();
        dismissSettingsHelp(document, trigger.current);
        setMode(current => current === "pinned" ? null : "pinned");
      }}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
        <circle cx="8" cy="8" r="6.5" /><path d="M8 7.3v4" strokeLinecap="round" /><circle cx="8" cy="4.8" r=".7" fill="currentColor" stroke="none" />
      </svg>
    </button>
    <span id={id} hidden>{children}</span>
    {open && createPortal(<div ref={popup} className="settings-help-popup" aria-hidden="true"
      onPointerEnter={cancelTimer} onPointerLeave={leave}>{children}</div>, document.body)}
  </span>;
}

/** Use an explicit form label and adjacent help button, never a nested button. */
export function SettingsHelpLabel({ label, htmlFor, help }: { label: string; htmlFor?: string; help: string }) {
  return <span className="settings-help-label">
    {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
    <SettingsHelp label={label}>{help}</SettingsHelp>
  </span>;
}
