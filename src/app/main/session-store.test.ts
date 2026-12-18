import { createHash } from "node:crypto";
import { copyFile, link, readFile, readdir, rm, truncate, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as digest from "./file-digest.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { COVER_UNIT_ID, type CoverInkSave } from "@shared/cover-preview.js";
import { E } from "@shared/errors.js";

vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: vi.fn(fs.copyFile) };
});

// Inject the selected path; validation, copy, pairing and manifest are exercised for real.
const { appPaths } = await import("./paths.js");
const { SessionStore } = await import("./session-store.js");
const { SubjectStore } = await import("./subject-store.js");
const { countPdfPages } = await import("./analysis/pdf-page-count.js");

// Small real one-page PDF. Replacement now exercises the actual page tree.
const pdfObjects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>"];
let pdfText = "%PDF-1.4\n";
const offsets = pdfObjects.map((body, index) => {
  const offset = pdfText.length;
  pdfText += `${index + 1} 0 obj\n${body}\nendobj\n`;
  return offset;
});
const xref = pdfText.length;
pdfText += "xref\n0 4\n0000000000 65535 f \n" + offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("");
pdfText += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
const PDF = Buffer.from(pdfText);

let root: string;
let store: InstanceType<typeof SessionStore>;
let subjects: InstanceType<typeof SubjectStore>;
let subjectId: string;

beforeEach(async () => {
  root = await trackTempDir("spm-session-");
  const paths = appPaths(root);
  subjects = new SubjectStore(paths);
  store = new SessionStore(paths, subjects);
  subjectId = (await subjects.create("Biology (SPM)")).id;
});

afterEach(async () => {
  vi.mocked(copyFile).mockReset();
  await rm(root, { recursive: true, force: true });
});

async function choose(fileName: string) {
  const path = join(root, fileName);
  await writeFile(path, PDF);
  return path;
}

async function chooseFor(slot: "question" | "scheme", fileName: string) {
  const path = await choose(fileName);
  return store.pickPdf(slot, async () => path);
}

describe("session creation", () => {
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
