import { describe, expect, it, vi } from "vitest";
import type { CoverInk, CoverInkSave } from "@shared/cover-preview.js";
import { CoverInkController, COVER_UNIT_ID, coverFragment } from "./cover-ink.js";
import { HandwritingController } from "./handwriting.js";
import { DEFAULT_PEN_PREFERENCES } from "./pen-preferences.js";
import { bindPaperHandwriting } from "./paper-handwriting.js";
import { TestDomEventTarget } from "./test-dom-event-target.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";

const address = { subjectId: "subject", sessionId: "paper", sha256: "hash" };
const page = { pageNumber: 1, width: 600, height: 800, rotation: 0 };
const ok = <T>(value: T) => ({ ok: true as const, value });
const fail = { ok: false as const, error: { code: "E_IO", message: "failed", detail: null, retryable: true } };

function fixture() {
  let disk: CoverInk | null = null;
  const save = vi.fn(async (request: CoverInkSave) => {
    if (request.expectedRevision !== (disk?.revision ?? 0)) return fail;
    disk = { version: 1, sha256: request.sha256, revision: request.expectedRevision + 1,
      pageWidth: request.pageWidth, pageHeight: request.pageHeight, rotation: request.rotation, strokes: [...request.strokes] };
    return ok(disk);
  });
  const api = { "session:getCoverPreview": async () => ok({ ink: disk, thumb: null }), "session:saveCoverInk": save };
  return { save, open: () => new CoverInkController(address, api) };
}

describe("cover ink", () => {
  it.each([false, true])("admits Page 1 background pointers and gives question boxes priority (mobile=%s)", async mobile => {
    const { open } = fixture();
    const cover = open(), answers = new HandwritingController();
    cover.drawing.setEnabled(true); answers.setEnabled(true);
    const box: OverlayBox = { id: "box", unitId: "1a", box: [.1, .2, .3, .4], questionMarks: null, schemeMaxMarks: null, sectionTag: "", mark: null, drift: [] };
    let selectedUnitId: string | null = null;
    const boxes = new Map<number, readonly OverlayBox[]>();
    let accept = true;
    const select = vi.fn((unit: string) => { if (!accept) return false; selectedUnitId = unit; return true; });
    const onTarget = vi.fn();
    // Exercise the actual native listener with a minimal page/box DOM stand-in.
    // No painted page is returned by querySelector: this test covers admission,
    // not the independent SVG rendering implementation.
    class HitElement {
      dataset: Record<string, string> = {};
      constructor(readonly matches: string[], readonly parent?: HitElement) {}
      closest(selector: string): HitElement | null {
        return selector.split(", ").some(s => this.matches.includes(s)) ? this : this.parent?.closest(selector) ?? null;
      }
      getBoundingClientRect() { return { left: 0, top: 0, width: page.width, height: page.height }; }
      setPointerCapture() {}
      hasPointerCapture() { return true; }
      releasePointerCapture() {}
    }
    const first = new HitElement([".pdf-page"]), second = new HitElement([".pdf-page"]);
    first.dataset.page = "1"; second.dataset.page = "2";
    const background = new HitElement([".pdf-page-inner"], first);
    const otherPage = new HitElement([".pdf-page-inner"], second);
    const question = new HitElement([".pdf-overlay-box"], first); question.dataset.boxId = box.id;
    const listeners = new Map<string, (event: PointerEvent) => void>();
    const host = {
      querySelector: () => null,
      addEventListener: (type: string, listener: (event: PointerEvent) => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as HTMLElement;
    const win = new TestDomEventTarget();
    const pointer = (type: string, target: HitElement, x: number, y: number, pointerType = "mouse", pointerId = 1) => {
      const event = Object.assign(new Event(type), { pointerId, pointerType, isPrimary: pointerId === 1, button: 0, buttons: 1, clientX: x * page.width, clientY: y * page.height, hit: target, stopPropagation: vi.fn(), preventDefault: vi.fn() });
      win.dispatchEvent(event);
      listeners.get(type)!({ ...event, type, target } as unknown as PointerEvent);
    };
    const hit = (target: HitElement, x: number, y: number, pointerType = "mouse") => {
      pointer("pointerdown", target, x, y, pointerType);
      pointer("pointerup", target, x, y, pointerType);
    };
    vi.stubGlobal("Element", HitElement);
    vi.stubGlobal("HTMLElement", HitElement);
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { activeElement: null, documentElement: { dataset: { mobile: String(mobile) } } });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const binding = bindPaperHandwriting(host, [page, { ...page, pageNumber: 2 }], answers, () => ({ selectedUnitId, boxes }), select, false, cover, onTarget);
    try {
      hit(background, .2, .3); // Hydration has not completed.
      expect(cover.drawing.hasAnyInk()).toBe(false);
      await cover.load();
      hit(otherPage, .2, .3);
      expect(cover.drawing.hasAnyInk()).toBe(false);
      hit(background, .2, .3, mobile ? "pen" : "mouse"); // Pen does not require Finger draw.
      expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(1);
      expect(answers.hasAnyInk()).toBe(false);
      boxes.set(1, [box]); binding.refresh();
      hit(background, .2, .3); // A region without an interactive hit still blocks cover ink.
      expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(1);
      accept = false; hit(question, .2, .3); // Rejected selection must not fall back to cover.
      expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(1);
      expect(answers.hasAnyInk()).toBe(false);
      accept = true; hit(question, .2, .3);
      expect(answers.draftStrokes(box.unitId)).toHaveLength(1);
      expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(1);
      hit(background, .7, .8); // Page 1 is still drawable outside the question.
      expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(2);
      expect(onTarget.mock.calls.map(([target]) => target)).toEqual(["cover", "question", "cover"]);
      if (mobile) {
        hit(background, .7, .8, "touch");
        expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(2);
        cover.drawing.setPenPreferences({ ...DEFAULT_PEN_PREFERENCES, fingerDraw: true });
        answers.setPenPreferences({ ...DEFAULT_PEN_PREFERENCES, fingerDraw: true });
        hit(background, .7, .8, "touch");
        hit(otherPage, .7, .8, "touch");
        selectedUnitId = null;
        hit(question, .2, .3, "touch");
        expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(3);
        expect(answers.draftStrokes(box.unitId)).toHaveLength(1);
        selectedUnitId = box.unitId;
        hit(question, .2, .3, "touch");
        expect(answers.draftStrokes(box.unitId)).toHaveLength(2);

        binding.dispose();
        const coverOnly = bindPaperHandwriting(host, [page], undefined, () => ({ selectedUnitId: null, boxes: new Map() }), select, false, cover);
        try {
          hit(background, .9, .9, "touch");
          expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(4);
          pointer("pointerdown", background, .8, .1, "touch");
          pointer("pointermove", background, .85, .15, "touch");
          pointer("pointerdown", background, .9, .2, "touch", 2);
          pointer("pointerup", background, .8, .1, "touch");
          pointer("pointerup", background, .9, .2, "touch", 2);
          expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(4);
          pointer("pointerdown", background, .8, .1, "touch");
          cover.drawing.setPenPreferences({ ...DEFAULT_PEN_PREFERENCES, fingerDraw: false });
          pointer("pointerup", background, .8, .1, "touch");
          expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(4);
          cover.drawing.setPenPreferences({ ...DEFAULT_PEN_PREFERENCES, fingerDraw: true });
          cover.drawing.setTool("eraser");
          hit(background, .9, .9, "touch");
          expect(cover.drawing.draftStrokes(COVER_UNIT_ID)).toHaveLength(3);
        } finally { coverOnly.dispose(); }
      }
    } finally {
      binding.dispose(); cover.dispose(); vi.unstubAllGlobals();
    }
  });

  it("keeps session-level ink separate and restores it before allowing new gestures", async () => {
    const { open, save } = fixture();
    const cover = open(), answers = new HandwritingController();
    cover.drawing.setEnabled(true);
    expect(cover.admit(page)).toBe(false);
    expect(await cover.load()).toBe(true);
    expect(cover.admit({ ...page, pageNumber: 2 })).toBe(false);
    expect(cover.admit(page)).toBe(true);
    const gesture = cover.drawing.begin(coverFragment(page), { x: .2, y: .3, pressure: .4 })!;
    gesture.move({ x: .6, y: .7, pressure: .9 });
    gesture.finish();
    expect(save).not.toHaveBeenCalled();
    expect(await cover.flush()).toBe(true);
    expect(answers.hasAnyInk()).toBe(false);
    const reopened = open();
    expect(await reopened.load()).toBe(true);
    expect(reopened.drawing.draftStrokes(COVER_UNIT_ID)).toEqual(cover.drawing.draftStrokes(COVER_UNIT_ID));
    expect(reopened.admit({ ...page, rotation: 90 })).toBe(false);
    // Clear and undo without first drawing: restored geometry is sufficient.
    reopened.drawing.clear(COVER_UNIT_ID);
    expect(await reopened.flush()).toBe(true);
    expect(reopened.ink?.strokes).toEqual([]);
    reopened.drawing.undo(COVER_UNIT_ID);
    expect(await reopened.flush()).toBe(true);
    expect(reopened.ink?.strokes).toEqual(cover.ink?.strokes);
    cover.dispose(); reopened.dispose();
  });

  it("retains unsaved strokes after a failed write and retries using the same revision", async () => {
    const { open, save } = fixture();
    const cover = open();
    await cover.load(); cover.drawing.setEnabled(true); cover.admit(page);
    cover.drawing.begin(coverFragment(page), { x: .3, y: .4 })!.finish();
    save.mockResolvedValueOnce(fail);
    expect(await cover.flush()).toBe(false);
    expect(cover.hasSaveError).toBe(true);
    expect(cover.drawing.hasInk(COVER_UNIT_ID)).toBe(true);
    expect(await cover.flush()).toBe(true);
    expect(cover.hasSaveError).toBe(false);
    expect(save.mock.calls.map(([request]) => request.expectedRevision)).toEqual([0, 0]);
    cover.dispose();
  });
});
