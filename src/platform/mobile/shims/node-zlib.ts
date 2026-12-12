import { Inflate } from "fflate";

function invalid(): Error {
  return Object.assign(new Error("Invalid zlib stream"), { code: "Z_DATA_ERROR" });
}

/** Node's inflateSync consumes a zlib wrapper, not bare DEFLATE. fflate's
 * streaming Inflate handles raw DEFLATE, so check the wrapper and Adler-32
 * ourselves. Feed small chunks to bound work before the next output check. */
export function inflateSync(input: Uint8Array, options: { maxOutputLength?: number } = {}): Buffer {
  const limit = options.maxOutputLength ?? 0x7fffffff;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid maxOutputLength");
  if (input.length < 8) throw invalid();
  const cmf = input[0]!, flg = input[1]!;
  if ((cmf & 15) !== 8 || (cmf >>> 4) > 7 || ((cmf << 8) | flg) % 31 !== 0 || (flg & 32)) throw invalid();

  const chunks: Uint8Array[] = [];
  let total = 0;
  let a = 1, b = 0;
  const stream = new Inflate((chunk) => {
    total += chunk.length;
    if (total > limit) {
      throw Object.assign(new RangeError("Cannot create a Buffer larger than maxOutputLength"), { code: "ERR_BUFFER_TOO_LARGE" });
    }
    for (const byte of chunk) {
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
    if (chunk.length) chunks.push(chunk);
  });
  const end = input.length - 4;
  // A tiny compressed input can expand substantially. Never push an entire
  // untrusted image at once: the output callback aborts before another push.
  for (let start = 2; start < end; start += 256) {
    const next = Math.min(start + 256, end);
    stream.push(input.subarray(start, next), next === end);
  }
  const checksum = new DataView(input.buffer, input.byteOffset + end, 4).getUint32(0);
  if (((b << 16) | a) >>> 0 !== checksum) throw invalid();
  return Buffer.concat(chunks, total);
}
