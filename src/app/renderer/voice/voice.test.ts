import { afterEach, describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import type { HarnessApi } from "@shared/ipc.js";
import type { AppNotification } from "@shared/types.js";
import type { Assessment, VoiceState, VoiceTranscript } from "@shared/voice.js";
import { VOICE_STRINGS } from "../i18n.js";
import { boxesByPage } from "../pdf/overlay-evidence.js";
import { canSendDraft, currentToastAction, resetDraftOverride, warningTone } from "../ui/AnswerPanel.js";
import { addNotification } from "../ui/hooks.js";
import { appendWaveform, WAVEFORM_BARS, openMicrophone, openWarmMicrophone, sameAnswer, stopSessionCapture, VoiceCapture } from "./capture.js";
import { PcmResampler } from "./pcm-worklet.js";
import { DEFAULT_HOLD_SHORTCUT, matchesHoldShortcut, physicalHoldKey, releasesHold, shortcutFromKey, consumeHoldKeyDown, consumeHoldKeyUp, wasHoldKeyConsumed, forgetConsumedHoldKey, prepareHeldUnit } from "./shortcut.js";

const address = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "current", unitId: "1(a)" };
const draftAddress = { ...address, draftId: "draft" };
afterEach(() => { vi.useRealTimers(); });

it.each([44_100, 48_000])("resamples %i Hz mono LE without quantum drift and flushes the partial frame", rate => {
  const frames: ArrayBuffer[] = [];
  const p = new PcmResampler(rate, frame => frames.push(frame));
  const count = rate / 4; // 250 ms: two 100 ms frames and a 50 ms tail.
  for (let i = 0; i < count; i += 128) {
    const samples = Math.min(128, count - i);
    p.push([new Float32Array(samples).fill(-1), new Float32Array(samples).fill(0)]);
  }
  expect(frames.map(f => f.byteLength)).toEqual([3200, 3200]);
  p.flush(); p.flush();
  expect(frames.map(f => f.byteLength)).toEqual([3200, 3200, 1600]);
  expect([...new Uint8Array(frames[2]!).slice(0, 6)]).toEqual([0, 192, 0, 192, 0, 192]); // −16384, LE.
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const track = () => Object.assign(new EventTarget(), { stop: vi.fn(), kind: "audio", readyState: "live" });

it("keeps the warm graph idle without forwarding PCM, resumes the same graph, and stops tracks on device loss", async () => {
  const stub = track(), pcm = vi.fn(), fault = vi.fn(), close = vi.fn(async () => {});
  const port = { onmessage: null as ((event: { data: ArrayBuffer }) => void) | null, close: vi.fn() };
  const node = { port, onprocessorerror: null, disconnect: vi.fn(), connect: vi.fn() };
  const source = { disconnect: vi.fn(), connect: vi.fn(() => node) };
  const media = vi.fn(async () => ({ getTracks: () => [stub] } as unknown as MediaStream));
  const mic = openWarmMicrophone(pcm, fault, { media,
    context: () => ({ state: "running", audioWorklet: { addModule: async () => {} }, close,
      resume: async () => {}, createMediaStreamSource: () => source } as unknown as AudioContext),
    node: () => node as unknown as AudioWorkletNode,
  });
  expect(await mic.start()).toBe(true);
  const frame = new ArrayBuffer(3200);
  port.onmessage!({ data: frame });
  expect(pcm).not.toHaveBeenCalled();
  mic.setStreaming(true);
  port.onmessage!({ data: frame });
  expect(pcm).toHaveBeenCalledExactlyOnceWith(frame);
  mic.setStreaming(false);
  port.onmessage!({ data: frame });
  expect(pcm).toHaveBeenCalledTimes(1);
  mic.setStreaming(true);
  port.onmessage!({ data: frame });
  expect(pcm).toHaveBeenCalledTimes(2);
  expect(media).toHaveBeenCalledTimes(1);
  stub.dispatchEvent(new Event("ended"));
  expect(stub.stop).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(fault).toHaveBeenCalledExactlyOnceWith("device_lost");
  expect(port.onmessage).toBeNull();
  await mic.close();
  expect(stub.stop).toHaveBeenCalledTimes(1);
});

it("stops a permission result that resolves after release without constructing an audio graph", async () => {
  const delayed = deferred<MediaStream>();
  const stub = track();
  const fault = vi.fn();
  const context = vi.fn();
  const mic = openMicrophone(vi.fn(), fault, { media: () => delayed.promise, context, node: vi.fn() });
  const start = mic.start();
  await mic.stop(false);
  delayed.resolve({ getTracks: () => [stub] } as unknown as MediaStream);
  expect(await start).toBe(false);
  expect(stub.stop).toHaveBeenCalledTimes(1);
  expect(context).not.toHaveBeenCalled();
  expect(fault).not.toHaveBeenCalled();
});

it("reports denial safely and handles device loss by dropping local resources", async () => {
  const fault = vi.fn();
  const context = vi.fn();
  const denied = openMicrophone(vi.fn(), fault, { media: async () => { throw new DOMException("sensitive details", "NotAllowedError"); }, context, node: vi.fn() });
  expect(await denied.start()).toBe(false);
  expect(fault).toHaveBeenCalledExactlyOnceWith("mic_denied");
  expect(context).not.toHaveBeenCalled();

  const stub = track();
  const loading = deferred<void>();
  const close = vi.fn(async () => {});
  const mic = openMicrophone(vi.fn(), reason => { fault(reason); void mic.stop(false); }, {
    media: async () => ({ getTracks: () => [stub] } as unknown as MediaStream),
    context: () => ({ state: "running", audioWorklet: { addModule: () => loading.promise }, close } as unknown as AudioContext),
    node: vi.fn(),
  });
  const start = mic.start();
  await Promise.resolve();
  stub.dispatchEvent(new Event("ended"));
  expect(stub.stop).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(fault).toHaveBeenLastCalledWith("device_lost");
  loading.resolve();
  expect(await start).toBe(false);
});

function harness() {
  let text!: (event: VoiceTranscript) => void, state!: (event: VoiceState) => void;
  const api = {
    "voice:start": vi.fn<HarnessApi["voice:start"]>(async input => ({ ok: true, value: { captureId: input.captureId!, draftId: "draft", sampleRateHz: 16000, channels: 1 } })),
    "voice:chunk": vi.fn<HarnessApi["voice:chunk"]>(async input => ({ ok: true, value: { ackSeq: input.seq } })),
    "voice:stop": vi.fn<HarnessApi["voice:stop"]>(async input => ({ ok: true, value: { state: input.mode === "cancel" ? "cancelled" : "finished", draftId: "draft" } })),
    onVoiceTranscript: (fn: typeof text) => { text = fn; return () => {}; },
    onVoiceState: (fn: typeof state) => { state = fn; return () => {}; },
  };
  return { api, text: (event: VoiceTranscript) => text(event), state: (event: VoiceState) => state(event) };
}

describe("hold and departure", () => {
  it("derives bounded waveform levels from PCM, not an invented animation", () => {
    const frame = new ArrayBuffer(3200);
    const data = new DataView(frame);
    for (let i = 320; i < 640; i++) data.setInt16(i * 2, -8192, true);
    const levels = appendWaveform(Array<number>(WAVEFORM_BARS).fill(0), frame);
    expect(levels).toHaveLength(WAVEFORM_BARS);
    expect(levels.slice(-5)).toEqual([0, .75, 0, 0, 0]);
    expect(appendWaveform(levels, new ArrayBuffer(3200)).slice(-5)).toEqual([0, 0, 0, 0, 0]);
  });

  it("publishes real amplitude only during live capture and clears it on cancellation", async () => {
    const h = harness(), view = vi.fn();
    let push!: (frame: ArrayBuffer) => void;
    const capture = new VoiceCapture(address, h.api, view, vi.fn(), pcm => {
      push = pcm;
      return { start: async () => true, stop: async () => {} };
    });
    try {
      capture.start();
      await vi.waitFor(() => expect(view.mock.lastCall?.[0].phase).toBe("recording"));
      const frame = new ArrayBuffer(640);
      const data = new DataView(frame);
      for (let i = 0; i < 320; i++) data.setInt16(i * 2, 16384, true);
      push(frame);
      expect(view.mock.lastCall?.[0].waveform.at(-1)).toBe(1);
      await vi.waitFor(() => expect(h.api["voice:chunk"]).toHaveBeenCalledTimes(1));
      await capture.cancel();
      expect(view.mock.lastCall?.[0]).toMatchObject({ phase: "idle" });
      expect(view.mock.lastCall?.[0].waveform).toBeUndefined();
      const count = view.mock.calls.length;
      push(frame);
      expect(view).toHaveBeenCalledTimes(count);
    } finally { capture.dispose(); }
  });

  it("cancels during startup, never acquiring the mic if start ACK arrives after release", async () => {
    const h = harness();
    const pending = deferred<Awaited<ReturnType<HarnessApi["voice:start"]>>>();
    h.api["voice:start"].mockReturnValue(pending.promise);
    const mic = vi.fn();
    const capture = new VoiceCapture(address, h.api, vi.fn(), vi.fn(), mic);
    try {
      expect(capture.start()).toBe(true);
      const id = h.api["voice:start"].mock.calls[0]![0].captureId!;
      const settled = capture.whenSettled();
      await capture.release();
      expect(await settled).toBe("cancelled");
      expect(await capture.whenSettled()).toBe("idle");
      expect(h.api["voice:stop"]).toHaveBeenCalledWith({ ...address, captureId: id, mode: "cancel", reason: "release", lastSeq: null });
      pending.resolve({ ok: true, value: { captureId: id, draftId: "draft", sampleRateHz: 16000, channels: 1 } });
      await Promise.resolve();
      expect(mic).not.toHaveBeenCalled();
    } finally { capture.dispose(); }
  });

  it("settles a microphone returning false without a fault callback", async () => {
    const h = harness(), view = vi.fn(), stop = vi.fn(async () => {});
    const capture = new VoiceCapture(address, h.api, view, vi.fn(), () => ({ start: async () => false, stop }));
    try {
      expect(capture.start()).toBe(true);
      expect(await capture.whenSettled()).toBe("failed");
      expect(view.mock.lastCall?.[0].phase).toBe("idle");
      expect(h.api["voice:stop"]).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: "cancel", reason: "error" }));
      expect(stop).toHaveBeenCalledWith(false);
      expect(capture.start()).toBe(true);
      expect(await capture.whenSettled()).toBe("failed");
    } finally { capture.dispose(); }
  });

  it.each(["Close", "Switch", "Delete"])("stops all tracks before %s proceeds and ignores late events", async () => {
    const h = harness();
    const ready = vi.fn(async () => true);
    const stop = vi.fn(async () => {});
    const take = vi.fn();
    const capture = new VoiceCapture(address, h.api, vi.fn(), take, () => ({ start: ready, stop }));
    try {
      capture.start();
      await vi.waitFor(() => expect(ready).toHaveBeenCalled());
      const completion = stopSessionCapture(address);
      expect(stop).toHaveBeenCalledWith(false);
      expect(h.api["voice:stop"]).toHaveBeenCalledWith(expect.objectContaining({ reason: "leave", mode: "cancel" }));
      await completion;
      const captureId = h.api["voice:start"].mock.calls[0]![0].captureId!;
      h.state({ ...draftAddress, captureId, eventSeq: 1, state: "finished", code: null });
      expect(take).not.toHaveBeenCalled();
    } finally { capture.dispose(); }
  });

  it("flushes before stop and keeps editable text isolated from late or unrelated pushes", async () => {
    const h = harness();
    const view = vi.fn();
    let edited = "";
    const take = vi.fn((_draft, text: string) => { edited = text; });
    const capture = new VoiceCapture(address, h.api, view, take, pcm => ({
      start: async () => true,
      stop: async (flush) => { if (flush) pcm(new ArrayBuffer(4)); },
    }));
    try {
      capture.start();
      await vi.waitFor(() => expect(view.mock.lastCall?.[0].phase).toBe("recording"));
      const captureId = h.api["voice:start"].mock.calls[0]![0].captureId!;
      const transcript = { ...draftAddress, captureId, eventSeq: 1, segmentId: "0", text: "tentative", isFinal: false, language: null, languages: [], words: [] };
      h.text(transcript);
      h.text({ ...transcript, eventSeq: 2, text: "replacement" });
      expect(view.mock.lastCall?.[0]).toMatchObject({ interim: "replacement", final: "" });
      h.text({ ...transcript, eventSeq: 3, text: "foreign", unitId: "2(a)" });
      h.text({ ...transcript, eventSeq: 3, text: "foreign", sessionId: "other" });
      h.text({ ...transcript, eventSeq: 3, text: "foreign", captureId: "old" });
      expect(view.mock.lastCall?.[0].interim).toBe("replacement");
      h.text({ ...transcript, eventSeq: 3, isFinal: true, text: "settled" });
      expect(view.mock.lastCall?.[0]).toMatchObject({ interim: "", final: "settled" });
      const settlement = capture.whenSettled();
      const settled = vi.fn();
      void settlement.then(settled);
      await capture.release();
      expect(h.api["voice:chunk"]).toHaveBeenCalledWith(expect.objectContaining({ seq: 0, pcm: new ArrayBuffer(4) }));
      expect(h.api["voice:stop"]).toHaveBeenCalledWith(expect.objectContaining({ lastSeq: 0, mode: "finish" }));
      expect(take).not.toHaveBeenCalled(); // Wait for final pushed evidence as well as the stop ACK.
      expect(settled).not.toHaveBeenCalled();
      h.state({ ...draftAddress, captureId, eventSeq: 4, state: "finished", code: null });
      expect(take).toHaveBeenCalledExactlyOnceWith(draftAddress, "settled");
      expect(await settlement).toBe("delivered");
      expect(await capture.whenSettled()).toBe("idle");
      edited = "manual edit";
      h.text({ ...transcript, eventSeq: 5, text: "late" });
      expect(edited).toBe("manual edit");
    } finally { capture.dispose(); }
  });

  it("settles only after both terminal evidence and finish ACK, regardless of order", async () => {
    const h = harness(), view = vi.fn(), take = vi.fn();
    const capture = new VoiceCapture(address, h.api, view, take, () => ({ start: async () => true, stop: async () => {} }));
    const ack = deferred<Awaited<ReturnType<HarnessApi["voice:stop"]>>>();
    h.api["voice:stop"].mockReturnValueOnce(ack.promise);
    try {
      capture.start();
      await vi.waitFor(() => expect(view.mock.lastCall?.[0].phase).toBe("recording"));
      const captureId = h.api["voice:start"].mock.calls[0]![0].captureId!;
      const settled = capture.whenSettled();
      const finishing = capture.release();
      h.text({ ...draftAddress, captureId, eventSeq: 1, segmentId: "0", text: "final", isFinal: true, language: null, languages: [], words: [] });
      h.state({ ...draftAddress, captureId, eventSeq: 2, state: "finished", code: null });
      expect(take).not.toHaveBeenCalled();
      ack.resolve({ ok: true, value: { state: "finished", draftId: "draft" } });
      await finishing;
      expect(await settled).toBe("delivered");
      expect(take).toHaveBeenCalledExactlyOnceWith(draftAddress, "final");
    } finally { capture.dispose(); }
  });

  it("distinguishes failed finalization from an intentional cancellation", async () => {
    const h = harness(), view = vi.fn(), take = vi.fn();
    const capture = new VoiceCapture(address, h.api, view, take, () => ({ start: async () => true, stop: async () => {} }));
    try {
      capture.start();
      await vi.waitFor(() => expect(view.mock.lastCall?.[0].phase).toBe("recording"));
      const failed = capture.whenSettled();
      const captureId = h.api["voice:start"].mock.calls[0]![0].captureId!;
      h.state({ ...draftAddress, captureId, eventSeq: 1, state: "failed", code: null });
      expect(await failed).toBe("failed");
      expect(take).not.toHaveBeenCalled();
      expect(capture.start()).toBe(true);
      const cancelled = capture.whenSettled();
      await capture.cancel();
      expect(await cancelled).toBe("cancelled");
      expect(take).not.toHaveBeenCalled();
    } finally { capture.dispose(); }
  });
});

it("keeps one answer address for duplicate continuation boxes and excludes scheme or stale fragments", () => {
  const unit = { runId: address.runId, unitId: address.unitId, questionMarks: null, sectionTag: "example", driftFlags: [],
    fragments: ["q:01", "q:02", "s:01"].map(pageKey => ({ pageKey, box: [0, 0, 0.4, 0.4] })) } as unknown as Parameters<typeof boxesByPage>[0][number];
  const boxes = boxesByPage([unit], { hidden: null, runId: address.runId });
  expect([...boxes.keys()]).toEqual([1, 2]);
  expect(sameAnswer({ ...address, unitId: boxes.get(1)![0]!.unitId }, { ...address, unitId: boxes.get(2)![0]!.unitId })).toBe(true);
  expect(boxesByPage([unit], { hidden: "stale", runId: address.runId }).size).toBe(0);
  expect(boxesByPage([unit], { hidden: null, runId: "superseded" }).size).toBe(0);
});

it("supports Alt alone or in a combo and ignores composition and AltGraph", () => {
  const key = (name: string, code: string, extra: Partial<KeyboardEvent> = {}) => ({
    key: name, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
    getModifierState: () => false, ...extra,
  }) as KeyboardEvent;
  const alt = key("Alt", "AltLeft", { altKey: true });
  const altSpace = key(" ", "Space", { altKey: true });
  const alone = { key: "Alt", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
  const combo = { ...alone, key: " ", altKey: true };
  expect(shortcutFromKey(alt)).toEqual(alone);
  expect(shortcutFromKey(altSpace)).toEqual(combo);
  expect(matchesHoldShortcut(alt, combo)).toBe(false);
  expect(matchesHoldShortcut(alt, alone)).toBe(true);
  expect(matchesHoldShortcut(altSpace, combo)).toBe(true);
  expect(releasesHold(key("Alt", "AltLeft"), { code: "Space", shortcut: combo })).toBe(true);
  expect(physicalHoldKey(altSpace)).toBe(physicalHoldKey(key(" ", "Space")));
  expect(physicalHoldKey(alt)).not.toBe(physicalHoldKey(altSpace));
  expect(shortcutFromKey(key(" ", "Space", { isComposing: true }))).toBe("unsupported");
  expect(shortcutFromKey(key(" ", "Space", { getModifierState: name => name === "AltGraph" }))).toBe("unsupported");
});

it("does not activate default or custom hold-to-talk bindings on Android", () => {
  const event = (key: string) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
    getModifierState: () => false }) as unknown as KeyboardEvent;
  const custom = { ...DEFAULT_HOLD_SHORTCUT, key: "F2" };
  expect(matchesHoldShortcut(event(" "), DEFAULT_HOLD_SHORTCUT)).toBe(true);
  expect(matchesHoldShortcut(event("F2"), custom)).toBe(true);
  vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
  try {
    expect(matchesHoldShortcut(event(" "), DEFAULT_HOLD_SHORTCUT)).toBe(false);
    expect(matchesHoldShortcut(event("F2"), custom)).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it("gives printable mic bindings precedence over activation controls, but not editable fields or selects", () => {
  class Target {
    constructor(readonly tag: string, readonly isContentEditable = false) {}
    closest(selector: string) { return selector.split(", ").includes(this.tag) ? this : null; }
  }
  vi.stubGlobal("Element", Target);
  vi.stubGlobal("HTMLElement", Target);
  try {
    const key = (value: string, target: Target, extra: Partial<KeyboardEvent> = {}) => ({
      key: value, target, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
      getModifierState: () => false, ...extra,
    }) as unknown as KeyboardEvent;
    for (const target of ["button", "summary", "[role=button]"]) {
      expect(matchesHoldShortcut(key(" ", new Target(target)), DEFAULT_HOLD_SHORTCUT)).toBe(true);
      expect(matchesHoldShortcut(key("v", new Target(target)), { ...DEFAULT_HOLD_SHORTCUT, key: "v" })).toBe(true);
    }
    for (const target of [new Target("input"), new Target("textarea"), new Target("select"),
      new Target("[role=textbox]"), new Target("div", true)]) {
      expect(matchesHoldShortcut(key(" ", target), DEFAULT_HOLD_SHORTCUT)).toBe(false);
      expect(matchesHoldShortcut(key("v", target), { ...DEFAULT_HOLD_SHORTCUT, key: "v" })).toBe(false);
      expect(matchesHoldShortcut(key("F2", target), { ...DEFAULT_HOLD_SHORTCUT, key: "F2" })).toBe(true);
      expect(matchesHoldShortcut(key(" ", target, { ctrlKey: true }), { ...DEFAULT_HOLD_SHORTCUT, ctrlKey: true })).toBe(true);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses spoken-only warning states and a scoped override which resets on edit, retake or policy change", () => {
  const assessment = (status: Assessment["status"]) => ({ status, language: "ms", policyDigest: "v1", basis: "spoken_final", totalWords: 5,
    taggedWords: 5, foreignWords: 4, proceeded: false } as const);
  const draft = (status: Assessment["status"]) => ({ address: draftAddress, text: "manual review", formatId: null, proceeded: false, policyChanged: false,
    review: { text: "manual review", value: { draftId: draftAddress.draftId, assessment: assessment(status), policyDigest: "v1", formatId: null, reviewId: "review" } } });
  expect(["match", "minor_mix", "wrong", "unassessed"].map(value => warningTone(value as Assessment["status"])))
    .toEqual([null, "orange", "red", "neutral"]);
  expect(canSendDraft(draft("minor_mix"))).toBe(true);
  expect(canSendDraft(draft("unassessed"))).toBe(true);
  expect(canSendDraft(draft("wrong"))).toBe(false);
  const override = { ...draft("wrong"), proceeded: true };
  expect(canSendDraft(override)).toBe(true);
  for (const reset of [{ text: "edited" }, { address: { ...draftAddress, draftId: "new" } }, { policyChanged: true }]) {
    expect(canSendDraft(resetDraftOverride(override, reset))).toBe(false);
  }
  for (const t of Object.values(VOICE_STRINGS)) {
    expect(Object.keys(t)).toEqual(Object.keys(VOICE_STRINGS.en));
    expect(t.normalizeNeedsSchema).toBeTruthy();
    expect(t).not.toHaveProperty("length");
    for (const code of Object.values(E).filter(code => /^E_(VOICE|ANSWER)_/.test(code))) expect(t.faults).toHaveProperty(code);
  }
  expect(VOICE_STRINGS.ms.hold).not.toBe(VOICE_STRINGS.en.hold);
});

it("deduplicates the same fault at 4,999 ms, not at 5,000, and prevents stale actions", () => {
  vi.useFakeTimers();
  const toast: AppNotification = { id: "one", severity: "warning", title: "Voice", message: "offline", createdAt: "", count: 1,
    action: { kind: "retry" }, context: { ...draftAddress, operation: "answer:send", submissionId: "submission-current" }, code: E.ANSWER_WRITE, faultKey: "write/address" };
  const first = addNotification([], toast, performance.now());
  vi.advanceTimersByTime(4999);
  const merged = addNotification(first, { ...toast, id: "two" }, performance.now());
  expect(merged.map(e => [e.toast.id, e.toast.count])).toEqual([["one", 2]]);
  expect(addNotification(merged, { ...toast, faultKey: "write/other" }, performance.now())).toHaveLength(2);
  const dismissed = merged.map(entry => ({ ...entry, visible: false }));
  expect(addNotification(dismissed, toast, performance.now())[0]?.visible).toBe(false);
  vi.advanceTimersByTime(1);
  expect(addNotification(merged, { ...toast, id: "three" }, performance.now()).map(e => [e.toast.id, e.toast.count])).toEqual([["three", 1], ["one", 2]]);
  const binding = { address, draftId: draftAddress.draftId, busy: false, retry: { operation: "answer:send" as const, id: "submission-current" }, invoke: vi.fn() };
  expect(currentToastAction(toast, binding)).toBe(true);
  expect(currentToastAction(toast, { ...binding, draftId: "replacement" })).toBe(false);
  expect(currentToastAction(toast, { ...binding, retry: undefined })).toBe(false);
  expect(currentToastAction(toast, { ...binding, retry: { ...binding.retry, id: "later-submission" } })).toBe(false);
  expect(currentToastAction(toast, null)).toBe(false);
});

it.each(["button", "summary", "role-button"])("consumes a physical Space press and its release on focused %s even without a started take", controlKind => {
  class FakeElement {
    constructor(readonly kind: string, readonly parent?: FakeElement) {}
    isContentEditable = false;
    closest(selector: string): FakeElement | null {
      if (selector.includes("[inert]") && ["inert", "dialog", "aria-modal"].includes(this.kind)) return this;
      if (selector.includes("textarea") && this.kind === "textarea") return this;
      return this.parent?.closest(selector) ?? null;
    }
  }
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  try {
    const control = new FakeElement(controlKind), child = new FakeElement("child", control);
    const key = (target: FakeElement, repeat = false) => ({
      key: " ", code: "Space", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
      getModifierState: () => false, target, repeat, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    }) as unknown as KeyboardEvent;
    const down = key(child);
    expect(matchesHoldShortcut(down, DEFAULT_HOLD_SHORTCUT)).toBe(true);
    for (const kind of ["inert", "dialog", "aria-modal", "textarea"]) {
      const blocked = key(new FakeElement("child", new FakeElement(kind, control)));
      expect(matchesHoldShortcut(blocked, DEFAULT_HOLD_SHORTCUT)).toBe(false);
    }
    const consumed = new Set<string>();
    // A blocked/toggle-mode start still consumes keydown; release must not click.
    consumeHoldKeyDown(down, consumed);
    expect(down.preventDefault).toHaveBeenCalledOnce();
    expect(wasHoldKeyConsumed(key(child, true), consumed)).toBe(true);
    const up = key(new FakeElement("button"));
    expect(consumeHoldKeyUp(up, consumed)).toBe(true);
    expect(up.preventDefault).toHaveBeenCalledOnce();
    expect(up.stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(consumeHoldKeyUp(up, consumed)).toBe(false);
    consumeHoldKeyDown(down, consumed);
    forgetConsumedHoldKey(key(child), consumed);
    expect(wasHoldKeyConsumed(down, consumed)).toBe(false);
  } finally { vi.unstubAllGlobals(); }
});

it("prepares the latest selected unit if W/S changes selection during pending draft hydration", async () => {
  const q1 = { ...address }, q2 = { ...address, unitId: "2(a)" }, q3 = { ...address, unitId: "3(a)" };
  let current: typeof q1 | null = q1;
  const first = deferred<boolean>(), second = deferred<boolean>(), start = vi.fn();
  const prepare = vi.fn(async (unit: typeof q1) => unit === q1 ? first.promise : unit === q2 ? second.promise : true);
  const work = prepareHeldUnit(() => current, prepare, start);
  current = q2; first.resolve(true);
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith(q2));
  current = q3; second.resolve(true);
  await work;
  expect(start).toHaveBeenCalledExactlyOnceWith(q3);
  // Releasing Space during the same asynchronous preparation must not start.
  const gate = deferred<boolean>();
  current = q1; start.mockClear();
  const cancelled = prepareHeldUnit(() => current, () => gate.promise, start);
  current = null; gate.resolve(true);
  await cancelled;
  expect(start).not.toHaveBeenCalled();
});
