import type { NativeLoopbackRequest, NativeLoopbackResponse, NativeLoopbackServer, YapExamNativePlugin } from "../native-plugin.js";

let plugin: Pick<YapExamNativePlugin, "loopbackListen"> | undefined;
export function setMobileHttpPlugin(next: Pick<YapExamNativePlugin, "loopbackListen">): () => void {
  const previous = plugin;
  plugin = next;
  return () => { plugin = previous; };
}

type ErrorListener = (error: Error) => void;
type RequestListener = (request: NativeLoopbackRequest, response: MobileServerResponse) => void;
const errorWithCode = (code: string) => Object.assign(new Error(code), { code });

export class MobileServerResponse {
  #status = 200;
  #headers: Record<string, string | string[]> = {};
  #ended = false;
  constructor(private readonly complete: (response: NativeLoopbackResponse) => void) {}
  writeHead(status: number, headers: Record<string, string | string[]> = {}): this {
    if (this.#ended) throw errorWithCode("ERR_HTTP_HEADERS_SENT");
    this.#status = status;
    this.#headers = { ...headers };
    return this;
  }
  end(body = ""): this {
    if (!this.#ended) {
      this.#ended = true;
      this.complete({ status: this.#status, headers: this.#headers, body });
    }
    return this;
  }
}

export class MobileServer {
  #listeners = new Map<ErrorListener, boolean>();
  #binding?: Promise<NativeLoopbackServer>;
  #server?: NativeLoopbackServer;
  #closing?: Promise<void>;
  #pending = new Set<(error: Error) => void>();
  constructor(private readonly listener: RequestListener) {}

  on(event: "error", callback: ErrorListener): this {
    if (event === "error") this.#listeners.set(callback, false);
    return this;
  }
  once(event: "error", callback: ErrorListener): this {
    if (event === "error") this.#listeners.set(callback, true);
    return this;
  }
  off(event: "error", callback: ErrorListener): this {
    if (event === "error") this.#listeners.delete(callback);
    return this;
  }
  removeListener(event: "error", callback: ErrorListener): this { return this.off(event, callback); }
  #emitError(error: unknown) {
    const fault = error instanceof Error ? error : new Error("Loopback server failed");
    if (!this.#listeners.size) throw fault;
    for (const [callback, once] of [...this.#listeners]) {
      if (once) this.#listeners.delete(callback);
      callback(fault);
    }
  }

  listen(port: number, host: string, callback?: () => void): this {
    if (host !== "127.0.0.1" && host !== "localhost") throw errorWithCode("EACCES");
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("Invalid loopback port");
    if (this.#binding) throw errorWithCode("ERR_SERVER_ALREADY_LISTEN");
    const driver = plugin;
    this.#binding = Promise.resolve().then(async () => {
      if (!driver) throw new Error("Mobile loopback driver unavailable");
      const server = await driver.loopbackListen({ port, host }, request => this.#respond(request));
      if (!Number.isInteger(server.port) || server.port < 1 || server.port > 65535 || port !== 0 && server.port !== port) {
        await server.close();
        throw new Error("Invalid native loopback port");
      }
      return server;
    });
    void this.#binding.then(server => {
      if (!this.#closing) { this.#server = server; callback?.(); }
    }, error => {
      this.#binding = undefined;
      this.#emitError(error);
    });
    return this;
  }

  #respond(request: NativeLoopbackRequest): Promise<NativeLoopbackResponse> {
    if (this.#closing) return Promise.reject(errorWithCode("ERR_SERVER_NOT_RUNNING"));
    return new Promise((resolve, reject) => {
      const rejectPending = (error: Error) => { this.#pending.delete(rejectPending); reject(error); };
      this.#pending.add(rejectPending);
      try {
        this.listener(request, new MobileServerResponse(response => {
          this.#pending.delete(rejectPending);
          resolve(response);
        }));
      } catch (error) {
        this.#pending.delete(rejectPending);
        reject(error);
      }
    });
  }

  address(): { address: "127.0.0.1"; family: "IPv4"; port: number } | null {
    return this.#server ? { address: "127.0.0.1", family: "IPv4", port: this.#server.port } : null;
  }

  close(callback?: (error?: Error) => void): this {
    const binding = this.#binding;
    if (!binding) {
      if (callback) queueMicrotask(() => callback(errorWithCode("ERR_SERVER_NOT_RUNNING")));
      return this;
    }
    this.#server = undefined;
    this.#closing ??= binding.then(server => server.close());
    void this.#closing.then(() => callback?.(), error => {
      if (callback) callback(error);
      else this.#emitError(error);
    });
    return this;
  }

  closeAllConnections(): void {
    for (const reject of [...this.#pending]) reject(errorWithCode("ECONNRESET"));
    // Pi calls this immediately after close(); retain the binding until both
    // operations are dispatched so preconnected browser sockets are dropped.
    void this.#binding?.then(server => server.closeAllConnections()).catch(error => this.#emitError(error));
  }
}

export function createServer(listener: RequestListener): MobileServer {
  return new MobileServer(listener);
}
