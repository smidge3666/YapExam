/**
 * Desktop-only streaming ZIP32 writer and random-access/streaming reader for `.yapexam` archives.
 *
 * - Never buffers whole 200 MiB PDFs in JS memory: streams 64 KiB chunks directly via `FileHandle`.
 * - Single-pass stored PDF writer patches the 12-byte CRC32/size fields in the Local File Header.
 * - Reader enforces strict top-level entry allowlist, case-insensitive uniqueness, no symlinks,
 *   no encryption, per-entry and total uncompressed size caps, 200x expansion-ratio guard,
 *   CRC32 verification, and SHA-256 digests.
 */

import { createHash, randomUUID } from "node:crypto";
import { open, realpath, rename, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { createInflateRaw, deflateRaw as deflateRawCb } from "node:zlib";
import { E, appError } from "@shared/errors.js";
import {
  SESSION_ARCHIVE_ENTRIES,
  SESSION_ARCHIVE_MAX_ANALYSIS_BYTES,
  SESSION_ARCHIVE_MAX_COMPRESSED_BYTES,
  SESSION_ARCHIVE_MAX_COVER_INK_BYTES,
  SESSION_ARCHIVE_MAX_EXPANSION_RATIO,
  SESSION_ARCHIVE_MAX_MANIFEST_BYTES,
  SESSION_ARCHIVE_MAX_PDF_BYTES,
  SESSION_ARCHIVE_MAX_SESSION_BYTES,
  SESSION_ARCHIVE_MAX_UNCOMPRESSED_BYTES,
  SESSION_ARCHIVE_RATIO_THRESHOLD_BYTES,
  type SessionArchiveEntryName,
} from "@shared/session-archive.js";
import { CRC32_INIT, crc32, crc32Finish, crc32Update } from "./crc32.js";
import type { SessionArchiveExportEntry, SessionArchiveExtractedEntry } from "./router-host.js";

const deflateRaw = promisify(deflateRawCb);
const CHUNK_BYTES = 64 * 1024;
const UTF8_FLAG = 0x0800;
const DATA_DESCRIPTOR_FLAG = 0x0008;
const MAX_CENTRAL_DIR_BYTES = 64 * 1024;

const ENTRY_MAX_BYTES: Readonly<Record<SessionArchiveEntryName, number>> = {
  "manifest.json": SESSION_ARCHIVE_MAX_MANIFEST_BYTES,
  "session.json": SESSION_ARCHIVE_MAX_SESSION_BYTES,
  "question.pdf": SESSION_ARCHIVE_MAX_PDF_BYTES,
  "scheme.pdf": SESSION_ARCHIVE_MAX_PDF_BYTES,
  "cover-ink.json": SESSION_ARCHIVE_MAX_COVER_INK_BYTES,
  "analysis.json": SESSION_ARCHIVE_MAX_ANALYSIS_BYTES,
};

function isAllowedEntry(name: string): name is SessionArchiveEntryName {
  return (SESSION_ARCHIVE_ENTRIES as readonly string[]).includes(name);
}

function invalidArchive(message = "Invalid or unsafe session archive."): never {
  throw appError(E.INVALID, message);
}

function dosTimestamp(now = new Date()): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, now.getFullYear()));
  const date = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  return { time, date };
}

async function writeAll(handle: FileHandle, data: Uint8Array, position: number): Promise<number> {
  let written = 0;
  while (written < data.byteLength) {
    const { bytesWritten } = await handle.write(data, written, data.byteLength - written, position + written);
    if (bytesWritten <= 0) throw new Error("Short write while creating archive.");
    written += bytesWritten;
  }
  return position + written;
}

async function readExact(handle: FileHandle, length: number, position: number): Promise<Buffer> {
  const out = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(out, offset, length - offset, position + offset);
    if (bytesRead <= 0) invalidArchive();
    offset += bytesRead;
  }
  return out;
}

/** Resolve and validate an external `.yapexam` destination path outside `userData`. */
export async function validateExternalExportDestination(destPath: string, userDataDir: string): Promise<{ dir: string; fileName: string }> {
  if (typeof destPath !== "string" || !isAbsolute(destPath) || extname(destPath).toLowerCase() !== ".yapexam") {
    throw appError(E.INVALID, "Choose a .yapexam file outside app storage.");
  }
  const dir = await realpath(dirname(destPath));
  const userRoot = await realpath(userDataDir);
  const rel = relative(userRoot, dir);
  if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))) {
    throw appError(E.INVALID, "Choose a destination outside YapExam app storage.");
  }
  const fileName = basename(destPath);
  if (!fileName || fileName === "." || fileName === ".." || fileName.includes("/") || fileName.includes("\\")) {
    throw appError(E.INVALID, "Invalid archive filename.");
  }
  return { dir, fileName };
}

interface CentralRecord {
  readonly nameBytes: Buffer;
  readonly method: number;
  readonly crc: number;
  readonly compSize: number;
  readonly uncompSize: number;
  readonly localHeaderOffset: number;
}

export async function writeSessionArchiveZip(
  destPath: string,
  userDataDir: string,
  entries: readonly SessionArchiveExportEntry[],
  check: () => void,
): Promise<void> {
  if (entries.length === 0 || entries.length > SESSION_ARCHIVE_ENTRIES.length) {
    throw appError(E.INVALID, "Invalid session archive entries.");
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!isAllowedEntry(entry.name) || seen.has(entry.name.toLowerCase())) {
      throw appError(E.INVALID, "Invalid session archive entries.");
    }
    seen.add(entry.name.toLowerCase());
  }

  const { dir, fileName } = await validateExternalExportDestination(destPath, userDataDir);
  const tempPath = join(dir, `.yapexam-${randomUUID()}.tmp`);
  const out = await open(tempPath, "wx", 0o600);
  const { time, date } = dosTimestamp();
  const centralRecords: CentralRecord[] = [];
  let offset = 0;

  try {
    for (const entry of entries) {
      check();
      const nameBytes = Buffer.from(entry.name, "utf8");
      const method = entry.compression === "store" ? 0 : 8;
      const localHeaderOffset = offset;

      if (entry.source.kind === "file" && method === 0) {
        // Single-pass streaming write for stored PDFs: write header placeholder, stream data, patch CRC/sizes.
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(UTF8_FLAG, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt16LE(time, 10);
        header.writeUInt16LE(date, 12);
        header.writeUInt16LE(nameBytes.length, 26);
        header.writeUInt16LE(0, 28);
        offset = await writeAll(out, header, offset);
        offset = await writeAll(out, nameBytes, offset);

        const src = await open(entry.source.path, "r");
        let bytes = 0;
        let crcAcc = CRC32_INIT;
        const hash = createHash("sha256");
        const buf = Buffer.allocUnsafe(CHUNK_BYTES);
        try {
          const info = await src.stat();
          if (!info.isFile() || info.size > entry.source.maxBytes) {
            throw appError(E.INVALID, `Source file ${entry.name} is invalid or exceeds the size limit.`);
          }
          let chunks = 0;
          while (true) {
            if (++chunks % 16 === 0) check();
            const { bytesRead } = await src.read(buf, 0, CHUNK_BYTES, bytes);
            if (bytesRead <= 0) break;
            const slice = buf.subarray(0, bytesRead);
            bytes += bytesRead;
            if (bytes > entry.source.maxBytes || offset + bytesRead > SESSION_ARCHIVE_MAX_COMPRESSED_BYTES) {
              throw appError(E.INVALID, "Session archive exceeds the 450 MiB limit.");
            }
            crcAcc = crc32Update(crcAcc, slice);
            hash.update(slice);
            offset = await writeAll(out, slice, offset);
          }
        } finally {
          await src.close();
        }

        const finalCrc = crc32Finish(crcAcc);
        const finalSha = hash.digest("hex");
        if (
          (entry.source.expectedBytes !== undefined && bytes !== entry.source.expectedBytes) ||
          (entry.source.expectedSha256 !== undefined && finalSha !== entry.source.expectedSha256)
        ) {
          throw appError(E.INVALID, `Source file ${entry.name} changed during export.`);
        }

        const patch = Buffer.allocUnsafe(12);
        patch.writeUInt32LE(finalCrc, 0);
        patch.writeUInt32LE(bytes, 4);
        patch.writeUInt32LE(bytes, 8);
        await writeAll(out, patch, localHeaderOffset + 14);

        centralRecords.push({
          nameBytes,
          method: 0,
          crc: finalCrc,
          compSize: bytes,
          uncompSize: bytes,
          localHeaderOffset,
        });
      } else {
        // Bounded in-memory path (JSON entries <= 64 MiB).
        let rawBytes: Uint8Array;
        if (entry.source.kind === "bytes") {
          rawBytes = entry.source.bytes;
        } else {
          const src = await open(entry.source.path, "r");
          try {
            const info = await src.stat();
            if (!info.isFile() || info.size > entry.source.maxBytes) {
              throw appError(E.INVALID, `Source file ${entry.name} exceeds the size limit.`);
            }
            rawBytes = await readExact(src, info.size, 0);
          } finally {
            await src.close();
          }
          if (entry.source.expectedBytes !== undefined && rawBytes.byteLength !== entry.source.expectedBytes) {
            throw appError(E.INVALID, `Source file ${entry.name} changed during export.`);
          }
          if (entry.source.expectedSha256 !== undefined) {
            const sha = createHash("sha256").update(rawBytes).digest("hex");
            if (sha !== entry.source.expectedSha256) {
              throw appError(E.INVALID, `Source file ${entry.name} changed during export.`);
            }
          }
        }

        const uncompSize = rawBytes.byteLength;
        const entryCrc = crc32(rawBytes);
        const payload = method === 8 ? await deflateRaw(rawBytes) : rawBytes;
        const compSize = payload.byteLength;
        if (offset + 30 + nameBytes.length + compSize > SESSION_ARCHIVE_MAX_COMPRESSED_BYTES) {
          throw appError(E.INVALID, "Session archive exceeds the 450 MiB limit.");
        }

        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(UTF8_FLAG, 6);
        header.writeUInt16LE(method, 8);
        header.writeUInt16LE(time, 10);
        header.writeUInt16LE(date, 12);
        header.writeUInt32LE(entryCrc, 14);
        header.writeUInt32LE(compSize, 18);
        header.writeUInt32LE(uncompSize, 22);
        header.writeUInt16LE(nameBytes.length, 26);
        header.writeUInt16LE(0, 28);

        offset = await writeAll(out, header, offset);
        offset = await writeAll(out, nameBytes, offset);
        offset = await writeAll(out, payload, offset);

        centralRecords.push({
          nameBytes,
          method,
          crc: entryCrc,
          compSize,
          uncompSize,
          localHeaderOffset,
        });
      }
    }

    // Write Central Directory and End of Central Directory.
    const cdStart = offset;
    for (const rec of centralRecords) {
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4); // version made by (DOS/standard)
      cd.writeUInt16LE(20, 6); // version needed
      cd.writeUInt16LE(UTF8_FLAG, 8);
      cd.writeUInt16LE(rec.method, 10);
      cd.writeUInt16LE(time, 12);
      cd.writeUInt16LE(date, 14);
      cd.writeUInt32LE(rec.crc, 16);
      cd.writeUInt32LE(rec.compSize, 20);
      cd.writeUInt32LE(rec.uncompSize, 24);
      cd.writeUInt16LE(rec.nameBytes.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt16LE(0, 34);
      cd.writeUInt16LE(0, 36);
      cd.writeUInt32LE(0, 38);
      cd.writeUInt32LE(rec.localHeaderOffset, 42);
      offset = await writeAll(out, cd, offset);
      offset = await writeAll(out, rec.nameBytes, offset);
    }
    const cdSize = offset - cdStart;
    if (offset + 22 > SESSION_ARCHIVE_MAX_COMPRESSED_BYTES) {
      throw appError(E.INVALID, "Session archive exceeds the 450 MiB limit.");
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(centralRecords.length, 8);
    eocd.writeUInt16LE(centralRecords.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(cdStart, 16);
    eocd.writeUInt16LE(0, 20);
    await writeAll(out, eocd, offset);

    await out.sync();
    await out.close();
    check();
    await rename(tempPath, join(dir, fileName));
  } catch (error) {
    await out.close().catch(() => undefined);
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function streamStoredEntry(
  input: FileHandle,
  dataStart: number,
  compSize: number,
  destPath: string,
  maxBytes: number,
  remainingTotal: number,
): Promise<{ bytes: number; crc: number; sha256: string }> {
  if (compSize > maxBytes || compSize > remainingTotal) invalidArchive("Session archive exceeds the maximum uncompressed size.");
  const out = await open(destPath, "wx", 0o600);
  const hash = createHash("sha256");
  let crcAcc = CRC32_INIT;
  let copied = 0;
  const buf = Buffer.allocUnsafe(CHUNK_BYTES);
  try {
    while (copied < compSize) {
      const toRead = Math.min(CHUNK_BYTES, compSize - copied);
      const { bytesRead } = await input.read(buf, 0, toRead, dataStart + copied);
      if (bytesRead <= 0) invalidArchive();
      const slice = buf.subarray(0, bytesRead);
      crcAcc = crc32Update(crcAcc, slice);
      hash.update(slice);
      await writeAll(out, slice, copied);
      copied += bytesRead;
    }
    return { bytes: copied, crc: crc32Finish(crcAcc), sha256: hash.digest("hex") };
  } finally {
    await out.close();
  }
}

async function streamDeflatedEntry(
  input: FileHandle,
  dataStart: number,
  compSize: number,
  expectedUncompSize: number,
  destPath: string,
  maxBytes: number,
  remainingTotal: number,
): Promise<{ bytes: number; crc: number; sha256: string }> {
  if (expectedUncompSize > maxBytes || expectedUncompSize > remainingTotal) {
    invalidArchive("Session archive exceeds the maximum uncompressed size.");
  }
  const out = await open(destPath, "wx", 0o600);
  const hash = createHash("sha256");
  let crcAcc = CRC32_INIT;
  let outBytes = 0;
  let writePos = 0;
  let writeQueue: Promise<void> = Promise.resolve();
  let streamError: unknown;

  const inflate = createInflateRaw({ chunkSize: CHUNK_BYTES });

  const done = new Promise<void>((resolve, reject) => {
    const fail = (err: unknown) => {
      if (!streamError) {
        streamError = err;
        inflate.destroy();
        reject(err);
      }
    };

    inflate.on("data", (chunk: Buffer) => {
      if (streamError) return;
      outBytes += chunk.byteLength;
      if (
        outBytes > maxBytes ||
        outBytes > remainingTotal ||
        outBytes > expectedUncompSize ||
        (outBytes > SESSION_ARCHIVE_RATIO_THRESHOLD_BYTES && (compSize === 0 || outBytes > SESSION_ARCHIVE_MAX_EXPANSION_RATIO * compSize))
      ) {
        fail(appError(E.INVALID, "Invalid or unsafe session archive."));
        return;
      }
      crcAcc = crc32Update(crcAcc, chunk);
      hash.update(chunk);
      const copy = Buffer.from(chunk);
      const pos = writePos;
      writePos += copy.byteLength;
      inflate.pause();
      writeQueue = writeQueue
        .then(() => writeAll(out, copy, pos).then(() => { if (!streamError) inflate.resume(); }))
        .catch(fail);
    });

    inflate.on("error", () => fail(appError(E.INVALID, "Invalid or unsafe session archive.")));
    inflate.on("end", () => {
      writeQueue.then(() => { if (!streamError) resolve(); }, fail);
    });
  });
  done.catch(() => undefined);

  try {
    let readOffset = 0;
    const buf = Buffer.allocUnsafe(CHUNK_BYTES);
    while (readOffset < compSize && !streamError && !inflate.destroyed) {
      const toRead = Math.min(CHUNK_BYTES, compSize - readOffset);
      const { bytesRead } = await input.read(buf, 0, toRead, dataStart + readOffset);
      if (streamError || inflate.destroyed) break;
      if (bytesRead <= 0) invalidArchive();
      readOffset += bytesRead;
      const slice = Buffer.from(buf.subarray(0, bytesRead));
      if (!inflate.write(slice)) {
        if (streamError || inflate.destroyed) break;
        await new Promise<void>(resolve => {
          const onDone = () => {
            inflate.off("drain", onDone);
            inflate.off("close", onDone);
            inflate.off("error", onDone);
            resolve();
          };
          inflate.once("drain", onDone);
          inflate.once("close", onDone);
          inflate.once("error", onDone);
        });
      }
    }
    if (!streamError && !inflate.destroyed) inflate.end();
    await done;
    return { bytes: outBytes, crc: crc32Finish(crcAcc), sha256: hash.digest("hex") };
  } finally {
    if (!inflate.destroyed) inflate.destroy();
    await writeQueue.catch(() => undefined);
    await out.close();
  }
}

/** Validate and stream-extract a `.yapexam` archive into `stageDir`. */
export async function extractSessionArchiveZip(
  archivePath: string,
  stageDir: string,
): Promise<ReadonlyMap<SessionArchiveEntryName, SessionArchiveExtractedEntry>> {
  const input = await open(archivePath, "r");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    const info = await input.stat();
    if (!info.isFile() || info.size < 22 || info.size > SESSION_ARCHIVE_MAX_COMPRESSED_BYTES) {
      invalidArchive();
    }
    const size = info.size;
    const magic = await readExact(input, 4, 0);
    if (magic.readUInt32LE(0) !== 0x04034b50) invalidArchive();

    const tailLen = Math.min(size, 65557);
    const tailStart = size - tailLen;
    const tail = await readExact(input, tailLen, tailStart);
    let eocdInTail = tailLen - 22;
    while (
      eocdInTail >= 0 &&
      (tail.readUInt32LE(eocdInTail) !== 0x06054b50 || eocdInTail + 22 + tail.readUInt16LE(eocdInTail + 20) !== tailLen)
    ) {
      eocdInTail--;
    }
    if (eocdInTail < 0) invalidArchive();

    const eocdOffset = tailStart + eocdInTail;
    const diskNum = tail.readUInt16LE(eocdInTail + 4);
    const cdDisk = tail.readUInt16LE(eocdInTail + 6);
    const diskCount = tail.readUInt16LE(eocdInTail + 8);
    const totalCount = tail.readUInt16LE(eocdInTail + 10);
    const cdSize = tail.readUInt32LE(eocdInTail + 12);
    const cdOffset = tail.readUInt32LE(eocdInTail + 16);

    if (
      diskNum !== 0 ||
      cdDisk !== 0 ||
      diskCount !== totalCount ||
      totalCount < 2 ||
      totalCount > SESSION_ARCHIVE_ENTRIES.length ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff ||
      cdSize > MAX_CENTRAL_DIR_BYTES ||
      cdOffset > eocdOffset ||
      cdOffset + cdSize !== eocdOffset
    ) {
      invalidArchive();
    }

    const cd = await readExact(input, cdSize, cdOffset);
    const seen = new Set<string>();
    const extracted = new Map<SessionArchiveEntryName, SessionArchiveExtractedEntry>();
    let cdPos = 0;
    let totalUncompressed = 0;

    for (let i = 0; i < totalCount; i++) {
      if (cdPos + 46 > cdSize || cd.readUInt32LE(cdPos) !== 0x02014b50) invalidArchive();
      const os = cd.readUInt16LE(cdPos + 4) >>> 8;
      const flags = cd.readUInt16LE(cdPos + 8);
      const method = cd.readUInt16LE(cdPos + 10);
      const expectedCrc = cd.readUInt32LE(cdPos + 16);
      const compSize = cd.readUInt32LE(cdPos + 20);
      const uncompSize = cd.readUInt32LE(cdPos + 24);
      const nameLen = cd.readUInt16LE(cdPos + 28);
      const extraLen = cd.readUInt16LE(cdPos + 30);
      const commentLen = cd.readUInt16LE(cdPos + 32);
      const externalAttrs = cd.readUInt32LE(cdPos + 38);
      const localOffset = cd.readUInt32LE(cdPos + 42);
      const nextPos = cdPos + 46 + nameLen + extraLen + commentLen;

      if (!nameLen || nextPos > cdSize || localOffset === 0xffffffff || compSize === 0xffffffff || uncompSize === 0xffffffff) {
        invalidArchive();
      }
      if ((flags & 1) !== 0) invalidArchive("Encrypted session archives are not supported.");
      if (method !== 0 && method !== 8) invalidArchive();
      if (method === 0 && (compSize !== uncompSize || (flags & DATA_DESCRIPTOR_FLAG) !== 0)) invalidArchive();

      // Reject Unix symlinks or non-regular file types when Unix mode bits are present.
      const unixType = os === 3 || os === 19 ? externalAttrs >>> 28 : 0;
      if (unixType !== 0 && unixType !== 8) invalidArchive();

      let name: string;
      try {
        name = decoder.decode(cd.subarray(cdPos + 46, cdPos + 46 + nameLen));
      } catch {
        invalidArchive();
      }
      if (!isAllowedEntry(name) || seen.has(name.toLowerCase())) invalidArchive();
      seen.add(name.toLowerCase());

      // Validate matching Local File Header.
      if (localOffset + 30 > cdOffset) invalidArchive();
      const lfh = await readExact(input, 30, localOffset);
      if (
        lfh.readUInt32LE(0) !== 0x04034b50 ||
        lfh.readUInt16LE(6) !== flags ||
        lfh.readUInt16LE(8) !== method ||
        lfh.readUInt16LE(26) !== nameLen
      ) {
        invalidArchive();
      }
      const lfhExtraLen = lfh.readUInt16LE(28);
      const lfhNameBytes = await readExact(input, nameLen, localOffset + 30);
      if (decoder.decode(lfhNameBytes) !== name) invalidArchive();
      const dataStart = localOffset + 30 + nameLen + lfhExtraLen;
      if (dataStart + compSize > cdOffset) invalidArchive();

      const entryCap = ENTRY_MAX_BYTES[name];
      if (uncompSize > entryCap) invalidArchive("Session archive entry exceeds size limit.");
      if (totalUncompressed + uncompSize > SESSION_ARCHIVE_MAX_UNCOMPRESSED_BYTES) {
        invalidArchive("Session archive exceeds the 500 MiB uncompressed size limit.");
      }
      if (
        method === 8 &&
        uncompSize > SESSION_ARCHIVE_RATIO_THRESHOLD_BYTES &&
        (compSize === 0 || uncompSize > SESSION_ARCHIVE_MAX_EXPANSION_RATIO * compSize)
      ) {
        invalidArchive();
      }

      const destPath = join(stageDir, name);
      const remaining = SESSION_ARCHIVE_MAX_UNCOMPRESSED_BYTES - totalUncompressed;
      const result =
        method === 0
          ? await streamStoredEntry(input, dataStart, compSize, destPath, entryCap, remaining)
          : await streamDeflatedEntry(input, dataStart, compSize, uncompSize, destPath, entryCap, remaining);

      if (result.bytes !== uncompSize || result.crc !== expectedCrc) {
        invalidArchive("Session archive failed CRC verification.");
      }
      totalUncompressed += result.bytes;
      extracted.set(name, { name, path: destPath, bytes: result.bytes, sha256: result.sha256 });
      cdPos = nextPos;
    }

    if (cdPos !== cdSize) invalidArchive();
    return extracted;
  } finally {
    await input.close();
  }
}
