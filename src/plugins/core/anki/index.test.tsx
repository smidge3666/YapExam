// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { AnkiPage } from "./index.js";
import { flag, list } from "./library.js";

it("stops the batch and retains returned cards for a local retry when storage fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  const el = document.createElement("div");
  const root = createRoot(el);
  const run = vi.fn().mockResolvedValue({ text: '{"cards":[{"front":"Recovered","back":"Answer","images":[]}]}' });
  const button = (label: string) => [...el.querySelectorAll("button")].find(b => b.textContent === label)!;
  try {
    for (const key of ["one", "two"]) await flag({ key, subjectId: key, title: key, question: key, scheme: "A", answer: "", images: [] });
    await act(async () => { root.render(<AnkiPage ctx={{ agents: { run } } as unknown as PluginContext} />); });
    await act(async () => { await list(); });
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(() => { throw new DOMException("Full", "QuotaExceededError"); });
    await act(async () => { button("Generate all queued (2)").click(); await list(); });
    await act(async () => { await list(); });
    expect(el.querySelector("textarea")?.value).toBe("Recovered");
    expect(el.textContent).toContain("Unsaved changes");
    expect((await list()).map(e => e.cards.length)).toEqual([0, 0]);
    await act(async () => { button("Retry save").click(); await list(); });
    await act(async () => { await list(); });
    expect(el.textContent).toContain("Saved locally");
    expect((await list()).map(e => e.cards.length)).toEqual([1, 0]);
    expect(run).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each([["interrupted", "interrupted"], ["prompt", "anki.md in Settings → Agents"]])(
  "keeps completed drafts after %s, retries only queued work and clears approval on edits", async (reason, message) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  const el = document.createElement("div");
  const root = createRoot(el);
  const run = vi.fn().mockResolvedValueOnce({ text: '{"cards":[{"front":"First","back":"1","images":[]}]}' })
    .mockRejectedValueOnce(Object.assign(Error(reason), { reason }))
    .mockResolvedValueOnce({ text: '{"cards":[{"front":"Second","back":"2","images":[]}]}' });
  const ctx = { agents: { run } } as unknown as PluginContext;
  const button = (label: string) => [...el.querySelectorAll("button")].find(b => b.textContent === label)!;
  const click = async (node: HTMLElement) => {
    await act(async () => { node.click(); await list(); });
  };
  try {
    for (const key of ["one", "two"]) await flag({ key, subjectId: key, title: key, question: key, scheme: "A", answer: "", images: [] });
    await act(async () => { root.render(<AnkiPage ctx={ctx} />); });
    await act(async () => { await list(); });
    await click(button("Generate all queued (2)"));
    await act(async () => { await list(); });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect((await list()).map(e => e.cards.length)).toEqual([1, 0]);
    await click(button("Generate cards"));
    await act(async () => { await list(); });
    expect(run.mock.calls.map(call => call[2].subjectId)).toEqual(["one", "two", "two"]);
    const approve = el.querySelector<HTMLInputElement>(".anki-card input")!;
    const download = button("Export approved (.apkg)");
    expect(download.disabled).toBe(true);
    await click(approve);
    expect(download.disabled).toBe(false);
    await act(async () => {
      const input = el.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Revised");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await list();
    });
    expect(approve.checked).toBe(false);
    expect(download.disabled).toBe(true);
    expect((await list())[1]?.cards[0]).toMatchObject({ front: "Revised", approved: false });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("opens the override for the selected question and never substitutes a different subject", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  // jsdom does not implement native dialog methods.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const subjects = ["Maths", "History"].map(id => ({ id, name: id, settings: {} }));
  vi.stubGlobal("harness", {
    "subject:list": async () => ({ ok: true, value: subjects }),
    "provider:list": async () => ({ ok: true, value: [] }),
    "settings:getPluginRoleRouting": async () => ({ ok: true, value: {} }),
  });
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  const click = async (selector: string) => act(async () => { el.querySelector<HTMLButtonElement>(selector)!.click(); });
  try {
    for (const key of ["Archived", "History"]) await flag({ key, subjectId: key, title: key, question: key, scheme: "", answer: "", images: [] });
    await act(async () => root.render(<AnkiPage ctx={{} as PluginContext} />));
    await act(async () => { await list(); });
    await click(".anki-list button:last-child");
    await click(".subject-override");
    expect(el.querySelector<HTMLSelectElement>('select[aria-label="Subject"]')?.value).toBe("History");
    expect(el.querySelector('[aria-label="History · Anki model"]')).toBeTruthy();
    await click("dialog .close-button");
    await click(".anki-list button:first-child");
    await click(".subject-override");
    expect(el.querySelector<HTMLSelectElement>('select[aria-label="Subject"]')?.value).toBe("");
    expect(el.querySelector("dialog .routing-grid")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    el.remove();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
    vi.unstubAllGlobals();
  }
});
