import { describe, expect, it, vi } from "vitest";
import { createBooleanPreference, STORAGE_KEYS } from "../storage.js";
import { animationDuration, createAnimationSpeedStore, resolveAnimationSpeed } from "./animation-speed.js";

describe("animation speed debug preference", () => {
  it("defaults to normal and rejects invalid values", () => {
    for (const value of [null, undefined, "", "0", "25", 110, NaN, {}, true]) {
      expect(resolveAnimationSpeed(value)).toBe(100);
    }
    expect(resolveAnimationSpeed("10")).toBe(10);
    expect(resolveAnimationSpeed(50)).toBe(50);
  });
  it("scales visual durations inversely with speed", () => {
    expect(animationDuration(260, 100)).toBe(260);
    expect(animationDuration(260, 50)).toBe(520);
    expect(animationDuration(260, 10)).toBe(2600);
    expect(animationDuration(280, 10)).toBe(2800);
  });
  it("persists independently and notifies live subscribers only for changes", () => {
    const write = vi.fn();
    const store = createAnimationSpeedStore(() => "50", write);
    expect(store.getSnapshot()).toBe(50);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.update(50);
    expect(listener).not.toHaveBeenCalled();
    store.update(10);
    expect(write).toHaveBeenCalledWith("10");
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    store.update(100);
    expect(listener).toHaveBeenCalledOnce();
  });
});

describe("independent boolean debug preferences", () => {
  it("defaults missing or invalid values to false and retains literal true", () => {
    for (const value of [null, "", "false", "True", "1"]) {
      expect(createBooleanPreference(() => value, vi.fn()).getSnapshot()).toBe(false);
    }
    expect(createBooleanPreference(() => "true", vi.fn()).getSnapshot()).toBe(true);
  });
  it("writes exact values independently and synchronously changes the mute revision", () => {
    const disk = new Map<string, string>();
    const create = (key: string) => createBooleanPreference(() => disk.get(key) ?? null, value => { disk.set(key, value); });
    const mute = create(STORAGE_KEYS.suppressNotifications);
    const metrics = create(STORAGE_KEYS.pdfMetrics);
    const revisions: Array<[number, boolean]> = [];
    const unsub = mute.subscribe(() => revisions.push([mute.getRevision(), mute.getSnapshot()]));
    mute.update(true);
    metrics.update(true);
    mute.update(false);
    mute.update(false);
    expect(revisions).toEqual([[1, true], [2, false]]);
    expect(metrics.getSnapshot()).toBe(true);
    expect(create(STORAGE_KEYS.pdfMetrics).getSnapshot()).toBe(true);
    expect(disk.get("yapexam-suppress-notifications")).toBe("false");
    expect(disk.get("yapexam-pdf-metrics")).toBe("true");
    unsub();
    mute.update(true);
    expect(revisions).toHaveLength(2);
  });
  it("updates in memory even if guarded storage cannot persist", () => {
    const preference = createBooleanPreference(() => null, () => {});
    preference.update(true);
    expect(preference.getSnapshot()).toBe(true);
  });
});
