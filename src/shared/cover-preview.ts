import type { DraftInkStroke } from "./voice.js";

export const COVER_UNIT_ID = "cover-page";
export type CoverAddress = { subjectId: string; sessionId: string; sha256: string };
export type CoverInk = {
  version: 1; sha256: string; revision: number;
  pageWidth: number; pageHeight: number; rotation: number; strokes: DraftInkStroke[];
};
export type CoverPreview = { ink: CoverInk | null; thumb: ArrayBuffer | null; composed?: boolean };
export type CoverInkSave = CoverAddress & Pick<CoverInk, "pageWidth" | "pageHeight" | "rotation" | "strokes"> & { expectedRevision: number };
export type CoverThumbSave = CoverAddress & { bytes: ArrayBuffer; composed?: boolean };
