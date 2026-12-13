type CloseReader = () => Promise<void> | void;

/** Single renderer: all PDF.js owners of a session slot join the same removal barrier. */
export class SlotReaders {
  readonly #readers = new Map<string, Set<() => Promise<void>>>();
  readonly #blocked = new Set<string>();

  isBlocked(key: string): boolean {
    return this.#blocked.has(key);
  }

  register(key: string, release: CloseReader): (() => Promise<void>) | null {
    if (this.isBlocked(key)) return null;
    let readers = this.#readers.get(key);
    if (!readers) this.#readers.set(key, readers = new Set());
    const group = readers;
    let closing: Promise<void> | undefined;
    const close = () => closing ??= Promise.resolve().then(release).then(() => {
      group.delete(close);
      if (group.size === 0) this.#readers.delete(key);
    });
    // Keep a failed reader registered: it has not acknowledged release, so a retry must
    // not silently convert the failure into permission to unlink. Reloading releases it.
    group.add(close);
    return close;
  }

  /** Both slots must acknowledge release before a whole-session mutation. */
  withSessionClosed<T>(subjectId: string, sessionId: string, mutate: () => Promise<T>): Promise<T> {
    const prefix = `${subjectId}/${sessionId}`;
    return this.withClosed(`${prefix}/question`, () => this.withClosed(`${prefix}/scheme`, mutate));
  }

  async withClosed<T>(key: string, mutate: () => Promise<T>): Promise<T> {
    if (this.#blocked.has(key)) throw new Error("slot close already in progress");
    this.#blocked.add(key);
    try {
      const results = await Promise.allSettled([...(this.#readers.get(key) ?? [])].map((close) => close()));
      if (results.some((result) => result.status === "rejected")) throw new Error("PDF reader did not release the slot");
      return await mutate();
    } finally {
      this.#blocked.delete(key);
    }
  }
}

export const pdfSlotReaders = new SlotReaders();
