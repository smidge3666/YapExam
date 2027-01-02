import type { CapacitorBridge } from "./capacitor-bridge.js";
import { decodeBase64, encodeBase64 } from "./capacitor-bridge.js";
import type { NativeLoopbackResponse, NativeSpeechConnection, NativeSpeechEvents, YapExamNativePlugin } from "./native-plugin.js";

type ListenerHandle = { remove(): Promise<void> };

/** Also removes registrations that arrive after an early abort or failure. */
class Listeners {
  #handles: ListenerHandle[] = [];
  #disposed = false;

  async add(registration: Promise<ListenerHandle>): Promise<void> {
    const handle = await registration;
    if (this.#disposed) await handle.remove().catch(() => undefined);
    else this.#handles.push(handle);
  }

  dispose(): void {
    this.#disposed = true;
    for (const handle of this.#handles.splice(0)) {
      void handle.remove().catch(() => undefined);
    }
  }
}

function secureUrl(value: string, protocol: "https:" | "wss:"): void {
  const url = new URL(value);
  if (url.protocol !== protocol || url.username || url.password) throw new TypeError("Unsupported native URL");
}

export function sanitizeJsonFilename(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9._-]/gu, "_").replace(/^\.+|\.+$/g, "");
  return (safe.replace(/\.json$/i, "").slice(0, 120).replace(/^\.+|\.+$/g, "") || "export") + ".json";
}

/** Display metadata only: preserve readable Unicode and spaces without
 * separators, invisible controls, unbounded text or a missing PDF suffix. */
function sanitizePdfDisplayName(name: unknown, fallback: string): string {
  if (typeof name !== "string") return fallback;
  const safe = name.replace(/[\/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "_").trim();
  const suffix = safe.match(/\.pdf$/i)?.[0] ?? ".pdf";
  const stem = safe.replace(/\.pdf$/i, "").replace(/^[.\s]+|[.\s]+$/gu, "");
  const limited = Array.from(stem).slice(0, 120).join("").replace(/[.\s]+$/gu, "");
  return limited ? limited + suffix : fallback;
}

function sanitizeArchiveDisplayName(name: unknown): string {
  if (typeof name !== "string") return "session.yapexam";
  const safe = name.replace(/[\/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "_").trim();
  const suffix = safe.match(/\.(?:yapexam|zip)$/i)?.[0] ?? ".yapexam";
  const stem = safe.replace(/\.(?:yapexam|zip)$/i, "").replace(/^[.\s]+|[.\s]+$/gu, "");
  const limited = Array.from(stem).slice(0, 120).join("").replace(/[.\s]+$/gu, "");
  return limited ? limited + suffix : "session.yapexam";
}

function openHttp(bridge: CapacitorBridge, request: Request): Promise<Response> {
  secureUrl(request.url, "https:");
  const signal = request.signal;
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const listeners = new Listeners();

  return new Promise<Response>((resolve, reject) => {
    let finished = false;
    let dispatched = false;
    let receivedHeaders = false;
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let settlePull: (() => void) | undefined;
    let abortRequest: Promise<void> | undefined;
    const cancelNative = () => {
      if (!dispatched) return Promise.resolve();
      return abortRequest ??= bridge.httpAbort({ id });
    };
    const cleanup = () => {
      finished = true;
      signal.removeEventListener("abort", abort);
      listeners.dispose();
      settlePull?.();
      settlePull = undefined;
    };
    const fail = (error: unknown, cancel = true) => {
      if (finished) return;
      cleanup();
      if (receivedHeaders && controller) controller.error(error);
      else reject(error);
      if (cancel) void cancelNative().catch(() => undefined);
    };
    const abort = () => fail(signal.reason);
    const networkError = () => new TypeError("Native HTTP request failed");
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }

    void (async () => {
      await Promise.all([
        listeners.add(bridge.addListener("http:headers", event => {
          if (event.id !== id || finished || receivedHeaders) return;
          try {
            if (event.status >= 300 && event.status < 400) throw new TypeError("Native fetch rejected redirect");
            const headers = new Headers();
            for (const [name, values] of Object.entries(event.headers)) {
              for (const value of values) headers.append(name, value);
            }
            const bodyless = request.method === "HEAD" || [204, 205].includes(event.status);
            const stream = bodyless ? null : new ReadableStream<Uint8Array>({
              start(value) { controller = value; },
              async pull() {
                if (finished) return;
                const delivered = new Promise<void>(done => { settlePull = done; });
                try {
                  // Both the RPC and its corresponding frame must settle
                  // before another read can enter the native bridge.
                  await Promise.all([bridge.httpPull({ id }), delivered]);
                } catch { fail(networkError()); }
              },
              async cancel() {
                if (finished) return;
                cleanup();
                await cancelNative();
              },
            }, { highWaterMark: 0 });
            const response = new Response(stream, { status: event.status, statusText: event.statusText, headers });
            receivedHeaders = true;
            if (bodyless) cleanup(); // Native closes these responses itself.
            resolve(response);
          } catch (error) { fail(error); }
        })),
        listeners.add(bridge.addListener("http:chunk", event => {
          if (event.id !== id || finished) return;
          if (!controller || !settlePull) { fail(networkError()); return; }
          try {
            controller.enqueue(decodeBase64(event.data));
            settlePull();
            settlePull = undefined;
          } catch { fail(networkError()); }
        })),
        listeners.add(bridge.addListener("http:end", event => {
          if (event.id !== id || finished) return;
          if (!receivedHeaders) { fail(networkError()); return; }
          controller?.close();
          cleanup();
        })),
        listeners.add(bridge.addListener("http:error", event => {
          if (event.id === id) fail(networkError(), false);
        })),
      ]);
      if (finished) return;
      const body = request.body ? encodeBase64(new Uint8Array(await request.arrayBuffer())) : undefined;
      if (finished) return;
      const headers: Record<string, string> = Object.fromEntries(request.headers.entries());
      dispatched = true;
      await bridge.httpOpen({ id, url: request.url, method: request.method, headers, ...(body === undefined ? {} : { body }) });
    })().catch(() => fail(networkError()));
  });
}

async function listenLoopback(
  bridge: CapacitorBridge,
  options: { port: number; host: "127.0.0.1" | "localhost" },
  handler: (request: { method: string; url: string }) => Promise<NativeLoopbackResponse>,
) {
  if (!["127.0.0.1", "localhost"].includes(options.host) ||
      ![0, 1455, 1456, 53692].includes(options.port)) {
    throw new TypeError("Invalid loopback binding");
  }
  const id = crypto.randomUUID();
  const listeners = new Listeners();
  const writes = new Set<Promise<void>>();
  let closed = false;
  let generation = 0;
  let closing: Promise<void> | undefined;
  let drop: Promise<void> | undefined;
  const respond = (requestId: string, response: NativeLoopbackResponse, requestGeneration: number) => {
    if (closed || requestGeneration !== generation) return;
    const write = bridge.loopbackRespond({ id, requestId, ...response });
    writes.add(write);
    void write.then(() => writes.delete(write), () => writes.delete(write));
  };
  try {
    await listeners.add(bridge.addListener("loopback:request", event => {
      if (event.id !== id || closed) return;
      if (event.answered) {
        // Android already released Chrome. Pi still validates and exchanges the code.
        void handler({ method: event.method, url: event.url }).catch(() => {});
        return;
      }
      const requestGeneration = generation;
      try {
        void handler({ method: event.method, url: event.url }).then(
          response => respond(event.requestId, response, requestGeneration),
          () => respond(event.requestId, { status: 500, headers: {}, body: "Request failed." }, requestGeneration),
        ).catch(() => undefined);
      } catch {
        respond(event.requestId, { status: 500, headers: {}, body: "Request failed." }, requestGeneration);
      }
    }));
    const { port } = await bridge.loopbackListen({ id, ...options });
    if (!Number.isInteger(port) || port < 1 || port > 65535 || options.port !== 0 && port !== options.port) {
      throw new Error("Invalid native loopback port");
    }
    return {
      port,
      close() {
        return closing ??= (async () => {
          // Pi calls close() immediately after response.end(). Let the already
          // resolved handler dispatch its response before the sockets close.
          await Promise.resolve();
          closed = true;
          listeners.dispose();
          await Promise.allSettled([...writes]);
          await bridge.loopbackClose({ id });
        })();
      },
      closeAllConnections() {
        return drop ??= (async () => {
          await Promise.resolve();
          await Promise.allSettled([...writes]);
          // Invalidate all handlers admitted before the actual native drop,
          // including those that arrived while the response write drained.
          generation++;
          try { await bridge.loopbackCloseAllConnections({ id }); }
          finally { drop = undefined; }
        })();
      },
    };
  } catch (error) {
    closed = true;
    listeners.dispose();
    await bridge.loopbackClose({ id }).catch(() => undefined);
    throw error;
  }
}

function openSpeech(bridge: CapacitorBridge, url: string, headers: Record<string, string>, events: NativeSpeechEvents): NativeSpeechConnection {
  secureUrl(url, "wss:");
  const id = crypto.randomUUID();
  const listeners = new Listeners();
  let dispatched = false;
  let opened = false;
  let stopping = false;
  let released = false;
  let confirmRelease!: () => void;
  const releaseConfirmed = new Promise<void>(resolve => { confirmRelease = resolve; });
  let closeRequest: Promise<void> | undefined;
  let termination: Promise<void> | undefined;
  const release = (code: number) => {
    if (released) return;
    released = true;
    listeners.dispose();
    confirmRelease();
    events.close(code);
  };

  const ready = (async () => {
    await Promise.all([
      listeners.add(bridge.addListener("speech:open", event => {
        if (event.id !== id || released || stopping || opened) return;
        opened = event.status === 101;
        events.open(event.status);
      })),
      listeners.add(bridge.addListener("speech:message", event => {
        if (event.id !== id || released || !opened) return;
        if (typeof event.text === "string") events.message(event.text);
        else if (typeof event.data === "string") events.message(decodeBase64(event.data).buffer);
      })),
      listeners.add(bridge.addListener("speech:error", event => {
        if (event.id === id && !released) events.error(event.status);
      })),
      listeners.add(bridge.addListener("speech:close", event => {
        if (event.id === id) release(event.code);
      })),
    ]);
    if (stopping) { release(1006); return; }
    dispatched = true;
    await bridge.speechOpen({ id, url, headers });
  })().catch(() => {
    if (!released) {
      // Native rejects an open RPC only if it could not admit the socket.
      if (!stopping) events.error();
      release(1006);
    }
  });

  return {
    async send(data) {
      await ready;
      if (!opened || stopping || released) throw new Error("Native speech socket is not open");
      await bridge.speechSend({ id, ...(typeof data === "string" ? { text: data } : { data: encodeBase64(new Uint8Array(data)) }) });
    },
    close() {
      stopping = true;
      if (!dispatched) { release(1006); return Promise.resolve(); }
      return closeRequest ??= ready.then(async () => {
        if (!released) await bridge.speechClose({ id });
      });
    },
    terminate() {
      stopping = true;
      if (!dispatched) { release(1006); return Promise.resolve(); }
      return termination ??= Promise.race([releaseConfirmed, ready.then(async () => {
        if (!released) {
          await bridge.speechTerminate({ id });
          // A terminal event may arrive after the RPC acknowledgement.
          release(1006);
        }
      })]).catch(error => { termination = undefined; throw error; });
    },
  };
}

export function createCapacitorNativePlugin(bridge: CapacitorBridge): YapExamNativePlugin {
  return {
    backup: bridge,
    sessionArchive: {
      async pickArchive() {
        const { path, displayName } = await bridge.pickSessionArchive();
        if (path === null) return null;
        if (
          typeof path !== "string" ||
          !/^\/__yapexam_data__\/\.staged-picks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.yapexam$/.test(path)
        ) {
          throw new Error("Invalid staged session archive path");
        }
        return {
          path,
          fileName: sanitizeArchiveDisplayName(displayName),
          release: () => bridge.fsRm({ path, recursive: false }),
        };
      },
      build: options => bridge.sessionArchiveBuild(options),
      async share(id) {
        const { outcome } = await bridge.sessionArchiveShare({ id });
        if (outcome !== "shared" && outcome !== "canceled") throw new Error("Invalid share outcome");
        return outcome;
      },
      abort: id => bridge.sessionArchiveAbort({ id }),
      async extract(archivePath, stageDir) {
        const { entries } = await bridge.sessionArchiveExtract({ archivePath, stageDir });
        const map = new Map<
          import("@shared/session-archive.js").SessionArchiveEntryName,
          import("../../app/main/router-host.js").SessionArchiveExtractedEntry
        >();
        for (const [name, info] of Object.entries(entries)) {
          map.set(name as import("@shared/session-archive.js").SessionArchiveEntryName, {
            name: name as import("@shared/session-archive.js").SessionArchiveEntryName,
            path: info.path,
            bytes: info.bytes,
            sha256: info.sha256,
          });
        }
        return map;
      },
    },
    update: {
      download: options => bridge.updateDownload(options),
      cancel: () => bridge.updateCancel(),
      install: () => bridge.updateInstall(),
      canInstall: () => bridge.updateCanInstall(),
      onProgress: listener => bridge.addListener("update:progress", listener),
    },
    credentials: {
      describe: () => bridge.keystoreDescribe(),
      async encrypt(plaintext) {
        const { blob } = await bridge.keystoreEncrypt({ plaintext });
        return { blob: Buffer.from(decodeBase64(blob)) };
      },
      decrypt: blob => bridge.keystoreDecrypt({ blob: encodeBase64(blob) }),
    },
    async pickZipFile() {
      const { path } = await bridge.pickZipFile();
      if (path === null) return null;
      if (typeof path !== "string" || !/^\/__yapexam_data__\/\.staged-picks\/[0-9a-f-]{36}\.zip$/.test(path)) {
        throw Error("Invalid staged plugin.");
      }
      return { path, release: () => bridge.fsRm({ path, recursive: false }) };
    },
    async pickPdfFile(slot) {
      const { path, displayName } = await bridge.pickPdfFile({ slot });
      if (path === null) return null;
      if (typeof path !== "string" || !/^\/__yapexam_data__\/\.staged-picks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/.test(path)) {
        throw new Error("Invalid staged PDF path");
      }
      return { path, fileName: sanitizePdfDisplayName(displayName, slot + ".pdf"), release: () => bridge.fsRm({ path, recursive: false }) };
    },
    async beginLogShare(defaultName) {
      const filename = defaultName === "YapExam.apkg" ? defaultName : sanitizeJsonFilename(defaultName);
      const { id } = await bridge.logShareBegin({ defaultName: filename });
      return {
        async write(chunk) {
          const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
          for (let offset = 0; offset < bytes.length; offset += 256 * 1024) {
            await bridge.logShareWrite({ id, base64: encodeBase64(bytes.subarray(offset, offset + 256 * 1024)) });
          }
        },
        publish: () => bridge.logSharePublish({ id }),
        async finish() {
          const { outcome } = await bridge.logShareFinish({ id });
          if (outcome !== "shared" && outcome !== "canceled") throw new Error("Invalid share outcome");
          return outcome;
        },
        abort: () => bridge.logShareAbort({ id }),
      };
    },
    copyText: text => bridge.copyText({ text }),
    async openExternalUrl(url) {
      secureUrl(url, "https:");
      await bridge.openExternalUrl({ url });
    },
    httpOpen: async request => openHttp(bridge, request),
    loopbackListen: (options, handler) => listenLoopback(bridge, options, handler),
    speechOpen: (url, headers, events) => openSpeech(bridge, url, headers, events),
  };
}
