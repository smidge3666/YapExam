import type { PageMapState, PaperSlot, SettledPage } from "@shared/analysis.js";
import { parsePageRange } from "@shared/page-range.js";
import type { AnalysisStateView, RunProgressView } from "./use-session-analysis.js";

export type PageSettlement = { runId: string; seq: number; page: SettledPage };
export type MapStatus = PageMapState["status"] | "active" | "unselected";
export type MapCell = { pageNumber: number; status: MapStatus };

/** Replay only newer events from the manifest's own run and page set. */
export function applyPageSettlements(state: AnalysisStateView, settlements: Iterable<PageSettlement>): AnalysisStateView {
  if (!state.runId || state.stale) return state;
  const newer = new Map<string, PageSettlement>();
  for (const event of settlements) {
    if (event.runId !== state.runId || event.seq <= state.pageProgressSeq) continue;
    const previous = newer.get(event.page.pageKey);
    if (!previous || previous.seq < event.seq) newer.set(event.page.pageKey, event);
  }
  if (!newer.size) return state;
  return { ...state, pageStates: state.pageStates.map(page => {
    const event = newer.get(page.pageKey);
    return event && event.page.slot === page.slot ? { ...page, status: event.page.status } : page;
  }) };
}

/** Physical count comes from the reader or the estimate; never infer it from a run's counters. */
export function projectPageMap(slot: PaperSlot, pageCount: number, range: string | null,
  state: AnalysisStateView | null, progress: RunProgressView | null): MapCell[] {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return [];
  const current = state?.runId && !state.stale ? state : null;
  const parsed = parsePageRange(range, pageCount);
  const selected = new Set(parsed.ok ? parsed.pages : []);
  const evidence = new Map(current?.pageStates.filter(page => page.slot === slot).map(page => [page.pageNumber, page]));
  const active = current && progress?.runId === current.runId && progress.seq > current.pageProgressSeq
    ? (progress.status === "running" || progress.status === "stopping" ? progress.currentPageKeys[slot] : null)
    : current?.activePageKeys[slot] ?? null;
  return Array.from({ length: pageCount }, (_, index) => {
    const pageNumber = index + 1;
    const page = evidence.get(pageNumber);
    const status = current ? (page ? (page.pageKey === active ? "active" : page.status) : "unselected")
      : selected.has(pageNumber) ? "pending" : "unselected";
    return { pageNumber, status };
  });
}
