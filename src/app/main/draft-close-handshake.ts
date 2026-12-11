import { randomUUID } from "node:crypto";
import type { DraftFlushStatus } from "@shared/ipc.js";

export type DraftFlushOutcome = DraftFlushStatus | "timeout";

/** One bounded, correlated close request. Only the trusted main frame may acknowledge it. */
export class DraftCloseHandshake<T> {
  #pending?: { target: T; id: string; finish: (outcome: DraftFlushOutcome) => void; promise: Promise<DraftFlushOutcome> };
  constructor(private readonly timeoutMs = 5_000) {}

  request(target: T, send: (requestId: string) => void): Promise<DraftFlushOutcome> {
    if (this.#pending) return this.#pending.target === target ? this.#pending.promise : Promise.resolve("busy");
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

  acknowledge(target: T, requestId: string, status: DraftFlushStatus): boolean {
    const pending = this.#pending;
    if (!pending || pending.target !== target || pending.id !== requestId ||
        (status !== "saved" && status !== "failed" && status !== "busy")) return false;
    pending.finish(status);
    return true;
  }
}
