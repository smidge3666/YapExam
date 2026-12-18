import { isMobile } from "../mobile-lifecycle.js";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

const MODIFIERS = { Control: "ctrlKey", Alt: "altKey", Shift: "shiftKey", Meta: "metaKey" } as const;
type Modifier = keyof typeof MODIFIERS;
type ModFlags = Record<(typeof MODIFIERS)[Modifier], boolean>;
export type HoldShortcut = ModFlags & { key: string };
export type HeldKey = { code: string; shortcut: HoldShortcut };
export const DEFAULT_HOLD_SHORTCUT: HoldShortcut = { key: " ", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
const RESERVED = new Set(["Escape", "Tab", "Enter", "Backspace"]);
const NON_PRINTING = /^(?:F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Insert|Delete)$/;
const printable = (key: string) => /^[^\p{C}]$/u.test(key);
export const isModifier = (key: string): key is Modifier => Object.hasOwn(MODIFIERS, key);
const normalizeKey = (key: string) => /^[A-Z]$/.test(key) ? key.toLowerCase() : key;

export function isDrawingUndoShortcut(binding: HoldShortcut): boolean {
  return normalizeKey(binding.key) === "z" && binding.ctrlKey && !binding.altKey && !binding.shiftKey && !binding.metaKey;
}

function validBinding(value: unknown): value is HoldShortcut {
  if (typeof value !== "object" || !value) return false;
  const v = value as Partial<HoldShortcut>;
  return typeof v.key === "string" && !RESERVED.has(v.key) &&
    (printable(v.key) || isModifier(v.key) || NON_PRINTING.test(v.key)) &&
    Object.values(MODIFIERS).every(flag => typeof v[flag] === "boolean") &&
    (!isModifier(v.key) || v[MODIFIERS[v.key]] === false);
}

export function readHoldShortcut(): HoldShortcut {
  try {
    const value: unknown = JSON.parse(readStored(STORAGE_KEYS.holdShortcut) ?? "null");
    if (validBinding(value) && !isDrawingUndoShortcut(value)) return value;
  } catch { /* A malformed preference falls back to Space. */ }
  return DEFAULT_HOLD_SHORTCUT;
}

export function writeHoldShortcut(value: HoldShortcut) {
  writeStored(STORAGE_KEYS.holdShortcut, JSON.stringify(value));
}

export function labelHoldShortcut(shortcut: HoldShortcut, names: Record<string, string>) {
  const keys = Object.entries(MODIFIERS).filter(([, flag]) => shortcut[flag]).map(([key]) => names[key] ?? key);
  keys.push(names[shortcut.key] ?? (/^[a-z]$/.test(shortcut.key) ? shortcut.key.toUpperCase() : shortcut.key));
  return keys.join("+");
}

export function shortcutFromKey(event: KeyboardEvent): HoldShortcut | "reserved" | "unsupported" {
  const key = normalizeKey(event.key);
  if (RESERVED.has(key)) return "reserved";
  const binding = { key, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, metaKey: event.metaKey };
  if (isModifier(key)) binding[MODIFIERS[key]] = false; // The primary modifier is the key, not an extra requirement.
  return !event.isComposing && !event.getModifierState("AltGraph") && validBinding(binding) ? binding : "unsupported";
}

export function matchesHoldBinding(event: KeyboardEvent, binding: HoldShortcut) {
  const actual = shortcutFromKey(event);
  return typeof actual !== "string" && binding.key === actual.key &&
    Object.values(MODIFIERS).every(flag => actual[flag] === binding[flag]);
}

export function matchesHoldShortcut(event: KeyboardEvent, binding: HoldShortcut) {
  if (isMobile()) return false;
  const target = event.target;
  if (typeof Element !== "undefined" && target instanceof Element && target.closest("[inert], dialog[open], [aria-modal='true']")) return false;
  if (!matchesHoldBinding(event, binding)) return false;
  // Shift still types letters/punctuation. Keep editable controls and select type-ahead native.
  // Outside them the active mic binding takes precedence over button activation.
  if (printable(binding.key) && !binding.ctrlKey && !binding.altKey && !binding.metaKey) {
    if (typeof Element !== "undefined" && target instanceof Element) {
      const editable = target instanceof HTMLElement ? target : target.closest("[contenteditable]");
      if (editable instanceof HTMLElement && editable.isContentEditable || target.closest("textarea, input, select, [role=textbox]")) return false;
    }
  }
  return true;
}

// A chord can stop recording when its modifier lifts, but its primary physical key
// still belongs to that press until keyup (even if the modifier flags have changed).
export function physicalHoldKey(event: KeyboardEvent): string {
  return event.code || normalizeKey(event.key);
}

export function releasesHold(event: KeyboardEvent, held: HeldKey) {
  return (held.code ? event.code === held.code : normalizeKey(event.key) === held.shortcut.key) ||
    isModifier(event.key) && held.shortcut[MODIFIERS[event.key]];
}

export function consumeHoldKeyDown(event: KeyboardEvent, consumed: Set<string>) {
  consumed.add(physicalHoldKey(event));
  event.preventDefault();
  event.stopImmediatePropagation();
}
export function wasHoldKeyConsumed(event: KeyboardEvent, consumed: ReadonlySet<string>) {
  return consumed.has(physicalHoldKey(event));
}
/** A new physical press supersedes a keyup that may have been missed during blur. */
export function forgetConsumedHoldKey(event: KeyboardEvent, consumed: Set<string>) {
  consumed.delete(physicalHoldKey(event));
}
export function consumeHoldKeyUp(event: KeyboardEvent, consumed: Set<string>) {
  if (!consumed.delete(physicalHoldKey(event))) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
}

/** A pending hold follows the current selection while its draft preparation settles. */
export async function prepareHeldUnit<T>(current: () => T | null, prepare: (unit: T) => Promise<boolean>, start: (unit: T) => void) {
  for (let unit = current(); unit !== null;) {
    const ready = await prepare(unit);
    const next = current();
    if (next === unit) {
      if (ready) start(unit);
      return;
    }
    unit = next;
  }
}
