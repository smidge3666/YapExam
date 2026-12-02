// Copy PDF.js runtime assets (cMaps, standard fonts, wasm) into the renderer's
// public directory so BOTH modes serve them locally:
//   dev  — Vite serves src/app/renderer/public/ at /
//   prod — Vite copies public/ into out/renderer at build time
// Nothing is fetched from a CDN; school hardware may be offline.
import { cp, mkdir, rm, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const destination = join(root, "src", "app", "renderer", "public", "pdf-assets");
const source = join(root, "node_modules", "pdfjs-dist");

await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
for (const name of ["cmaps", "standard_fonts", "wasm"]) {
  await cp(join(source, name), join(destination, name), { recursive: true });
}

// Fail loudly if a future pdfjs-dist drops a directory we depend on.
for (const name of ["cmaps", "standard_fonts", "wasm"]) {
  await access(join(destination, name));
}
console.log(`pdf-assets copied to ${destination}`);
