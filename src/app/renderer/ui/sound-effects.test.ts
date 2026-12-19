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
  const param = () => ({ setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const ctx = {
    currentTime: 1, state: "running", resume: vi.fn(async () => {}), destination: {},
    createOscillator: vi.fn(() => ({ ...node(), frequency: param(), start: vi.fn(), stop: vi.fn(), onended: () => {} })),
    createBiquadFilter: vi.fn(() => ({ ...node(), frequency: { value: 0 } })),
    createGain: vi.fn(() => ({ ...node(), gain: param() })),
  };
  const factory = vi.fn(() => ctx as unknown as AudioContext);
  configureAudioContextFactory(factory);
  return { ctx, factory };
}

describe("procedural playback", () => {
  const pitches: Record<SoundCue, number[]> = {
    choiceA: [523], choiceB: [587], choiceC: [659], choiceD: [784], stepNext: [480], stepPrev: [680],
    boundary: [190, 170], correct: [523, 659], partial: [440, 494], incorrect: [220], submit: [380],
    voiceStart: [420], voiceStop: [520], resetArm: [310, 310], complete: [523, 659, 784],
    reveal: [830], known: [523, 659], again: [540],
  };
  it.each(Object.keys(pitches) as SoundCue[])("envelopes and disconnects every %s note", cue => {
    const { ctx } = audio();
    playSound(cue);
    expect(ctx.createOscillator).toHaveBeenCalledTimes(pitches[cue].length);
    ctx.createOscillator.mock.results.forEach(({ value }, i) => {
      const gain = ctx.createGain.mock.results[i]!.value;
      expect(value.frequency.setValueAtTime).toHaveBeenCalledWith(pitches[cue][i], expect.any(Number));
      expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.0001, expect.any(Number));
      expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.0001, expect.any(Number));
      expect(value.start).toHaveBeenCalledOnce();
      expect(value.stop).toHaveBeenCalledOnce();
      value.onended();
      expect(value.disconnect).toHaveBeenCalledOnce();
      expect(gain.disconnect).toHaveBeenCalledOnce();
      expect(ctx.createBiquadFilter.mock.results[i]!.value.disconnect).toHaveBeenCalledOnce();
    });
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
  it("reuses the context, scales peaks and cools down independently for 25ms", () => {
    vi.useFakeTimers();
    const { ctx, factory } = audio();
    updateSoundPreferences({ volume: 1 });
    playSound("submit");
    vi.advanceTimersByTime(24);
    playSound("submit"); playSound("choiceA");
    expect(ctx.createOscillator).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    updateSoundPreferences({ volume: 0.5 });
    playSound("submit");
    expect(factory).toHaveBeenCalledOnce();
    const peaks = ctx.createGain.mock.results.map(r => r.value.gain.linearRampToValueAtTime.mock.calls[0]![0]);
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
    expect(ctx.createOscillator).not.toHaveBeenCalled();
  });
});
