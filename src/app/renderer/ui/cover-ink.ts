import { COVER_UNIT_ID, type CoverAddress, type CoverInk, type CoverPreview } from "@shared/cover-preview.js";
import type { SessionSummary } from "@shared/types.js";
import type { PageGeometry } from "../pdf/controller.js";
import { HandwritingController, type InkFragment, type InkStroke } from "./handwriting.js";

export { COVER_UNIT_ID };
export const coverFragment = (page: PageGeometry): InkFragment => ({
  unitId: COVER_UNIT_ID, pageNumber: page.pageNumber, box: [0, 0, 1, 1], width: page.width, height: page.height,
});

type Transport = Pick<Window["harness"], "session:getCoverPreview" | "session:saveCoverInk">;

/** Session-level drawing, intentionally outside the answer draft and grading controllers. */
export class CoverInkController {
  readonly drawing = new HandwritingController();
  ink: CoverInk | null = null;
  thumb: Omit<CoverPreview, "ink"> | null = null;
  flushPreview?: () => Promise<void>;
  ready = false;
  hasSaveError = false;
  #version = 0;
  #listeners = new Set<() => void>();
  #loading?: Promise<boolean>;
  #saving?: Promise<boolean>;
  #pending?: readonly InkStroke[];
  #timer?: ReturnType<typeof setTimeout>;
  #disposed = false;
  #geometry?: PageGeometry;
  #unsubscribe: () => void;
  constructor(readonly address: CoverAddress, private readonly api: Transport) {
    this.#unsubscribe = this.drawing.subscribeDraft(() => {
      if (this.#disposed) return;
      this.#pending = this.drawing.draftStrokes(COVER_UNIT_ID);
      this.#notify();
      if (this.#timer !== undefined) clearTimeout(this.#timer);
      this.#timer = setTimeout(() => { this.#timer = undefined; void this.flush(); }, 250);
    });
  }
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); trimControllers(); }; };
  get idle(): boolean { return this.#listeners.size === 0 && !this.#loading && !this.#pending && !this.#saving; }
  getSnapshot = () => this.#version;
  get geometry(): PageGeometry | undefined { return this.#geometry ?? (this.ink ? { pageNumber: 1, width: this.ink.pageWidth, height: this.ink.pageHeight, rotation: this.ink.rotation } : undefined); }
  takeThumb = () => { const thumb = this.thumb; this.thumb = null; return thumb; };
  #notify() { this.#version++; for (const listener of this.#listeners) listener(); }
  load = (): Promise<boolean> => {
    if (this.#disposed) return Promise.resolve(false);
    if (this.ready) return Promise.resolve(true);
    if (this.#loading) return this.#loading;
    const task = Promise.resolve().then(() => this.api["session:getCoverPreview"](this.address)).then(result => {
      if (!result.ok || this.#disposed) return false;
      const { ink, ...thumb }: CoverPreview = result.value;
      this.ink = ink; this.thumb = thumb;
      if (ink) this.drawing.syncDraft(COVER_UNIT_ID, ink.strokes);
      this.ready = true; this.#notify();
      return true;
    }).catch(() => false).finally(() => { this.#loading = undefined; });
    this.#loading = task;
    return task;
  };
  #viewerPages: readonly PageGeometry[] = [];
  registerPages(pages: readonly PageGeometry[]) {
    this.#viewerPages = pages;
    this.#notify();
    return () => {
      if (this.#viewerPages === pages) { this.#viewerPages = []; this.#notify(); }
    };
  }
  get paperStrokes(): readonly InkStroke[] {
    const first = this.#viewerPages[0];
    if (!this.ready || !first || !this.matches(first)) return [];
    return this.drawing.draftStrokes(COVER_UNIT_ID).filter(({ fragment }) => {
      const page = this.#viewerPages[fragment.pageNumber - 1];
      return page && page.width === fragment.width && page.height === fragment.height;
    });
  }
  matches = (page: PageGeometry): boolean => {
    const first = this.geometry;
    return Number.isInteger(page.pageNumber) && page.pageNumber >= 1 && (page.pageNumber !== 1 || !first ||
      first.width === page.width && first.height === page.height && first.rotation === page.rotation);
  };
  admit = (page: PageGeometry, pageOne = page.pageNumber === 1 ? page : this.geometry): boolean => {
    if (!this.ready || this.#disposed || pageOne?.pageNumber !== 1 || !this.matches(pageOne) || !this.matches(page)) return false;
    this.#geometry = pageOne;
    return true;
  };
  clearPage = (pageNumber: number) => this.drawing.clearPage(COVER_UNIT_ID, pageNumber);
  finishGesture = () => this.drawing.finishGesture();
  flush = (): Promise<boolean> => {
    if (this.#timer !== undefined) { clearTimeout(this.#timer); this.#timer = undefined; }
    if (this.#disposed) return Promise.resolve(false);
    if (this.#saving) return this.#saving.then(ok => ok && this.#pending ? this.flush() : ok);
    if (!this.#pending) return Promise.resolve(true);
    const task = Promise.resolve().then(async () => {
      while (this.#pending && !this.#disposed) {
        const geometry = this.geometry;
        if (!geometry) return false;
        const strokes = this.#pending;
        const result = await this.api["session:saveCoverInk"]({ ...this.address, expectedRevision: this.ink?.revision ?? 0,
          pageWidth: geometry.width, pageHeight: geometry.height, rotation: geometry.rotation,
          strokes: [...strokes] });
        if (!result.ok || this.#disposed) return false;
        this.ink = result.value;
        if (this.#pending === strokes) this.#pending = undefined;
        this.hasSaveError = false;
        this.#notify();
      }
      return !this.#disposed;
    }).catch(() => false).then(ok => {
      if (!ok && !this.#disposed) { this.hasSaveError = true; this.#notify(); }
      return ok;
    }).finally(() => { this.#saving = undefined; trimControllers(); });
    this.#saving = task;
    return task;
  };
  dispose = () => {
    this.#disposed = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#unsubscribe();
    this.finishGesture();
    this.#listeners.clear();
  };
}

const controllers = new Map<string, CoverInkController>();
const MAX_IDLE_COVERS = 24;
function trimControllers() {
  const idle = [...controllers].filter(([, controller]) => controller.idle);
  for (const [key, controller] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE_COVERS))) {
    controller.dispose(); controllers.delete(key);
  }
}
export function getCoverInkController(session: SessionSummary): CoverInkController | undefined {
  const sha256 = session.questionPdf?.sha256;
  if (!sha256) return undefined;
  const key = JSON.stringify([session.subjectId, session.id, sha256]);
  let controller = controllers.get(key);
  if (!controller) {
    controller = new CoverInkController({ subjectId: session.subjectId, sessionId: session.id, sha256 }, window.harness);
  }
  controllers.delete(key); controllers.set(key, controller);
  return controller;
}

export function forgetCoverInk(subjectId: string, sessionId?: string): void {
  for (const [key, controller] of controllers) {
    if (controller.address.subjectId === subjectId && (sessionId === undefined || controller.address.sessionId === sessionId)) {
      controller.dispose(); controllers.delete(key);
    }
  }
}
