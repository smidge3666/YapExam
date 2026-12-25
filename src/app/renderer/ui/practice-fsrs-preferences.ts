import { useSyncExternalStore } from "react";
import { DEFAULT_FSRS_PREFERENCES, resolveFsrsPreferences, type FsrsPreferences } from "@shared/fsrs.js";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export function createFsrsPreferencesStore(read: () => string | null, write: (value: string) => void) {
  let preferences = resolveFsrsPreferences(read());
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => preferences,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(patch: Partial<FsrsPreferences>) {
      const next = resolveFsrsPreferences({
        ...preferences,
        ...patch,
        aiGradeMapping: {
          ...preferences.aiGradeMapping,
          ...(patch.aiGradeMapping ?? {}),
        },
      });
      if (JSON.stringify(next) === JSON.stringify(preferences)) return;
      preferences = next;
      write(JSON.stringify(next));
      for (const listener of listeners) listener();
    },
    reset() {
      const next = DEFAULT_FSRS_PREFERENCES;
      if (JSON.stringify(next) === JSON.stringify(preferences)) return;
      preferences = next;
      write(JSON.stringify(next));
      for (const listener of listeners) listener();
    },
  };
}

const store = createFsrsPreferencesStore(
  () => readStored(STORAGE_KEYS.practiceFsrs),
  value => writeStored(STORAGE_KEYS.practiceFsrs, value),
);

export const getFsrsPreferences = store.getSnapshot;
export const updateFsrsPreferences = store.update;
export const resetFsrsPreferences = store.reset;

export function useFsrsPreferences(): FsrsPreferences {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => DEFAULT_FSRS_PREFERENCES);
}
