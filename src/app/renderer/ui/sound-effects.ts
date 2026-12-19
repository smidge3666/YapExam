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

function note(hz: number, ms: number, endHz = hz, delay = 0, level = 1, wave: OscillatorType = "sine") {
  return { hz, ms, endHz, delay, level, wave };
}
const wood = (hz: number) => [note(hz, 42, hz * 0.75, 0, 0.7, "triangle")];
const gentle = (hz: number, end: number, ms: number, delay = 0) => note(hz, ms, end, delay, 0.55);
const chime = [note(523, 150), note(659, 175, 659, 72)];
const cues = {
  choiceA: wood(523), choiceB: wood(587), choiceC: wood(659), choiceD: wood(784),
  stepNext: [gentle(480, 680, 40)], stepPrev: [gentle(680, 480, 40)],
  boundary: [note(190, 55, 130), note(170, 60, 120, 65)],
  correct: chime, partial: [note(440, 120), note(494, 135, 494, 65)],
  incorrect: [note(220, 110, 165, 0, 0.9, "triangle")],
  submit: [note(380, 85, 580)],
  voiceStart: [gentle(420, 560, 65)], voiceStop: [gentle(520, 390, 65)],
  resetArm: [gentle(310, 310, 35), gentle(310, 310, 35, 45)],
  complete: [...chime, note(784, 210, 784, 144)],
  reveal: [note(830, 55, 1420, 0, 0.45, "triangle")],
  known: chime, again: [note(540, 80, 300)],
};
export type SoundCue = keyof typeof cues;

let createContext = () => new AudioContext();
let context: AudioContext | undefined;
const lastPlayed = new Map<SoundCue, number>();

export function configureAudioContextFactory(factory: () => AudioContext) {
  createContext = factory;
  context = undefined;
  lastPlayed.clear();
}

function synthesize(ctx: AudioContext, cue: SoundCue, volume: number) {
  const now = ctx.currentTime;
  for (const { hz, ms, endHz, delay, level, wave } of cues[cue]) {
    const oscillator = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const start = now + delay / 1000;
    const end = start + ms / 1000;
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(hz, start);
    oscillator.frequency.exponentialRampToValueAtTime(endHz, end);
    filter.type = "lowpass";
    filter.frequency.value = cue === "incorrect" ? 600 : 2400;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.085 * volume * level, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    oscillator.onended = () => {
      try { oscillator.disconnect(); filter.disconnect(); gain.disconnect(); } catch { /* context closed */ }
    };
    oscillator.start(start);
    oscillator.stop(end + 0.002);
  }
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
    const play = () => {
      if (ctx.state !== "running" || !audible()) return;
      const { volume } = store.getSnapshot();
      synthesize(ctx, cue, options?.force ? Math.max(volume, 0.25) : volume);
    };
    // A suspended WebView can resume long after the gesture. Never queue old sounds.
    if (ctx.state === "suspended") {
      void ctx.resume().then(() => {
        if (lastPlayed.get(cue) === now && performance.now() - now < 100) play();
      }).catch(() => {});
    } else play();
  } catch { /* Audio is optional, even on the first gesture. */ }
}

export function testSound() {
  playSound("correct", { force: true });
}
