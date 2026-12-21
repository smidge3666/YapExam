// The plugin transport permits four images. Keep the original crops for review
// and export, and number each panel with its request-local figure index.
export async function visionImages(blobs: Blob[], signal: AbortSignal): Promise<Blob[]> {
  const limit = 3 * 1024 * 1024;
  if (blobs.length <= 4 && blobs.every(blob => blob.size <= limit)) return blobs;
  const sheets: Blob[] = [];
  const size = Math.ceil(blobs.length / 4);
  for (let start = 0; start < blobs.length; start += size) {
    const parts: ImageBitmap[] = [];
    try {
      for (const blob of blobs.slice(start, start + size)) {
        signal.throwIfAborted();
        parts.push(await createImageBitmap(blob));
      }
      const width = Math.max(160, ...parts.map(p => p.width));
      const height = parts.reduce((sum, p) => sum + 42 + p.height, 0);
      const scale = Math.min(1, 2400 / width, 3600 / height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(width * scale);
      canvas.height = Math.ceil(height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("Could not prepare Anki figures.");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.fillStyle = "black";
      ctx.font = "bold 26px sans-serif";
      let y = 0;
      for (const [i, part] of parts.entries()) {
        ctx.fillText("Figure " + (start + i + 1), 4, y + 30);
        ctx.drawImage(part, 0, y + 42);
        y += 42 + part.height;
      }
      const sheet = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (!sheet || sheet.size > limit) throw Error("Select fewer figures in Source question.");
      sheets.push(sheet);
    } finally {
      for (const part of parts) part.close();
    }
  }
  return sheets;
}
