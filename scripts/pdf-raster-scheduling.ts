/** PDF.js 6.5 gates display-intent continuations on animation frames, even for
 * detached canvases. Use its microtask path only for our rasteriser. Print
 * intent would also change annotation and optional layer visibility. */
export function rasterScheduling(source: string): string {
  const option = "useRequestAnimationFrame: !intentPrint,";
  if (source.split(option).length !== 2) throw new Error("Pinned PDF.js render scheduler changed.");
  return source.replace(option, 'useRequestAnimationFrame: !intentPrint && !canvas?.hasAttribute?.("data-yapexam-raster"),');
}
