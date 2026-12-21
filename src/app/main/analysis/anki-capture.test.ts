import { expect, it, vi } from "vitest";
import type { PracticeDetail } from "@shared/practice.js";
import { practiceAnkiSource } from "./practice-capture.js";

vi.mock("electron", () => ({
  nativeImage: { createFromBuffer: (page: Buffer) => ({
    isEmpty: () => false, getSize: () => ({ width: 100, height: 100 }),
    crop: (rect: { x: number; y: number }) => ({
      isEmpty: () => false, getSize: () => rect, toBitmap: () => page,
      toPNG: () => Buffer.from([page[0]!, rect.x, rect.y]),
    }),
  }) },
}));

it("crops the saved Practice stem, question and scheme locally without returning whole pages or shared keys", async () => {
  const card = {
    source: {}, latest: { answer: "Attempt" },
    unit: { questionText: "Stem\nQuestion", rubric: { schemeText: "Solution" },
      stimulusSources: [{ pageKey: "q:01", box: [0, 0.1, 0.5, 0.1] }],
      fragments: [{ pageKey: "q:01", box: [0, 0.3, 0.5, 0.1] }],
      schemeRegions: [{ pageNumber: 1, box: [0, 0.6, 0.5, 0.1] }] },
    images: ["q:01", "s:01"].map((pageKey, i) => ({ pageKey, figureId: "source-page-" + pageKey,
      evidenceKind: i ? "scheme" : "question", bytes: new Uint8Array([i]) })),
  } as unknown as PracticeDetail;
  const result = await practiceAnkiSource(card);
  expect(result).toMatchObject({ scheme: "Solution", answer: "Attempt" });
  expect(result.images.map(i => [i.side, ...i.bytes])).toEqual([
    ["front", 0, 0, 10], ["front", 0, 0, 30], ["back", 1, 0, 60],
  ]);
  card.unit.choice = { options: [], key: { id: "B", source: "key" } };
  const mcq = await practiceAnkiSource(card);
  expect(mcq.scheme).toBe("B");
  expect(mcq.images).toHaveLength(2);
});
