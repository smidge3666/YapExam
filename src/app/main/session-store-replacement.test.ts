import { createHash } from "node:crypto";
import { copyFile, link, readFile, readdir, rm, truncate, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as digest from "./file-digest.js";
import { PDF, root, store, subjects, subjectId, choose, chooseFor } from "./test-support/session-store-fixture.js";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: vi.fn(fs.copyFile) };
});

describe("Copy integrity and replacement", () => {
  it("rechecks size and signature, then hashes the installed copy across digest chunks", async () => {
    const path = await choose("edit.pdf");
    const q = await store.pickPdf("question", async () => path);
    const scheme = await chooseFor("scheme", "scheme.pdf");
    const create = () => store.create({ subjectId, name: "Edited", pdfs: [
      { slot: "question", selectionId: q!.selectionId }, { slot: "scheme", selectionId: scheme!.selectionId },
    ] });
    await truncate(path, 200 * 1024 * 1024 + 1);
    await expect(create()).rejects.toMatchObject({ code: "E_PDF_TOO_LARGE" });
    await writeFile(path, "not a pdf");
    await expect(create()).rejects.toMatchObject({ code: "E_NOT_A_PDF" });
    const edited = Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 17, 41)]);
    await writeFile(path, edited);
    const session = await create();
    expect(session.questionPdf).toMatchObject({
      bytes: edited.length, sha256: createHash("sha256").update(edited).digest("hex"),
    });
  });

  it("does no full hash on selection and joins both copies before failed import cleanup", async () => {
    const original = digest.sha256File;
    const hash = vi.spyOn(digest, "sha256File");
    try {
      const q = await chooseFor("question", "q.pdf");
      const s = await chooseFor("scheme", "s.pdf");
      expect(hash).not.toHaveBeenCalled();
      let schemeDone = false;
      hash.mockImplementation(async path => {
        if (path.includes("question.pdf.")) throw new Error("read failed");
        const value = await original(path);
        schemeDone = true;
        return value;
      });
      await expect(store.create({ subjectId, name: "Failure", pdfs: [
        { slot:"question", selectionId:q!.selectionId }, { slot:"scheme", selectionId:s!.selectionId },
      ] })).rejects.toThrow("read failed");
      expect(hash).toHaveBeenCalledTimes(2);
      expect(schemeDone).toBe(true);
      expect(await readdir(join(root, "subjects", subjectId, "sessions"))).toEqual([]);
    } finally { hash.mockRestore(); }
  });

  // Change a real source between the import-time inspection and the path-based copy.
  // The short-copy case leaves the source intact and a valid header in the private file.
  function disruptCopy(path: string, other: string, fault: "swap" | "truncate" | "short copy") {
    const copy = vi.mocked(copyFile);
    const original = copy.getMockImplementation()!;
    const finished: string[] = [];
    copy.mockImplementation(async (source, target, mode) => {
      if (source === path) {
        if (fault === "swap") {
          await unlink(path);
          await link(other, path);
        } else if (fault === "truncate") await truncate(path, 10);
      }
      await original(source, target, mode);
      if (source === path && fault === "short copy") await truncate(target, 10);
      finished.push(String(source));
    });
    return finished;
  }

  it.each(["swap", "truncate", "short copy"] as const)("drains both copies and removes a failed session on %s", async fault => {
    const question = await choose("q.pdf");
    const scheme = await choose("s.pdf");
    const q = await store.registerSelectionForTest("question", question);
    const s = await store.registerSelectionForTest("scheme", scheme);
    const finished = disruptCopy(question, scheme, fault);
    await expect(store.create({ subjectId, name: "Changed", pdfs: [
      { slot: "question", selectionId: q }, { slot: "scheme", selectionId: s },
    ] })).rejects.toThrow(/changed during import/);
    expect(finished.sort()).toEqual([question, scheme]);
    expect(await readdir(join(root, "subjects", subjectId, "sessions"))).toEqual([]);
    expect((await subjects.get(subjectId))?.sessionCount).toBe(0);
  });

  it.each(["swap", "truncate", "short copy"] as const)("keeps the slot and manifest intact on replacement %s", async fault => {
    const q = await chooseFor("question", "q.pdf");
    const s = await chooseFor("scheme", "s.pdf");
    const session = await store.create({ subjectId, name: "Original", pdfs: [
      { slot: "question", selectionId: q!.selectionId }, { slot: "scheme", selectionId: s!.selectionId },
    ] });
    const dir = join(root, "subjects", subjectId, "sessions", session.id);
    const manifest = await readFile(join(dir, "session.json"));
    const replacement = await choose("replacement.pdf");
    const other = await choose("other.pdf");
    await writeFile(other, PDF.toString().replace("1.4", "1.7"));
    const selectionId = await store.registerSelectionForTest("question", replacement);
    disruptCopy(replacement, other, fault);
    await expect(store.setPdf({ subjectId, sessionId: session.id, slot: "question", selectionId }))
      .rejects.toThrow(/changed during import/);
    expect(await readFile(join(dir, "question.pdf"))).toEqual(PDF);
    expect(await readFile(join(dir, "session.json"))).toEqual(manifest);
    expect((await readdir(dir)).sort()).toEqual(["question.pdf", "scheme.pdf", "session.json"]);
  });
});

it("does not discard a staged PDF while its import is copying", async () => {
  const qPath = await choose("in-flight.pdf");
  const release = vi.fn(async () => { await rm(qPath); });
  const question = await store.pickPdf("question", async () => ({ path: qPath, fileName: "Q.pdf", release }));
  const scheme = await chooseFor("scheme", "untouched.pdf");
  const real = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  let resume!: () => void;
  let entered!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  const copying = new Promise<void>(resolve => { entered = resolve; });
  vi.mocked(copyFile).mockImplementation(async (from, to, flags) => {
    if (from === qPath) { entered(); await held; }
    return real.copyFile(from, to, flags);
  });

  const importing = store.create({ subjectId, name: "Reserved pick", pdfs: [
    { slot: "question", selectionId: question!.selectionId },
    { slot: "scheme", selectionId: scheme!.selectionId },
  ] });
  try {
    await copying;
    await store.discardPdfPick(question!.selectionId);
    expect(release).not.toHaveBeenCalled();
    expect(await readFile(qPath)).toEqual(PDF);
  } finally { resume(); }
  const saved = await importing;
  expect(release).toHaveBeenCalledTimes(1);
  expect(await readFile(join(root, "subjects", subjectId, "sessions", saved.id, "question.pdf"))).toEqual(PDF);
  await expect(readFile(qPath)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(join(root, "untouched.pdf"))).toEqual(PDF);
});

it("prunes expired idle picks but keeps the active copy and desktop originals", async () => {
  const desktop = await choose("untouched-original.pdf");
  const stale = await choose("idle-stage.pdf");
  const inUse = await choose("active-stage.pdf");
  const keep = vi.fn(async () => { await rm(inUse); });
  const release = vi.fn(async () => { await rm(stale); });
  await store.pickPdf("question", async () => ({ path: stale, fileName: "Stale.pdf", release }));
  const q = (await store.pickPdf("question", async () => ({ path: inUse, fileName: "Active.pdf", release: keep })))!;
  const s = (await chooseFor("scheme", "scheme-source.pdf"))!;
  await store.pickPdf("question", async () => desktop);
  let enter!: () => void, resume!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const held = new Promise<void>(resolve => { resume = resolve; });
  const real = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(copyFile).mockImplementation(async (from, to, flags) => {
    if (from === inUse) { enter(); await held; }
    return real.copyFile(from, to, flags);
  });
  const creating = store.create({ subjectId, name: "Held", pdfs: [
    { slot: "question", selectionId: q.selectionId }, { slot: "scheme", selectionId: s.selectionId },
  ] });
  await entered;
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
  try {
    const latest = await store.pickPdf("question", async () => desktop);
    await store.discardPdfPick(latest!.selectionId);
    expect(release).toHaveBeenCalledOnce();
    expect(keep).not.toHaveBeenCalled();
    expect(await readFile(desktop)).toEqual(PDF);
  } finally { now.mockRestore(); resume(); }
  await creating;
  expect(keep).toHaveBeenCalledOnce();
});

it("leaves the existing PDF and an explicit discard releases only the rejected staged replacement", async () => {
  const q = (await chooseFor("question", "q-original.pdf"))!;
  const s = (await chooseFor("scheme", "s-original.pdf"))!;
  const session = await store.create({ subjectId, name: "Keep existing", pdfs: [
    { slot: "question", selectionId: q.selectionId }, { slot: "scheme", selectionId: s.selectionId },
  ] });
  const path = await choose("replace-stage.pdf");
  const pick = (await store.pickPdf("question", async () => ({ path, fileName: "Replace.pdf", release: async () => rm(path) })))!;
  await writeFile(path, "not a PDF");
  await expect(store.setPdf({ subjectId, sessionId: session.id, slot: "question", selectionId: pick.selectionId })).rejects.toThrow();
  expect(await readFile(path, "utf8")).toBe("not a PDF");
  await store.discardPdfPick(pick.selectionId);
  await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(join(root, "subjects", subjectId, "sessions", session.id, "question.pdf"))).toEqual(PDF);
  const original = join(root, "q-original.pdf");
  const desktop = await store.pickPdf("question", async () => original);
  await store.setPdf({ subjectId, sessionId: session.id, slot: "question", selectionId: desktop!.selectionId });
  await store.discardPdfPick(desktop!.selectionId);
  expect(await readFile(original)).toEqual(PDF);
});
