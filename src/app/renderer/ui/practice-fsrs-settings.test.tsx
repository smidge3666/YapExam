// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PracticeFsrsSettings } from "./GeneralSettings.js";
import { getFsrsPreferences, resetFsrsPreferences } from "./practice-fsrs-preferences.js";

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
  descriptor.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!;
  descriptor.set!.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  resetFsrsPreferences();
  vi.unstubAllGlobals();
});

describe("PracticeFsrsSettings interactions", () => {
  it("does not commit 0 when clearing Daily new cards, preserves compact steps typing, isolates errors, and resets cleanly", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);

    try {
      await act(async () => { root.render(<PracticeFsrsSettings />); });

      const retention = el.querySelector("#fsrs-retention-setting") as HTMLInputElement;
      const dailyNew = el.querySelector("#fsrs-daily-new-setting") as HTMLInputElement;
      const learnSteps = el.querySelector("#fsrs-learning-steps-setting") as HTMLInputElement;
      const aiFull = el.querySelector("#fsrs-ai-full-setting") as HTMLSelectElement;

      // Clearing Daily new cards leaves draft empty and does NOT commit 0
      await act(async () => { setInputValue(dailyNew, ""); });
      expect(dailyNew.value).toBe("");
      expect(getFsrsPreferences().dailyNewLimit).toBe(20);

      // Typing a valid number commits it
      await act(async () => { setInputValue(dailyNew, "35"); });
      expect(dailyNew.value).toBe("35");
      expect(getFsrsPreferences().dailyNewLimit).toBe(35);

      // Typing compact steps ("1,10") commits [1, 10] without rewriting the input mid-typing
      await act(async () => { setInputValue(learnSteps, "1,10"); });
      expect(getFsrsPreferences().learningStepsMinutes).toEqual([1, 10]);
      expect(learnSteps.value).toBe("1,10");

      // On blur, steps normalize to canonical spacing ("1, 10")
      await act(async () => { learnSteps.focus(); learnSteps.blur(); });
      expect(learnSteps.value).toBe("1, 10");

      // Invalid steps show an inline alert and are NOT clobbered when changing another setting
      await act(async () => { setInputValue(learnSteps, "abc"); });
      expect(el.querySelector('[role="alert"]')?.textContent).toContain("1 to 1440");

      await act(async () => { setSelectValue(aiFull, "easy"); });
      expect(getFsrsPreferences().aiGradeMapping.fullMarks).toBe("easy");
      expect(learnSteps.value).toBe("abc");
      expect(el.querySelector('[role="alert"]')?.textContent).toContain("1 to 1440");

      // Invalid retention shows inline error without committing, and reverts on blur
      await act(async () => { setInputValue(retention, "50"); });
      expect(getFsrsPreferences().desiredRetention).toBe(0.9);
      expect(el.textContent).toContain("70 to 97");
      await act(async () => { retention.focus(); retention.blur(); });
      expect(retention.value).toBe("90");

      // Reset restores all defaults and clears remaining invalid drafts/errors
      const resetBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Reset") as HTMLButtonElement;
      expect(resetBtn.disabled).toBe(false);
      await act(async () => { resetBtn.click(); });
      expect(getFsrsPreferences().dailyNewLimit).toBe(20);
      expect(getFsrsPreferences().learningStepsMinutes).toEqual([10]);
      expect(getFsrsPreferences().aiGradeMapping.fullMarks).toBe("good");
      expect(dailyNew.value).toBe("20");
      expect(learnSteps.value).toBe("10");
      expect(el.querySelector('[role="alert"]')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});
