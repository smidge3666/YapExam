/// <reference types="node" />
import { type PdfPageSource } from "../analysis-bridge.js";
import type { RasterisedPage, RasterOptions } from "../analysis-rasteriser.js";
import type { IpcRequest } from "@shared/ipc.js";

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

export function page(longEdgePx: number, bytes = 8): RasterisedPage {
  return {
    pageKey: "q:01", bytes: new Uint8Array(bytes),
    mimeType: "image/png",
    pixelWidth: Math.round(longEdgePx * 0.665),
    pixelHeight: longEdgePx,
    longEdgePx,
    sha256: "a".repeat(64),
  } as RasterisedPage;
}

/**
 * A harness stub that records every submission and lets a test decide each answer.
 *
 * `submit` is the `analysis:submitBitmap` channel; `renderer:log` receives failure reports.
 */
export function fakeHarness(answers: Array<(input: { longEdgePx: number; reason: string }) => unknown>) {
  const submissions: Array<{ longEdgePx: number; reason: string; bytes: number }> = [];
  const payloads: Array<Record<string, unknown>> = [];
  const failures: string[] = [];
  let listener: ((request: unknown) => void) | null = null;
  const harness = {
    onAnalysisRequestPage(callback: (request: unknown) => void) {
      listener = callback;
      return () => {
        listener = null;
      };
    },
    "analysis:submitBitmap": async (input: {
      longEdgePx: number;
      bytes?: ArrayBuffer;
      reason: string;
    }) => {
      const index = submissions.length;
      const answer = answers[Math.min(index, answers.length - 1)] ?? (() => ({ accepted: true, pageKey: "", bytes: 0 }));
      const result = answer({ longEdgePx: input.longEdgePx, reason: input.reason });
      submissions.push({
        longEdgePx: input.longEdgePx,
        reason: input.reason,
        bytes: input.bytes?.byteLength ?? 0,
      });
      payloads.push(input);
      return { ok: true, value: result };
    },
    "renderer:log": async (entry: { kind: string; message: string }) => {
      if (entry.kind === "page_render_failure") failures.push(entry.message);
      return { ok: true, value: undefined };
    },
  };

  return {
    harness: harness as unknown as Window["harness"],
    submissions,
    payloads,
    failures,
    /** Deliver one page request to the running bridge. */
    deliver: (request: IpcRequest<"analysis:requestPage"> & { encoding?: RasterOptions["encoding"] }) => listener?.(request),
    isListening: () => listener !== null,
  };
}

/** A rasteriser whose renders are scripted per call. */
export function fakeRasteriser(
  renders: Array<
    | { readonly at: number; readonly bytes?: number }
    | { readonly at: number; readonly throws: string }
  >,
  recordedEdges: number[],
): (input: { readonly slot: string }) => Promise<PdfPageSource> {
  return async () => ({
    async renderPage(_pageKey: string, _pageNumber: number, longEdgePx: number) {
      recordedEdges.push(longEdgePx);
      const script = renders[recordedEdges.length - 1];
      if (script && "throws" in script) throw new Error(script.throws);
      const bytes = script && "bytes" in script ? (script.bytes ?? 8) : 8;
      return page(longEdgePx, bytes);
    },
    dispose() {},
  });
}

export const REQUEST = {
  subjectId: "a".repeat(32),
  sessionId: "b".repeat(32),
  runId: "run-bridge",
  pageKey: "q:07",
  slot: "question" as const,
  pageNumber: 7,
  longEdgePx: 1600,
  reason: "initial" as const,
  purpose: "analysis" as const, requestId: "bridge-request-1",
};

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** Let the bridge's internal promise queue drain. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}
