import { SessionStore } from "./session-store.js";
import { appPaths } from "./paths.js";
import { countPdfPages } from "./analysis/pdf-page-count.js";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as digest from "./file-digest.js";
import { COVER_UNIT_ID, type CoverInkSave } from "@shared/cover-preview.js";
import { E } from "@shared/errors.js";
import { pdfObjects, pdfText, PDF, root, store, subjects, subjectId, chooseFor } from "./test-support/session-store-fixture.js";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: vi.fn(fs.copyFile) };
});

describe("session cover preview", () => {
  const png = () => new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64")).buffer;
  async function seed(): Promise<CoverInkSave> {
    const question = await chooseFor("question", "question.pdf");
    const scheme = await chooseFor("scheme", "scheme.pdf");
    const session = await store.create({ subjectId, name: "Cover", pdfs: [
      { slot: "question", selectionId: question!.selectionId }, { slot: "scheme", selectionId: scheme!.selectionId },
    ] });
    return { subjectId, sessionId: session.id, sha256: session.questionPdf!.sha256, expectedRevision: 0,
      pageWidth: 600, pageHeight: 800, rotation: 0, strokes: [{ fragment: { unitId: COVER_UNIT_ID,
        pageNumber: 1, box: [0, 0, 1, 1], width: 600, height: 800 }, points: [{ x: 0.2, y: 0.3, pressure: 0.5 }] }] };
  }

  it("restores saved vector ink and the clean PNG after reopening without analysis; clear has a revision", async () => {
    const request = await seed();
    expect(await store.covers.get(request)).toEqual({ ink: null, thumb: null });
    const thumb = png();
    expect(await store.covers.saveThumb({ ...request, bytes: thumb })).toBe(true);
    const stroke = request.strokes[0]!;
    const ink = await store.covers.saveInk({ ...request, strokes: [stroke,
      { ...stroke, fragment: { ...stroke.fragment, pageNumber: 2, width: 800, height: 600 } }] });
    expect(ink.strokes).toHaveLength(2);
    expect(ink.revision).toBe(1);
    const reopened = new SessionStore(appPaths(root), subjects);
    expect(await reopened.covers.get(request)).toEqual({ ink, thumb });
    const cleared = await reopened.covers.saveInk({ ...request, expectedRevision: ink.revision, strokes: [] });
    expect(cleared.revision).toBe(2);
    expect(await reopened.covers.get(request)).toEqual({ ink: cleared, thumb });
    await expect(reopened.covers.saveInk(request)).rejects.toMatchObject({ code: E.CONFLICT });
    const files = await readdir(join(root, "subjects", subjectId, "sessions", request.sessionId));
    expect(files.sort()).toEqual(["cover-ink.json", "cover-thumb.json", "cover-thumb.png", "question.pdf", "scheme.pdf", "session.json"]);
  });

  it("rejects malformed input and conflicting simultaneous revisions", async () => {
    const request = await seed();
    const stroke = request.strokes[0]!;
    for (const bad of [
      { ...request, subjectId: "../other" }, { ...request, pageWidth: Infinity }, { ...request, rotation: 45 },
      { ...request, strokes: [{ ...stroke, fragment: { ...stroke.fragment, pageNumber: 0 } }] },
      { ...request, pageWidth: 601 }, { ...request, pageHeight: 801 },
      { ...request, strokes: [{ ...stroke, fragment: { ...stroke.fragment, unitId: "question" } }] },
      { ...request, strokes: [{ ...stroke, fragment: { ...stroke.fragment, box: [0, 0, 0.5, 0.5] } }] },
      { ...request, strokes: [{ ...stroke, points: [{ x: 2, y: 0.5 }] }] },
    ]) await expect(store.covers.saveInk(bad as CoverInkSave)).rejects.toMatchObject({ code: E.INVALID });
    expect(await store.covers.saveThumb({ ...request, bytes: png().slice(0, -1) })).toBe(false);
    expect(await store.covers.saveThumb({ ...request, bytes: new ArrayBuffer(512 * 1024 + 1) })).toBe(false);
    const writes = await Promise.allSettled([store.covers.saveInk(request), store.covers.saveInk(request)]);
    expect(writes.map(r => r.status)).toEqual(["fulfilled", "rejected"]);
    expect((await store.covers.get(request)).ink?.revision).toBe(1);
  });

  it.each([
    ["question", "damaged"], ["scheme", "damaged"], ["question", "locked"], ["scheme", "locked"], ["question", "broken first page"], ["scheme", "broken first page"],
  ] as const)("rejects a %s replacement that is %s without changing either slot, metadata or cover notes", async (slot, kind) => {
    const request = await seed();
    const ink = await store.covers.saveInk(request);
    const thumb = png();
    await store.covers.saveThumb({ ...request, bytes: thumb });
    const dir = join(root, "subjects", subjectId, "sessions", request.sessionId);
    const manifest = await readFile(join(dir, "session.json"));
    const before = (await readdir(dir)).sort();
    const candidate = join(root, "candidate.pdf");
    const bytes = kind === "damaged" ? "%PDF-1.4\nAn interrupted PDF export."
      : kind === "broken first page" ? pdfText.replace(pdfObjects[2]!, "42".padEnd(pdfObjects[2]!.length))
      : Buffer.from(await readFile(new URL("./test-support/locked-empty-page.pdf.base64", import.meta.url), "utf8"), "base64");
    await writeFile(candidate, bytes);
    if (kind === "broken first page") {
      // Keep the xref offsets valid. PDF.js opens a one-page catalogue but
      // cannot load the referenced integer as a page.
      expect(await countPdfPages(candidate)).toBe(1);
      expect(await countPdfPages(candidate, { requireFirstPage: true })).toBeNull();
    }
    const picked = await store.pickPdf(slot, async () => candidate);
    await expect(store.setPdf({ ...request, slot, selectionId: picked!.selectionId }))
      .rejects.toMatchObject({ code: E.INVALID, message: expect.stringContaining("could not be opened") });
    expect(await readFile(join(dir, "session.json"))).toEqual(manifest);
    expect(await readFile(join(dir, "question.pdf"))).toEqual(PDF);
    expect(await readFile(join(dir, "scheme.pdf"))).toEqual(PDF);
    expect((await readdir(dir)).sort()).toEqual(before);
    const reopened = new SessionStore(appPaths(root), subjects);
    expect(await reopened.covers.get(request)).toEqual({ ink, thumb });
  });

  it("preserves cover across scheme changes and rejects stale writes after question replacement or removal", async () => {
    const request = await seed();
    const ink = await store.covers.saveInk(request);
    const thumb = png();
    await store.covers.saveThumb({ ...request, bytes: thumb });
    const otherPath = join(root, "replacement.pdf");
    await writeFile(otherPath, Buffer.concat([PDF, Buffer.from("\n% replacement\n")]));
    const schemeSelection = await store.registerSelectionForTest("scheme", otherPath);
    await store.setPdf({ ...request, slot: "scheme", selectionId: schemeSelection });
    expect(await store.covers.get(request)).toEqual({ ink, thumb });
    const questionSelection = await store.registerSelectionForTest("question", otherPath);
    const replacement = store.setPdf({ ...request, slot: "question", selectionId: questionSelection });
    const delayedInk = store.covers.saveInk({ ...request, expectedRevision: ink.revision });
    const delayedThumb = store.covers.saveThumb({ ...request, bytes: thumb });
    const updated = await replacement;
    await expect(delayedInk).rejects.toMatchObject({ code: E.CONFLICT });
    expect(await delayedThumb).toBe(false);
    expect(await store.covers.get(request)).toEqual({ ink: null, thumb: null });
    const next = { ...request, sha256: updated.questionPdf!.sha256 };
    expect(await store.covers.get(next)).toEqual({ ink: null, thumb: null });
    await store.covers.saveInk(next);
    await store.covers.saveThumb({ ...next, bytes: thumb });
    await store.removePdf({ ...next, slot: "question" });
    expect(await store.covers.get(next)).toEqual({ ink: null, thumb: null });
    await expect(store.covers.saveInk({ ...next, expectedRevision: 1 })).rejects.toMatchObject({ code: E.CONFLICT });
    expect(await store.covers.saveThumb({ ...next, bytes: thumb })).toBe(false);
  });

  it("does not recreate session or subject folders after deletion", async () => {
    const request = await seed();
    await store.covers.saveInk(request);
    const deletion = store.remove(subjectId, request.sessionId);
    const lateWrite = store.covers.saveInk({ ...request, expectedRevision: 1 });
    await deletion;
    await expect(lateWrite).rejects.toMatchObject({ code: E.CONFLICT });
    expect(await readdir(join(root, "subjects", subjectId, "sessions"))).toEqual([]);
    const next = await seed();
    const subjectDeletion = store.covers.mutate(() => subjects.remove(subjectId));
    const delayed = store.covers.saveThumb({ ...next, bytes: png() });
    await subjectDeletion;
    expect(await delayed).toBe(false);
    expect(await store.covers.get(next)).toEqual({ ink: null, thumb: null });
    expect(await readdir(join(root, "subjects"))).not.toContain(subjectId);
  });

  it("cache clear preserves ink and even a same-hash question replacement clears the cover", async () => {
    const request = await seed();
    const ink = await store.covers.saveInk(request);
    const thumb = png();
    await store.covers.saveThumb({ ...request, bytes: thumb });
    await store.covers.clearThumbs();
    expect(await store.covers.get(request)).toEqual({ ink, thumb: null });
    await store.covers.saveThumb({ ...request, bytes: thumb });
    const selection = await store.registerSelectionForTest("question", join(root, "question.pdf"));
    const replaced = await store.setPdf({ ...request, slot: "question", selectionId: selection });
    expect(replaced.questionPdf?.sha256).toBe(request.sha256);
    expect(await store.covers.get(request)).toEqual({ ink: null, thumb: null });
  });
});
