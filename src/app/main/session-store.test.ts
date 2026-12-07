import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackTempDir } from "./test-support/temp-dirs.js";

// The native file dialog is the only Electron surface this module touches.
// Everything else — validation, copy, pairing, manifest — is exercised for real.
let dialogResult: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] };

vi.mock("electron", () => ({
  dialog: {
    showOpenDialog: () => Promise.resolve(dialogResult),
  },
}));

const { appPaths } = await import("./paths.js");
const { SessionStore } = await import("./session-store.js");
const { SubjectStore } = await import("./subject-store.js");

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

let root: string;
let store: InstanceType<typeof SessionStore>;
let subjects: InstanceType<typeof SubjectStore>;
let subjectId: string;
const window = {} as never;

beforeEach(async () => {
  root = await trackTempDir("spm-session-");
  const paths = appPaths(root);
  subjects = new SubjectStore(paths);
  store = new SessionStore(paths, subjects);
  subjectId = (await subjects.create("Biology (SPM)")).id;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function choose(fileName: string) {
  const path = join(root, fileName);
  await writeFile(path, PDF);
  dialogResult = { canceled: false, filePaths: [path] };
  return path;
}

async function chooseFor(slot: "question" | "scheme", fileName: string) {
  await choose(fileName);
  return store.pickPdf(window, slot);
}

describe("session creation", () => {
  it("copies both PDFs into the session folder and records the pair", async () => {
    const question = await chooseFor("question", "question-paper.pdf");
    const scheme = await chooseFor("scheme", "answer-scheme.pdf");
    expect(question?.fileName).toBeTruthy();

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
    dialogResult = { canceled: false, filePaths: [path] };
    const first = await store.pickPdf(window, "question");
    const second = await store.pickPdf(window, "scheme");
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
    dialogResult = { canceled: false, filePaths: [path] };
    await expect(store.pickPdf(window, "question")).rejects.toThrow(/PDF/);
  });

  it("rejects a file without a PDF header", async () => {
    const path = join(root, "fake.pdf");
    await writeFile(path, "not really a pdf");
    dialogResult = { canceled: false, filePaths: [path] };
    await expect(store.pickPdf(window, "question")).rejects.toThrow(/PDF/);
  });

  it("returns null when the dialog is cancelled", async () => {
    dialogResult = { canceled: true, filePaths: [] };
    expect(await store.pickPdf(window, "question")).toBeNull();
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
