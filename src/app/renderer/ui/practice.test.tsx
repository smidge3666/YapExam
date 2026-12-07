import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard, PracticeAsset, PracticeAssessment, PracticeVoiceTranscript } from "@shared/practice.js";
import type { Subject } from "@shared/types.js";
import type { HarnessApi } from "@shared/ipc.js";
import { filterPractice, practiceSubjects, PracticePrompt, PracticeRubric } from "./Practice.js";
import { practiceVoiceAdapter } from "./practice-voice.js";

function card(overrides: Partial<PracticeCard> = {}): PracticeCard {
  return {
    id: "saved", revision: 2, assessmentRevision: 1, createdAt: 0, updatedAt: 0,
    practiceSubjectKey: "old-bio", liveSubjectId: null, subjectLabel: "Biology",
    settings: { medium: "DLP", schemaId: null, roleOverrides: {}, customModels: [] },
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
  it("renders supported rubric anchors as text and leaves unknown allocations unknown", () => {
    const unit = { ...emptyUnit("1(a)"), criteria: [{ id: "P1", text: "Use <b>ATP</b> and <u>energy</u> <script>unsafe</script>", marks: 1 }], markGroups: [{ id: "G", kind: "unresolved" as const, marks: null, scope: null, instruction: "Either method", rows: [{ id: "P2", text: "Option", marks: null }] }] };
    const html = renderToStaticMarkup(<PracticeRubric unit={unit}/>);
    expect(html).toContain('font-weight:700">ATP');
    expect(html).toContain('text-decoration:underline">energy');
    expect(html).toContain("&lt;script&gt;unsafe&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Either method");
    expect(html).toContain(">?</span>");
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
