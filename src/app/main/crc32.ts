const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
export const CRC32_INIT = 0xffffffff;

export function crc32Update(crc: number, bytes: Uint8Array): number {
  let value = crc >>> 0;
  for (let i = 0; i < bytes.length; i++) value = (value >>> 8) ^ crcTable[(value ^ bytes[i]!) & 255]!;
  return value >>> 0;
}

export function crc32Finish(crc: number): number {
  return ((crc >>> 0) ^ 0xffffffff) >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  return crc32Finish(crc32Update(CRC32_INIT, bytes));
}
