import { Buffer as BrowserBuffer } from "buffer/";
import type { YapExamNativePlugin } from "./native-plugin.js";
import { setMobileHttpPlugin } from "./shims/node-http.js";
import type { MobileFsBackend } from "./fs-backend.js";
import { mobilePdfPath, readMobilePdf } from "./pdf-fetch.js";

// buffer@6 handles base64url input as base64, but does not recognize the
// encoding name. Pi OAuth and session-log cursors need unpadded URL-safe output.
const normalizeEncoding = (encoding: unknown) =>
  typeof encoding === "string" && encoding.toLowerCase() === "base64url" ? "base64" : encoding;
const from = BrowserBuffer.from;
const toString = BrowserBuffer.prototype.toString;
const isEncoding = BrowserBuffer.isEncoding;
const byteLength = BrowserBuffer.byteLength;
BrowserBuffer.from = ((value: unknown, encodingOrOffset?: unknown, length?: number) =>
  Reflect.apply(from, BrowserBuffer, [value, normalizeEncoding(encodingOrOffset), length])) as typeof from;
BrowserBuffer.prototype.toString = function (encoding?: string, start?: number, end?: number) {
  const result = toString.call(this, normalizeEncoding(encoding) as string | undefined, start, end);
  return encoding?.toLowerCase() === "base64url" ? result.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : result;
};
BrowserBuffer.isEncoding = encoding => isEncoding(normalizeEncoding(encoding) as string);
BrowserBuffer.byteLength = ((value: unknown, encoding?: string) =>
  Reflect.apply(byteLength, BrowserBuffer, [value, normalizeEncoding(encoding)])) as typeof byteLength;

function localUrl(url: URL): boolean {
  return url.protocol === "blob:" || url.protocol === "data:" ||
    url.hostname === "localhost" && ["http:", "https:", "capacitor:"].includes(url.protocol);
}

function cancelBody(response: Response, reason?: unknown): void {
  void response.body?.cancel(reason).catch(() => undefined);
}

async function openNative(plugin: Pick<YapExamNativePlugin, "httpOpen">, request: Request): Promise<Response> {
  const signal = request.signal;
  signal.throwIfAborted();
  let abort!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  let response: Response;
  try {
    // Also dispose a response that arrives after aborting a pending open.
    const opened = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return plugin.httpOpen(request);
    }).then(reply => {
      if (signal.aborted) {
        cancelBody(reply, signal.reason);
        throw signal.reason;
      }
      return reply;
    });
    response = await Promise.race([opened, aborted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
  if (signal.aborted) {
    cancelBody(response, signal.reason);
    throw signal.reason;
  }
  if (response.redirected || response.url && response.url !== request.url ||
      [301, 302, 303, 307, 308].includes(response.status) && response.headers.has("location")) {
    cancelBody(response);
    throw new TypeError("Native fetch rejected redirect");
  }
  if (!response.body) return response;
  const reader = response.body.getReader();
  let stopped = false;
  let abortBody!: () => void;
  const stop = () => {
    stopped = true;
    signal.removeEventListener("abort", abortBody);
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      abortBody = () => {
        if (stopped) return;
        stop();
        controller.error(signal.reason);
        void reader.cancel(signal.reason).catch(() => undefined);
      };
      signal.addEventListener("abort", abortBody, { once: true });
      if (signal.aborted) abortBody();
    },
    async pull(controller) {
      try {
        const result = await reader.read();
        if (stopped) return;
        if (result.done) { stop(); controller.close(); }
        else controller.enqueue(result.value);
      } catch (error) {
        if (!stopped) { stop(); controller.error(error); }
      }
    },
    async cancel(reason) {
      if (!stopped) { stop(); await reader.cancel(reason); }
    },
  });
  return new Response(stream, {
    status: response.status, statusText: response.statusText, headers: response.headers,
  });
}

export function createMobileFetch(plugin: Pick<YapExamNativePlugin, "httpOpen">, webFetch: typeof fetch, fs?: MobileFsBackend): typeof fetch {
  return async (input, init) => {
    const raw = input instanceof Request ? input.url : String(input);
    const url = new URL(raw, globalThis.location?.href ?? "https://localhost/");
    if (globalThis.document?.documentElement?.dataset.platform === "web") {
      if (url.protocol === "blob:" || url.protocol === "data:") return webFetch(input, init);
      if (url.origin !== location.origin) {
        if (url.protocol !== "https:" || url.username || url.password) throw new TypeError("HTTPS required.");
        return openNative(plugin, new Request(input, { ...init, redirect: "error" }));
      }
      // Never let private PDF paths (including session IDs) reach the static host.
      if (url.pathname.startsWith("/_yapexam_pdf/")) {
        const path = mobilePdfPath(url.pathname + url.search);
        const request = new Request(input instanceof Request ? input : url, init);
        if (!path || !fs || request.method !== "GET") throw new TypeError("Invalid local PDF request");
        return readMobilePdf(fs, path, request);
      }
      const request = new Request(input instanceof Request ? input : url, init);
      if (!url.pathname.startsWith(new URL(".", location.href).pathname) || request.method !== "GET" ||
          request.headers.has("authorization") || request.headers.has("x-api-key")) throw new TypeError("Invalid static asset request");
      return webFetch(request, { redirect: "error" });
    }
    const path = url.origin === "https://localhost" && fs?.readRange && mobilePdfPath(raw);
    if (path && fs) {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      // Constructing a Request from a non-GET Request can consume its body.
      // Leave those requests entirely to the WebView.
      if (method === "GET") {
        const request = new Request(input instanceof Request ? input : url, init);
        const signal = request.signal;
        signal.throwIfAborted();
        let abort!: () => void;
        const aborted = new Promise<never>((_resolve, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        });
        try {
          const opened = Promise.resolve().then(() => {
            signal.throwIfAborted();
            return webFetch(input, init);
          }).then(reply => {
            if (signal.aborted) {
              cancelBody(reply, signal.reason);
              throw signal.reason;
            }
            return reply;
          });
          const reply = await Promise.race([opened, aborted]);
          if (signal.aborted) {
            cancelBody(reply, signal.reason);
            throw signal.reason;
          }
          // Capacitor's local server can answer with the HTML app shell if
          // the private PDF interceptor did not handle the request.
          if (![200, 206].includes(reply.status) ||
              reply.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/pdf") return reply;
          cancelBody(reply);
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof TypeError)) throw error;
        } finally {
          signal.removeEventListener("abort", abort);
        }
        return readMobilePdf(fs, path, request);
      }
    }
    if (raw.startsWith("/_yapexam_pdf/") || raw.startsWith("/pdf-assets/") || localUrl(url)) return webFetch(input, init);
    if (url.protocol !== "https:" || url.username || url.password) throw new TypeError("Unsupported native fetch URL");
    const request = new Request(input, { ...init, redirect: "error" });
    return openNative(plugin, request);
  };
}

/** Installs only the globals the shared core needs. Return a cleanup function
 * for headless tests and explicit bootstrap disposal. */
export function installMobileGlobals(plugin: YapExamNativePlugin, fs?: MobileFsBackend): () => void {
  const keys = ["Buffer", "process", "fetch"] as const;
  const previous = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  const webFetch = globalThis.fetch.bind(globalThis);
  const restoreHttp = setMobileHttpPlugin(plugin);
  Object.defineProperty(globalThis, "Buffer", { configurable: true, writable: true, value: BrowserBuffer });
  Object.defineProperty(globalThis, "process", {
    configurable: true, writable: true, value: { pid: 1, env: {}, argv: [], versions: {} },
  });
  Object.defineProperty(globalThis, "fetch", {
    configurable: true, writable: true, value: createMobileFetch(plugin, webFetch, fs),
  });
  return () => {
    restoreHttp();
    keys.forEach((key, index) => {
      const descriptor = previous[index];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
}
