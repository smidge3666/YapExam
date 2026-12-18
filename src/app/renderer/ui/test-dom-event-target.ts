/** Older supported Nodes ignore a boolean capture flag on listener removal.
 * Keep this browser-style test double faithful without weakening teardown checks. */
export class TestDomEventTarget extends EventTarget {
  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void {
    super.removeEventListener(type, listener, typeof options === "boolean" ? { capture: options } : options);
  }
}
