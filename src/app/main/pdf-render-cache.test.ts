import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { PDF_RENDER_CACHE_SIGNATURE, type PdfRenderCacheKey, type PdfRenderCachePage } from "@shared/pdf-render-cache.js";
import { appPaths, pdfRenderCacheFile, sessionDir, sessionFile, sessionPdfFile } from "./paths.js";
import { PdfRenderCache } from "./pdf-render-cache.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

const subjectId = "a".repeat(32), sessionId = "b".repeat(32);
const pdf = Buffer.from("%PDF-1.4\noriginal source\n%%EOF");
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const sha256 = hash(pdf);
const page = (pageNumber = 1, slot: "question" | "scheme" = "question"): PdfRenderCachePage =>
  ({ subjectId, sessionId, slot, sha256, signature: PDF_RENDER_CACHE_SIGNATURE, pageNumber, rotation: 0 });
const key = (pageNumber = 1, pixelWidth = 5, pixelHeight = 5, slot: "question" | "scheme" = "question"): PdfRenderCacheKey =>
  ({ ...page(pageNumber, slot), pixelWidth, pixelHeight });

function png(width: number, height: number): ArrayBuffer {
  const chunk = (type: string, data: Buffer) => {
    const name = Buffer.from(type);
    const result = Buffer.alloc(12 + data.length);
    result.writeUInt32BE(data.length, 0);
    name.copy(result, 4);
    data.copy(result, 8);
    result.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length);
    return result;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(height * (1 + 4 * width)))),
    chunk("IEND", Buffer.alloc(0)),
  ])).buffer;
}
async function fixture(limit?: number) {
  const paths = appPaths(await trackTempDir("yapexam-render-cache-"));
  const source = sessionPdfFile(paths, subjectId, sessionId, "question");
  const manifest = sessionFile(paths, subjectId, sessionId);
  const ref = (slot: string) => ({ fileName: slot + ".pdf", sha256, bytes: pdf.length });
  const session = { id: sessionId, subjectId, questionPdf: ref("question"), schemePdf: ref("scheme") };
  await mkdir(sessionDir(paths, subjectId, sessionId), { recursive: true });
  await writeFile(source, pdf);
  await writeFile(sessionPdfFile(paths, subjectId, sessionId, "scheme"), pdf);
  await writeFile(manifest, JSON.stringify(session));
  const fault = vi.fn();
  const cache = new PdfRenderCache(paths, fault, limit);
  const put = async (k: PdfRenderCacheKey, bytes = png(k.pixelWidth, k.pixelHeight)) =>
    cache.write({ key: k, bytes, epoch: (await cache.usage()).epoch });
  return { paths, source, manifest, session, fault, cache, put };
}

describe("persistent display cache", () => {
  it("restores original PNG bytes after restart and keeps identical PDFs in distinct slots", async () => {
    const { paths, cache, put, fault } = await fixture();
    const q = key(), s = key(1, 5, 5, "scheme");
    const bytes = png(5, 5);
    expect(await put(q, bytes)).toBe(true);
    expect(await put(s, bytes)).toBe(true);
    expect(pdfRenderCacheFile(paths, q)).not.toBe(pdfRenderCacheFile(paths, s));
    expect(await cache.usage()).toMatchObject({ usedBytes: bytes.byteLength * 2 });
    const reopened = new PdfRenderCache(paths, fault);
    const found = await reopened.lookup({ page: page() });
    expect(found.entries).toEqual([{ key: q, bytes: bytes.byteLength }]);
    expect(await reopened.read({ key: q, epoch: found.epoch })).toEqual(bytes);
    expect((await reopened.lookup({ page: page(1, "scheme") })).entries[0]?.key).toEqual(s);
    expect(fault).not.toHaveBeenCalled();
  });

  it("rejects malformed requests, foreign source hashes, oversized dimensions and mismatching PNG dimensions", async () => {
    const { cache, put } = await fixture();
    expect(await put({ ...key(), pixelWidth: 8_000_001 }, png(5,5))).toBe(false);
    expect(await put({ ...key(), pixelWidth: 4000, pixelHeight: 4000 }, png(5, 5))).toBe(false);
    expect(await put({ ...key(), sha256: "f".repeat(64) })).toBe(false);
    expect(await put({ ...key(), signature: "other" })).toBe(false);
    expect(await put({ ...key(), subjectId: "../" })).toBe(false);
    expect(await put({ ...key(), pageNumber: 0 })).toBe(false);
    expect(await put({ ...key(), rotation: 45 })).toBe(false);
    expect(await put(key(), png(4, 5))).toBe(false);
    expect(await put(key(), new Uint8Array(70).buffer)).toBe(false);
    expect(await cache.write({ key: key(), epoch: 1, bytes: png(5, 5), path: "/anything" })).toBe(false);
    expect((await cache.usage()).usedBytes).toBe(0);
  });

  it("evicts least recently used bytes before reserving a new write", async () => {
    const bytes = png(5, 5);
    const { cache, put, paths } = await fixture(bytes.byteLength * 2);
    expect(await put(key(1), bytes)).toBe(true);
    expect(await put(key(2), bytes)).toBe(true);
    // Persist access order even if wall clock granularity is low.
    const firstPath = pdfRenderCacheFile(paths, key(1)), secondPath = pdfRenderCacheFile(paths, key(2));
    await utimes(firstPath, 10, 10); await utimes(secondPath, 20, 20);
    const reopened = new PdfRenderCache(paths, vi.fn(), bytes.byteLength * 2);
    const lookup = await reopened.lookup({ page: page(1) });
    expect(await reopened.read({ key: key(1), epoch: lookup.epoch })).toEqual(bytes);
    expect(await reopened.write({ key: key(3), epoch: lookup.epoch, bytes })).toBe(true);
    expect((await reopened.lookup({ page: page(1) })).entries).toHaveLength(1);
    expect((await reopened.lookup({ page: page(2) })).entries).toHaveLength(0);
    expect((await reopened.lookup({ page: page(3) })).entries).toHaveLength(1);
    expect((await reopened.usage()).usedBytes).toBe(bytes.byteLength * 2);
  });

  it("retains a baseline and the most recently useful sharp resolution only", async () => {
    const { cache, put } = await fixture();
    const baseline = key(1, 1600, 1), older = key(1, 2400, 1), newest = key(1, 3200, 1);
    expect(await put(baseline)).toBe(true);
    expect(await put(older)).toBe(true);
    expect(await put(newest)).toBe(true);
    expect((await cache.lookup({ page: page() })).entries.map(e => e.key.pixelWidth).sort((a,b) => a-b)).toEqual([1600, 3200]);
  });

  it("recovers interrupted writes and corrupt or orphaned entries without touching the original PDFs", async () => {
    const { paths, source, cache, put, fault } = await fixture();
    expect(await put(key())).toBe(true);
    expect(await put(key(2))).toBe(true);
    const valid = pdfRenderCacheFile(paths, key()), corrupt = pdfRenderCacheFile(paths, key(2));
    await writeFile(corrupt, Buffer.from("truncated"));
    await writeFile(valid + ".abandoned.tmp", Buffer.from("partial"));
    const orphan = pdfRenderCacheFile(paths, { ...key(), sha256: "c".repeat(64) });
    await mkdir(dirname(orphan), { recursive: true });
    await writeFile(orphan, Buffer.from(png(5,5)));
    const reopened = new PdfRenderCache(paths, fault);
    const lookup = await reopened.lookup({ page: page() });
    expect(lookup.entries).toHaveLength(1);
    expect((await reopened.lookup({ page: page(2) })).entries).toHaveLength(0);
    expect(await readdir(dirname(valid))).toEqual([valid.split("/").at(-1)]);
    await expect(readFile(orphan)).rejects.toThrow();
    expect(await readFile(source)).toEqual(pdf);
    // Corruption after reconciliation is a miss and is discarded from accounting.
    await writeFile(valid, Buffer.from("broken"));
    expect(await reopened.read({ key: key(), epoch: lookup.epoch })).toBeNull();
    expect((await reopened.usage()).usedBytes).toBe(0);
    expect(fault).toHaveBeenCalled();
    // Retain original instance only as an illustration of the previous process.
    void cache;
  });

  it("drains writes during clear and refuses a late request carrying the old epoch", async () => {
    const { cache, put, paths, source } = await fixture();
    expect(await put(key())).toBe(true);
    const { epoch } = await cache.lookup({ page: page() });
    const pendingLookup = cache.lookup({ page: page() });
    const pending = cache.write({ key: key(2), epoch, bytes: png(5,5) });
    const cleared = await cache.clear();
    expect(await pending).toBe(false);
    expect(await pendingLookup).toEqual({ epoch, entries: [] });
    expect(cleared.usedBytes).toBe(0);
    expect(cleared.epoch).toBeGreaterThan(epoch);
    expect(await cache.write({ key: key(), epoch, bytes: png(5,5) })).toBe(false);
    await expect(readFile(pdfRenderCacheFile(paths, key()))).rejects.toThrow();
    expect(await readFile(source)).toEqual(pdf);
    expect(await put(key())).toBe(true);
  });

  it("purges only the affected slot on replacement, blocks admission during mutation, and preserves unrelated slots", async () => {
    const { cache, paths, put, source, manifest, session } = await fixture();
    const question = key(), scheme = key(1, 5, 5, "scheme");
    expect(await put(question)).toBe(true);
    expect(await put(scheme)).toBe(true);
    const { epoch } = await cache.lookup({ page: page() });
    const next = Buffer.from(pdf); next[10] = 65;
    const changedHash = hash(next);
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const mutation = cache.mutate({ subjectId, sessionId, slot: "question" }, async () => {
      await blocked;
      await writeFile(source, next);
      await writeFile(manifest, JSON.stringify({ ...session, questionPdf: { ...session.questionPdf, sha256: changedHash } }));
      return changedHash;
    }, x => x);
    expect((await cache.lookup({ page: page() })).entries).toHaveLength(0);
    expect(await cache.write({ key: question, epoch, bytes: png(5,5) })).toBe(false);
    release(); await mutation;
    await expect(readFile(pdfRenderCacheFile(paths, question))).rejects.toThrow();
    expect((await cache.lookup({ page: page(1, "scheme") })).entries).toHaveLength(1);
    expect(await put(question)).toBe(false);
    expect(await put({ ...question, sha256: changedHash })).toBe(true);
    await cache.mutate({ subjectId, sessionId }, () => rm(sessionDir(paths, subjectId, sessionId), { recursive: true }));
    expect((await cache.usage()).usedBytes).toBe(0);
  });

  it("does not expose stale bytes after an incomplete same-size replacement and retains old entries on a harmless failed mutation", async () => {
    const { cache, source, put, paths } = await fixture();
    expect(await put(key())).toBe(true);
    await expect(cache.mutate({ subjectId, sessionId, slot: "question" }, async () => { throw new Error("selection expired"); })).rejects.toThrow("selection expired");
    expect((await cache.lookup({ page: page() })).entries).toHaveLength(1);
    await expect(cache.mutate({ subjectId, sessionId, slot: "question" }, async () => {
      const next = Buffer.from(pdf); next[10] = 65;
      await writeFile(source, next);
      throw new Error("manifest failed");
    })).rejects.toThrow("manifest failed");
    expect((await cache.lookup({ page: page() })).entries).toHaveLength(0);
    expect(await put(key())).toBe(false);
    // Failed mutation did not physically purge the old hash.
    expect(await readFile(pdfRenderCacheFile(paths, key()))).toEqual(Buffer.from(png(5,5)));
  });

  it("fails safely on an unavailable cache directory and does not report a failed clear as success", async () => {
    const { paths, fault } = await fixture();
    // An existing non-directory parent simulates a storage failure without depending on uid.
    const parent = paths.pdfRenderCacheDir;
    await writeFile(parent, "blocked");
    const unavailable = new PdfRenderCache({ ...paths, pdfRenderCacheDir: parent + "/nested" }, fault);
    const lookup = await unavailable.lookup({ page: page() });
    expect(lookup.entries).toHaveLength(0);
    expect(await unavailable.write({ key: key(), epoch: lookup.epoch, bytes: png(5,5) })).toBe(false);
    await expect(unavailable.clear()).rejects.toThrow("PDF cache could not be cleared");
    expect(fault).toHaveBeenCalled();
  });
});
