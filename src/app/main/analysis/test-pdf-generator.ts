/**
 * Generates the synthetic PDFs the digital-path tests read (review finding 3).
 *
 * The review's point was that the real-paper tests confirm positive detections and nothing
 * else: no checked-in document with **tagged ground truth**, no near-miss ruled paths, no
 * page carrying a scanned and a digital page in the SAME file. This generator produces
 * exactly those, deterministically, with no dependency: a minimal PDF writer is enough.
 *
 * Every value the tests assert comes from `GROUND_TRUTH` below, which is the same object the
 * writer uses to draw the page — so a test cannot drift from the document it describes.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A minimal PDF writer: enough structure for real PDF.js parsing.
 *
 * Object numbering is fixed at construction: 1 catalogue, 2 pages tree, 3 regular font,
 * 4 bold font, 5 the image XObject, and everything else allocated after. Getting this wrong
 * produces a "pages tree contains circular reference" from PDF.js rather than a readable
 * error, so the reservation is explicit.
 */
class PdfWriter {
  readonly #objects: (string | Buffer)[] = [
    // 1-5 are reserved below and overwritten in `build`.
    "",
    "",
    "",
    "",
    "",
  ];
  readonly #pages: number[] = [];

  #add(body: string | Buffer): number {
    this.#objects.push(body);
    return this.#objects.length;
  }

  /** A page whose content stream is `content`, at `widthPt` × `heightPt`, rotatable. */
  addPage(input: {
    readonly widthPt: number;
    readonly heightPt: number;
    readonly content: string;
    readonly rotate?: number;
    readonly imageObjectId?: number;
  }): void {
    let resources = "<< /Font << /F1 3 0 R /F2 4 0 R >> >>";
    if (input.imageObjectId !== undefined) {
      resources = `<< /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 ${input.imageObjectId} 0 R >> >>`;
    }
    const content = Buffer.from(input.content, "latin1");
    const contentRef = this.#add(
      Buffer.concat([
        Buffer.from(`<< /Length ${content.length} >>\nstream\n`, "latin1"),
        content,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
    const page = this.#add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${input.widthPt} ${input.heightPt}] ` +
        `/Resources ${resources} /Contents ${contentRef} 0 R` +
        `${input.rotate ? ` /Rotate ${input.rotate}` : ""} >>`,
    );
    this.#pages.push(page);
  }

  build(): Buffer {
    this.#objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
    this.#objects[1] = `<< /Type /Pages /Kids [${this.#pages.map((n) => `${n} 0 R`).join(" ")}] /Count ${this.#pages.length} >>`;
    this.#objects[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
    this.#objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
    this.#objects[4] = Buffer.concat([
      Buffer.from(
        "<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 16 >>\nstream\n",
        "latin1",
      ),
      Buffer.alloc(16, 0x80),
      Buffer.from("\nendstream", "latin1"),
    ]);

    const chunks: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    let offset = chunks[0]!.length;
    const offsets: number[] = [];
    for (const [index, body] of this.#objects.entries()) {
      offsets.push(offset);
      const piece = Buffer.isBuffer(body)
        ? Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")])
        : Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, "latin1");
      chunks.push(piece);
      offset += piece.length;
    }
    const xref = [`xref\n0 ${this.#objects.length + 1}\n`, "0000000000 65535 f \n"];
    for (const value of offsets) xref.push(`${String(value).padStart(10, "0")} 00000 n \n`);
    xref.push(`trailer\n<< /Size ${this.#objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
    chunks.push(Buffer.from(xref.join(""), "latin1"));
    return Buffer.concat(chunks);
  }
}

/**
 * The document the tests describe.
 *
 * Page 1: a DIGITAL scheme page with three ruled-line cases — a real underline, a table-cell
 * fill far wider than its run, and a grey band over a run. Page 2: a SCANNED page (a picture
 * filling it, no text) in the SAME file. Page 3: a digital page rotated 90°.
 */
export const MIXED_DOCUMENT = {
  /** Tags the tests assert. Any change here must fail a test, by design. */
  groundTruth: {
    pages: 3,
    page1: {
      /** The one run a landed underline marks. */
      underlinedText: "Causes sickle cell anemia",
      /** Runs that sit under a near-miss path and must NOT be underlines. */
      notUnderlined: ["Symptoms appear before", "Answer line"],
      /** The printed mark cells on the page. */
      marks: ["1", "3"],
    },
    page2: {
      /** A scanned page: no text layer at all. */
      textItems: 0,
      /** One full-page picture placement. */
      figures: 1,
    },
    page3: {
      rotation: 90,
      /** The run on the rotated page, and its box in the displayed frame. */
      text: "Rotated heading",
    },
    /** Digital body lines, so the page clears the SHIPPED routing cutoff (20 `showText`). */
    fillerLines: 24,
    pageWidthPt: 595,
    pageHeightPt: 842,
  },
} as const;

/** Draw `text` at (x, baselineY) in print space with a font and size. */
export function textAt(input: {
  readonly text: string;
  readonly x: number;
  readonly baselineY: number;
  readonly bold?: boolean;
  readonly sizePt?: number;
}): string {
  const font = input.bold ? "/F2" : "/F1";
  const size = input.sizePt ?? 12;
  // Escape the three characters that matter in a PDF literal string.
  const escaped = input.text.replace(/([()\\])/g, "\\$1");
  return `BT ${font} ${size} Tf 1 0 0 1 ${input.x} ${input.baselineY} Tm (${escaped}) Tj ET\n`;
}

/** A filled rectangle in print space: what both cell shading and a rule are made of. */
export function filledRect(input: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly grey?: number;
}): string {
  const grey = input.grey ?? 0;
  return `${grey} ${grey} ${grey} rg\n${input.x} ${input.y} ${input.width} ${input.height} re f\n`;
}

/** A picture placement (XObject `Im1`) at an explicit rectangle. */
export function imageAt(input: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): string {
  return `q ${input.width} 0 0 ${input.height} ${input.x} ${input.y} cm /Im1 Do Q\n`;
}

/** Build the mixed document's bytes (deterministic: no timestamps, no randomness). */
export function buildMixedPdf(): Buffer {
  const truth = MIXED_DOCUMENT.groundTruth;

  // --- page 1: digital, with one real underline and two near misses -------------
  const page1 = [
    textAt({ text: "BAHAGIAN A", x: 250, baselineY: 800, bold: true }),
    textAt({ text: "(a)", x: 79, baselineY: 720 }),
    textAt({ text: "Answer line", x: 133, baselineY: 720 }),
    textAt({ text: "1", x: 482, baselineY: 720 }),
    textAt({ text: "Causes sickle cell anemia", x: 174, baselineY: 680 }),
    // The real underline: a black hairline exactly the width of the run above it.
    filledRect({ x: 172, y: 676, width: 128, height: 0.5 }),
    textAt({ text: "Symptoms appear before", x: 174, baselineY: 640 }),
    // Near miss 1: a table-cell fill, far wider than the run.
    filledRect({ x: 160, y: 636, width: 380, height: 0.5 }),
    textAt({ text: "3", x: 533, baselineY: 600 }),
    // Near miss 2: a GREY band over a run — a highlight, not an underline.
    filledRect({ x: 170, y: 560, width: 132, height: 0.5, grey: 0.75 }),
    textAt({ text: "Answer line", x: 174, baselineY: 564 }),
    // Real body lines. They exist so this page crosses the SHIPPED `digitalTextRunMin` (20)
    // and the mixed-file routing test therefore exercises production behaviour, not a
    // cutoff of 1 chosen to make a sparse fixture pass (review round 2, blocker 3).
    ...Array.from({ length: truth.fillerLines }, (_, index) =>
      textAt({ text: `Line ${index + 1} of the answer.`, x: 90, baselineY: 520 - index * 14 }),
    ),
  ].join("");

  // --- page 2: scanned, in the SAME file ---------------------------------------
  const page2 = imageAt({ x: 0, y: 0, width: truth.pageWidthPt, height: truth.pageHeightPt });

  // --- page 3: digital, rotated 90° --------------------------------------------
  const page3 = textAt({ text: truth.page3.text, x: 200, baselineY: 400 });

  const writer = new PdfWriter();
  writer.addPage({ widthPt: truth.pageWidthPt, heightPt: truth.pageHeightPt, content: page1 });
  writer.addPage({
    widthPt: truth.pageWidthPt,
    heightPt: truth.pageHeightPt,
    content: page2,
    imageObjectId: MIXED_PDF_OBJECTS.image,
  });
  writer.addPage({
    widthPt: truth.pageWidthPt,
    heightPt: truth.pageHeightPt,
    content: page3,
    rotate: truth.page3.rotation,
  });
  return writer.build();
}

/** Write the mixed document into `dir` and return its path. */
export function writeMixedPdf(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "mixed-digital-scanned.pdf");
  writeFileSync(path, buildMixedPdf());
  return path;
}

/** The reserved object number of the picture XObject a "scanned" page places. */
export const MIXED_PDF_OBJECTS = { image: 5 } as const;
