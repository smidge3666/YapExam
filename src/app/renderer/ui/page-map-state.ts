import type { PageMapState, PaperSlot, SettledPage } from "@shared/analysis.js";
import { correctnessOnly, type GradableUnit } from "@shared/gradable-unit.js";
import { isVersion4Unit, unitQuestionRegions, unitAnswerSpaceRegions } from "@shared/ink-regions.js";
import { parsePageRange } from "@shared/page-range.js";
import type { AnalysisStateView, RunProgressView } from "./use-session-analysis.js";

export type PageSettlement = { runId: string; seq: number; page: SettledPage };
export type MapStatus = PageMapState["status"] | "active" | "unselected" | "paired";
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
  state: AnalysisStateView | null, progress: RunProgressView | null, units: readonly GradableUnit[] = []): MapCell[] {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return [];
  const current = state?.runId && !state.stale ? state : null;
  const parsed = parsePageRange(range, pageCount);
  const selected = new Set(parsed.ok ? parsed.pages : []);
  const evidence = new Map(current?.pageStates.filter(page => page.slot === slot).map(page => [page.pageNumber, page]));
  const useProgress = current && progress?.runId === current.runId && progress.seq > current.pageProgressSeq;
  const activeKeys = useProgress
    ? (progress.status === "running" || progress.status === "stopping"
      ? (progress.activePageKeysBySlot?.[slot] ?? (progress.currentPageKeys[slot] ? [progress.currentPageKeys[slot]] : []))
      : [])
    : (current?.activePageKeysBySlot?.[slot] ?? (current?.activePageKeys[slot] ? [current.activePageKeys[slot]] : []));
  const activeSet = new Set(activeKeys);
  // A committed page is only Vision success. Promote question pages with
  // current, fully paired units after the durable structure has settled.
  const paired = new Map<number, boolean>();
  if (slot === "question" && current && (current.status === "complete" || current.status === "complete_with_failures") &&
      (!current.structure || current.structure.state === "ready" || current.structure.state === "review") &&
      !(progress?.runId === current.runId && (progress.status === "running" || progress.status === "stopping"))) {
    for (const unit of units) {
      if (unit.runId !== current.runId) continue;
      const v4 = isVersion4Unit(unit, !!current.structure);
      const ready = !unit.structureReview && (!unit.choice || !!unit.choice.key) && unit.rubric?.completeness === "complete" &&
        ((!unit.choice && unit.marks?.status === "unknown") || correctnessOnly(unit) || (unit.marks?.status === "resolved" && Number.isSafeInteger(unit.marks.maximum)));
      const pages = new Set([...unitQuestionRegions(unit, v4), ...unitAnswerSpaceRegions(unit, v4)].map(region => region.pageNumber));
      for (const page of pages) paired.set(page, (paired.get(page) ?? true) && ready);
    }
    for (const region of current.structure?.reviewRegions ?? []) {
      if (region.slot === "question") paired.set(Number(region.pageKey.slice(2)), false);
    }
  }
  return Array.from({ length: pageCount }, (_, index) => {
    const pageNumber = index + 1;
    const page = evidence.get(pageNumber);
    const status = current ? (page ? (activeSet.has(page.pageKey) ? "active" : page.status) : "unselected")
      : selected.has(pageNumber) ? "pending" : "unselected";
    return { pageNumber, status: status === "committed" && paired.get(pageNumber) === true ? "paired" : status };
  });
}
