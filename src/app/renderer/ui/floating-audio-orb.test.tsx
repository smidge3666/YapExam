import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { HarnessApi } from "@shared/ipc.js";
import type { AnswerDraft, AnswerDraftSave } from "@shared/voice.js";
import { E } from "@shared/errors.js";
import { SessionVoiceController } from "../voice/session-voice.js";
import { AnswerDrafts } from "./answer-drafts.js";
import { FloatingAudioOrb, OrbGesture, OrbUndoWindow, voiceOrbTension } from "./FloatingAudioOrb.js";
import { configureOrbHaptics, orbHaptic } from "./orb-haptics.js";
import { canResetOrb, resetOrbDraft } from "./orb-reset.js";
import { HandwritingController, answerSheetFragment } from "./handwriting.js";

const run = { subjectId: "subject", sessionId: "session", runId: "run" };
const first = { ...run, unitId: "1" }, second = { ...run, unitId: "2" };
const ok = <T,>(value: T) => ({ ok: true as const, value });

function controllerFixture() {
  const api = {
    "voice:sessionOpen": vi.fn<HarnessApi["voice:sessionOpen"]>(async request => ok({ sessionVoiceId: request.sessionVoiceId!, sampleRateHz: 16000, channels: 1 })),
    "voice:holdStart": vi.fn<HarnessApi["voice:holdStart"]>(async () => ok(undefined)),
    "voice:holdChunk": vi.fn<HarnessApi["voice:holdChunk"]>(async request => ok({ ackSeq: request.seq })),
    "voice:holdCut": vi.fn<HarnessApi["voice:holdCut"]>(async request => ok({ utteranceId: request.utteranceId,
      state: request.mode === "cancel" ? "cancelled" : "committed" })),
    "voice:sessionClose": vi.fn<HarnessApi["voice:sessionClose"]>(async () => ok(undefined)),
    onVoiceSessionState: () => () => {},
    onVoiceUtteranceTranscript: () => () => {},
    onVoicePipeline: () => () => {},
  };
  const mic = vi.fn(() => ({ start: async () => true, setStreaming: vi.fn(), close: async () => {} }));
  const controller = new SessionVoiceController(run, api, {}, mic);
  controller.attach();
  return { controller, api, mic };
}

function draftFixture() {
  const handwriting = new HandwritingController();
  handwriting.setEnabled(true);
  handwriting.begin(answerSheetFragment(first.unitId), { x: .2, y: .3 })!.finish();
  const initial: AnswerDraft = { revision: 4, structureRevision: "original", text: "Spoken draft",
    voice: { draftId: "obsolete-lease" }, ink: [...handwriting.draftStrokes(first.unitId)] };
  let disk = structuredClone(initial);
  const get = vi.fn<HarnessApi["answer:draftGet"]>(async () => ok(structuredClone(disk)));
  const save = vi.fn<HarnessApi["answer:draftSave"]>(async (request: AnswerDraftSave) => {
    if (request.expectedRevision !== disk.revision || request.structureRevision !== disk.structureRevision) {
      return { ok: false, error: { code: E.ANSWER_CONFLICT, message: "Changed", detail: null, retryable: true } };
    }
    disk = { revision: disk.revision + 1, structureRevision: request.structureRevision,
      text: request.text, ink: [...request.ink], ...(request.voiceDraftId ? { voice: { draftId: request.voiceDraftId } } : {}) };
    return ok(structuredClone(disk));
  });
  const drafts = new AnswerDrafts({ "answer:draftGet": get, "answer:draftSave": save });
  return { drafts, save, initial, read: () => disk, change: (value: AnswerDraft) => { disk = value; } };
}

describe("floating audio orb", () => {
  it.each([false, true])("holds, swipes up and down, and releases without reconnecting (destination reset: %s)", async (resetDestination) => {
    const { controller, api, mic } = controllerFixture();
    const freshUnits = new Set<string>();
    if (resetDestination) {
      const fixture = draftFixture();
      const undo = await resetOrbDraft({ drafts: fixture.drafts, address: second, previousFresh: false,
        setFresh: fresh => { if (fresh) freshUnits.add(second.unitId); else freshUnits.delete(second.unitId); },
        clearEditor: () => {}, canUndo: () => true, save: fixture.save });
      expect(undo).not.toBeNull();
    }
    const feedback = vi.fn(), show = vi.fn(), track = vi.fn();
    const directions: string[] = [];
    let pending = Promise.resolve();
    const gesture = new OrbGesture({
      track,
      start: async admit => {
        if (!admit()) return false;
        pending = controller.startStreaming(first, "hold");
        return controller.isStreaming;
      },
      navigate: direction => {
        directions.push(direction);
        const target = direction === "next" && controller.getSnapshot().active?.unitId === first.unitId ? second :
          direction === "previous" && controller.getSnapshot().active?.unitId === second.unitId ? first : null;
        if (!target) return null;
        pending = controller.switchUnit(target, freshUnits.has(target.unitId));
        return target.unitId;
      },
      release: cancel => { pending = controller.stopStreaming(cancel ? "cancel" : "commit", "release"); },
      canReset: () => true, reset: async () => null, feedback, show, offerUndo: vi.fn(),
    });
    try {
      expect(gesture.down(1, 300, 200)).toBe(true);
      await pending;
      expect(api["voice:holdStart"]).toHaveBeenCalledWith(expect.objectContaining({ unitId: "1", fresh: false }));
      expect(gesture.down(2, 300, 200)).toBe(false);
      gesture.move(2, 300, 260);
      gesture.move(1, 300, 153);
      expect(api["voice:holdCut"]).not.toHaveBeenCalled();
      gesture.move(1, 300, 152);
      await pending;
      expect(api["voice:holdCut"]).toHaveBeenNthCalledWith(1, expect.objectContaining({
        reason: "switch", mode: "commit", nextUnitId: "2", nextFresh: resetDestination,
      }));
      expect(show).toHaveBeenLastCalledWith(true, false, "2");
      gesture.move(1, 300, 100);
      gesture.move(1, 300, 40);
      gesture.move(1, 300, 200);
      expect(directions).toEqual(["next"]);
      expect(api["voice:holdCut"]).toHaveBeenCalledTimes(1);
      gesture.move(1, 300, 248);
      await pending;
      expect(api["voice:holdCut"]).toHaveBeenNthCalledWith(2, expect.objectContaining({
        reason: "switch", nextUnitId: "1", nextFresh: false,
      }));
      gesture.end(1);
      await pending;
      expect(api["voice:holdCut"]).toHaveBeenNthCalledWith(3, expect.objectContaining({ reason: "release", mode: "commit" }));
      expect(controller.getSnapshot().sessionState).toBe("warm");
      expect(api["voice:sessionOpen"]).toHaveBeenCalledTimes(1);
      expect(api["voice:sessionClose"]).not.toHaveBeenCalled();
      expect(mic).toHaveBeenCalledTimes(1);
      expect(track.mock.calls).toEqual([[0, -47], [0, -48], [0, -100], [0, -160], [0, 0], [0, 48]]);
      expect(feedback.mock.calls).toEqual([["tick"], ["tick"]]);
    } finally { await controller.close(); controller.dispose(); }
  });

  it("routes orb selection through the same per-unit freshness check as other paper navigation", () => {
    // The gesture tests exercise the real voice controller but stub the paper
    // selection callback. Guard the actual SessionScreen wiring as well.
    const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/sessionVoice\.switchUnit\(\{[^}]+\},\s*freshUnits\.current\.has\(unitId\)\)/);
    expect(app).toContain("start={startOrb} navigate={navigate}");
    expect(app).not.toContain("orbNavigating");
    expect(app).not.toContain("setDeepgramConfigured(false)");
  });

  it("rejects delayed admission after release or pause, but commits already-admitted holds immediately", async () => {
    let allow!: () => boolean;
    let finish!: (value: boolean) => void;
    const release = vi.fn(), track = vi.fn(), navigate = vi.fn(() => null);
    const gesture = new OrbGesture({
      track,
      start: admit => { allow = admit; return new Promise(resolve => { finish = resolve; }); },
      navigate, release, canReset: () => true, reset: async () => null, feedback: vi.fn(), show: vi.fn(), offerUndo: vi.fn(),
    });
    gesture.down(1, 300, 200);
    gesture.move(1, 290, 260);
    expect(track).toHaveBeenCalledExactlyOnceWith(-10, 60);
    expect(navigate).not.toHaveBeenCalled();
    gesture.end(1);
    gesture.move(1, 260, 200);
    expect(track).toHaveBeenCalledTimes(1);
    expect(allow()).toBe(false);
    finish(false);
    await Promise.resolve();
    expect(release).not.toHaveBeenCalled();
    gesture.down(2, 300, 200);
    expect(allow()).toBe(true);
    // The start promise has not settled yet; pointerup must still commit.
    gesture.end(2);
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
    finish(true);
    await Promise.resolve();
    gesture.down(3, 300, 200);
    gesture.interrupt();
    expect(allow()).toBe(false);
    finish(false);
    await Promise.resolve();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("arms reset only on deliberate sideways movement, disarms on drag-back, and cancels rather than resets on pointer loss", async () => {
    const release = vi.fn(), undo = vi.fn(async () => true);
    const reset = vi.fn(async () => undo), feedback = vi.fn(), show = vi.fn(), offerUndo = vi.fn();
    const navigate = vi.fn(() => "2");
    let writable = true;
    const gesture = new OrbGesture({ track: vi.fn(), start: async admit => admit(), navigate, release,
      canReset: () => writable, reset, feedback, show, offerUndo });
    gesture.down(1, 300, 200);
    gesture.move(1, 205, 200);
    expect(feedback).not.toHaveBeenCalled();
    gesture.move(1, 204, 200);
    expect(feedback).toHaveBeenCalledExactlyOnceWith("warning");
    expect(show).toHaveBeenLastCalledWith(true, true, null);
    gesture.move(1, 250, 200);
    expect(show).toHaveBeenLastCalledWith(true, false, null);
    gesture.end(1);
    expect(release).toHaveBeenLastCalledWith(false);
    expect(reset).not.toHaveBeenCalled();
    gesture.down(2, 300, 200);
    gesture.move(2, 204, 200);
    gesture.end(2, true);
    expect(release).toHaveBeenLastCalledWith(true);
    expect(reset).not.toHaveBeenCalled();
    gesture.down(3, 300, 200);
    gesture.move(3, 204, 200);
    gesture.end(3);
    await Promise.resolve();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(offerUndo).toHaveBeenCalledExactlyOnceWith(undo);
    expect(navigate).not.toHaveBeenCalled();
    writable = false;
    gesture.down(4, 300, 200);
    gesture.move(4, 190, 200);
    gesture.end(4);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(canResetOrb(true, "handwriting", false)).toBe(false);
    expect(canResetOrb(true, undefined, false)).toBe(true);
    expect(canResetOrb(false, undefined, false)).toBe(false);
  });

  it("expires the undo after five seconds and consumes it once", async () => {
    vi.useFakeTimers();
    try {
      const changed = vi.fn(), undo = vi.fn(async () => true);
      const window = new OrbUndoWindow(changed);
      window.offer(undo);
      await vi.advanceTimersByTimeAsync(4999);
      expect(await window.restore()).toBe(true);
      expect(await window.restore()).toBe(false);
      expect(undo).toHaveBeenCalledTimes(1);
      window.offer(undo);
      await vi.advanceTimersByTimeAsync(5000);
      expect(changed).toHaveBeenLastCalledWith(false);
      expect(await window.restore()).toBe(false);
      expect(undo).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("resets draft text, preserves ink, and restores text with a new revision without reusing the speech lease", async () => {
    const fixture = draftFixture();
    const setFresh = vi.fn(), clearEditor = vi.fn();
    const undo = await resetOrbDraft({ drafts: fixture.drafts, address: first, previousFresh: false,
      setFresh, clearEditor, canUndo: () => true, save: fixture.save });
    expect(fixture.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      expectedRevision: 4, text: "", resetText: true, ink: fixture.initial.ink,
    }));
    expect(fixture.read()).toEqual({ revision: 5, structureRevision: "original", text: "", ink: fixture.initial.ink });
    expect(setFresh).toHaveBeenLastCalledWith(true);
    expect(clearEditor).toHaveBeenCalledTimes(1);
    expect(await undo?.()).toBe(true);
    expect(fixture.read()).toEqual({ revision: 6, structureRevision: "original", text: "Spoken draft", ink: fixture.initial.ink });
    expect(fixture.save.mock.lastCall?.[0].voiceDraftId).toBeUndefined();
    expect(setFresh).toHaveBeenLastCalledWith(false);
  });

  it("does not overwrite a newer durable draft, including a revision conflict during undo", async () => {
    const fixture = draftFixture();
    const setFresh = vi.fn();
    const undo = await resetOrbDraft({ drafts: fixture.drafts, address: first, previousFresh: false,
      setFresh, clearEditor: vi.fn(), canUndo: () => true, save: fixture.save });
    fixture.change({ ...fixture.read(), revision: 6, text: "New wording" });
    expect(await undo?.()).toBe(false);
    expect(fixture.save).toHaveBeenCalledTimes(1);
    expect(fixture.read().text).toBe("New wording");
    const raced = draftFixture();
    const restore = await resetOrbDraft({ drafts: raced.drafts, address: first, previousFresh: false,
      setFresh, clearEditor: vi.fn(), canUndo: () => true, save: request => {
        raced.change({ ...raced.read(), revision: 6, text: "Concurrent wording" });
        return raced.save(request);
      } });
    expect(await restore?.()).toBe(false);
    expect(raced.save).toHaveBeenCalledTimes(2);
    expect(raced.read().text).toBe("Concurrent wording");
  });

  it("dispatches native haptic actions without requiring a native runtime in renderer tests", () => {
    const tick = vi.fn(async () => {}), warning = vi.fn(async () => { throw new Error("unavailable"); });
    configureOrbHaptics({ tick, warning });
    orbHaptic("tick");
    orbHaptic("warning");
    expect(tick).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it("renders one labelled hold button", async () => {
    const { controller } = controllerFixture();
    try {
      const html = renderToStaticMarkup(<FloatingAudioOrb controller={controller} disabled={false}
        start={async () => false} navigate={() => null} canReset={() => false} reset={async () => null} />);
      expect(html).toContain('class="audio-orb-button"');
      expect(html).toContain('aria-label="Hold to talk"');
      expect(html).toContain('aria-pressed="false"');
    } finally { await controller.close(); controller.dispose(); }
  });
});

it("clamps voice previews and gives an available sideways reset priority", () => {
  expect(voiceOrbTension(-12, 12, true)).toEqual({ up: 0, down: 0, reset: 0 });
  expect(voiceOrbTension(0, -30, true).up).toBe(.5);
  expect(voiceOrbTension(0, 30, true).down).toBe(.5);
  expect(voiceOrbTension(47, -60, false).up).toBe(1);
  expect(voiceOrbTension(48, 60, false).down).toBe(0);
  expect(voiceOrbTension(-54, 32, true).reset).toBe(.5);
  expect(voiceOrbTension(-120, 0, true).reset).toBe(1);
  expect(voiceOrbTension(-54, -33, true).reset).toBe(0);
  expect(voiceOrbTension(-30, 30, true).down).toBe(0);
  expect(voiceOrbTension(-30, 30, false)).toEqual({ up: 0, down: .5, reset: 0 });
});
