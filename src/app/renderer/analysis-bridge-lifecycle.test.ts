/// <reference types="node" />
import { describe, expect, it, vi } from "vitest";
import { AnalysisBridge, type PdfPageSource } from "./analysis-bridge.js";
import { pdfSlotReaders } from "./pdf/slot-readers.js";
import { page, fakeHarness, REQUEST, deferred, settle } from "./test-support/analysis-bridge.js";

it("drains only a blocked visit, invalidates its queued work and joins its active raster", async () => {
  const f = fakeHarness([]);
  const held = deferred<void>(), entered = deferred<void>();
  const renderPage = vi.fn(async () => {
    entered.resolve();
    await held.promise;
    return page(1600);
  });
  const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({ renderPage, dispose() {} }) });
  const other = { ...REQUEST, sessionId: "e".repeat(32) };
  bridge.start();
  try {
    f.deliver(REQUEST);
    await entered.promise;
    f.deliver(other);
    await bridge.blockAndDrainSession(other.subjectId, other.sessionId);
    bridge.allowSession(other.subjectId, other.sessionId);
    const drained = vi.fn();
    const close = bridge.blockAndDrainSession(REQUEST.subjectId, REQUEST.sessionId).then(drained);
    await Promise.resolve();
    expect(drained).not.toHaveBeenCalled();
    held.resolve();
    await close;
    await bridge.drain();
    expect(renderPage).toHaveBeenCalledOnce();
    expect(f.payloads).toEqual([]);
    f.deliver(other);
    await bridge.drain();
    expect(f.payloads).toHaveLength(1);
  } finally {
    held.resolve();
    bridge.stop();
    await bridge.drain();
  }
});

it("Remove joins a bridge document whose open is still in flight", async () => {
  const f = fakeHarness([]);
  const request = { ...REQUEST, sessionId: "d".repeat(32) };
  const started = deferred<void>();
  const opened = deferred<PdfPageSource>();
  const closing = deferred<void>();
  const closed = deferred<void>();
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: () => { started.resolve(); return opened.promise; },
  });
  bridge.start();
  let unlinked = false;
  try {
    f.deliver(request);
    await started.promise;
    const removal = pdfSlotReaders.withClosed(`${request.subjectId}/${request.sessionId}/question`, async () => { unlinked = true; });
    expect(unlinked).toBe(false);
    opened.resolve({
      async renderPage() { throw new Error("not rendered"); },
      dispose() { closing.resolve(); return closed.promise; },
    });
    await closing.promise;
    expect(unlinked).toBe(false);
    closed.resolve();
    await removal;
    expect(unlinked).toBe(true);
  } finally {
    bridge.stop();
  }
});

describe("an open rejection settles its own waiter", () => {
  it("a render whose document will not open reports too, so neither path can hang main", async () => {
    const f = fakeHarness([]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: async () => {
        throw new Error("the PDF will not open");
      },
    });
    bridge.start();
    try {
      f.deliver(REQUEST);
      await settle();
      expect(f.failures).toHaveLength(1);
      expect(f.failures[0]).toContain("q:07");
      expect(f.submissions).toHaveLength(0);
    } finally {
      bridge.stop();
    }
  });
});

it("releasing a background session drains its queued renders, preserves other readers, and permits reopening", async () => {
  const f = fakeHarness([]);
  const background = { ...REQUEST, sessionId: "7".repeat(32) };
  const scheme = { ...background, slot: "scheme" as const, pageKey: "s:01", requestId: "background-scheme" };
  const other = { ...background, sessionId: "8".repeat(32), requestId: "other-first" };
  const otherSubject = { ...background, subjectId: "9".repeat(32), requestId: "other-subject-first" };
  const started = deferred<void>();
  const finishRender = deferred<void>();
  const closing = deferred<void>();
  const finishClose = deferred<void>();
  const opened: string[] = [];
  const disposed: string[] = [];
  const address = ({ subjectId, sessionId, slot }: typeof background | typeof scheme) => `${subjectId}/${sessionId}/${slot}`;
  const backgroundKey = address(background);
  const schemeKey = address(scheme);
  const otherKey = address(other);
  const otherSubjectKey = address(otherSubject);
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: async ({ subjectId, sessionId, slot }) => {
      const key = `${subjectId}/${sessionId}/${slot}`;
      opened.push(key);
      const firstBackgroundOpen = key === backgroundKey && opened.filter(k => k === key).length === 1;
      return {
        async renderPage(_key, _number, edge) {
          if (firstBackgroundOpen) {
            started.resolve();
            await finishRender.promise;
          }
          return page(edge);
        },
        async dispose() {
          disposed.push(key);
          if (firstBackgroundOpen) {
            closing.resolve();
            await finishClose.promise;
          }
        },
      };
    },
  });
  bridge.start();
  try {
    f.deliver(other);
    f.deliver(otherSubject);
    f.deliver(background);
    await started.promise;
    f.deliver(scheme);
    const release = bridge.releaseSession(background.subjectId, background.sessionId);
    // Requests delivered after release must queue behind disposal, not race the old reader.
    f.deliver({ ...other, requestId: "other-next" });
    f.deliver({ ...otherSubject, requestId: "other-subject-next" });
    f.deliver({ ...background, requestId: "background-grade", purpose: "grading" });
    expect(disposed).toEqual([]);
    expect(opened).toEqual([otherKey, otherSubjectKey, backgroundKey]);
    finishRender.resolve();
    await closing.promise;
    expect(f.payloads.map(p => p.requestId)).toEqual([
      other.requestId, otherSubject.requestId, background.requestId, scheme.requestId,
    ]);
    expect(opened).toEqual([otherKey, otherSubjectKey, backgroundKey, schemeKey]);
    finishClose.resolve();
    await release;
    await bridge.drain();
    expect(disposed).toEqual([backgroundKey, schemeKey]);
    expect(opened).toEqual([otherKey, otherSubjectKey, backgroundKey, schemeKey, backgroundKey]);
    expect(f.payloads.map(p => p.requestId)).toEqual([
      other.requestId, otherSubject.requestId, background.requestId, scheme.requestId,
      "other-next", "other-subject-next", "background-grade",
    ]);
    expect(f.failures).toEqual([]);
  } finally {
    finishRender.resolve();
    finishClose.resolve();
    await bridge.drain();
    await bridge.releaseSession(background.subjectId, background.sessionId);
    await bridge.releaseSession(other.subjectId, other.sessionId);
    await bridge.releaseSession(otherSubject.subjectId, otherSubject.sessionId);
    bridge.stop();
  }
});

it("a failed background reader release still prevents slot removal without poisoning the queue", async () => {
  const f = fakeHarness([]);
  const background = { ...REQUEST, sessionId: "6".repeat(32) };
  const scheme = { ...background, slot: "scheme" as const, pageKey: "s:01", requestId: "release-scheme" };
  const other = { ...background, sessionId: "5".repeat(32), requestId: "release-other" };
  const disposed: string[] = [];
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: async ({ sessionId, slot }) => ({
      async renderPage(_key, _number, edge) { return page(edge); },
      dispose() {
        if (sessionId === background.sessionId && slot === "question") throw new Error("reader still open");
        disposed.push(slot);
      },
    }),
  });
  bridge.start();
  try {
    f.deliver(background);
    f.deliver(scheme);
    await bridge.releaseSession(background.subjectId, background.sessionId);
    expect(disposed).toEqual(["scheme"]);
    const unlink = vi.fn(async () => undefined);
    await expect(pdfSlotReaders.withClosed(`${background.subjectId}/${background.sessionId}/question`, unlink))
      .rejects.toThrow("PDF reader did not release the slot");
    expect(unlink).not.toHaveBeenCalled();
    f.deliver(other);
    await bridge.drain();
    expect(f.payloads.map(p => p.requestId)).toEqual([background.requestId, scheme.requestId, other.requestId]);
    expect(f.failures).toEqual([]);
  } finally {
    await bridge.releaseSession(other.subjectId, other.sessionId);
    bridge.stop();
  }
});

it("departure blocks queued work and late delivered IPC, waits for an in-flight reader open, and permits a new visit", async () => {
  const f = fakeHarness([]);
  const first = { ...REQUEST, sessionId: "f".repeat(32) };
  const scheme = { ...first, slot: "scheme" as const, pageKey: "s:01", pageNumber: 1, requestId: "scheme-departure" };
  const opened = deferred<PdfPageSource>();
  const starting = deferred<void>();
  let openCount = 0;
  let disposed = 0;
  let renders = 0;
  const source: PdfPageSource = {
    async renderPage() { renders += 1; return page(1600); },
    dispose() { disposed += 1; },
  };
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: async () => {
      openCount += 1;
      if (openCount === 1) { starting.resolve(); return opened.promise; }
      return source;
    },
  });
  bridge.start();
  try {
    f.deliver(first);
    f.deliver(scheme);
    await starting.promise;
    bridge.blockSession(first.subjectId, first.sessionId);
    opened.resolve(source);
    await bridge.drain();
    const prefix = `${first.subjectId}/${first.sessionId}`;
    await pdfSlotReaders.withClosed(`${prefix}/question`, () => pdfSlotReaders.withClosed(`${prefix}/scheme`, async () => {}));
    expect(disposed).toBe(1);
    f.deliver(scheme);
    await bridge.drain();
    expect(openCount).toBe(1);
    expect(renders).toBe(0);
    expect(f.submissions).toHaveLength(0);
    bridge.allowSession(first.subjectId, first.sessionId);
    f.deliver({ ...scheme, requestId: "new-visit" });
    await bridge.drain();
    expect(openCount).toBe(2);
    expect(renders).toBe(1);
    expect(f.submissions).toHaveLength(1);
  } finally {
    bridge.stop();
  }
});

it("borrows a departed paper for capture and releases the independent reader on failure", async () => {
  const f = fakeHarness([]);
  const dispose = vi.fn();
  const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({
    renderPage: async () => page(1600), dispose,
  }) });
  bridge.start();
  const { subjectId, sessionId } = REQUEST;
  try {
    bridge.blockSession(subjectId, sessionId);
    await expect(bridge.withCapture({ subjectId, sessionId, id: "job" }, async () => {
      expect(bridge.hasCapture(subjectId, sessionId)).toBe(true);
      f.deliver({ ...REQUEST, purpose: "grading", captureId: "job" });
      await bridge.drain();
      throw Error("storage");
    })).rejects.toThrow("storage");
    await bridge.drain();
    expect(bridge.hasCapture(subjectId, sessionId)).toBe(false);
    expect(dispose).toHaveBeenCalledOnce();
    expect(f.payloads).toHaveLength(1);
  } finally { bridge.stop(); }
});
