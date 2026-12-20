import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as digest from "./file-digest.js";
import { PDF, root, store, subjects, subjectId, choose, chooseFor } from "./test-support/session-store-fixture.js";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: vi.fn(fs.copyFile) };
});

describe("Session imports and deletion", () => {
  it("copies both PDFs into the session folder and records the pair", async () => {
    const question = await chooseFor("question", "question-paper.pdf");
    const scheme = await chooseFor("scheme", "answer-scheme.pdf");
    expect(question?.fileName).toBe("question-paper.pdf");

    // The renderer never sees a path — only a token and a display name.
    expect(question).not.toHaveProperty("path");
    expect(question).toHaveProperty("selectionId");

    const session = await store.create({
      subjectId,
      name: "2023 Trial Paper 2",
      pdfs: [
        { slot: "question", selectionId: question!.selectionId },
        { slot: "scheme", selectionId: scheme!.selectionId },
      ],
    });

    expect(session.pairing).toBe("unknown");
    expect(session.pairingNote).toBeNull();
    expect(session.questionPdf?.fileName).toBe("question.pdf");
    expect(session.schemePdf?.fileName).toBe("scheme.pdf");

    const files = await readdir(join(root, "subjects", subjectId, "sessions", session.id));
    expect(files.sort()).toEqual(["question.pdf", "scheme.pdf", "session.json"]);

    const copied = await readFile(join(root, "subjects", subjectId, "sessions", session.id, "question.pdf"));
    expect(copied.equals(PDF)).toBe(true);

    // The manifest must not retain the user's original path.
    const manifest = await readFile(
      join(root, "subjects", subjectId, "sessions", session.id, "session.json"),
      "utf8",
    );
    expect(manifest).not.toContain(question!.selectionId);
    expect(manifest).not.toContain(root);
  });

  it("returns the mobile display name without using it as a source or destination path", async () => {
    const path = await choose("00000000-0000-4000-8000-000000000000.pdf");
    const question = await store.pickPdf("question", async () => ({ path, fileName: "Kertas Percubaan 化学.PDF" }));
    const scheme = await chooseFor("scheme", "scheme-original.pdf");
    expect(question).toEqual({ selectionId: expect.any(String), fileName: "Kertas Percubaan 化学.PDF", bytes: PDF.length });
    const session = await store.create({
      subjectId, name: question!.fileName.replace(/\.pdf$/i, ""),
      pdfs: [{ slot: "question", selectionId: question!.selectionId }, { slot: "scheme", selectionId: scheme!.selectionId }],
    });
    expect(session.name).toBe("Kertas Percubaan 化学");
    expect(session.questionPdf?.fileName).toBe("question.pdf");
    expect(await readFile(join(root, "subjects", subjectId, "sessions", session.id, "question.pdf"))).toEqual(PDF);
    expect(await readFile(path)).toEqual(PDF);
  });

  it("falls back to the source filename when the picker display name is blank", async () => {
    const path = await choose("staged.pdf");
    for (const fileName of ["", " \t "]) {
      expect(await store.pickPdf("question", async () => ({ path, fileName })))
        .toMatchObject({ fileName: "staged.pdf", bytes: PDF.length });
    }
    expect(await store.pickPdf("question", async () => ({ path, fileName: " Trial.pdf " })))
      .toMatchObject({ fileName: "Trial.pdf" });
  });

  it("does not guess slots or warn from filenames", async () => {
    const question = await chooseFor("question", "scheme-one.pdf");
    const scheme = await chooseFor("scheme", "scheme-two.pdf");
    const session = await store.create({
      subjectId,
      name: "Mislabelled",
      // Names chosen so both files look like schemes.
      pdfs: [
        { slot: "question", selectionId: question!.selectionId },
        { slot: "scheme", selectionId: scheme!.selectionId },
      ],
    });
    expect(session.pairing).toBe("unknown");
    expect(session.pairingNote).toBeNull();
  });

  it("renames the manifest only, retaining session identity and files", async () => {
    const question = await chooseFor("question", "question-paper.pdf");
    const scheme = await chooseFor("scheme", "answer-scheme.pdf");
    const original = await store.create({ subjectId, name: "Original", pdfs: [
      { slot: "question", selectionId: question!.selectionId }, { slot: "scheme", selectionId: scheme!.selectionId },
    ] });
    await expect(store.rename(subjectId, original.id, "  Renamed  ")).resolves.toEqual({ ...original, name: "Renamed" });
    await expect(store.list(subjectId)).resolves.toEqual([{ ...original, name: "Renamed" }]);
    await expect(store.rename(subjectId, original.id, " ")).rejects.toThrow("Session name is required");
    expect(await readFile(join(root, "subjects", subjectId, "sessions", original.id, "question.pdf"))).toEqual(PDF);
    expect((await subjects.get(subjectId))?.sessionCount).toBe(1);
  });

  it("rejects a duplicate slot", async () => {
    const question = await chooseFor("question", "question.pdf");
    await expect(
      store.create({
        subjectId,
        name: "Duplicate",
        pdfs: [
          { slot: "question", selectionId: question!.selectionId },
          { slot: "question", selectionId: question!.selectionId },
        ],
      }),
    ).rejects.toThrow(/only once/);
  });

  it("rejects a selection whose slot does not match", async () => {
    const question = await chooseFor("question", "question.pdf");
    await expect(
      store.create({
        subjectId,
        name: "Wrong slot",
        pdfs: [
          { slot: "scheme", selectionId: question!.selectionId },
          { slot: "scheme", selectionId: question!.selectionId },
        ],
      }),
    ).rejects.toThrow(/expired|Choose/);
  });

  it("rejects the same file chosen for both slots", async () => {
    const path = await choose("paper.pdf");
    const first = await store.pickPdf("question", async () => path);
    const second = await store.pickPdf("scheme", async () => path);
    await expect(
      store.create({
        subjectId,
        name: "Same file",
        pdfs: [
          { slot: "question", selectionId: first!.selectionId },
          { slot: "scheme", selectionId: second!.selectionId },
        ],
      }),
    ).rejects.toThrow(/different files/);
  });

  it("rejects a non-PDF file", async () => {
    const path = join(root, "notes.txt");
    await writeFile(path, "hello");
    await expect(store.pickPdf("question", async () => path)).rejects.toThrow(/PDF/);
  });

  it("rejects a file without a PDF header", async () => {
    const path = join(root, "fake.pdf");
    await writeFile(path, "not really a pdf");
    await expect(store.pickPdf("question", async () => path)).rejects.toThrow(/PDF/);
  });

  it("returns null when the dialog is cancelled", async () => {
    expect(await store.pickPdf("question", async () => null)).toBeNull();
  });

  it("deletes a session folder and decrements the subject count", async () => {
    const question = await chooseFor("question", "question.pdf");
    const scheme = await chooseFor("scheme", "scheme.pdf");
    const session = await store.create({
      subjectId,
      name: "Delete me",
      pdfs: [
        { slot: "question", selectionId: question!.selectionId },
        { slot: "scheme", selectionId: scheme!.selectionId },
      ],
    });

    await store.remove(subjectId, session.id);
    expect(await store.list(subjectId)).toHaveLength(0);
    expect((await subjects.get(subjectId))?.sessionCount).toBe(0);
  });

  it("does not recreate a deleted subject on a stale explorer read", async () => {
    await subjects.remove(subjectId);
    expect(await store.list(subjectId)).toEqual([]);
    expect(await readdir(join(root, "subjects"))).not.toContain(subjectId);
  });
});
