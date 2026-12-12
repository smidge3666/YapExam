import type { OpenSpeechSocket } from "../../app/main/voice/deepgram-stream.js";
import type { NativeSpeechConnection, YapExamNativePlugin } from "./native-plugin.js";

/** Only the WebSocket surface used by DeepgramStream and its warm session. */
class MobileSpeechSocket extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  status?: number;
  disposed = false;
  #connection!: NativeSpeechConnection;
  #queue = Promise.resolve();
  #terminated = false;

  constructor(plugin: Pick<YapExamNativePlugin, "speechOpen">, url: URL, headers: Record<string, string>) {
    super();
    this.#connection = plugin.speechOpen(url.href, headers, {
      // Never emit events before the core has installed its listeners.
      open: status => queueMicrotask(() => {
        if (this.readyState !== 0 || this.disposed) return;
        this.status = status;
        if (status !== 101) { this.#error(status); return; }
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
      }),
      message: data => queueMicrotask(() => {
        if (this.readyState === 1 && !this.disposed) this.dispatchEvent(new MessageEvent("message", { data }));
      }),
      error: status => queueMicrotask(() => this.#error(status)),
      close: code => queueMicrotask(() => this.#closed(code)),
    });
  }

  #error(status?: number): void {
    if (this.disposed || this.readyState === 3) return;
    if (status !== undefined) this.status = status;
    this.dispatchEvent(new Event("error"));
  }

  #closed(code: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (!this.disposed) this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }

  send(data: string | ArrayBuffer): void {
    if (this.readyState !== 1 || this.disposed) throw new DOMException("Socket is not open", "InvalidStateError");
    const frame = typeof data === "string" ? data : data.slice(0);
    const size = typeof frame === "string" ? new TextEncoder().encode(frame).byteLength : frame.byteLength;
    this.bufferedAmount += size;
    this.#queue = this.#queue.then(async () => {
      if (this.#terminated || this.readyState === 3 || this.disposed) return;
      try { await this.#connection.send(frame); }
      catch { this.#terminated = true; this.#error(); this.terminate(); }
    }).finally(() => { this.bufferedAmount -= size; });
  }

  close(): void {
    if (this.readyState >= 2) return;
    const connecting = this.readyState === 0;
    this.readyState = 2;
    const close = async () => {
      if (this.#terminated || this.readyState === 3) return;
      try { await this.#connection.close(); }
      catch { this.#error(); this.terminate(); }
    };
    // While connecting there is no PCM to drain.
    if (connecting) void close();
    else void this.#queue.then(close);
  }

  terminate(): void {
    if (this.readyState === 3) return;
    this.#terminated = true;
    this.readyState = 2;
    // Only the native acknowledgement (or close event) proves release.
    void Promise.resolve().then(() => this.#connection.terminate()).then(
      () => this.#closed(1006), () => this.#error(),
    );
  }

  dispose(): void {
    this.disposed = true;
    if (this.readyState !== 3) this.terminate();
  }
}

export function createOpenSpeechSocket(plugin: Pick<YapExamNativePlugin, "speechOpen">): OpenSpeechSocket {
  return (url, headers) => {
    if (url.protocol !== "wss:" || url.username || url.password) throw new TypeError("Unsupported speech socket URL");
    const socket = new MobileSpeechSocket(plugin, url, headers);
    return {
      ws: socket as unknown as WebSocket,
      status: () => socket.status,
      terminate: () => socket.terminate(),
      dispose: () => socket.dispose(),
      released: () => socket.readyState === 3,
    };
  };
}
