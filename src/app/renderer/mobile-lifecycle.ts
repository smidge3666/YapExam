import type { AppPlugin } from "@capacitor/app";
import type { KeyboardPlugin } from "@capacitor/keyboard";
import type { PluginListenerHandle } from "@capacitor/core";
import { dismissSettingsHelp } from "./ui/settings-help-dismiss.js";

export const isMobile = () => typeof document !== "undefined" && document.documentElement?.dataset.mobile === "true";
export const isWeb = () => globalThis.document?.documentElement?.dataset.platform === "web";
const narrowQuery = "(max-width: 959px)";
export const isMobileDrawer = () => isMobile() && window.matchMedia(narrowQuery).matches;

export function subscribeMobileLayout(update: () => void) {
  if (!isWeb() && !isMobile()) return () => {};
  // On coarse pointers the drawer breakpoint can change without leaving mobile mode.
  const narrow = window.matchMedia(narrowQuery);
  narrow.addEventListener("change", update);
  window.addEventListener("yapexam:layout", update);
  return () => {
    narrow.removeEventListener("change", update);
    window.removeEventListener("yapexam:layout", update);
  };
}

type BackHandlers = {
  closeDialog: () => boolean;
  closeFloatingTool?: () => boolean;
  closePanel: () => boolean;
  closeDrawerOrSettings: () => boolean;
  closePracticeDetail: () => boolean;
  leaveSession: () => boolean;
  goHome: () => boolean;
  minimize: () => void;
};

/** Consume exactly one layer; a busy layer can consume Back without dismissing. */
export function unwindMobileBack(handlers: BackHandlers) {
  if (handlers.closeDialog() || handlers.closeFloatingTool?.() || handlers.closeDrawerOrSettings() || handlers.closePanel() ||
      handlers.closePracticeDetail() || handlers.leaveSession() || handlers.goHome()) return;
  handlers.minimize();
}

type ShellHandlers = Pick<BackHandlers, "closeDrawerOrSettings" | "leaveSession" | "goHome">;
type PaperHandlers = Pick<BackHandlers, "closePanel" | "closeFloatingTool"> & { pause: () => void | Promise<void> };
let shell: ShellHandlers | undefined;
let paper: PaperHandlers | undefined;
let practiceBack: ((id: null) => void) | undefined;
let mobileAppActive = true;
export const isMobileAppActive = () => mobileAppActive;

export function registerMobileShell(handlers: ShellHandlers) {
  if (!isMobile()) return () => {};
  shell = handlers;
  return () => { if (shell === handlers) shell = undefined; };
}

export function registerMobilePaper(handlers: PaperHandlers) {
  if (!isMobile() && !isWeb()) return () => {};
  paper = handlers;
  return () => { if (paper === handlers) paper = undefined; };
}

/** A selected Practice card owns phone Back through its existing draft-save navigation. */
export function registerMobilePractice(navigate: (id: null) => void) {
  if (!isMobile()) return () => {};
  practiceBack = navigate;
  return () => { if (practiceBack === navigate) practiceBack = undefined; };
}

/** Only explicit dismiss controls are invoked; never guess from localized button labels. */
export function dismissMobileDialog(doc: Document): boolean {
  const visible = (element: HTMLElement) => !element.closest("[hidden], [inert], [aria-hidden='true']") &&
    element.getClientRects().length > 0;
  const top = (selector: string) => Array.from(doc.querySelectorAll<HTMLElement>(selector)).filter(visible).at(-1);
  const dialog = top("dialog[open]") ?? top(".modal-backdrop:not(.settings-backdrop)") ??
    top(".answer-discard, .scheme-repair, .practice-context");
  const picker = top(".model-picker-trigger[aria-expanded='true']");
  if (picker && (!dialog || dialog.contains(picker))) { picker.click(); return true; }
  if (!dialog) {
    const menu = top(".plugin-tool-menu-toggle[aria-expanded='true']") ??
      top(".mobile-pdf-menu-toggle[aria-expanded='true']") ?? top(".subject-session-menu-toggle[aria-expanded='true']") ??
      top(".practice-card-menu-toggle[aria-expanded='true']");
    if (menu) { menu.click(); return true; }
    return dismissSettingsHelp(doc);
  }
  if (dialog.dataset.mobileBackBlocked === "true") return true;
  const dismiss = dialog.querySelector<HTMLButtonElement>("button[data-mobile-back], button.close-button, button.discard-cancel");
  if (dismiss && !dismiss.disabled) dismiss.click();
  // A busy or otherwise non-dismissible modal must not allow navigation behind it.
  return true;
}

/** Native keyboard height may include pixels already removed by adjustResize. */
export function mobileKeyboardInset(nativeHeight: number, layoutHeight: number, unobscuredHeight: number, visualOcclusion: number) {
  return Math.max(0, nativeHeight - Math.max(0, unobscuredHeight - layoutHeight), visualOcclusion);
}

async function pausePaper(disposed: () => boolean) {
  window.dispatchEvent(new Event("yapexam:mobile-pause"));
  try {
    await paper?.pause();
    if (!disposed()) window.dispatchEvent(new Event("yapexam:mobile-pause-flushed"));
  } catch { /* existing draft controller reports failures */ }
}

export function installWebLifecycle() {
  const layout = window.matchMedia(narrowQuery + ", (pointer: coarse)");
  const update = () => {
    document.documentElement.dataset.mobile = String(layout.matches);
    window.dispatchEvent(new Event("yapexam:layout"));
  };
  update();
  layout.addEventListener("change", update);

  let disposed = false;
  const pause = () => {
    if (!mobileAppActive) return;
    mobileAppActive = false;
    void pausePaper(() => disposed);
  };
  const resume = () => {
    if (!document.hidden) mobileAppActive = true;
  };
  const visibility = () => document.hidden ? pause() : resume();
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("blur", pause);
  window.addEventListener("focus", resume);
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", resume);
  return () => {
    disposed = true;
    mobileAppActive = true;
    layout.removeEventListener("change", update);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("blur", pause);
    window.removeEventListener("focus", resume);
    window.removeEventListener("pagehide", pause);
    window.removeEventListener("pageshow", resume);
  };
}

/** Installed only from the native mobile entry; Desktop imports no plugin runtime. */
export function installMobileLifecycle(
  app: Pick<AppPlugin, "addListener" | "minimizeApp">,
  keyboard: Pick<KeyboardPlugin, "addListener">,
): () => void {
  if (!isMobile()) return () => {};
  let disposed = false;
  const handles: PluginListenerHandle[] = [];
  const listen = (registration: Promise<PluginListenerHandle>) => {
    void registration.then(handle => {
      if (disposed) return handle.remove();
      handles.push(handle);
    }).catch(() => {});
  };
  let nativeActive = true;
  const updateActive = () => {
    if (disposed) return;
    const active = nativeActive && !document.hidden;
    if (mobileAppActive === active) return;
    mobileAppActive = active;
    if (!active) void pausePaper(() => disposed);
  };
  listen(app.addListener("backButton", () => {
    if (disposed || !shell) return;
    unwindMobileBack({
      closeDialog: () => dismissMobileDialog(document),
      closeFloatingTool: () => paper?.closeFloatingTool?.() ?? false,
      closePanel: () => paper?.closePanel() ?? false,
      closePracticeDetail: () => {
        if (!practiceBack || !window.matchMedia("(max-width: 767px)").matches) return false;
        practiceBack(null);
        return true;
      },
      ...shell,
      minimize: () => { void app.minimizeApp().catch(() => {}); },
    });
  }));
  listen(app.addListener("appStateChange", ({ isActive }) => {
    nativeActive = isActive;
    updateActive();
  }));
  // WebView visibility can change before native onStop; release while the
  // renderer can still checkpoint rather than waiting for both signals.
  document.addEventListener("visibilitychange", updateActive);

  const root = document.documentElement;
  const viewport = window.visualViewport;
  let nativeHeight = 0;
  let width = window.innerWidth;
  let unobscuredHeight = window.innerHeight;
  const updateInset = () => {
    if (disposed) return;
    if (width !== window.innerWidth) {
      width = window.innerWidth;
      unobscuredHeight = window.innerHeight;
    }
    unobscuredHeight = Math.max(unobscuredHeight, window.innerHeight);
    const visualOcclusion = viewport && viewport.scale === 1
      ? window.innerHeight - viewport.height - viewport.offsetTop : 0;
    root.style.setProperty("--mobile-keyboard-inset", `${mobileKeyboardInset(nativeHeight, window.innerHeight, unobscuredHeight, visualOcclusion)}px`);
  };
  listen(keyboard.addListener("keyboardWillShow", ({ keyboardHeight }) => { nativeHeight = keyboardHeight; updateInset(); }));
  listen(keyboard.addListener("keyboardWillHide", () => { nativeHeight = 0; updateInset(); }));
  viewport?.addEventListener("resize", updateInset);
  viewport?.addEventListener("scroll", updateInset);
  window.addEventListener("resize", updateInset);
  updateInset();
  return () => {
    disposed = true;
    mobileAppActive = true;
    for (const handle of handles) void handle.remove().catch(() => {});
    viewport?.removeEventListener("resize", updateInset);
    viewport?.removeEventListener("scroll", updateInset);
    window.removeEventListener("resize", updateInset);
    document.removeEventListener("visibilitychange", updateActive);
    root.style.removeProperty("--mobile-keyboard-inset");
  };
}
