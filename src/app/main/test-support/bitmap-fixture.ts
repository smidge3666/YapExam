import { expect, vi } from "vitest";
import { BitmapBroker, type BitmapRequest } from "../analysis/bitmap-broker.js";

export function broker(options?: {
  readonly cap?: number;
  readonly fallback?: number;
  readonly committed?: (runId: string, pageKey: string) => boolean;
  readonly selected?: (runId: string, pageKey: string) => boolean;
}) {
  return new BitmapBroker({
    imageBytesCap: options?.cap ?? 1_000,
    fallbackLongEdgePx: options?.fallback ?? 1024,
    requestTimeoutMs: 5_000,
    isCommitted: async (runId, pageKey) => options?.committed?.(runId, pageKey) ?? false,
    isSelected: async (runId, pageKey) => options?.selected?.(runId, pageKey) ?? true,
  });
}

export const REQUEST: BitmapRequest = {
  runId: "run-1",
  purpose: "analysis", requestId: "s-request-1",
  pageKey: "s:01",
  slot: "scheme",
  pageNumber: 1,
  longEdgePx: 1600,
  reason: "initial",
};

export function bytes(size: number): Uint8Array {
  return new Uint8Array(size);
}

export function waitForBitmaps(broker: BitmapBroker, count = 1) {
  return vi.waitFor(() => expect(broker.pendingCount).toBe(count), { interval: 1, timeout: 2000 });
}
