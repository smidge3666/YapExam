// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { File } from "node:buffer";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { AnkiPage } from "./index.js";
import { flag, list } from "./library.js";

vi.mock("./apkg.js", () => ({ buildPackage: async () => new Uint8Array([1]) }));

async function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("File", File);
  const download = vi.fn().mockResolvedValue({ ok: true, value: "saved" });
  vi.stubGlobal("harness", {
    "plugins:ankiExport": download,
    "provider:list": async () => ({ ok: true, value: [] }),
    "settings:getPluginRoleRouting": async () => ({ ok: true, value: {} }),
  });
  const el = document.createElement("div");
  const root = createRoot(el);
  const run = vi.fn(async (_role, { content }) => ({ text: JSON.stringify({
    results: JSON.parse(content[0].text).questions.map(({ id }: { id: number }) => ({
      id, cards: [{ type: "Cloze", front: "Recall {{c1::Answer}}", back: "", images: [] }],
    })),
  }) }));
  for (const key of ["Biology", "Physics"]) await flag({ key, subjectId: key, title: key, question: key, scheme: "A", answer: "", images: [] });
  await act(async () => root.render(<AnkiPage ctx={{ agents: { run } } as unknown as PluginContext} />));
  await act(async () => { await list(); });
  async function click(label: string) {
    const button = [...el.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
    await act(async () => { button.click(); });
    await act(async () => { await list(); });
  }
  return { el, run, click, download, cleanup: async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  } };
}

it("retains an entire failed write for local retry without a second dispatch", async () => {
  const { el, run, click, cleanup } = await setup();
  try {
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Full", "QuotaExceededError"); });
    await click("Generate all");
    expect(el.querySelectorAll(".anki-preview")).toHaveLength(2);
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
    await act(async () => el.querySelector<HTMLButtonElement>(".anki-open")!.click());
    await click("HTML");
    const input = el.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "<b>{{c1::Edited}}</b><img src=x>");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save");
    expect(el.querySelector(".anki-preview b")?.textContent).toBe("[…]");
    expect(el.querySelector("img")).toBeNull();
    download.mockResolvedValueOnce({ ok: true, value: "cancelled" });
    await click("Export all (.apkg)");
    expect(await list()).toHaveLength(2);
    await click("Export all (.apkg)");
    expect((await list()).map(e => e.key)).toEqual(["Physics"]);
  } finally { await cleanup(); }
});
