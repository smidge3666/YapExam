/**
 * The explorer status presentation, in both languages, with the "never colour alone" rule pinned.
 *
 * A test rather than an eyeball because the failure mode is invisible: a coloured dot with no
 * accessible name passes every screenshot review and fails every screen-reader user. So the
 * assertions are that each state has a distinguishable, non-empty label in **both** languages, that
 * the label is not the status's internal identifier, and that a failure count reaches the text.
 */

import { describe, expect, it } from "vitest";
import { APP_STRINGS, type AppStrings } from "../i18n.js";
import { overlayBoxLabel, overlayDriftTooltip, presentStatus } from "./session-status.js";

const EN = APP_STRINGS.en;
const MS = APP_STRINGS.ms;

/** Both languages, so a missing `ms` value cannot hide behind the English fallback. */
const BOTH: ReadonlyArray<readonly [string, AppStrings]> = [
  ["en", EN],
  ["ms", MS],
];

const ALL_STATUSES = [
  "not_started",
  "running",
  "stopping",
  "complete",
  "complete_with_failures",
  "stopped",
  "stale",
] as const;

describe("explorer status — never colour alone", () => {
  it("gives every state a non-empty label and tooltip in BOTH languages", () => {
    for (const [language, strings] of BOTH) {
      for (const status of ALL_STATUSES) {
        const presented = presentStatus({ status, pagesDone: 3, pagesFailed: 2, strings });
        expect(presented.label.trim().length, `${language}/${status} label`).toBeGreaterThan(0);
        expect(presented.tooltip.trim().length, `${language}/${status} tooltip`).toBeGreaterThan(0);
        // The label must be prose, not the internal identifier: a screen reader reading
        // "complete_with_failures" is technically not colour-only, but it is not usable either.
        expect(presented.label).not.toBe(status);
      }
    }
  });

  it("carries the failure count into the text rather than only into the colour", () => {
    const withTwo = presentStatus({ status: "complete_with_failures", pagesDone: 5, pagesFailed: 2, strings: EN });
    const withFour = presentStatus({ status: "complete_with_failures", pagesDone: 5, pagesFailed: 4, strings: EN });
    expect(withTwo.label).toContain("2");
    expect(withFour.label).toContain("4");
    expect(withTwo.label).not.toBe(withFour.label);
    // The same in Bahasa Melayu.
    expect(presentStatus({ status: "complete_with_failures", pagesDone: 5, pagesFailed: 3, strings: MS }).label).toContain("3");
  });

  it("maps each state onto the contract §10.1 tone family", () => {
    const tone = (status: (typeof ALL_STATUSES)[number]) =>
      presentStatus({ status, pagesDone: 1, pagesFailed: 0, strings: EN }).tone;
    // Red for anything needing attention, grey for a current complete analysis, busy for a run.
    expect(tone("not_started")).toBe("red");
    expect(tone("stopped")).toBe("red");
    expect(tone("stale")).toBe("red");
    expect(tone("complete_with_failures")).toBe("red");
    // Grey is ONLY for a current complete analysis: a partial or stopped run is never "fine".
    expect(tone("complete")).toBe("grey");
    // A run in flight gets its own indicator, not a third colour.
    expect(tone("running")).toBe("busy");
    expect(tone("stopping")).toBe("busy");
  });

  it("distinguishes partial from complete in the accessible text, not only in the tone", () => {
    const complete = presentStatus({ status: "complete", pagesDone: 5, pagesFailed: 0, strings: EN });
    const partial = presentStatus({ status: "complete_with_failures", pagesDone: 5, pagesFailed: 1, strings: EN });
    expect(complete.label).not.toBe(partial.label);
    expect(complete.tone).not.toBe(partial.tone);
  });

  it.each(BOTH)("requires verified nonempty structure before announcing completion (%s)", (_, strings) => {
    const base = { status: "complete", pagesDone: 5, pagesFailed: 0, strings };
    const ready: import("@shared/analysis.js").StructureSummary = { state: "ready", code: null, canRetry: false, reviewRegions: [], unitCount: 2 };
    expect(presentStatus({ ...base, structure: ready }).tone).toBe("grey");
    for (const structure of [
      { ...ready, state: "review", code: "unknown_capacity", unitCount: 0 } as const,
      { ...ready, state: "review", unitCount: 1 } as const,
      { ...ready, state: "ready", unitCount: 0 } as const,
      { ...ready, state: "interrupted" } as const,
    ]) {
      expect(presentStatus({ ...base, structure })).toMatchObject({ tone: "red", label: strings["analysis.status.needsReview"] });
      expect(presentStatus({ ...base, status: "complete_with_failures", structure }).tone).toBe("red");
      expect(presentStatus({ ...base, status: "stale", structure }).label).toBe(strings["analysis.status.stale"]);
    }
    expect(presentStatus({ ...base, structure: { ...ready, state: "structuring" } }).tone).toBe("busy");
    expect(presentStatus({ ...base, status: "running", structure: { ...ready, state: "review" } }).tone).toBe("busy");
    expect(presentStatus({ ...base, status: "complete_with_failures", pagesFailed: 2, structure: ready }).label).toContain("2");
  });

  it("treats a null or unknown status as not analysed rather than guessing", () => {
    expect(presentStatus({ status: null, pagesDone: 0, pagesFailed: 0, strings: EN }).tone).toBe("red");
    const unknown = presentStatus({
      status: "something_new" as never,
      pagesDone: 0,
      pagesFailed: 0,
      strings: EN,
    });
    expect(unknown.tone).toBe("red");
    expect(unknown.label).toBe(EN["analysis.status.notStarted"]);
  });
});

describe("overlay drift tooltip", () => {
  const marks = { questionMarks: 2, schemeMaxMarks: 3 };
  it("shows both independent mark values in each language", () => {
    expect(overlayDriftTooltip({ ...marks, drift: ["scheme_incomplete"] }, EN)).toBe("Marking scheme transcription is incomplete");
    expect(overlayDriftTooltip({ ...marks, drift: ["scheme_incomplete"] }, MS)).toBe("Transkripsi skema pemarkahan tidak lengkap");
    expect(overlayDriftTooltip({ ...marks, drift: ["mark_mismatch"] }, EN)).toBe("Question: 2 marks · Scheme: 3 marks");
    expect(overlayDriftTooltip({ ...marks, drift: ["mark_mismatch"] }, MS)).toBe("Soalan: 2 markah · Skema: 3 markah");
  });
  it.each(BOTH)("explains all drift flags without warning on clean units (%s)", (_, strings) => {
    expect(overlayDriftTooltip({ ...marks, drift: [] }, strings)).toBeNull();
    expect(overlayDriftTooltip({ ...marks, drift: ["question_only", "scheme_only", "section_mismatch"] }, strings))
      .toBe([strings["overlay.questionOnly"], strings["overlay.schemeOnly"], strings["overlay.sectionMismatch"]].join("; "));
  });
});

describe("overlay box names", () => {
  it("composes a usable accessible name, with or without marks", () => {
    expect(overlayBoxLabel({ unitId: "1(a)", marks: 2, strings: EN })).toBe("Question 1(a), 2");
    expect(overlayBoxLabel({ unitId: "1(a)", marks: null, strings: EN })).toBe("Question 1(a)");
    // And in Bahasa Melayu.
    expect(overlayBoxLabel({ unitId: "1(a)", marks: 2, strings: MS })).toContain("Soalan");
  });

  it("never returns the same name for two different questions", () => {
    const one = overlayBoxLabel({ unitId: "1(a)", marks: 2, strings: EN });
    const two = overlayBoxLabel({ unitId: "1(b)", marks: 2, strings: EN });
    expect(one).not.toBe(two);
  });
});
