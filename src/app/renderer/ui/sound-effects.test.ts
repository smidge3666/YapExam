import { afterEach, describe, expect, it, vi } from "vitest";
import {
  configureAudioContextFactory, createSoundPreferencesStore, DEFAULT_SOUND_PREFERENCES,
  playSound, resolveSoundPreferences, testSound, updateSoundPreferences, type SoundCue,
} from "./sound-effects.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  updateSoundPreferences(DEFAULT_SOUND_PREFERENCES);
  configureAudioContextFactory(() => new AudioContext());
});

it("validates stored fields independently and clamps finite volumes", () => {
  for (const invalid of [null, "{", "null", {}, { enabled: "false", volume: Infinity }, { volume: NaN }])
    expect(resolveSoundPreferences(invalid)).toEqual(DEFAULT_SOUND_PREFERENCES);
  expect(resolveSoundPreferences('{"enabled":false,"volume":-1}')).toEqual({ enabled: false, volume: 0 });
  expect(resolveSoundPreferences({ volume: 2 })).toEqual({ enabled: true, volume: 1 });
});

it("persists a single preference and notifies only subscribed listeners on change", () => {
  let saved: string | null = null;
  const open = () => createSoundPreferencesStore(() => saved, value => { saved = value; });
  const store = open();
  const listener = vi.fn();
  const unsubscribe = store.subscribe(listener);
  store.update({ enabled: false });
  store.update({ enabled: false });
  unsubscribe();
  store.update({ volume: 0.2 });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(open().getSnapshot()).toEqual({ enabled: false, volume: 0.2 });
});

function audio() {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const ctx = {
    state: "running", resume: vi.fn(async () => {}), destination: {},
    decodeAudioData: vi.fn(async (data: ArrayBuffer) => new Uint8Array(data)),
    createBufferSource: vi.fn(() => ({ ...node(), playbackRate: { value: 1 }, start: vi.fn(), onended: () => {} })),
    createGain: vi.fn(() => ({ ...node(), gain: { value: 1 } })),
  };
  const factory = vi.fn(() => ctx as unknown as AudioContext);
  configureAudioContextFactory(factory);
  return { ctx, factory };
}

describe("sample playback", () => {
  const cues: SoundCue[] = [
    "choiceA", "choiceB", "choiceC", "choiceD", "stepNext", "stepPrev", "boundary",
    "correct", "partial", "incorrect", "submit", "voiceStart", "voiceStop", "resetArm",
    "complete", "reveal", "known", "again",
  ];
  it.each(cues)("plays and releases a single bundled WAV for %s", async cue => {
    const { ctx } = audio();
    playSound(cue);
    await vi.waitFor(() => expect(ctx.createBufferSource).toHaveBeenCalledOnce());
    const data = new Uint8Array(ctx.decodeAudioData.mock.calls[0]![0]);
    expect(String.fromCharCode(...data.slice(8, 12))).toBe("WAVE");
    const source = ctx.createBufferSource.mock.results[0]!.value;
    expect(source.start).toHaveBeenCalledOnce();
    source.onended();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(ctx.createGain.mock.results[0]!.value.disconnect).toHaveBeenCalledOnce();
  });
  it("drops stale or muted requests after decoding", async () => {
    vi.useFakeTimers();
    const { ctx } = audio();
    playSound("correct");
    vi.advanceTimersByTime(101);
    await vi.advanceTimersByTimeAsync(0);
    playSound("choiceA");
    updateSoundPreferences({ enabled: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(2);
    expect(ctx.createBufferSource).not.toHaveBeenCalled();
  });
  it("does not even construct a context when disabled, silent or hidden, including previews", () => {
    const { factory } = audio();
    updateSoundPreferences({ enabled: false });
    playSound("choiceA"); testSound();
    updateSoundPreferences({ enabled: true, volume: 0 });
    playSound("submit"); testSound();
    updateSoundPreferences({ volume: 1 });
    vi.stubGlobal("document", { hidden: true });
    playSound("complete"); testSound();
    expect(factory).not.toHaveBeenCalled();
  });
  it("reuses the context, scales peaks and cools down independently for 25ms", async () => {
    vi.useFakeTimers();
    const { ctx, factory } = audio();
    updateSoundPreferences({ volume: 1 });
    playSound("submit");
    await vi.advanceTimersByTimeAsync(24);
    playSound("submit"); playSound("choiceA");
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    updateSoundPreferences({ volume: 0.5 });
    playSound("submit");
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.decodeAudioData).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledOnce();
    const peaks = ctx.createGain.mock.results.map(r => r.value.gain.value);
    expect(peaks[2]).toBe(peaks[0] / 2);
  });
  it("ignores unavailable, throwing and suspended audio", async () => {
    vi.stubGlobal("AudioContext", undefined);
    playSound("correct");
    configureAudioContextFactory(() => { throw new Error("blocked"); });
    playSound("again");
    const { ctx } = audio();
    ctx.state = "suspended";
    ctx.resume.mockRejectedValueOnce(new Error("blocked"));
    playSound("known"); playSound("complete");
    await Promise.resolve();
    expect(ctx.createBufferSource).not.toHaveBeenCalled();
  });
});
