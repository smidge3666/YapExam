import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { ReviewRegion } from "@shared/analysis.js";
import type { SessionSummary } from "@shared/types.js";
import type { ViewerOverlayInput } from "./PdfViewer.js";
import { bindPanelResize, QuestionPaper, ReviewUnitActions } from "./QuestionPaper.js";
import { STORAGE_KEYS } from "../storage.js";
import { HandwritingController } from "./handwriting.js";

type MenuTestState = { open: boolean; captureState: boolean; sessionId: string; deps?: readonly unknown[]; commit?: () => void };
const mocked = vi.hoisted(() => ({ start: vi.fn(), viewer: vi.fn(), repairActive: false, menu: undefined as MenuTestState | undefined }));
vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const result = react.useState(initial);
      const menu = mocked.menu;
      if (!menu?.captureState) return result;
      menu.captureState = false;
      return [menu.open, (next: boolean | ((previous: boolean) => boolean)) => {
        menu.open = typeof next === "function" ? next(menu.open) : next;
      }];
    },
    useLayoutEffect: (effect: () => void, deps?: readonly unknown[]) => {
      react.useLayoutEffect(effect, deps);
      const menu = mocked.menu;
      if (menu && deps?.length === 2 && typeof deps[0] === "boolean" && deps[1] === menu.sessionId &&
          (!menu.deps || deps.some((dep, index) => dep !== menu.deps?.[index]))) {
        menu.deps = deps;
        menu.commit = effect;
      }
    },
  };
});
vi.mock("./question-repair.js", () => ({ useQuestionRepair: () => ({ active: mocked.repairActive, start: mocked.start, selection: undefined, cancel: vi.fn(), restore: vi.fn() }) }));
vi.mock("./PdfViewer.js", () => ({ PdfViewer: (props: { overlay?: ViewerOverlayInput; mobileStartActions?: ReactNode; actions?: ReactNode; centerActions?: ReactNode; endActions?: ReactNode }) => { mocked.viewer(props); return <>{props.mobileStartActions}{props.actions}{props.centerActions}{props.endActions}</>; } }));

const session: SessionSummary = { id: "b".repeat(32), subjectId: "a".repeat(32), name: "Paper", createdAt: "", questionPdf: { fileName: "paper.pdf", bytes: 1000, sha256: "a".repeat(64) }, schemePdf: null, pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null } };
const region: ReviewRegion = { fragmentId: "raw", slot: "question", pageKey: "q:01", box: [0, 0, 1, 1], reason: "unknown_capacity", candidateUnitIds: [] };
function render(overlay: ViewerOverlayInput) {
  const onPanelChange = vi.fn();
  const element = <QuestionPaper subjectId={session.subjectId} session={session} activePanel={null} onPanelChange={onPanelChange} controls={null} onError={vi.fn()} overlay={overlay} onRepairChanged={vi.fn(async () => {})} />;
  const html = renderToStaticMarkup(element);
  const props = mocked.viewer.mock.lastCall?.[0] as { overlay: ViewerOverlayInput; actions: ReactNode; centerActions: ReactNode };
  return { html, props, onPanelChange };
}

function findElement(node: ReactNode, predicate: (element: React.ReactElement<Record<string, unknown>>) => boolean): React.ReactElement<Record<string, unknown>> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue;
    if (predicate(child)) return child;
    const found = findElement(child.props.children as ReactNode, predicate);
    if (found) return found;
  }
  return undefined;
}

beforeEach(() => vi.clearAllMocks());
describe("question paper review activation", () => {
  it.each([["unknown_capacity", "unknown_capacity"], ["validation", "invalid_structure"], ["validation", "stale_digest"]])("ignores %s (%s) quarantine but preserves the explicit Select question action", (code, reason) => {
    const { html, props, onPanelChange } = render({ units: [], runId: "run", status: "complete", structure: { state: "review", code, canRetry: true, reviewRegions: [{...region, reason}] } });
    expect(html).toContain('class="secondary-button pdf-select-question">Select question</button>');
    expect(props.overlay.onReviewRepair).toBeUndefined();
    props.overlay.onReviewRepair?.("raw");
    expect(mocked.start).not.toHaveBeenCalled();
    expect(onPanelChange).not.toHaveBeenCalled();
    expect(findElement(props.actions, el => el.type === "button" && el.props.children === "Select question")).toBeUndefined();
  });
  it("places contextual stimulus jumps in the centered toolbar slot and keeps Select question in the bottom bar", () => {
    const unit = { ...emptyUnit("1a"), runId: "run", stimulusSources: [{ pageKey: "q:02", partIndex: 0, box: [0, 0, 1, 1] as [number, number, number, number] }] };
    const { html, props } = render({ units: [unit], runId: "run", status: "complete", selectedUnitId: unit.unitId });
    expect(findElement(props.centerActions, el => el.type === "button" && String(el.props.children).includes("Stimulus"))).toBeDefined();
    expect(html).toContain('class="pdf-bottom-bar"');
    expect(html).toContain('class="pdf-bottom-left"><button type="button" class="secondary-button pdf-select-question">Select question</button>');
  });
  it("moves mobile context jumps and question reselection off the toolbar", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    try {
      const unit = { ...emptyUnit("1a"), runId: "run", stimulusSources: [{ pageKey: "q:02", partIndex: 0 }] };
      const { html, props } = render({ units: [unit], runId: "run", status: "complete", selectedUnitId: unit.unitId });
      expect(html).toContain('class="mobile-pdf-menu-toggle"');
      expect(html).not.toContain("pdf-select-question");
      expect(html).not.toContain("Previous question");
      expect(props.centerActions).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });
  it("still activates a genuine review region and passes ordinary selection through unchanged", () => {
    const onSelect = vi.fn();
    const unit = { ...emptyUnit("verified"), runId: "run" };
    const { props } = render({ units: [unit], runId: "run", status: "complete", onSelect, structure: { state: "review", code: "validation", canRetry: false, reviewRegions: [{ ...region, reason: "identity_conflict", candidateUnitIds: [unit.unitId] }] } });
    props.overlay.onReviewRepair?.("raw");
    expect(mocked.start).toHaveBeenCalledExactlyOnceWith(unit.unitId);
    props.overlay.onSelect?.(unit.unitId);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(unit.unitId);
  });
  it("keeps global quarantine inert alongside an intentionally repairable conflict", () => {
    const unit = { ...emptyUnit("verified"), runId: "run" };
    const conflict = { ...region, fragmentId: "conflict", reason: "identity_conflict", candidateUnitIds: [unit.unitId] };
    const { props, onPanelChange } = render({ units: [unit], runId: "run", status: "complete", structure: { state: "review", code: "validation", canRetry: false, reviewRegions: [{ ...region, reason: "stale_digest" }, conflict] } });
    expect(props.overlay.onReviewRepair).toBeDefined();
    props.overlay.onReviewRepair?.("raw");
    expect(mocked.start).not.toHaveBeenCalled();
    expect(onPanelChange).not.toHaveBeenCalled();
    props.overlay.onReviewRepair?.("conflict");
    expect(mocked.start).toHaveBeenCalledExactlyOnceWith(unit.unitId);
  });
});

describe("paper controls overlay resize", () => {
  it.each(["desktop", "wide"])("keeps scheme in the shared overlay with compact close controls (%s)", layout => {
    if (layout !== "desktop") {
      vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
      vi.stubGlobal("window", { matchMedia: () => ({ matches: layout === "narrow" }) });
    }
    try {
      const withScheme = { ...session, schemePdf: { ...session.questionPdf!, fileName: "scheme.pdf" } };
      const onPanelChange = vi.fn();
      const html = renderToStaticMarkup(<QuestionPaper subjectId={session.subjectId} session={withScheme} activePanel="scheme" onPanelChange={onPanelChange} controls={<div>Analysis</div>} onError={vi.fn()} />);
      expect(html).toMatch(/<aside id="paper-controls"[^>]+data-open="true".*id="paper-scheme".*<\/aside>/);
      expect(html).toContain('class="session-side-panel controls-scroll" hidden=""');
      expect(html).not.toContain("scheme-panel-navigation");
      expect(html.match(/aria-label="Close marking scheme"/g)).toHaveLength(1);
      const action = mocked.viewer.mock.lastCall?.[0].endActions;
      expect(html).toContain('aria-label="Close marking scheme" title="Close marking scheme">×</button>');
      action.props.onClick();
      expect(onPanelChange).toHaveBeenCalledExactlyOnceWith("controls");
      expect(html.slice(html.indexOf('id="paper-scheme"'))).not.toContain("mobile-panel-close");
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(["desktop", "wide Android"])("pins navigation inside paper controls above the scroll area on %s", layout => {
    if (layout === "wide Android") {
      vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
      vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    }
    try {
      const html = renderToStaticMarkup(<QuestionPaper
        subjectId={session.subjectId} session={session} activePanel="controls" onPanelChange={vi.fn()}
        panelNavigation={<nav className="paper-side-navigation">Tabs</nav>}
        controls={<div>Analysis</div>} onError={vi.fn()} />);
      expect(html).toMatch(/<aside id="paper-controls"[^>]*><div class="scheme-resize-handle"[^>]*><\/div><nav class="paper-side-navigation">Tabs<\/nav><div class="session-side-panel controls-scroll"><div>Analysis<\/div>/);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(["Analysis", "Grading"])("renders a pinned separator outside the %s scroll container", tab => {
    const html = renderToStaticMarkup(<QuestionPaper subjectId={session.subjectId} session={session} activePanel="controls" onPanelChange={vi.fn()} controls={<div role="tabpanel">{tab}</div>} onError={vi.fn()} />);
    expect(html).toContain('class="paper-overlay controls-pane" data-open="true"');
    expect(html).toMatch(/<aside[^>]+><div class="scheme-resize-handle" role="separator" aria-orientation="vertical" aria-label="Resize Analysis and Grading panel"><\/div><div class="session-side-panel controls-scroll">/);
    expect(html).toContain(tab);
    expect(html).toContain('class="pdf-pane question-pane"');
  });
  it.each([[1000, 880, 280], [350, 230, 230]])("clamps a %dpx host and persists the last width on cancellation", (width, max, min) => {
    const events = new EventTarget();
    const style = {cursor: "", userSelect: ""};
    const setItem = vi.fn();
    vi.stubGlobal("window", events);
    vi.stubGlobal("document", {body: {style}});
    vi.stubGlobal("localStorage", {setItem});
    try {
      const change = vi.fn();
      const ended = vi.fn();
      const host = {getBoundingClientRect: () => ({width, right: width}) as DOMRect};
      const dispatch = (type: string, clientX: number, pointerId = 1) => events.dispatchEvent(Object.assign(new Event(type), {clientX, pointerId}));
      const stop = bindPanelResize(host, 1, 420, false, change, ended);
      dispatch("pointermove", 0, 2);
      expect(change).not.toHaveBeenCalled();
      dispatch("pointermove", 0);
      expect(change).toHaveBeenLastCalledWith(max);
      dispatch("pointermove", width);
      expect(change).toHaveBeenLastCalledWith(min);
      dispatch("pointercancel", width);
      expect(setItem).toHaveBeenCalledWith(STORAGE_KEYS.schemePaneWidth, String(min));
      expect(style).toEqual({cursor: "", userSelect: ""});
      dispatch("pointermove", 0);
      stop();
      expect(change).toHaveBeenCalledTimes(2);
      expect(ended).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("mobile PDF overflow lifecycle", () => {
  it("closes on session change, repair, practice selection, and loss of available actions", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    const state: MenuTestState = { open: false, captureState: true, sessionId: session.id };
    mocked.menu = state;
    const unit = { ...emptyUnit("1a"), runId: "run", stimulusSources: [{ pageKey: "q:02", partIndex: 0 }] };
    const overlay: ViewerOverlayInput = { units: [unit], runId: "run", status: "complete", selectedUnitId: unit.unitId };
    const selection = { enabled: true, regions: [], onSelect: vi.fn(), onCancel: vi.fn() };
    const renderMenu = (id = session.id, practice = false, available = true) => {
      state.sessionId = id;
      state.captureState = true;
      const html = renderToStaticMarkup(<QuestionPaper subjectId={session.subjectId} session={{...session, id}} activePanel={null} onPanelChange={vi.fn()} controls={null} onError={vi.fn()} overlay={available ? overlay : undefined} onRepairChanged={vi.fn(async () => {})} practiceSelection={practice ? selection : undefined} />);
      const commit = state.commit;
      state.commit = undefined;
      commit?.();
      return html;
    };
    const open = () => {
      const trigger = findElement(mocked.viewer.mock.lastCall?.[0].endActions, el => el.props.className === "mobile-pdf-menu-toggle");
      expect(trigger).toBeDefined();
      (trigger!.props.onClick as () => void)();
      expect(state.open).toBe(true);
      expect(renderMenu(state.sessionId)).toContain('class="mobile-pdf-menu"');
    };
    try {
      renderMenu();
      open();
      const nextId = "c".repeat(32);
      renderMenu(nextId);
      expect(state.open).toBe(false);
      expect(renderMenu(nextId)).toContain('aria-expanded="false"');
      open();
      mocked.repairActive = true;
      expect(renderMenu(nextId)).not.toContain('class="mobile-pdf-menu"');
      expect(state.open).toBe(false);
      mocked.repairActive = false;
      expect(renderMenu(nextId)).not.toContain('class="mobile-pdf-menu"');
      open();
      expect(renderMenu(nextId, true)).not.toContain('class="mobile-pdf-menu"');
      expect(state.open).toBe(false);
      expect(renderMenu(nextId)).not.toContain('class="mobile-pdf-menu"');
      open();
      expect(renderMenu(nextId, false, false)).not.toContain('class="mobile-pdf-menu"');
      expect(state.open).toBe(false);
      expect(renderMenu(nextId)).not.toContain('class="mobile-pdf-menu"');
    } finally {
      mocked.menu = undefined;
      mocked.repairActive = false;
      vi.unstubAllGlobals();
    }
  });
});

describe("mobile paper sheets", () => {
  it("passes the existing sidebar toggle to the mobile PDF toolbar and retains it when the slot is empty", () => {
    const props = { subjectId: session.subjectId, session, activePanel: null, onPanelChange: vi.fn(), controls: null, onError: vi.fn(), mobileSidebarToggle: <button aria-controls="app-sidebar">Sidebar fixture</button> };
    expect(renderToStaticMarkup(<QuestionPaper {...props} />)).not.toContain("Sidebar fixture");
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    try {
      const loaded = renderToStaticMarkup(<QuestionPaper {...props} />);
      expect(loaded.match(/Sidebar fixture/g)).toHaveLength(1);
      expect(loaded).toContain('aria-label="Show paper controls" aria-expanded="false" aria-controls="paper-controls"');
      expect(loaded).not.toContain('id="paper-scheme"');
      const empty = renderToStaticMarkup(<QuestionPaper {...props} session={{ ...session, questionPdf: null }} />);
      expect(empty).toContain('class="pdf-mobile-sidebar"><button aria-controls="app-sidebar">Sidebar fixture');
      const withScheme = { ...session, schemePdf: { fileName: "scheme.pdf", bytes: 1000, sha256: "c".repeat(64) } };
      const scheme = renderToStaticMarkup(<QuestionPaper {...props} session={withScheme} activePanel="scheme" />);
      expect(scheme.match(/Sidebar fixture/g)).toHaveLength(1);
      expect(scheme).toContain('aria-expanded="true" aria-controls="paper-controls"');
      expect(scheme).toContain('class="session-side-panel controls-scroll" hidden=""');
      expect(scheme).toMatch(/<aside id="paper-controls"[^>]+data-open="true".*id="paper-scheme".*<\/aside>/);
      expect(scheme).not.toContain("paper-scheme-close");
      expect(scheme.match(/class="window-control paper-panel-close"/g)).toHaveLength(1);
      expect(scheme.indexOf("Sidebar fixture")).toBeLessThan(scheme.indexOf('id="paper-scheme"'));
    } finally { vi.unstubAllGlobals(); }
  });
  it("keeps the mobile pencil in the bottom dock and keeps the orb in the question pane only", () => {
    const props = { subjectId: session.subjectId, session, activePanel: null, onPanelChange: vi.fn(), controls: null, onError: vi.fn(),
      handwriting: new HandwritingController(), composer: () => <div>Answer composer</div>, mobileSidebarToggle: <button>Sidebar fixture</button>, audioOrb: () => <div className="floating-audio-orb">Orb fixture</div> };
    const desktop = renderToStaticMarkup(<QuestionPaper {...props} />);
    expect(desktop.indexOf("pdf-draw-toggle")).toBeLessThan(desktop.indexOf("pdf-composer-island"));
    expect(desktop).not.toContain("Orb fixture");
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    try {
      const mobile = renderToStaticMarkup(<QuestionPaper {...props} />);
      expect(mobile.indexOf("pdf-draw-toggle")).toBeGreaterThan(mobile.indexOf("pdf-composer-island"));
      expect(mocked.viewer.mock.lastCall?.[0].mobileStartActions).toBeTruthy();
      expect(mobile.match(/class="write-mode pdf-draw-toggle"/g)).toHaveLength(1);
      expect(mobile).toMatch(/class="floating-audio-orb">Orb fixture<\/div><\/div><aside id="paper-controls"/);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([true, false])("eagerly mounts the closed scheme wrapper only on narrow mobile (%s)", narrow => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: narrow }) });
    try {
      const props = { subjectId: session.subjectId, session: { ...session, schemePdf: { fileName: "scheme.pdf", bytes: 1000, sha256: "c".repeat(64) } }, onPanelChange: vi.fn(), controls: null, onError: vi.fn() };
      const closed = renderToStaticMarkup(<QuestionPaper {...props} activePanel={null} />);
      expect(closed.includes('id="paper-scheme"')).toBe(narrow);
      const open = renderToStaticMarkup(<QuestionPaper {...props} activePanel="scheme" />);
      expect(open).toContain('id="paper-scheme"');
      expect(open.slice(open.indexOf('id="paper-scheme"'))).not.toContain("mobile-panel-handle");
    } finally { vi.unstubAllGlobals(); }
  });
  it("keeps a single dismissible side pane without a scheme PDF", () => {
    const props = { subjectId: session.subjectId, session, activePanel: "controls" as const, onPanelChange: vi.fn(), controls: <div>Analysis</div>, onError: vi.fn() };
    const desktop = renderToStaticMarkup(<QuestionPaper {...props} />);
    expect(desktop).not.toContain("mobile-panel-handle");
    expect(desktop).not.toContain("mobile-paper-controls-toggle");
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    try {
      const mobile = renderToStaticMarkup(<QuestionPaper {...props} />);
      expect(mobile).not.toContain("data-panel-snap");
      expect(mobile).not.toContain("mobile-panel-handle");
      expect(mobile).toContain("paper-panel-backdrop");
      expect(mobile).toContain("paper-panel-close");
      expect(mobile).not.toContain("mobile-paper-controls-toggle");
      expect(mobile.match(/id="paper-controls"/g)).toHaveLength(1);
    } finally { vi.unstubAllGlobals(); }
  });
});

const unit: GradableUnit = {...emptyUnit("opaque"), runId:"run", printedUnitId:"5(c)(ii)", structureReview:"identity_conflict"};
const callbacks = {onFix:vi.fn(), onRestore:vi.fn(), onScheme:vi.fn(), onRemove:vi.fn()};
const markup = (value: GradableUnit = unit, blocked = false) =>
  renderToStaticMarkup(<ReviewUnitActions unit={value} blocked={blocked} language="en" {...callbacks}/>);

describe("review-only unit repair toolbar", () => {
  it("exposes repair and confirmed removal for a retained review unit, with its printed label", () => {
    const html = markup();
    expect(html).toContain("5(c)(ii) · Needs review");
    expect(html).toContain("Fix question");
    expect(html).toContain("Edit marking scheme");
    expect(html).toContain("Remove question");
    expect(html).not.toContain("Restore automatic question");
    expect(html).not.toContain("opaque");
  });
  it("offers scheme repair to a newly added manual question without any answer", () => {
    const manual: GradableUnit = {...unit,structureReview:"manual_scheme_required",manualQuestion:{
      revision:"r",unitId:unit.unitId,originalUnitId:null,content:{printedUnitId:"5(c)(ii)",questionText:"Explain",questionMarks:2},
      regions:[{pageNumber:2,box:[0.1,0.1,0.4,0.4]}],stimulusRegions:[],contextComplete:true,requiresVisualGrading:false,
    }};
    const html = markup(manual);
    expect(html).toContain("Edit marking scheme");
    expect(html).toContain("Remove manual question");
    expect(html).not.toContain(">Remove question<");
    expect(markup({...manual,manualQuestion:{...manual.manualQuestion!,originalUnitId:unit.unitId}})).toContain("Restore automatic question");
  });
  it("disables supplied actions while blocked, hides unavailable actions, and ignores ordinary units", () => {
    expect(markup(unit,true).match(/disabled=""/g)).toHaveLength(3);
    const html = renderToStaticMarkup(<ReviewUnitActions unit={unit} blocked={false} language="en" onFix={callbacks.onFix}/>);
    expect(html).toContain("Fix question");
    expect(html).not.toContain("Edit marking scheme");
    expect(html).not.toContain("Remove question");
    expect(markup({...unit,structureReview:undefined})).toBe("");
  });
  it("offers repair for a grounded answerable unit with incomplete grading evidence", () => {
    const html = markup({...unit,structureReview:undefined,structureRevision:"verified"});
    expect(html).toContain("Needs review");
    expect(html).toContain("Fix question");
    expect(html).toContain("Edit marking scheme");
  });
});
