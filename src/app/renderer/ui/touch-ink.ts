/** Track all fingers until release; the second finger rolls back live touch ink.
 * A pen stroke is not cancelled by a palm or second touch. */
export class TouchInkGuard {
  #touches = new Set<number>();
  constructor(private readonly cancelTouch: () => void) {}
  down = (event: Pick<PointerEvent, "pointerType" | "pointerId">) => {
    if (event.pointerType !== "touch") return;
    this.#touches.add(event.pointerId);
    if (this.#touches.size > 1) this.cancelTouch();
  };
  up = (event: Pick<PointerEvent, "pointerType" | "pointerId">) => {
    if (event.pointerType === "touch") this.#touches.delete(event.pointerId);
  };
  admits(event: Pick<PointerEvent, "pointerType" | "isPrimary" | "button">, fingerDraw: boolean): boolean {
    if (event.pointerType === "touch") return fingerDraw && event.isPrimary && this.#touches.size === 1 && event.button === 0;
    return (event.pointerType === "mouse" || event.pointerType === "pen") &&
      (event.button === 0 || event.pointerType === "pen" && event.button === 5);
  }
  bind(): () => void {
    window.addEventListener("pointerdown", this.down, true);
    window.addEventListener("pointerup", this.up, true);
    window.addEventListener("pointercancel", this.up, true);
    return () => {
      window.removeEventListener("pointerdown", this.down, true);
      window.removeEventListener("pointerup", this.up, true);
      window.removeEventListener("pointercancel", this.up, true);
      this.#touches.clear();
    };
  }
}
