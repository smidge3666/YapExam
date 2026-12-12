import { MOBILE_DATA_ROOT, type MobileFsBackend } from "./fs-backend.js";

// Match the native PDF route exactly, before URL normalization can hide traversal.
const ROUTE = /^(?:https:\/\/localhost)?\/_yapexam_pdf\/([0-9a-f]{32})\/([0-9a-f]{32})\?slot=(question|scheme)$/;
const RANGE = /^bytes=([0-9]*)-([0-9]*)$/;
const CHUNK_BYTES = 256 * 1024;

export function mobilePdfPath(raw: string): string | undefined {
  const match = ROUTE.exec(raw);
  if (!match || match[0] !== raw) return undefined;
  return `${MOBILE_DATA_ROOT}/subjects/${match[1]}/sessions/${match[2]}/${match[3]}.pdf`;
}

function bounds(range: string, size: number): [number, number] | undefined {
  const match = RANGE.exec(range);
  if (!match || size === 0) return undefined;
  const [, first, last] = match;
  if (!first) {
    const suffix = Number(last);
    if (!last || !Number.isSafeInteger(suffix) || suffix <= 0) return undefined;
    return [Math.max(0, size - suffix), size - 1];
  }
  const start = Number(first);
  const end = last ? Number(last) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return undefined;
  return [start, Math.min(end, size - 1)];
}

function response(request: Request, body: BodyInit | null, init: ResponseInit): Response {
  const result = new Response(body, init);
  // PDF.js checks that full and range responses have the same origin. A
  // constructed Response has an empty URL unless we supply the local URL.
  Object.defineProperty(result, "url", { value: request.url });
  return result;
}

/** Only called for the exact allowlisted GET route after WebView transport
 * failure. FsBridge independently rejects symlinks and non-regular files.
 * Never buffer an entire potentially 200 MiB PDF or fall back to provider HTTP.
 */
export async function readMobilePdf(
  fs: MobileFsBackend, path: string, request: Request,
): Promise<Response> {
  const readRange = fs.readRange;
  if (!readRange) throw new TypeError("Native PDF range reads are unavailable");
  const signal = request.signal;
  signal.throwIfAborted();
  const headers = new Headers({ "Cache-Control": "no-store", "Accept-Ranges": "bytes" });
  const empty = (status: number, statusText: string) => {
    headers.set("Content-Length", "0");
    return response(request, new Uint8Array(0), { status, statusText, headers });
  };
  let info;
  let abortStat!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    abortStat = () => reject(signal.reason);
    signal.addEventListener("abort", abortStat, { once: true });
  });
  try {
    const pending = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return fs.stat(path);
    });
    info = await Promise.race([pending, aborted]);
  } catch (error) {
    signal.throwIfAborted();
    if (["ENOENT", "ENOTDIR", "EACCES", "EISDIR"].includes((error as { code?: string } | null)?.code ?? "")) {
      return empty(404, "Not Found");
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", abortStat);
  }
  signal.throwIfAborted();
  if (info.kind !== "file" || !Number.isSafeInteger(info.size) || info.size <= 0) return empty(404, "Not Found");

  const range = request.headers.get("Range");
  const span = range === null ? [0, info.size - 1] as const : bounds(range, info.size);
  if (!span) {
    headers.set("Content-Range", `bytes */${info.size}`);
    return empty(416, "Range Not Satisfiable");
  }
  const [start, end] = span;
  headers.set("Content-Type", "application/pdf");
  headers.set("Content-Length", String(end - start + 1));
  if (range !== null) headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
  let offset = start;
  let stopped = false;
  let abort!: () => void;
  const stop = () => {
    stopped = true;
    signal.removeEventListener("abort", abort);
  };
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      abort = () => {
        if (stopped) return;
        stop();
        controller.error(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    },
    async pull(controller) {
      if (stopped) return;
      const length = Math.min(CHUNK_BYTES, end - offset + 1);
      try {
        const bytes = await readRange.call(fs, path, offset, length);
        if (stopped) return;
        if (bytes.byteLength !== length) throw new Error("Incomplete native PDF range");
        controller.enqueue(new Uint8Array(bytes));
        offset += length;
        if (offset > end) { stop(); controller.close(); }
      } catch (error) {
        if (!stopped) { stop(); controller.error(error); }
      }
    },
    cancel() { stop(); },
  }, { highWaterMark: 0 });
  return response(request, body, {
    status: range === null ? 200 : 206,
    statusText: range === null ? "OK" : "Partial Content",
    headers,
  });
}
