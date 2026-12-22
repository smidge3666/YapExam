import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { AnalysisBridge } from "../analysis-bridge.js";
import { startAnki } from "./anki.js";
import { list, receipts, remove } from "../../../plugins/core/anki/library.js";
import { capture } from "../../../plugins/core/anki/capture.js";

it("stops after a failed acknowledgement and reconciles before recapturing on restart", async () => {
  const showToast = vi.fn();
  const ctx = { ui: { showToast }, onCleanup: vi.fn() } as unknown as PluginContext;
  const next = { id: "item", subjectId: "subject", sessionId: "session" };
  const consume = vi.fn(async () => ({ ok: true, value: {
    key: "key", subjectId: "subject", title: "Title", question: "Question", scheme: "", images: [], answer: "",
  } }));
  const ack = vi.fn().mockResolvedValueOnce({ ok: false, error: { message: "storage" } })
    .mockResolvedValue({ ok: true, value: { saved: 1, existing: 0, failed: 0 } });
  vi.stubGlobal("window", { harness: {
    "plugins:ankiStatus": async () => ({ ok: true, value: { pending: ack.mock.calls.length ? 0 : 1,
      failed: 0, retryable: 0, next: ack.mock.calls.length ? undefined : next } }),
    "plugins:ankiConsume": consume, "plugins:ankiAck": ack,
  } });
  const bridge = new AnalysisBridge({ harness: window.harness });
  let stop = startAnki(ctx, bridge, () => false);
  try {
    await vi.waitFor(() => expect(capture.snapshot().failed).toBe(1));
    expect(await receipts()).toEqual([{ id: "item", outcome: "saved" }]);
    expect(await list()).toHaveLength(1);
    await remove("key");
    stop();
    stop = startAnki(ctx, bridge, () => false);
    await vi.waitFor(() => expect(capture.snapshot().failed).toBe(0));
    expect(await list()).toEqual([]);
    expect(await receipts()).toEqual([]);
    expect(consume).toHaveBeenCalledOnce();
    expect(ack).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledWith("Anki · 1 saved · 0 already flagged · 0 failed", "success");
  } finally { stop(); vi.unstubAllGlobals(); }
});
