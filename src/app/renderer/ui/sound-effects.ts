import bell from "./sounds/bell.wav?inline";
import clack from "./sounds/clack.wav?inline";
import latch from "./sounds/latch.wav?inline";
import rustle from "./sounds/rustle.wav?inline";
import switchClick from "./sounds/switch.wav?inline";
import { useSyncExternalStore } from "react";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export type SoundPreferences = { readonly enabled: boolean; readonly volume: number };
export const DEFAULT_SOUND_PREFERENCES: SoundPreferences = { enabled: true, volume: 0.45 };

export function resolveSoundPreferences(raw: unknown): SoundPreferences {
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return DEFAULT_SOUND_PREFERENCES; }
  }
  if (!raw || typeof raw !== "object") return DEFAULT_SOUND_PREFERENCES;
  const { enabled, volume } = raw as Partial<SoundPreferences>;
  return {
    enabled: typeof enabled === "boolean" ? enabled : DEFAULT_SOUND_PREFERENCES.enabled,
    volume: typeof volume === "number" && Number.isFinite(volume)
      ? Math.min(1, Math.max(0, volume)) : DEFAULT_SOUND_PREFERENCES.volume,
  };
}

export function createSoundPreferencesStore(read: () => string | null, write: (value: string) => void) {
  let preferences = resolveSoundPreferences(read());
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => preferences,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(patch: Partial<SoundPreferences>) {
      const next = resolveSoundPreferences({ ...preferences, ...patch });
      if (next.enabled === preferences.enabled && next.volume === preferences.volume) return;
      preferences = next;
      write(JSON.stringify(next));
      for (const listener of listeners) listener();
    },
  };
}

const store = createSoundPreferencesStore(
  () => readStored(STORAGE_KEYS.soundEffects),
  value => writeStored(STORAGE_KEYS.soundEffects, value),
);
export const updateSoundPreferences = store.update;
export function useSoundPreferences() {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => DEFAULT_SOUND_PREFERENCES);
}

function sample(url: string, rate = 1, level = 1) {
  return { url, rate, level };
}

const selection = sample(latch);
const cues = {
  choiceA: selection, choiceB: selection, choiceC: selection, choiceD: selection, choiceE: selection,
  stepNext: sample(latch, 1.08, 0.72), stepPrev: sample(latch, 0.94, 0.72),
  boundary: sample(clack, 0.72),
  correct: sample(bell), partial: sample(rustle, 0.85), incorrect: sample(clack, 0.6),
  submit: sample(latch, 0.8),
  voiceStart: sample(switchClick), voiceStop: sample(clack),
  resetArm: sample(latch, 0.65),
  complete: sample(bell, 0.86),
  reveal: sample(rustle), known: sample(bell, 1.08), again: sample(clack, 0.85),
};
export type SoundCue = keyof typeof cues;

let createContext = () => new AudioContext();
const buffers = new Map<string, Promise<AudioBuffer>>();
let context: AudioContext | undefined;
const lastPlayed = new Map<SoundCue, number>();

export function configureAudioContextFactory(factory: () => AudioContext) {
  createContext = factory;
  context = undefined;
  lastPlayed.clear();
  buffers.clear();
}

// Inline WAVs work under both Electron file URLs and the mobile WebView.
function loadSample(ctx: AudioContext, url: string) {
  let pending = buffers.get(url);
  if (!pending) {
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), c => c.charCodeAt(0));
    pending = ctx.decodeAudioData(bytes.buffer);
    buffers.set(url, pending);
    void pending.catch(() => { if (buffers.get(url) === pending) buffers.delete(url); });
  }
  return pending;
}

async function playSample(ctx: AudioContext, cue: SoundCue, requested: number, preview: boolean) {
  const { url, rate, level } = cues[cue];
  const [buffer] = await Promise.all([
    loadSample(ctx, url),
    ctx.state === "suspended" ? ctx.resume() : undefined,
  ]);
  // Decoding and WebView resume may finish long after the gesture.
  if (ctx !== context || ctx.state !== "running" || !audible() ||
      lastPlayed.get(cue) !== requested || performance.now() - requested >= 100) return;

  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  const { volume } = store.getSnapshot();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  gain.gain.value = level * (preview ? Math.max(volume, 0.25) : volume);
  source.connect(gain);
  gain.connect(ctx.destination);
  source.onended = () => {
    source.disconnect();
    gain.disconnect();
  };
  source.start();
}

function audible() {
  const { enabled, volume } = store.getSnapshot();
  return enabled && volume > 0 && !(typeof document !== "undefined" && document.hidden);
}

export function playSound(cue: SoundCue, options?: { force?: boolean }): void {
  try {
    if (!audible()) return;
    const now = performance.now();
    if (now - (lastPlayed.get(cue) ?? -Infinity) < 25) return;
    lastPlayed.set(cue, now);
    const ctx = context ??= createContext();
    void playSample(ctx, cue, now, !!options?.force).catch(() => {});
  } catch { /* Audio is optional, even on the first gesture. */ }
}

export function testSound() {
  playSound("correct", { force: true });
}
