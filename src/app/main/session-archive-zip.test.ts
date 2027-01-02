import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32 } from "./crc32.js";
import {
  extractSessionArchiveZip,
  validateExternalExportDestination,
  writeSessionArchiveZip,
} from "./session-archive-zip.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

function buildRawZip(
  entries: {
    name: string;
    data: Uint8Array;
    method?: 0 | 8;
    flags?: number;
    unixMode?: number;
    overrideCrc?: number;
    overrideUncompSize?: number;
  }[],
): Buffer {
  const parts: Buffer[] = [];
  const cds: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0x0800;
    const payload = method === 8 ? deflateRawSync(entry.data) : Buffer.from(entry.data);
    const entryCrc = entry.overrideCrc ?? crc32(entry.data);
    const uncompSize = entry.overrideUncompSize ?? entry.data.byteLength;
    const compSize = payload.byteLength;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(entryCrc, 14);
    lfh.writeUInt32LE(compSize, 18);
    lfh.writeUInt32LE(uncompSize, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);

    parts.push(lfh, nameBytes, payload);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(entry.unixMode !== undefined ? (3 << 8) | 20 : 20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(entryCrc, 16);
    cd.writeUInt32LE(compSize, 20);
    cd.writeUInt32LE(uncompSize, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    if (entry.unixMode !== undefined) cd.writeUInt32LE((entry.unixMode << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    cds.push(cd, nameBytes);

    offset += 30 + nameBytes.length + compSize;
  }

  const cdBuf = Buffer.concat(cds);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...parts, cdBuf, eocd]);
}

describe("session-archive-zip", () => {
  it("streams stored PDFs and deflated JSONs and round-trips with exact SHA-256", async () => {
    const root = await trackTempDir("yapexam-zip-");
    const userData = join(root, "userData");
    const exportDir = join(root, "exports");
    const stageDir = join(root, "stage");
    await Promise.all([mkdir(userData), mkdir(exportDir), mkdir(stageDir)]);

    const pdfBytes = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(150_000, 0x41)]);
    const pdfPath = join(userData, "question.pdf");
    await writeFile(pdfPath, pdfBytes);
    const pdfSha = createHash("sha256").update(pdfBytes).digest("hex");
    const manifestBytes = Buffer.from('{"format":"yapexam-session"}');
    const sessionBytes = Buffer.from('{"version":1,"name":"Bio"}');

    const dest = join(exportDir, "bio.yapexam");
    await writeSessionArchiveZip(
      dest,
      userData,
      [
        { name: "manifest.json", compression: "deflate", source: { kind: "bytes", bytes: manifestBytes } },
        { name: "session.json", compression: "deflate", source: { kind: "bytes", bytes: sessionBytes } },
        {
          name: "question.pdf",
          compression: "store",
          source: { kind: "file", path: pdfPath, maxBytes: 200 * 1024 * 1024, expectedBytes: pdfBytes.length, expectedSha256: pdfSha },
        },
      ],
      () => {},
    );

    const extracted = await extractSessionArchiveZip(dest, stageDir);
    expect(extracted.size).toBe(3);
    expect(extracted.get("question.pdf")?.bytes).toBe(pdfBytes.length);
    expect(extracted.get("question.pdf")?.sha256).toBe(pdfSha);
    expect((await readFile(extracted.get("session.json")!.path, "utf8"))).toBe('{"version":1,"name":"Bio"}');
  });

  it("refuses export destinations inside userData or without .yapexam extension", async () => {
    const root = await trackTempDir("yapexam-zip-dest-");
    const userData = join(root, "userData");
    const nested = join(userData, "subjects");
    const external = join(root, "external");
    await Promise.all([mkdir(nested, { recursive: true }), mkdir(external)]);

    await expect(validateExternalExportDestination(join(userData, "a.yapexam"), userData)).rejects.toMatchObject({ code: "E_INVALID" });
    await expect(validateExternalExportDestination(join(nested, "a.yapexam"), userData)).rejects.toMatchObject({ code: "E_INVALID" });
    await expect(validateExternalExportDestination(join(external, "a.zip"), userData)).rejects.toMatchObject({ code: "E_INVALID" });
    await expect(validateExternalExportDestination(join(external, "a.yapexam"), userData)).resolves.toMatchObject({ fileName: "a.yapexam" });
  });

  it("rejects traversal, unknown entries, case-insensitive duplicates, symlinks, encryption, bad CRC, and zip bombs", async () => {
    const root = await trackTempDir("yapexam-zip-bad-");
    const stage = async (label: string, buf: Buffer) => {
      const archive = join(root, `${label}.yapexam`);
      const out = join(root, `stage-${label}`);
      await mkdir(out);
      await writeFile(archive, buf);
      return extractSessionArchiveZip(archive, out);
    };

    const m = Buffer.from("{}");
    const s = Buffer.from("{}");

    // Path traversal / unknown entry
    await expect(stage("traversal", buildRawZip([
      { name: "manifest.json", data: m },
      { name: "../evil.json", data: s },
    ]))).rejects.toMatchObject({ code: "E_INVALID" });

    // Case-insensitive duplicate
    await expect(stage("dup", buildRawZip([
      { name: "manifest.json", data: m },
      { name: "MANIFEST.JSON", data: m },
    ]))).rejects.toMatchObject({ code: "E_INVALID" });

    // Unix symlink (0o120777)
    await expect(stage("symlink", buildRawZip([
      { name: "manifest.json", data: m },
      { name: "session.json", data: s, unixMode: 0o120777 },
    ]))).rejects.toMatchObject({ code: "E_INVALID" });

    // Encrypted entry (bit 0)
    await expect(stage("encrypted", buildRawZip([
      { name: "manifest.json", data: m, flags: 0x0801 },
      { name: "session.json", data: s },
    ]))).rejects.toMatchObject({ code: "E_INVALID" });

    // Bad CRC
    await expect(stage("crc", buildRawZip([
      { name: "manifest.json", data: m },
      { name: "session.json", data: s, overrideCrc: 0x12345678 },
    ]))).rejects.toMatchObject({ code: "E_INVALID" });

    // Expansion ratio > 200x (> 64 KiB of zeroes deflates to a few hundred bytes)
    const bomb = Buffer.alloc(1024 * 1024, 0);
    await expect(stage("bomb", buildRawZip([
      { name: "manifest.json", data: m },
      { name: "analysis.json", data: bomb, method: 8 },
    ]))).rejects.toMatchObject({ code: "E_INVALID" });
  });

  it("terminates promptly with E_INVALID on a multi-chunk (> 64 KiB compressed) deflated archive exceeding limits", async () => {
    const root = await trackTempDir("yapexam-zip-multichunk-");
    const archive = join(root, "multichunk-bomb.yapexam");
    const out = join(root, "stage");
    await mkdir(out);

    // 256 KiB of zeroes (expands immediately in chunk 1) followed by 100 KiB incompressible bytes (> 64 KiB compressed total).
    const multiChunkPayload = Buffer.concat([Buffer.alloc(256 * 1024, 0), randomBytes(100 * 1024)]);
    expect(deflateRawSync(multiChunkPayload).byteLength).toBeGreaterThan(64 * 1024);

    await writeFile(
      archive,
      buildRawZip([
        { name: "manifest.json", data: Buffer.from("{}") },
        { name: "analysis.json", data: multiChunkPayload, method: 8, overrideUncompSize: 128 * 1024 },
      ]),
    );

    await expect(extractSessionArchiveZip(archive, out)).rejects.toMatchObject({ code: "E_INVALID" });
  });

  it("round-trips nested subject archive entries and rejects invalid slots or nested filenames", async () => {
    const root = await trackTempDir("yapexam-zip-subject-");
    const userData = join(root, "userData");
    const exportDir = join(root, "exports");
    const stageDir = join(root, "stage");
    await Promise.all([mkdir(userData), mkdir(exportDir), mkdir(stageDir)]);

    const pdfBytes = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(12_000, 0x42)]);
    const pdfPath = join(userData, "q.pdf");
    await writeFile(pdfPath, pdfBytes);
    const pdfSha = createHash("sha256").update(pdfBytes).digest("hex");

    const dest = join(exportDir, "biology.yapexam");
    await writeSessionArchiveZip(
      dest,
      userData,
      [
        { name: "manifest.json", compression: "deflate", source: { kind: "bytes", bytes: Buffer.from('{"format":"yapexam-subject"}') } },
        { name: "subject.json", compression: "deflate", source: { kind: "bytes", bytes: Buffer.from('{"version":1,"name":"Bio"}') } },
        { name: "schema.md", compression: "deflate", source: { kind: "bytes", bytes: Buffer.from("---\nlanguage: en\n---\n# Guide\n") } },
        { name: "sessions/0000/session.json", compression: "deflate", source: { kind: "bytes", bytes: Buffer.from('{"version":1,"name":"Paper 1"}') } },
        {
          name: "sessions/0000/question.pdf",
          compression: "store",
          source: { kind: "file", path: pdfPath, maxBytes: 200 * 1024 * 1024, expectedBytes: pdfBytes.length, expectedSha256: pdfSha },
        },
      ],
      () => {},
    );

    const extracted = await extractSessionArchiveZip(dest, stageDir);
    expect(extracted.size).toBe(5);
    expect(extracted.get("sessions/0000/question.pdf")?.sha256).toBe(pdfSha);
    expect(await readFile(extracted.get("schema.md")!.path, "utf8")).toContain("# Guide");

    // Out-of-range slot index (>= 200) and unknown nested filename must be rejected.
    const badSlot = join(root, "bad-slot.yapexam");
    await writeFile(
      badSlot,
      buildRawZip([
        { name: "manifest.json", data: Buffer.from("{}") },
        { name: "sessions/0200/session.json", data: Buffer.from("{}") },
      ]),
    );
    const badStage1 = join(root, "bad-stage-1");
    await mkdir(badStage1);
    await expect(extractSessionArchiveZip(badSlot, badStage1)).rejects.toMatchObject({ code: "E_INVALID" });

    const badNested = join(root, "bad-nested.yapexam");
    await writeFile(
      badNested,
      buildRawZip([
        { name: "manifest.json", data: Buffer.from("{}") },
        { name: "sessions/0000/evil.txt", data: Buffer.from("nope") },
      ]),
    );
    const badStage2 = join(root, "bad-stage-2");
    await mkdir(badStage2);
    await expect(extractSessionArchiveZip(badNested, badStage2)).rejects.toMatchObject({ code: "E_INVALID" });
  });
});
