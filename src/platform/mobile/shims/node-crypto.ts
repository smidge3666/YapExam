import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

type HashInput = string | ArrayBufferView;
type DigestState = { update(data: Uint8Array): unknown; digest(): Uint8Array };

function bytes(data: HashInput, encoding: BufferEncoding = "utf8"): Uint8Array {
  return typeof data === "string" ? Buffer.from(data, encoding) :
    new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function requireSha256(algorithm: string): void {
  if (algorithm.toLowerCase() !== "sha256") throw new Error("Unsupported mobile hash algorithm");
}

class Digest {
  constructor(private readonly state: DigestState) {}
  update(data: HashInput, encoding?: BufferEncoding): this {
    this.state.update(bytes(data, encoding));
    return this;
  }
  digest(): Buffer;
  digest(encoding: BufferEncoding): string;
  digest(encoding?: BufferEncoding): Buffer | string {
    const result = Buffer.from(this.state.digest());
    if (encoding === "base64url") return result.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return encoding === undefined ? result : result.toString(encoding);
  }
}

export function createHash(algorithm: string): Digest {
  requireSha256(algorithm);
  return new Digest(sha256.create());
}

export function createHmac(algorithm: string, key: HashInput): Digest {
  requireSha256(algorithm);
  return new Digest(hmac.create(sha256, bytes(key)));
}

/** Compare all bytes without early exit. JS engines do not guarantee constant execution time. */
export function timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean {
  if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) throw new TypeError("Expected byte views");
  const left = bytes(a), right = bytes(b);
  if (left.length !== right.length) {
    throw Object.assign(new RangeError("Input buffers must have the same byte length"), { code: "ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH" });
  }
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i]! ^ right[i]!;
  return difference === 0;
}

export function randomBytes(size: number): Buffer {
  if (!Number.isFinite(size) || size < 0 || size > 0x7fffffff) throw new RangeError("Invalid random byte count");
  const out = Buffer.alloc(Math.trunc(size));
  // Web Crypto limits each invocation to 65,536 bytes.
  for (let offset = 0; offset < out.length; offset += 65536) {
    globalThis.crypto.getRandomValues(out.subarray(offset, offset + 65536));
  }
  return out;
}

export function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
  // Generate v4 UUIDs from the platform CSPRNG, also on WebViews without crypto.randomUUID.
  const value = randomBytes(16);
  value[6] = (value[6]! & 0x0f) | 0x40;
  value[8] = (value[8]! & 0x3f) | 0x80;
  const hex = value.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
