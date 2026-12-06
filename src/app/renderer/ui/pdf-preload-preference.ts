import { useSyncExternalStore } from "react";
import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";
import { resolvePreloadPages, type PreloadPages } from "../pdf/preload-window.js";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export function createPdfPreloadStore(read: () => string | null, write: (value: string) => void) {
  let current = resolvePreloadPages(read());
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(value: PreloadPages) {
      const next = resolvePreloadPages(value);
      if (next === current) return;
      current = next;
      write(String(next));
      for (const listener of listeners) listener();
    },
  };
}

const store = createPdfPreloadStore(
  () => readStored(STORAGE_KEYS.pdfPreloadPages),
  value => writeStored(STORAGE_KEYS.pdfPreloadPages, value),
);
export const updatePdfPreload = store.update;
export function usePdfPreloadPages(): PreloadPages {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => C.defaultPreloadPages);
}
