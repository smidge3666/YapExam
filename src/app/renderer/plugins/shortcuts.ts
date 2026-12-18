import type { useAnswerPreferences } from "../ui/AnswerPreferences.js";
import { drawingAction } from "../ui/drawing-shortcuts.js";
import { matchesHoldBinding } from "../voice/shortcut.js";
import type { PluginHost } from "./host.js";

type Preferences = Pick<ReturnType<typeof useAnswerPreferences>, "shortcut" | "drawingShortcuts" | "questionShortcuts">;

export function chord(event: KeyboardEvent) {
  const key = event.altKey && /^(Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.slice(-1) : event.key;
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.metaKey && "Meta", event.shiftKey && "Shift",
    key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join("+");
}
export function reserved(event: KeyboardEvent, prefs: Preferences, mobile: boolean, choice: boolean) {
  if ((event.ctrlKey || event.metaKey) && (event.code === "Enter" || event.code === "NumpadEnter")) return true;
  if (["Escape", "Enter", "Tab", "Backspace", "Control", "Alt", "Shift", "Meta"].includes(event.key)) return true;
  if (!mobile && (matchesHoldBinding(event, prefs.shortcut) || drawingAction(event, prefs.drawingShortcuts))) return true;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return key === prefs.questionShortcuts.next || !mobile && (key === prefs.questionShortcuts.previous || choice && /^[1-4]$/.test(key));
}

export function dispatchCommand(host: PluginHost, prefs: Preferences, event: KeyboardEvent) {
  const { commands, config } = host.snapshot();
  if (!commands.length || event.defaultPrevented || event.repeat || event.isComposing ||
      host.mobile && (!event.isTrusted || !event.code || event.code === "Unidentified") ||
      document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"], [role="menu"]') ||
      event.target instanceof Element && event.target.closest('input,textarea,select,[inert],[contenteditable],[role="textbox"]') ||
      reserved(event, prefs, host.mobile, host.hasChoice)) return;
  const key = chord(event).toLowerCase();
  for (const item of commands) {
    const { def, key: id } = item;
    if (def.when === "paper" && !host.hasPaper) continue;
    const shortcut = config && Object.hasOwn(config.shortcutOverrides, id) ? config.shortcutOverrides[id] : def.defaultShortcut;
    if (typeof shortcut !== "string" || shortcut.toLowerCase() !== key) continue;
    event.preventDefault();
    try { void Promise.resolve(def.run()).catch(host.warn); } catch { host.warn(); }
    return;
  }
}
