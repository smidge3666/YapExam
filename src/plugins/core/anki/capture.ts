import type { CaptureStatus } from "@shared/anki.js";

type Counts = Pick<CaptureStatus, "pending" | "failed" | "retryable"> & { storageError?: boolean };
const listeners = new Set<() => void>();
let counts: Counts = { pending: 0, failed: 0, retryable: 0 };
export const capture = {
  snapshot: () => counts,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  update({ pending, failed, retryable, storageError }: Counts) {
    if (counts.pending === pending && counts.failed === failed && counts.retryable === retryable && counts.storageError === storageError) return;
    counts = { pending, failed, retryable, storageError };
    listeners.forEach(listener => listener());
  },
  wake: undefined as ((action?: "retry" | "dismiss") => void) | undefined,
};
