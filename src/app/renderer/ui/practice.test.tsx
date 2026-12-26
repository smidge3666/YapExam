import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard, PracticeAsset, PracticeAssessment, PracticeVoiceTranscript } from "@shared/practice.js";
import type { Subject } from "@shared/types.js";
import type { HarnessApi } from "@shared/ipc.js";
import { practiceShortcut, practicePdfRegions, PracticeEmpty, filterPractice, practiceSubjects, PracticePrompt, PracticeRubric, PracticeUpdatePreview } from "./Practice.js";
import { practiceVoiceAdapter } from "./practice-voice.js";
import { practiceMaximum } from "./practice-marks.js";

function card(overrides: Partial<PracticeCard> = {}): PracticeCard {
  return {
    id: "saved", revision: 2, assessmentRevision: 1, createdAt: 0, updatedAt: 0,
    practiceSubjectKey: "old-bio", liveSubjectId: null, subjectLabel: "Biology",
    settings: { schemaId: null, roleOverrides: {}, customModels: [] }, schemaDigest: null, schemaLanguage: null,
    source: { subjectId: "old-bio", sessionId: "paper", runId: "run", unitId: "1(a)", questionSha256: "a".repeat(64), schemeSha256: null, sessionLabel: "Trial paper", locator: "first" },
    unit: { ...emptyUnit("1(a)"), questionText: "Explain photosynthesis." },
    stimuli: [], assets: [], capture: "automatic", gradingBlock: null, originalGrade: { score: 1, max: 2 }, digest: "b".repeat(64),
    status: "needs-practice", latest: null, attemptCount: 0, best: null, draft: "", ...overrides,
  };
}
const known: PracticeAssessment = { attemptId: "attempt", revision: 1, kind: "known", answer: "", at: 1, grade: null };

describe("Practice selection", () => {
  it("keeps same-name archive and live subject separate and filters by immutable key", () => {
    const saved = card();
    const live: Subject = { id: "new-bio", name: "Biology", createdAt: "", settings: saved.settings, sessionCount: 0 };
    const groups = practiceSubjects([saved], [live]);
    expect(groups).toEqual([
      { key: "new-bio", label: "Biology", archived: false, count: 0 },
      { key: "old-bio", label: "Biology", archived: true, count: 1 },
    ]);
    expect(filterPractice([saved], "new-bio", "", "all")).toEqual([]);
    expect(filterPractice([saved], "old-bio", "PHOTOSYNTHESIS", "all")).toEqual([saved]);
  });
  it("allows original partial credit in both Wrong and Unpractised; latest self-check wins", () => {
    const originalWrong = card();
    expect(filterPractice([originalWrong], "", "", "wrong")).toEqual([originalWrong]);
    expect(filterPractice([originalWrong], "", "", "unpractised")).toEqual([originalWrong]);
    const reviewed = card({ latest: known, status: "correct", attemptCount: 1 });
    expect(filterPractice([reviewed], "", "", "wrong")).toEqual([]);
    expect(filterPractice([reviewed], "", "", "unpractised")).toEqual([]);
    const again = card({ latest: { ...known, kind: "again" }, status: "needs-practice", attemptCount: 2 });
    expect(filterPractice([again], "", "", "wrong")).toEqual([again]);
  });
});

describe("Practice rendering", () => {
  const knownMarks = { maximum: 2, status: "resolved" as const, source: "agreement" as const, children: [], shared: false, questionMaximum: 2, schemeMaximum: 2, childrenMaximum: null };
  it("uses only the resolved projection, including zero and manual conflict overrides", () => {
    const unit = emptyUnit("3(b)");
    expect(practiceMaximum({ ...unit, marks: knownMarks })).toBe(2);
    expect(practiceMaximum({ ...unit, marks: { ...knownMarks, maximum: 0 } })).toBe(0);
    expect(practiceMaximum({ ...unit, marks: { ...knownMarks, maximum: 3, source: "manual", schemeMaximum: 3 } })).toBe(3);
    expect(practiceMaximum(unit)).toBeNull();
    for (const status of ["unknown", "conflict"] as const)
      expect(practiceMaximum({ ...unit, marks: { ...knownMarks, maximum: null, source: "unknown", status } })).toBeNull();
  });
  it("shows resolved and unknown maxima independently in the update preview", () => {
    const saved = card({ unit: { ...emptyUnit("3(b)"), marks: knownMarks } });
    const preview = { ...saved, images: [], unit: { ...saved.unit, marks: { ...knownMarks, maximum: null, source: "unknown" as const, status: "unknown" as const } } };
    const html = renderToStaticMarkup(<PracticeUpdatePreview card={saved} preview={preview} candidates={[]} onConfirm={() => {}} onClose={() => {}} onDistinct={() => {}} busy={false} conflict={false} />);
    expect(html).toContain("Saved version · 2 marks");
    expect(html).toContain("New version · ? marks");
  });
  it("uses the page-qualified passage order, inserts same-named figures on their own page, and does not repeat the stitched stem", () => {
    const asset = (pageKey: string, id: string): PracticeAsset => ({
      id, pageKey, figureId: "F1", box: [0.1,0.1,0.5,0.4], mimeType: "image/png",
      bytes: new Uint8Array([1,2,3]), checksum: "a".repeat(64), visualDigest: "b".repeat(64),
    });
    const saved = card({
      unit: { ...emptyUnit("1(a)"), questionText: 'Stem <figure id="F1"/>\nPrompt <figure id="F1"/>' },
      stimuli: [{ pageKey: "q:02", text: 'Stem <figure id="F1"/> after stem' }, { pageKey: "q:03", text: 'Prompt <figure id="F1"/> after prompt' }],
    });
    const html = renderToStaticMarkup(<PracticePrompt card={saved} images={[asset("q:02","one"),asset("q:03","two")]} />);
    // React's server renderer may include image preloads; count actual image tags.
    expect(html.match(/<img\b/g)).toHaveLength(2);
    expect(html.match(/Stem /g)).toHaveLength(1);
    expect(html.indexOf("Stem ")).toBeLessThan(html.indexOf("after stem"));
    expect(html.indexOf("after stem")).toBeLessThan(html.indexOf("Prompt "));
    expect(html).not.toContain("&lt;figure");
  });
  it("renders Markdown without activating raw HTML or remote images", () => {
    const unit = { ...emptyUnit("1(a)"), rubric: { contractVersion: 3 as const, unitId: "1(a)", completeness: "complete" as const, fragments: [], marks: knownMarks, schemeText: "Use **ATP** and <u>energy</u> <script>unsafe</script>\nEither method\n![remote](https://example.com/a.png)" } };
    const html = renderToStaticMarkup(<PracticeRubric unit={unit}/>);
    expect(html).toContain("<strong>ATP</strong>");
    expect(html).toContain("<u>energy</u>");
    expect(html).toContain("&lt;script&gt;unsafe&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("Either method");
  });
  it("keeps clean scheme evidence out of the prompt until the rubric is rendered",()=>{
    const q: PracticeAsset = {id:"q",pageKey:"q:01",figureId:"source-q",evidenceKind:"question",box:[.1,.1,.5,.4],
      mimeType:"image/png",bytes:new Uint8Array([1,2,3]),checksum:"a".repeat(64),visualDigest:"b".repeat(64)};
    const s: PracticeAsset = {...q,id:"s",pageKey:"s:02",figureId:"source-s",evidenceKind:"scheme",bytes:new Uint8Array([4,5,6])};
    const saved = card();
    const prompt = renderToStaticMarkup(<PracticePrompt card={saved} images={[q,s]}/>);
    expect(prompt).toContain("q:01");
    expect(prompt).not.toContain("s:02");
    expect(prompt).not.toContain("BAUG");
    const rubric = renderToStaticMarkup(<PracticeRubric unit={saved.unit} images={[q,s]}/>);
    expect(rubric).toContain("s:02");
    expect(rubric).not.toContain("q:01");
  });
  it("hides full-page grading references but keeps inline figures and historical crops",()=>{
    const q: PracticeAsset = {id:"q",pageKey:"q:01",figureId:"source-page-q:01",evidenceKind:"question",box:[0,0,1,1],
      mimeType:"image/png",bytes:new Uint8Array([1,2,3]),checksum:"a".repeat(64),visualDigest:"b".repeat(64)};
    const s: PracticeAsset = {...q,id:"s",pageKey:"s:02",figureId:"source-page-s:02",evidenceKind:"scheme",bytes:new Uint8Array([4,5,6])};
    const inline: PracticeAsset = {...q,id:"inline",figureId:"F1",evidenceKind:undefined,box:[.1,.1,.5,.4],bytes:new Uint8Array([7,8,9])};
    const saved = card({unit:{...emptyUnit("1(a)"),questionText:'Explain <figure id="F1"/>'}});
    const prompt = renderToStaticMarkup(<PracticePrompt card={saved} images={[q,s,inline]}/>);
    expect(prompt.match(/<img\b/g)).toHaveLength(1);
    expect(prompt).toContain("BwgJ");
    expect(prompt).not.toContain("AQID");
    expect(prompt).not.toContain("BAUG");
    const rubric = renderToStaticMarkup(<PracticeRubric unit={saved.unit} images={[q,s,inline]}/>);
    expect(rubric).not.toContain("<img");
    expect(rubric).not.toContain("BAUG");
  });

});

describe("Practice voice adapter", () => {
  it("forwards only practice identity and filters late/foreign transcript events", async () => {
    let listener: ((event: PracticeVoiceTranscript) => void) | undefined;
    const harness = {
      "practice:voiceStart": vi.fn(async request => ({ ok: true as const, value: { captureId: request.captureId, draftId: "draft", sampleRateHz: 16000 as const, channels: 1 as const } })),
      "practice:voiceChunk": vi.fn(async request => ({ ok: true as const, value: { ackSeq: request.seq } })),
      "practice:voiceStop": vi.fn(async () => ({ ok: true as const, value: { state: "cancelled" as const, draftId: "draft" } })),
      onPracticeTranscript: vi.fn(callback => { listener = callback; return () => {}; }),
      onPracticeState: vi.fn(() => () => {}),
    } satisfies Pick<HarnessApi, "practice:voiceStart" | "practice:voiceChunk" | "practice:voiceStop" | "onPracticeTranscript" | "onPracticeState">;
    const { address, binding } = practiceVoiceAdapter(harness, "card", 3);
    await binding["voice:start"]({ ...address, captureId: "capture" });
    expect(harness["practice:voiceStart"]).toHaveBeenCalledWith({ id: "card", revision: 3, captureId: "capture" });
    const receive = vi.fn();
    binding.onVoiceTranscript(receive);
    const event: PracticeVoiceTranscript = { id: "card", revision: 3, captureId: "capture", draftId: "draft", eventSeq: 1, isFinal: true, segmentId: "0", text: "answer", words: [], languages: [], language: null };
    listener?.({ ...event, revision: 2 });
    listener?.({ ...event, id: "other" });
    expect(receive).not.toHaveBeenCalled();
    listener?.(event);
    expect(receive).toHaveBeenCalledWith({ ...event, ...address });
  });
});

describe("Practice review loop", () => {
  it("only consumes review keys on idle desktop outside editors and dialogs", () => {
    vi.stubGlobal("Element", class {});
    const active = { closest: (_selector: string) => false };
    vi.stubGlobal("document", { activeElement: active });
    try {
      const key = (key: string) => ({ key } as KeyboardEvent);
      for (const [input, action] of Object.entries({ ArrowLeft: "previous", ArrowRight: "next", " ": "next", "1": "again", "2": "known" })) {
        expect(practiceShortcut(key(input), false, false, false)).toBe(action);
        expect(practiceShortcut(key(input), true, false, false)).toBeNull();
        expect(practiceShortcut(key(input), false, true, false)).toBeNull();
        expect(practiceShortcut(key(input), false, false, true)).toBeNull();
      }
      for (const selector of ["input", "textarea", "select", "[contenteditable]", "dialog", '[role="dialog"]']) {
        active.closest = selectors => selectors.split(", ").includes(selector);
        expect(practiceShortcut(key("2"), false, false, false)).toBeNull();
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it("reserves Space for keyboard-focused controls but advances to next after pointer selection", () => {
    class Button {
      constructor(readonly keyboard: boolean) {}
      closest(selector: string) {
        return selector.includes("button") && (!selector.includes(":focus-visible") || this.keyboard) ? this : null;
      }
    }
    vi.stubGlobal("Element", Button);
    const page = { activeElement: new Button(true) };
    vi.stubGlobal("document", page);
    try {
      const space = (target?: Button) => practiceShortcut({ key: " ", target } as unknown as KeyboardEvent, false, false, false);
      expect(space()).toBeNull();
      page.activeElement = new Button(false);
      expect(space(page.activeElement)).toBe("next");
      expect(space(new Button(true))).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it("celebrates completed queues only when there are cards and no search", () => {
    const render = (filter: "all" | "wrong" | "unpractised", query = "", hasCards = true) =>
      renderToStaticMarkup(<PracticeEmpty filter={filter} query={query} hasCards={hasCards} busy={false} reset={vi.fn()} />);
    expect(render("wrong")).toContain("All caught up");
    expect(render("unpractised")).toContain(">All</button>");
    expect(render("all")).not.toContain("practice-done-block");
    expect(render("wrong", "query")).not.toContain("practice-done-block");
    expect(render("wrong", "", false)).not.toContain("practice-done-block");
  });

  it("maps 1-5 to available A-E choice shortcuts for MCQ cards and renders Markdown in prompts", () => {
    vi.stubGlobal("Element", class {});
    vi.stubGlobal("document", { activeElement: { closest: () => false } });
    try {
      const key = (k: string) => ({ key: k } as KeyboardEvent);
      expect(practiceShortcut(key("1"), false, false, false, ["A", "B", "C", "D"])).toBe("choice:A");
      expect(practiceShortcut(key("4"), false, false, false, ["A", "B", "C", "D"])).toBe("choice:D");
      expect(practiceShortcut(key("5"), false, false, false, ["A", "B", "C", "D"])).toBeNull();
    } finally { vi.unstubAllGlobals(); }

    const mcq = card({
      unit: {
        ...emptyUnit("12"),
        questionText: "Which **organelle** produces ATP?\n**A** Ribosome\n**B** *Mitochondrion*",
        fragments: [
          { pageKey: "q:02", fragmentId: "stem", box: [0.1, 0.2, 0.7, 0.1] },
          { pageKey: "q:02", fragmentId: "opts", box: [0.1, 0.35, 0.7, 0.2] },
        ],
      },
    });
    const html = renderToStaticMarkup(<PracticePrompt card={mcq} images={[]} />);
    expect(html).toContain("<strong>organelle</strong>");
    expect(html).toContain("<em>Mitochondrion</em>");
    expect(html).not.toContain("**A**");

    const regions = practicePdfRegions(mcq.unit);
    expect(regions).toHaveLength(1);
    expect(regions[0]!.pageKey).toBe("q:02");
    expect(regions[0]!.box[1]).toBeCloseTo(0.2 - 0.012);
    expect(regions[0]!.box[1] + regions[0]!.box[3]).toBeCloseTo(0.55 + 0.012);
  });

  it("keeps two-column wraps and distant shared stimuli as separate ordered crops", () => {
    const twoCol = card({
      unit: {
        ...emptyUnit("15"),
        fragments: [
          { pageKey: "q:03", fragmentId: "col1", box: [0.05, 0.80, 0.42, 0.15] },
          { pageKey: "q:03", fragmentId: "col2", box: [0.52, 0.08, 0.42, 0.20] },
        ],
      },
    });
    const colRegions = practicePdfRegions(twoCol.unit);
    expect(colRegions).toHaveLength(2);
    expect(colRegions[0]!.box[0]).toBeCloseTo(0.05 - 0.012);
    expect(colRegions[1]!.box[0]).toBeCloseTo(0.52 - 0.012);

    const sharedStimulus = card({
      unit: {
        ...emptyUnit("16"),
        stimulusSources: [{ pageKey: "q:04", partIndex: 0, box: [0.08, 0.05, 0.84, 0.15] }],
        fragments: [{ pageKey: "q:04", fragmentId: "q4", box: [0.08, 0.75, 0.84, 0.15] }],
      },
    });
    const stimRegions = practicePdfRegions(sharedStimulus.unit);
    expect(stimRegions).toHaveLength(2);
    expect(stimRegions[0]!.box[1]).toBeCloseTo(0.05 - 0.012);
    expect(stimRegions[1]!.box[1]).toBeCloseTo(0.75 - 0.012);
  });
});
