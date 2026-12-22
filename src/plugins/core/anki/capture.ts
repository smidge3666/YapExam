import type { CaptureStatus } from "@shared/anki.js";

type Counts = Omit<CaptureStatus, "next">;
const listeners = new Set<() => void>();
let counts: Counts = { pending: 0, failed: 0, retryable: 0 };
export const capture = {
  snapshot: () => counts,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  update({ pending, failed, retryable }: Counts) {
    if (counts.pending === pending && counts.failed === failed && counts.retryable === retryable) return;
    counts = { pending, failed, retryable };
    listeners.forEach(listener => listener());
  },
  wake: undefined as ((action?: "retry" | "dismiss") => void) | undefined,
};
