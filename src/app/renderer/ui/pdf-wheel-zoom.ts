export const MIN_WHEEL_ZOOM = 0.5;
export const MAX_WHEEL_ZOOM = 2;

/** Trackpad events carry fractions of a step; a 100px wheel notch is 10%. */
export function createWheelZoom() {
  let remainder = 0;
  let previousTime = -Infinity;
  let direction = 0;
  return (zoom: number, event: Pick<WheelEvent, "ctrlKey" | "deltaMode" | "deltaY" | "timeStamp">, height: number): number => {
    if (!event.ctrlKey) return zoom;
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    if (!Number.isFinite(delta) || !delta) return zoom;
    const sign = Math.sign(delta);
    if (sign !== direction || event.timeStamp - previousTime > 150) remainder = 0;
    previousTime = event.timeStamp;
    direction = sign;
    remainder += Math.min(150, Math.abs(delta));
    const step = Math.floor(remainder / 10);
    remainder %= 10;
    const next = Math.max(MIN_WHEEL_ZOOM, Math.min(MAX_WHEEL_ZOOM, (Math.round(zoom * 100) - sign * step) / 100));
    if (sign > 0 && zoom === MIN_WHEEL_ZOOM || sign < 0 && zoom === MAX_WHEEL_ZOOM) remainder = 0;
    return step ? next : zoom;
  };
}
