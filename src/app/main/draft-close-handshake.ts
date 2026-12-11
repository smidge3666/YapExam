import { randomUUID } from "node:crypto";

export type DraftFlushOutcome = "saved" | "failed" | "timeout";

/** One bounded, correlated close request. Only the trusted main frame may acknowledge it. */
export class DraftCloseHandshake<T> {
  #pending?: { target: T; id: string; finish: (outcome: DraftFlushOutcome) => void; promise: Promise<DraftFlushOutcome> };
  constructor(private readonly timeoutMs = 5_000) {}

  request(target: T, send: (requestId: string) => void): Promise<DraftFlushOutcome> {
    if (this.#pending) return this.#pending.target === target ? this.#pending.promise : Promise.resolve("failed");
    const id = randomUUID();
    let resolve!: (outcome: DraftFlushOutcome) => void;
    const promise = new Promise<DraftFlushOutcome>(done => { resolve = done; });
    const finish = (outcome: DraftFlushOutcome) => {
      if (this.#pending?.id !== id) return;
      clearTimeout(timer);
      this.#pending = undefined;
      resolve(outcome);
    };
    const timer = setTimeout(() => finish("timeout"), this.timeoutMs);
    this.#pending = { target, id, finish, promise };
    try { send(id); } catch { finish("timeout"); }
    return promise;
  }

  acknowledge(target: T, requestId: string, saved: boolean): boolean {
    const pending = this.#pending;
    if (!pending || pending.target !== target || pending.id !== requestId || typeof saved !== "boolean") return false;
    pending.finish(saved ? "saved" : "failed");
    return true;
  }
}
