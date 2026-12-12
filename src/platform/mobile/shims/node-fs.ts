import { Buffer } from "buffer";
import { fsError } from "../fs-backend.js";
import { constants, open, renameSync } from "./node-fs-promises.js";
export { constants, renameSync };

/** Async iterable used by the PDF cache hashing path. */
export async function* createReadStream(path: string): AsyncGenerator<Buffer> {
  const file = await open(path, "r");
  try {
    let offset = 0;
    for (;;) {
      const chunk = Buffer.alloc(64 * 1024);
      const { bytesRead } = await file.read(chunk, 0, chunk.length, offset);
      if (!bytesRead) break;
      offset += bytesRead;
      yield chunk.subarray(0, bytesRead);
    }
  } finally { await file.close(); }
}

// Phase 1 preloads the native device ID asynchronously. Any accidental access
// to the old synchronous fallback fails closed instead of inventing filesystem state.
export function lstatSync(..._args: unknown[]): never { throw fsError("ENOSYS"); }
export function readFileSync(..._args: unknown[]): never { throw fsError("ENOSYS"); }
export function writeFileSync(..._args: unknown[]): never { throw fsError("ENOSYS"); }
export function rmSync(..._args: unknown[]): never { throw fsError("ENOSYS"); }

export default { constants, createReadStream, lstatSync, readFileSync, writeFileSync, renameSync, rmSync };
