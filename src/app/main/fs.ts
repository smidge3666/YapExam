import { randomBytes } from "node:crypto";
import { access, copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, basename, extname } from "node:path";
import { sha256File } from "./file-digest.js";

export { sha256File };

/** Generate the path-safe ID shape required by docs/architecture.md. */
export function newId(): string {
  return randomBytes(16).toString("hex");
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/** Parse JSON, returning a fallback for a missing file only. */
export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(path, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

/** Atomic JSON replacement: old or new, never a partially written document. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function writeTextAtomic(path: string, text: string): Promise<void> {
  await ensureDir(dirname(path));
  const temp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temp, text, { encoding: "utf8", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

export const MAX_PDF_BYTES = 200 * 1024 * 1024;

/** Selection needs only metadata. Repeat on the private copy before publishing it. */
async function inspectPdf(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile())
      throw Object.assign(new Error("Choose a regular PDF file"), { code: "E_NOT_A_PDF" });
    const { size, dev, ino, mtimeMs, ctimeMs } = info;
    if (size > MAX_PDF_BYTES)
      throw Object.assign(new Error("PDF must be smaller than 200 MB"), { code: "E_PDF_TOO_LARGE" });
    const header = Buffer.alloc(5);
    const { bytesRead } = await file.read(header, 0, 5, 0);
    if (bytesRead !== 5 || header.toString("latin1") !== "%PDF-")
      throw Object.assign(new Error("File does not begin with %PDF-"), { code: "E_NOT_A_PDF" });
    return { bytes: size, dev, ino, mtimeMs, ctimeMs };
  } finally {
    await file.close();
  }
}

export async function pdfInfo(path: string) {
  if (extname(path).toLowerCase() !== ".pdf")
    throw Object.assign(new Error("Choose a PDF file"), { code: "E_NOT_A_PDF" });
  return { ...await inspectPdf(path), path, fileName: basename(path) };
}

/** Native copy reopens the path. Check it against the same import-time
 * fingerprint used to distinguish the two slots before publishing. */
export async function copyPdfAtomic(source: Awaited<ReturnType<typeof pdfInfo>>, destination: string, validateCopy?: (path: string) => Promise<void>) {
  const temp = `${destination}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await copyFile(source.path, temp);
    const { bytes } = await inspectPdf(temp);
    const after = await stat(source.path);
    if (!after.isFile() || source.dev !== after.dev || source.ino !== after.ino ||
        source.mtimeMs !== after.mtimeMs || source.ctimeMs !== after.ctimeMs ||
        source.bytes !== after.size || source.bytes !== bytes)
      throw Object.assign(new Error("PDF changed during import. Choose it again."), { code: "E_INVALID" });
    await validateCopy?.(temp);
    const sha256 = await sha256File(temp);
    await rename(temp, destination);
    return { bytes, sha256 };
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
