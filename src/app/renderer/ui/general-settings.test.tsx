import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  AnalysisPreferencesForm,
  GeneralSettings,
  PracticeFsrsSettings,
  analysisPreferencesDraftFrom,
  defaultAnalysisPreferencesDraft,
  evaluateAnalysisPreferencesDraft,
  saveAnalysisPreferences,
} from "./GeneralSettings.js";
import { createFsrsPreferencesStore } from "./practice-fsrs-preferences.js";
import { AnswerPreferencesContext, useAnswerPreferences } from "./AnswerPreferences.js";
import { STORAGE_KEYS } from "../storage.js";
import { DEFAULT_HOLD_SHORTCUT } from "../voice/shortcut.js";
import type { AnalysisPreferences } from "@shared/analysis-preferences.js";

const DEFAULTS: AnalysisPreferences = {
  pageTimeoutSeconds: 60,
  visionConcurrency: 4, visionPagesPerCall: 1,
  analysisImageFormat: "webp",
};

describe("GeneralSettings analysis preferences", () => {
  it("persists mobile MCQ placement and swipe direction and bounds restored values", () => {
    let stored = "";
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key === STORAGE_KEYS.choiceLayout ? stored : null,
      setItem: (key: string, value: string) => { if (key === STORAGE_KEYS.choiceLayout) stored = value; },
    });
    try {
      let preferences!: ReturnType<typeof useAnswerPreferences>;
      function Probe() { preferences = useAnswerPreferences(); return null; }
      const render = () => renderToStaticMarkup(createElement(Probe));
      render();
      const defaults = preferences.choiceLayout;
      expect(defaults.invertSwipe).toBe(false);
      const custom = { left: true, invertSwipe: true, x: 38, y: 44, curve: 0 };
      preferences.updateChoiceLayout(custom);
      render();
      expect(preferences.choiceLayout).toEqual(custom);
      stored = '{"left":"false","x":-1,"y":999,"curve":null}';
      render();
      expect(preferences.choiceLayout).toEqual({ ...defaults, x: 0, y: 100 });
      stored = "invalid";
      render();
      expect(preferences.choiceLayout).toEqual(defaults);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([false, true])("applies active shortcut collisions and preserves hidden bindings (mobile=%s)", mobile => {
    const voice = JSON.stringify({ ...DEFAULT_HOLD_SHORTCUT, key: "v" });
    const values = new Map<string, string>([
      [STORAGE_KEYS.holdShortcut, voice],
      [STORAGE_KEYS.questionShortcuts, JSON.stringify({ previous: "w", next: "s" })],
      [STORAGE_KEYS.drawingShortcuts, JSON.stringify({ pen: "p", eraser: "e" })],
    ]);
    const setItem = vi.fn((key: string, value: string) => values.set(key, value));
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key), setItem });
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: String(mobile) } } });
    try {
      // Remount the real hook against storage to check that admitted values survive a reload.
      let preferences!: ReturnType<typeof useAnswerPreferences>;
      function Probe() {
        preferences = useAnswerPreferences();
        return createElement(AnswerPreferencesContext.Provider, { value: preferences }, createElement(GeneralSettings));
      }
      const render = () => renderToStaticMarkup(createElement(Probe));
      const optionDisabled = (html: string, id: string, key: string) => {
        const select = html.split(`id="${id}"`)[1]!;
        const option = mobile
          ? select.match(new RegExp(`<button[^>]*role="option"[^>]*data-value="${key}"[^>]*>`))
          : select.split("</select>")[0]!.match(new RegExp(`<option[^>]*value="${key}"[^>]*>`));
        expect(option).not.toBeNull();
        return option![0].includes("disabled");
      };
      const html = render();
      expect(html.includes("MCQ buttons")).toBe(mobile);
      expect(html.includes("Invert swipe direction")).toBe(mobile);
      expect(html.includes("Swipe up for the next question.")).toBe(mobile);
      expect(html).toContain("Sound effects");
      expect(html).toContain('aria-label="Help: Enable sound effects"');
      expect(html).toMatch(/<input[^>]*id="sound-effects-enabled"[^>]*checked/);
      expect(html).toMatch(/<input[^>]*id="sound-effects-volume"[^>]*min="0" max="100" step="5"[^>]*value="45"/);
      expect(html).toContain("Volume 45%");
      expect(html).toContain(">Test sound<");
      if (!mobile) {
        expect(html).toContain('aria-label="Help: Previous question"');
        expect(html).not.toContain('aria-label="Help: Next question"');
        for (const key of ["w", "v"]) {
          expect(optionDisabled(html, "next-question-shortcut", key)).toBe(true);
          expect(optionDisabled(html, "pen-shortcut-setting", key)).toBe(true);
        }
        expect(optionDisabled(html, "next-question-shortcut", "p")).toBe(true);
        expect(optionDisabled(html, "pen-shortcut-setting", "s")).toBe(true);
        expect(optionDisabled(html, "pen-shortcut-setting", "e")).toBe(true);
      } else {
        expect(html).not.toContain('id="pen-shortcut-setting"');
        expect(html).not.toContain('id="eraser-shortcut-setting"');
      }
      preferences.bindQuestion("next", "p");
      preferences.bindDrawing("pen", "s");
      preferences.bindDrawing("pen", "e");
      expect(setItem).not.toHaveBeenCalled();

      preferences.bindQuestion("next", "w");
      render();
      expect(preferences.questionShortcuts).toEqual({ previous: "w", next: mobile ? "w" : "s" });
      preferences.bindQuestion("next", "v");
      render();
      expect(preferences.questionShortcuts).toEqual({ previous: "w", next: mobile ? "v" : "s" });
      preferences.bindDrawing("pen", "w");
      render();
      expect(preferences.drawingShortcuts.pen).toBe(mobile ? "w" : "p");
      preferences.bindDrawing("eraser", "v");
      render();
      expect(preferences.drawingShortcuts.eraser).toBe("e"); // Active next binding on mobile; mic on desktop.
      preferences.bindQuestion("next", "s");
      render();
      preferences.bindDrawing("eraser", "v");
      render();
      expect(preferences.drawingShortcuts).toEqual({ pen: mobile ? "w" : "p", eraser: mobile ? "v" : "e" });
      expect(preferences.questionShortcuts).toEqual({ previous: "w", next: "s" });
      if (mobile) {
        expect(preferences.bind(DEFAULT_HOLD_SHORTCUT)).toBe(false);
        preferences.bindQuestion("previous", "a");
        render();
        expect(preferences.questionShortcuts.previous).toBe("w");
      }
      expect(values.get(STORAGE_KEYS.holdShortcut)).toBe(voice);
      expect(JSON.parse(values.get(STORAGE_KEYS.questionShortcuts)!)).toEqual({ previous: "w", next: "s" });
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps desktop shortcuts and writing preferences in General, hiding previous, hold-to-talk and pen/eraser settings on Android", () => {
    const desktop = renderToStaticMarkup(createElement(GeneralSettings));
    expect(desktop).toContain("Current shortcut: Space");
    expect(desktop).toContain('id="previous-question-shortcut"');
    expect(desktop).toContain('id="next-question-shortcut"');
    expect(desktop).toContain("Stroke smoothing");
    expect(desktop).toContain('value="5"');
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    try {
      const mobile = renderToStaticMarkup(createElement(GeneralSettings));
      expect(mobile).not.toContain("Current shortcut:");
      expect(mobile).not.toContain('id="previous-question-shortcut"');
      expect(mobile).not.toContain('id="next-question-shortcut"');
      expect(mobile).not.toContain('id="pen-shortcut-setting"');
      expect(mobile).not.toContain('id="eraser-shortcut-setting"');
      expect(mobile).toContain("Pen pressure sensitivity");
      expect(mobile).toContain('value="5"');
    } finally { vi.unstubAllGlobals(); }
  });
  it("renders disabled controls before initial preferences load and hydrated controls once loaded", () => {
    const loadingHtml = renderToStaticMarkup(createElement(GeneralSettings));
    expect(loadingHtml).toContain("Parallel Vision pages");
    expect(loadingHtml).toContain("Page scan image format");
    expect(loadingHtml).toContain("Page analysis timeout (seconds)");
    expect(loadingHtml).toContain('aria-label="Help: PDF page preloading"');
    expect(loadingHtml).toContain('aria-label="Help: PDF cache"');
    expect(loadingHtml).toContain('aria-label="Help: Parallel Vision pages"');
    expect(loadingHtml).toContain('aria-label="Help: Page scan image format"');
    expect(loadingHtml).toContain('aria-label="Help: Page analysis timeout (seconds)"');
    expect(loadingHtml).toContain('data-testid="pdf-cache-usage"');
    expect(loadingHtml).toContain("Only derived page images are removed. Your PDFs, answers and grades are kept.");
    expect(loadingHtml).not.toMatch(/<p class="field-note">(?:Previously rendered|Only derived|Maximum pages|Format used|Maximum time)/);
    expect(loadingHtml).toMatch(/<button type="submit" class="primary-button" disabled="">Save<\/button>/);
    expect(loadingHtml).toMatch(/<button type="button" class="secondary-button" disabled="">Reset to default<\/button>/);

    const hydratedHtml = renderToStaticMarkup(createElement(AnalysisPreferencesForm, {
      saved: DEFAULTS,
      draft: analysisPreferencesDraftFrom(DEFAULTS),
      busy: false,
      error: null,
      onChange: vi.fn(),
      onSave: vi.fn(),
    }));
    expect(hydratedHtml).toContain('min="1" max="8"');
    expect(hydratedHtml).toContain('min="5" max="600"');
    expect(hydratedHtml).toContain('value="webp"');
    expect(hydratedHtml).toContain('value="png"');
    expect(hydratedHtml).toContain("Pages per Vision request");
    expect(hydratedHtml).toContain("2 pages per request");
    expect(hydratedHtml).toMatch(/<button type="submit" class="primary-button" disabled="">Save<\/button>/);
    expect(hydratedHtml).toMatch(/<button type="button" class="secondary-button" disabled="">Reset to default<\/button>/);

    const dirtyHtml = renderToStaticMarkup(createElement(AnalysisPreferencesForm, {
      saved: DEFAULTS,
      draft: { timeoutDraft: "120", concurrencyDraft: "6", pagesDraft: 2, formatDraft: "png" },
      busy: false,
      error: null,
      onChange: vi.fn(),
      onSave: vi.fn(),
    }));
    expect(dirtyHtml).toContain('<button type="submit" class="primary-button">Save</button>');
    expect(dirtyHtml).toContain('<button type="button" class="secondary-button">Reset to default</button>');
  });

  it("enforces bounds validation, dirty tracking, and Reset to default state", () => {
    expect(evaluateAnalysisPreferencesDraft(DEFAULTS, analysisPreferencesDraftFrom(DEFAULTS))).toMatchObject({
      valid: true,
      dirty: false,
      isDefault: true,
    });
    expect(evaluateAnalysisPreferencesDraft(DEFAULTS, { timeoutDraft: "60", concurrencyDraft: "0", pagesDraft: 1, formatDraft: "webp" }).valid).toBe(false);
    expect(evaluateAnalysisPreferencesDraft(DEFAULTS, { timeoutDraft: "60", concurrencyDraft: "9", pagesDraft: 1, formatDraft: "webp" }).valid).toBe(false);
    expect(evaluateAnalysisPreferencesDraft(DEFAULTS, { timeoutDraft: "4", concurrencyDraft: "4", pagesDraft: 1, formatDraft: "webp" }).valid).toBe(false);
    expect(evaluateAnalysisPreferencesDraft(DEFAULTS, { timeoutDraft: "601", concurrencyDraft: "4", pagesDraft: 1, formatDraft: "webp" }).valid).toBe(false);
    expect(evaluateAnalysisPreferencesDraft(DEFAULTS, { timeoutDraft: "60", concurrencyDraft: "8", pagesDraft: 2, formatDraft: "png" })).toMatchObject({
      valid: true,
      dirty: true,
      isDefault: false,
    });

    const customSaved: AnalysisPreferences = { pageTimeoutSeconds: 180, visionConcurrency: 8, visionPagesPerCall: 2, analysisImageFormat: "png" };
    const resetDraft = defaultAnalysisPreferencesDraft();
    expect(resetDraft).toEqual({ timeoutDraft: "60", concurrencyDraft: "4", pagesDraft: 1, formatDraft: "webp" });
    expect(evaluateAnalysisPreferencesDraft(customSaved, resetDraft)).toMatchObject({
      valid: true,
      dirty: true,
      isDefault: true,
    });
  });

  it("saves validated preferences via IPC and dispatches yapexam:analysis-preferences-change only on success", async () => {
    const events = new EventTarget();
    const notified = vi.fn();
    events.addEventListener("yapexam:analysis-preferences-change", notified);

    const update = vi.fn(async (patch: Partial<AnalysisPreferences>) => ({
      ok: true as const,
      value: { ...DEFAULTS, ...patch },
    }));

    // Clean or invalid drafts do not call IPC or dispatch events.
    expect(await saveAnalysisPreferences(DEFAULTS, analysisPreferencesDraftFrom(DEFAULTS), { "settings:updateAnalysisPreferences": update }, events)).toBeNull();
    expect(await saveAnalysisPreferences(DEFAULTS, { timeoutDraft: "60", concurrencyDraft: "9", pagesDraft: 1, formatDraft: "webp" }, { "settings:updateAnalysisPreferences": update }, events)).toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect(notified).not.toHaveBeenCalled();

    // Valid dirty draft persists via IPC and notifies open sessions to re-estimate.
    const saved = await saveAnalysisPreferences(
      DEFAULTS,
      { timeoutDraft: "90", concurrencyDraft: "8", pagesDraft: 2, formatDraft: "png" },
      { "settings:updateAnalysisPreferences": update },
      events,
    );
    expect(update).toHaveBeenCalledWith({
      pageTimeoutSeconds: 90,
      visionConcurrency: 8, visionPagesPerCall: 2,
      analysisImageFormat: "png",
    });
    expect(saved).toEqual({
      ok: true,
      value: { pageTimeoutSeconds: 90, visionConcurrency: 8, visionPagesPerCall: 2, analysisImageFormat: "png" },
    });
    expect(notified).toHaveBeenCalledTimes(1);

    // Failed IPC surfaces the error and does not dispatch a change event.
    const failing = vi.fn(async () => ({
      ok: false as const,
      error: { code: "E_INVALID" as const, message: "Invalid setting", detail: null, retryable: false },
    }));
    const failed = await saveAnalysisPreferences(
      DEFAULTS,
      { timeoutDraft: "90", concurrencyDraft: "6", pagesDraft: 1, formatDraft: "webp" },
      { "settings:updateAnalysisPreferences": failing },
      events,
    );
    expect(failed).toEqual({ ok: false, message: "Invalid setting" });
    expect(notified).toHaveBeenCalledTimes(1);
  });

  it("renders Practice (FSRS) controls and persists validated FSRS preferences with reset", () => {
    const html = renderToStaticMarkup(createElement(PracticeFsrsSettings));
    expect(html).toContain("Practice (FSRS)");
    expect(html).toContain("Desired retention (%)");
    expect(html).toContain("Daily new cards");
    expect(html).toContain("Learning steps (min)");
    expect(html).toContain("Relearning steps (min)");
    expect(html).toContain("AI grade · Full marks");
    expect(html).toContain("AI grade · Partial marks");
    expect(html).toContain("AI grade · Zero marks");

    let stored: string | null = null;
    const store = createFsrsPreferencesStore(() => stored, v => { stored = v; });
    const listener = vi.fn();
    const unsub = store.subscribe(listener);

    expect(store.getSnapshot().aiGradeMapping).toEqual({
      fullMarks: "good",
      partialMarks: "hard",
      zeroMarks: "again",
    });

    store.update({
      desiredRetention: 0.85,
      dailyNewLimit: 12,
      learningStepsMinutes: [1, 10],
      aiGradeMapping: { fullMarks: "easy", partialMarks: "again", zeroMarks: "again" },
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({
      desiredRetention: 0.85,
      dailyNewLimit: 12,
      learningStepsMinutes: [1, 10],
      relearningStepsMinutes: [10],
      aiGradeMapping: { fullMarks: "easy", partialMarks: "again", zeroMarks: "again" },
    });

    // Reloading from stored JSON preserves values
    const reopened = createFsrsPreferencesStore(() => stored, v => { stored = v; });
    expect(reopened.getSnapshot()).toEqual(store.getSnapshot());

    store.reset();
    expect(store.getSnapshot().aiGradeMapping.partialMarks).toBe("hard");
    expect(store.getSnapshot().dailyNewLimit).toBe(20);
    unsub();
  });
});
