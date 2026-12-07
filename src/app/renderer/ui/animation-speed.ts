import { useSyncExternalStore } from "react";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export const ANIMATION_SPEED_OPTIONS = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10] as const;
export type AnimationSpeed = typeof ANIMATION_SPEED_OPTIONS[number];
export const DEFAULT_ANIMATION_SPEED: AnimationSpeed = 100;

export function resolveAnimationSpeed(value: unknown): AnimationSpeed {
  if (typeof value !== "string" && typeof value !== "number") return DEFAULT_ANIMATION_SPEED;
  return ANIMATION_SPEED_OPTIONS.find(speed => speed === Number(value)) ?? DEFAULT_ANIMATION_SPEED;
}

export function animationDuration(baseMs: number, speed: AnimationSpeed): number {
  return baseMs * 100 / speed;
}

export function createAnimationSpeedStore(read: () => string | null, write: (value: string) => void) {
  let speed = resolveAnimationSpeed(read());
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => speed,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(value: AnimationSpeed) {
      const next = resolveAnimationSpeed(value);
      write(String(next));
      if (next === speed) return;
      speed = next;
      for (const listener of listeners) listener();
    },
  };
}

const store = createAnimationSpeedStore(
  () => readStored(STORAGE_KEYS.animationSpeed),
  value => writeStored(STORAGE_KEYS.animationSpeed, value),
);
export const updateAnimationSpeed = store.update;
export function useAnimationSpeed(): AnimationSpeed {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => DEFAULT_ANIMATION_SPEED);
}
