import { createHash, randomBytes } from "node:crypto";
import { access, copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, basename } from "node:path";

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
  await ensureDir(dirname(path));
  const temp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

export async function sha256File(path: string): Promise<string> {
  const data = await readFile(path);
  return createHash("sha256").update(data).digest("hex");
}

export async function pdfInfo(path: string): Promise<{ bytes: number; sha256: string; fileName: string }> {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(5);
    await file.read(header, 0, 5, 0);
    if (header.toString("ascii") !== "%PDF-") {
      throw Object.assign(new Error("File does not begin with %PDF-"), { code: "E_NOT_A_PDF" });
    }
  } finally {
    await file.close();
  }
  const metadata = await stat(path);
  return { bytes: metadata.size, sha256: await sha256File(path), fileName: basename(path) };
}

export async function copyAtomic(source: string, destination: string): Promise<void> {
  await ensureDir(dirname(destination));
  const temp = `${destination}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await copyFile(source, temp);
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}
