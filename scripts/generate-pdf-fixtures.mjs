// Dev-only fixture generator (spec §23 Phase 2 measurement gate).
//
// Produces two synthetic 40-page papers so performance work never depends on
// copyrighted SPM material:
//   fixtures/40-text.pdf  — text + vector, mixed page sizes (A4, landscape, fold-out)
//   fixtures/40-scan.pdf  — full-page 200 DPI grayscale raster, the realistic
//                           worst case for a scanned past paper.
//
// Output is gitignored; regenerate with `node scripts/generate-pdf-fixtures.mjs`.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const OUT = fileURLToPath(new URL("../fixtures/", import.meta.url));

/** Minimal PDF writer: enough structure for real PDF.js parsing. */
class Pdf {
  constructor() {
    this.objects = [];
    this.pages = [];
  }
  reserve() {
    this.objects.push(null);
    return this.objects.length; // 1-based object number
  }
  set(number, body) {
    this.objects[number - 1] = body;
  }
  add(body) {
    this.objects.push(body);
    return this.objects.length;
  }
  addPage(width, height, contentRef, resources = "<< /Font << /F1 4 0 R >> >>") {
    const number = this.reserve();
    this.set(
      number,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources ${resources} /Contents ${contentRef} 0 R >>`,
    );
    this.pages.push(number);
    return number;
  }
  build() {
    const pageNumbers = this.pages.join(" 0 R ") + " 0 R";
    this.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
    this.set(2, `<< /Type /Pages /Kids [${pageNumbers}] /Count ${this.pages.length} >>`);
    const chunks = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    let offset = chunks[0].length;
    const offsets = [];
    for (let index = 0; index < this.objects.length; index++) {
      const body = this.objects[index];
      if (body == null) throw new Error(`object ${index + 1} unset`);
      offsets.push(offset);
      const piece = Buffer.isBuffer(body)
        ? Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")])
        : Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, "latin1");
      chunks.push(piece);
      offset += piece.length;
    }
    const xref = [`xref\n0 ${this.objects.length + 1}\n`, "0000000000 65535 f \n"];
    for (const value of offsets) xref.push(`${String(value).padStart(10, "0")} 00000 n \n`);
    xref.push(`trailer\n<< /Size ${this.objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
    chunks.push(Buffer.from(xref.join(""), "latin1"));
    return Buffer.concat(chunks);
  }
}

function stream(data, dict = "") {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data, "latin1");
  return Buffer.concat([
    Buffer.from(`<< ${dict}/Length ${body.length} >>\nstream\n`, "latin1"),
    body,
    Buffer.from("\nendstream", "latin1"),
  ]);
}

function textPageContent(width, height, pageNumber) {
  const lines = [];
  lines.push("0.92 w");
  for (let index = 0; index < 26; index++) {
    const y = height - 70 - index * 24;
    lines.push(`0.1 0.1 0.1 RG 1 1 1 rg`);
    lines.push(`BT /F1 11 Tf 56 ${y} Td (${pageNumber}.${index + 1}  Question ${index + 1}  [${(index % 4) + 1}]) Tj ET`);
    lines.push(`0.35 0.35 0.4 RG 56 ${y - 8} m ${width - 56} ${y - 8} l S`);
  }
  // Vector figure block, so the page is not pure text.
  lines.push(`0.15 0.3 0.55 rg 56 120 ${width - 112} 90 re f`);
  lines.push(`0.9 0.9 0.9 rg 70 134 ${(width - 140) / 3} 62 re f 0.95 0.8 0.3 rg ${70 + (width - 140) / 3 + 12} 134 ${(width - 140) / 3} 62 re f`);
  return lines.join("\n");
}

async function buildTextPaper() {
  const pdf = new Pdf();
  const catalog = pdf.reserve();
  const pagesNode = pdf.reserve();
  const font = pdf.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  void catalog;
  void pagesNode;
  for (let pageNumber = 1; pageNumber <= 40; pageNumber++) {
    const kind = pageNumber % 10 === 0 ? "foldout" : pageNumber % 7 === 0 ? "landscape" : "a4";
    const [width, height] = kind === "foldout" ? [1191, 842] : kind === "landscape" ? [842, 595] : [595, 842];
    const content = pdf.add(stream(textPageContent(width, height, pageNumber), ""));
    pdf.addPage(width, height, content, `<< /Font << /F1 ${font} 0 R >> >>`);
  }
  return pdf.build();
}

function rasterPage(pageNumber, width, height) {
  // 200 DPI A4 in grayscale: 1654 x 2339. Low-entropy content (paper, ink,
  // rule lines, a few grey panels) keeps the file realistic in size.
  const pixels = Buffer.alloc(width * height, 246);
  const ink = (x, y, radius = 1) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const px = x + dx;
        const py = y + dy;
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        pixels[py * width + px] = 40;
      }
    }
  };
  const seed = createHash("sha256").update(String(pageNumber)).digest();
  // Scanner grain. Real 200-300 DPI scans are noisy, so they compress badly;
  // without this the fixture would be an unrealistically small download and
  // would not exercise Range streaming the way a real paper does.
  let state = (seed[0] ?? 7) * 2654435761 + pageNumber;
  const noise = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state >>> 24;
  };
  for (let index = 0; index < pixels.length; index += 1) {
    const value = pixels[index];
    if (value === 246) pixels[index] = 236 + (noise() % 14);
    else pixels[index] = Math.max(0, Math.min(255, value + ((noise() % 24) - 12)));
  }
  for (let line = 0; line < 46; line++) {
    const y = 150 + line * 44;
    const length = 900 + ((seed[line % seed.length] ?? 0) % 5) * 120;
    for (let x = 140; x < 140 + length; x++) {
      // Slightly broken strokes, as a real scan would have.
      if ((x + line) % 7 === 0) continue;
      ink(x, y, 1);
      ink(x, y + 1, 0);
    }
  }
  for (let y = 300; y < 900; y += 4) {
    for (let x = 200; x < 1200; x += 4) {
      if ((x + y) % 40 === 0) pixels[y * width + x] = 120;
    }
  }
  return pixels;
}

async function buildScanPaper() {
  const pdf = new Pdf();
  pdf.reserve();
  pdf.reserve();
  const width = 1654;
  const height = 2339;
  for (let pageNumber = 1; pageNumber <= 40; pageNumber++) {
    const pixels = rasterPage(pageNumber, width, height);
    const image = pdf.add(
      stream(deflateSync(pixels, { level: 6 }), `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode `),
    );
    const content = pdf.add(stream(`q ${595} 0 0 ${842} 0 0 cm /Im0 Do Q`, ""));
    pdf.addPage(595, 842, content, `<< /XObject << /Im0 ${image} 0 R >> >>`);
  }
  return pdf.build();
}

await mkdir(OUT, { recursive: true });
const missingOnly = process.argv.includes("--missing");
for (const [name, generate] of [["40-text.pdf", buildTextPaper], ["40-scan.pdf", buildScanPaper]]) {
  const path = join(OUT, name);
  if (missingOnly && existsSync(path)) continue;
  const bytes = await generate();
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(`fixtures/${name}  ${(bytes.length / 1024).toFixed(0)} KiB`);
}
