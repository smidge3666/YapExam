import { createHash } from "node:crypto";
import { open } from "node:fs/promises";

/** One reusable buffer per active digest, including repeated staleness checks. */
export async function sha256File(path: string): Promise<string> {
  const file = await open(path, "r");
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(512 * 1024);
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (!bytesRead) return hash.digest("hex");
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally { await file.close(); }
}
