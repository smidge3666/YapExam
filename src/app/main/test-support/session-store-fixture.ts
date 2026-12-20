import { copyFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { trackTempDir } from "../test-support/temp-dirs.js";

// Inject the selected path; validation, copy, pairing and manifest are exercised for real.
const { appPaths } = await import("../paths.js");
const { SessionStore } = await import("../session-store.js");
const { SubjectStore } = await import("../subject-store.js");

// Small real one-page PDF. Replacement now exercises the actual page tree.
export const pdfObjects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>"];
export let pdfText = "%PDF-1.4\n";
const offsets = pdfObjects.map((body, index) => {
  const offset = pdfText.length;
  pdfText += `${index + 1} 0 obj\n${body}\nendobj\n`;
  return offset;
});
const xref = pdfText.length;
pdfText += "xref\n0 4\n0000000000 65535 f \n" + offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("");
pdfText += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
export const PDF = Buffer.from(pdfText);

export let root: string;
export let store: InstanceType<typeof SessionStore>;
export let subjects: InstanceType<typeof SubjectStore>;
export let subjectId: string;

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

export async function choose(fileName: string) {
  const path = join(root, fileName);
  await writeFile(path, PDF);
  return path;
}

export async function chooseFor(slot: "question" | "scheme", fileName: string) {
  const path = await choose(fileName);
  return store.pickPdf(slot, async () => path);
}
