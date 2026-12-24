// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { File } from "node:buffer";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { AnkiPage } from "./index.js";
import { commit, draft, flag, list, type Entry } from "./library.js";

vi.mock("./apkg.js", () => ({ buildPackage: async () => new Uint8Array([1]) }));

async function setup(
  subjects = ["Biology", "Physics"],
  options?: {
    subjectSchemas?: Record<string, string | null>;
    schemas?: { id: string; language: string | null }[];
    cards?: Entry["cards"][];
  },
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("File", File);
  const download = vi.fn().mockResolvedValue({ ok: true, value: "saved" });
  const subjectList = subjects.map((name, index) => {
    const id = String(index + 1);
    const schemaId = options?.subjectSchemas && id in options.subjectSchemas ? options.subjectSchemas[id]! : "general";
    return { id, name, createdAt: "2026-01-01T00:00:00.000Z", settings: { schemaId, roleOverrides: {}, customModels: [] }, sessionCount: 1 };
  });
  const schemaList = (options?.schemas ?? [{ id: "general", language: "en" }]).map(s => ({
    id: s.id, fileName: s.id + ".md", language: s.language, digest: s.language ? "a".repeat(64) : null, source: "bundled" as const,
  }));
  vi.stubGlobal("harness", {
    "plugins:ankiExport": download,
    "provider:list": async () => ({ ok: true, value: [] }),
    "settings:getPluginRoleRouting": async () => ({ ok: true, value: {} }),
    "subject:list": async () => ({ ok: true, value: subjectList }),
    "schema:list": async () => ({ ok: true, value: schemaList }),
  });
  const el = document.createElement("div");
  const root = createRoot(el);
  const run = vi.fn(async (_role, { content }) => ({ text: JSON.stringify({
    results: JSON.parse(content[0].text).questions.map(({ id }: { id: number }) => ({
      id, cards: [{ type: "Cloze", front: "Recall {{c1::Answer}}", back: "", images: [] }],
    })),
  }) }));
  for (const [index, title] of subjects.entries()) {
    const key = String(index + 1);
    await flag({ key, subjectId: key, title, question: "Question " + key, scheme: "A", answer: "", images: [] });
  }
  if (options?.cards) await commit((await list()).map((e, i) => ({ ...e, cards: options.cards?.[i] ?? [] })));
  await act(async () => root.render(<AnkiPage ctx={{ agents: { run } } as unknown as PluginContext} />));
  await act(async () => { await list(); });
  async function click(label: string) {
    const button = [...el.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
    await act(async () => { button.click(); });
    await act(async () => { await list(); });
  }
  const leave = () => act(async () => root.unmount());
  return { el, run, click, download, leave, cleanup: async () => {
    if (el.hasChildNodes()) await leave();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  } };
}

it("generates and exports only the chosen subject when names coincide", async () => {
  const { el, run, click, cleanup } = await setup(["Physics", "Physics"]);
  try {
    await click("Generate Physics");
    const sent = JSON.parse(run.mock.calls[0]![1].content[0].text);
    expect(sent.questions.map((q: { question: string; targetLanguage?: string }) => [q.question, q.targetLanguage])).toEqual([["Question 1", "en"]]);
    expect(el.querySelectorAll(".anki-folder")).toHaveLength(2);
    await click("Generate all");
    await click("Physics");
    await click("Export subject");
    expect((await list()).map(e => e.key)).toEqual(["2"]);
  } finally { await cleanup(); }
});

it("sends each subject's schema language and blocks generation when an assigned schema is unreadable", async () => {
  const { el, run, click, cleanup } = await setup(["Biology", "Sejarah", "Chemistry"], {
    subjectSchemas: { "1": "general", "2": "sejarah", "3": "broken" },
    schemas: [{ id: "general", language: "en" }, { id: "sejarah", language: "ms" }, { id: "broken", language: null }],
  });
  try {
    await click("Generate Biology");
    expect(JSON.parse(run.mock.calls[0]![1].content[0].text).questions).toMatchObject([{ id: 1, targetLanguage: "en" }]);
    await click("Generate Sejarah");
    expect(JSON.parse(run.mock.calls[1]![1].content[0].text).questions).toMatchObject([{ id: 1, targetLanguage: "ms" }]);
    await click("Generate Chemistry");
    expect(run).toHaveBeenCalledTimes(2);
    expect(el.querySelector("[role=alert]")?.textContent).toContain("Chemistry");
  } finally { await cleanup(); }
});

it("keeps local edits when a desktop save finishes after leaving Anki", async () => {
  const { click, download, leave, cleanup } = await setup();
  try {
    let finish!: () => void;
    const save = new Promise<void>(resolve => { finish = resolve; });
    download.mockReturnValueOnce(save.then(() => ({ ok: true, value: "saved" })));
    await click("Generate all");
    await click("Export all (.apkg)");
    expect(download).toHaveBeenCalledOnce();
    await leave();
    const [entry] = await list();
    await commit([{ ...entry!, cards: entry!.cards.map(card => ({ ...card, back: "Edited later" })) }]);
    finish();
    await download.mock.results[0]!.value;
    expect((await list())[0]?.cards[0]?.back).toBe("Edited later");
  } finally { await cleanup(); }
});

it("can share one question from a large subject and clears it only after confirmation", async () => {
  const { click, download, cleanup } = await setup(["Physics"]);
  try {
    await act(async () => {
      await flag({ key: "2", subjectId: "1", title: "Physics", question: "Question 2", scheme: "B", answer: "", images: [] });
    });
    await click("Generate all");
    download.mockResolvedValue({ ok: true, value: "shared" });
    await click("Export question");
    await click("Keep");
    expect(await list()).toHaveLength(2);
    await click("Export question");
    expect(await list()).toHaveLength(2);
    await click("Yes, clear shared questions");
    expect((await list()).map(e => e.key)).toEqual(["2"]);
  } finally { await cleanup(); }
});

it("retains an entire failed write for local retry without a second dispatch", async () => {
  const { el, run, click, cleanup } = await setup();
  try {
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Full", "QuotaExceededError"); });
    await click("Generate all");
    expect(el.querySelectorAll(".anki-row")).toHaveLength(2);
    expect(el.querySelectorAll(".anki-preview")).toHaveLength(1);
    expect(el.textContent).toContain("Unsaved changes");
    expect((await list()).map(e => e.cards.length)).toEqual([0, 0]);
    await click("Retry save");
    expect((await list()).map(e => e.cards.length)).toEqual([1, 1]);
    expect(run).toHaveBeenCalledOnce();
  } finally { await cleanup(); }
});

it("previews, edits and clears only exported questions after a confirmed save", async () => {
  const { el, run, click, download, cleanup } = await setup();
  try {
    expect(el.textContent).not.toContain("Subject override");
    await click("Generate Biology");
    expect(run).toHaveBeenCalledOnce();
    expect(el.querySelector(".cloze")?.textContent).toBe("[…]");
    await click("Edit card");
    await click("HTML");
    const input = el.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "<b>{{c1::Edited}}</b><img src=x>");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save");
    expect(el.querySelector(".anki-preview b")?.textContent).toBe("[…]");
    expect(el.querySelector("img")).toBeNull();
    download.mockResolvedValueOnce({ ok: true, value: "canceled" });
    await click("Export all (.apkg)");
    expect(await list()).toHaveLength(2);
    await click("Export all (.apkg)");
    expect((await list()).map(e => e.title)).toEqual(["Physics"]);
  } finally { await cleanup(); }
});

it("shows only nonzero capture counts and keeps pending work out of generation and export", async () => {
  const { capture } = await import("./capture.js");
  const { el, click, cleanup } = await setup([]);
  const wake = vi.fn();
  capture.wake = wake;
  try {
    expect(el.querySelector(".anki-captures")).toBeNull();
    await act(() => capture.update({ pending: 3, failed: 2, retryable: 1 }));
    const counts = el.querySelector(".anki-captures")!;
    expect(counts.textContent).toBe("3 pending2 failed");
    expect(el.querySelector("progress")).toBeNull();
    expect(el.querySelectorAll("header button:disabled")).toHaveLength(2);
    await click("2 failed");
    await click("Retry");
    expect(wake).toHaveBeenCalledWith("retry");
    await act(() => capture.update({ pending: 0, failed: 1, retryable: 0 }));
    await click("1 failed");
    expect(counts.textContent).not.toContain("Retry");
    await click("Dismiss");
    expect(wake).toHaveBeenCalledWith("dismiss");
    await act(() => capture.update({ pending: 1, failed: 0, retryable: 0, storageError: true }));
    expect(el.querySelector(".anki-captures")!.textContent).toContain("Check storage");
    await click("Retry");
    expect(wake).toHaveBeenLastCalledWith();
    await act(() => capture.update({ pending: 0, failed: 0, retryable: 0 }));
    expect(el.querySelector(".anki-captures")).toBeNull();
  } finally { capture.wake = undefined; await cleanup(); }
});

it("browses one rich note at a time, retaining edited color and formatting across selection", async () => {
  const { el, click, cleanup } = await setup(["Bio"], { cards: [[
    draft("Why <b>osmosis</b>?", '<span style="color: rgb(255, 0, 0)">Water moves</span>\nNext', []),
    draft("Another cue", "Another answer", []),
  ]] });
  try {
    expect(el.querySelectorAll(".anki-row-open")).toHaveLength(2);
    expect(el.querySelector(".anki-row-open span")?.textContent).toBe("Why osmosis?");
    expect(el.querySelectorAll(".anki-preview")).toHaveLength(1);
    expect(el.querySelector(".anki-preview b")?.textContent).toBe("osmosis");
    expect(el.querySelector<HTMLElement>(".anki-preview span")?.style.color).toBe("rgb(255, 0, 0)");
    expect(el.querySelector(".anki-preview br")).not.toBeNull();
    await click("Edit card");
    expect(el.querySelector('[aria-label="Back"] span')?.textContent).toBe("Water moves");
    await click("Save");
    await act(async () => el.querySelectorAll<HTMLButtonElement>(".anki-row-open")[1]!.click());
    expect(el.querySelector(".anki-preview")?.textContent).toContain("Another answer");
    expect(el.querySelector(".anki-preview")?.textContent).not.toContain("osmosis");
    expect((await list())[0]!.cards[0]?.back).toContain('style="color:#ff0000"');
  } finally { await cleanup(); }
});

it("selects notes independently from focus and confirms one visible batch, requeueing empty sources", async () => {
  const cards = (names: string[]) => names.map(name => draft(name, "answer", []));
  const { el, click, cleanup } = await setup(["Bio", "Physics"], { cards: [cards(["A1", "A2"]), cards(["B1"])] });
  const toggle = (label: string) => act(async () => el.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]')!.click());
  try {
    await toggle("Select all visible notes");
    await click("Bio");
    expect(el.textContent).toContain("0 selected");
    await toggle("Select note: A2");
    expect(el.querySelector(".anki-preview")?.textContent).toContain("A1");
    await click("Delete selected"); await click("Cancel");
    expect((await list())[0]?.cards).toHaveLength(2);
    await click("Delete selected"); await click("Confirm delete 1");
    expect((await list()).map(e => e.cards.map(c => c.front))).toEqual([["A1"], ["B1"]]);
    await click("All subjects"); await toggle("Select all visible notes");
    await click("Delete selected"); await click("Confirm delete 2");
    expect((await list()).map(e => e.cards)).toEqual([[], []]);
    expect(el.querySelectorAll(".anki-preview")).toHaveLength(0);
    expect(el.querySelectorAll(".anki-row")).toHaveLength(2);
  } finally { await cleanup(); }
});

it("shows language tags on subject boxes, separates Flagged and Cards tabs with counts, greys out flagged questions with cards, and renders the 16-color palette", async () => {
  const { el, click, cleanup } = await setup(["Physics", "Sejarah"], {
    subjectSchemas: { "1": "general", "2": "sejarah" },
    schemas: [{ id: "general", language: "en" }, { id: "sejarah", language: "ms" }],
    cards: [[draft("Front 1", "Back 1", [])], []],
  });
  try {
    const folderTexts = [...el.querySelectorAll(".anki-folder-select")].map(b => b.textContent);
    expect(folderTexts).toEqual(["Physics(en)", "Sejarah(ms)"]);
    const tabs = [...el.querySelectorAll('[role="tab"]')];
    expect(tabs.map(t => t.textContent)).toEqual(["Flagged2", "Cards1"]);
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(el.querySelectorAll(".anki-row")).toHaveLength(1);
    await act(async () => { (tabs[0] as HTMLButtonElement).click(); });
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    const flaggedRows = [...el.querySelectorAll(".anki-row")];
    expect(flaggedRows).toHaveLength(2);
    expect(flaggedRows[0]!.getAttribute("data-has-cards")).toBe("true");
    expect(flaggedRows[1]!.getAttribute("data-has-cards")).toBeNull();
    await act(async () => { (tabs[1] as HTMLButtonElement).click(); });
    await click("Edit card");
    expect(el.querySelectorAll(".anki-color-grid .anki-color")).toHaveLength(32);
    expect(el.querySelector('button[aria-label="Front: light blue text"]')?.getAttribute("style")).toContain("rgb(153, 193, 241)");
    expect(el.querySelector('button[aria-label="Front: off-white text"]')?.getAttribute("style")).toContain("rgb(246, 245, 244)");
  } finally { await cleanup(); }
});
