import { refreshAnkiCaptures, startAnki, submitAnki, flagGradesForAnki, flagUnitsForAnki } from "../plugins/anki.js";
import { manifest as ankiManifest } from "../../../plugins/core/anki/manifest.js";
import { playSound } from "./sound-effects.js";
import { analysisCompletedSuccessfully, feedback } from "./study-feedback.js";
import { BackupFolderSettings } from "./BackupFolderSettings.js";
import { choiceVerdict, savedMaximum } from "./mark-display.js";
import { usePluginRoles } from "../plugins/PluginRoles.js";
import { PluginHost } from "../plugins/host.js";
import { PluginHostProvider, PluginMount, usePlugins } from "../plugins/PluginMount.js";
import { PluginsSettings } from "../plugins/PluginsSettings.js";
import { FloatingToolsLayer, ToolsButton } from "../plugins/FloatingToolsLayer.js";
import { SettingsSelect } from "./SettingsSelect.js";
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { createPortal, flushSync } from "react-dom";
import { QuestionPaper } from "./QuestionPaper.js";
import { SessionCoverPreview } from "./SessionCoverPreview.js";
import { SessionStatusAction, SessionStatusContext, type StatusRead } from "./SessionStatusAction.js";
import { SubjectSessionCards } from "./SubjectSessionCards.js";
import { PaperOperationDialog } from "./PaperOperationDialog.js";
import { SessionCardDeleteDialog } from "./SessionCardDeleteDialog.js";
import { ExportSessionDialog } from "./ExportSessionDialog.js";
import { ExportSubjectDialog } from "./ExportSubjectDialog.js";
import { ImportSessionDialog } from "./ImportSessionDialog.js";
import { getCoverInkController, forgetCoverInk } from "./cover-ink.js";
import { forgetCoverThumb } from "../pdf/cover-thumb-queue.js";
import { useHandwriting } from "./handwriting.js";
import { AnswerDrafts } from "./answer-drafts.js";
import { PdfDisplayFilter } from "./PdfDisplayFilter.js";
import { PageMapColorSettings } from "./AnalysisPageMap.js";
import { PageMapThemeContext, themePageMapPalette } from "./page-map-palette.js";
import { SidebarBrand, SidebarToggle, useWindowFullScreen, WindowChrome } from "./WindowChrome.js";
import { AnkiIcon, ChevronRightIcon, CloseIcon, HomeIcon, MoreHorizontalIcon, PanelRightIcon, PlusIcon, PracticeIcon, SearchIcon, SettingsIcon, SubjectsIcon } from "./icons.js";
import type {
  AppNotification,
  CustomModel,
  DiscoveredModel,
  ProviderSummary,
  PdfSlot,
  SchemaRef,
  SessionStatusDot,
  SessionSummary,
  Subject,
  AgentPromptRef,
  ThinkingLevelMap,
} from "@shared/types.js";
import { ROLES, THINKING_LEVELS } from "@shared/types.js";
import { DeepgramSettings } from "./DeepgramSettings.js";
import { PiNativeSettings, useModelOptions } from "./PiNativeSettings.js";
import { ModelPicker } from "./ModelPicker.js";
import { assignModel, commonAssignment } from "./model-selection.js";
import { MarkdownNotebook } from "./SchemaEditor.js";
import type { MarkPolicy } from "@shared/mark-policy.js";
import { editMarkSetting, inspectSchemaDraft, editSchemaLanguage, editSchemaBody, editSchemaVisionGrading } from "./schema-draft.js";
import { useBootstrap, useNotifications } from "./hooks.js";
import { readStored, readStoredNumber, STORAGE_KEYS, writeStored } from "../storage.js";
import { AnalysisBridge } from "../analysis-bridge.js";
import { DEFAULT_THEME, resolveTheme, themeMode, type Theme } from "./palette.js";
import { ThemePresets } from "./ThemePresets.js";
import { WebStorageNotice } from "./WebStorageNotice.js";
import { SessionHeatmap, SessionHeatmapSettings } from "./SessionHeatmap.js";
import { AppUpdateBanner, AppUpdateProvider } from "./AppUpdateBanner.js";
import { GeneralSettings } from "./GeneralSettings.js";
import { SettingsHelp, SettingsHelpLabel } from "./SettingsHelp.js";
import { dismissSettingsHelp } from "./settings-help-dismiss.js";
import { DebugSettings } from "./DebugSettings.js";
import { animationDuration, useAnimationSpeed } from "./animation-speed.js";
import type { RoleRoutingTable } from "@shared/types.js";
import type { DraftFlushStatus, IpcRequest } from "@shared/ipc.js";
import { ANTIGRAVITY_STRINGS, APP_STRINGS, COVER_PREVIEW_STRINGS, GRADING_STRINGS, DEBUG_STRINGS, DRAFT_STRINGS, VOICE_STRINGS, SCHEMA_EDITOR_STRINGS, AGENT_EDITOR_STRINGS, PROVIDER_STRINGS, PI_CATALOG_STRINGS, PI_NATIVE_STRINGS, SESSION_ARCHIVE_STRINGS, currentAppLanguage } from "../i18n.js";
import { advanceSidebarProgress, isLiveAnalysis, type SidebarAnalysisRow } from "./session-status.js";
import { detectPaperInkUnits } from "./paper-handwriting.js";
import { gradePaperInk } from "./grade-paper-ink.js";
import { questionTargets } from "./question-navigation.js";
import { boxesByPage, overlayHiddenReason } from "../pdf/overlay-evidence.js";
import type { ViewerOverlayInput } from "./PdfViewer.js";
import { SessionAnalysisPanel } from "./SessionAnalysisPanel.js";
import { useSessionAnalysis, structureAllowsUnits } from "./use-session-analysis.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import { invalidatePdfRenderCache } from "../pdf/render-cache.js";
import { AnswerActionsContext, AnswerPanel, ReadOnlyAnswerPanel, GradingControls, useGrading, savedTextGrade, currentToastAction, type AnswerActions, type PanelHandle, type SavedAnswerView } from "./AnswerPanel.js";
import { AgentLogPanel } from "./AgentLogPanel.js";
import { stopSessionCapture } from "../voice/capture.js";
import { SessionVoiceController } from "../voice/session-voice.js";
import { PaperTypePicker } from "./PaperTypePicker.js";
import { FloatingAudioOrb } from "./FloatingAudioOrb.js";
import { consumeHoldKeyDown, consumeHoldKeyUp, wasHoldKeyConsumed, forgetConsumedHoldKey, prepareHeldUnit, matchesHoldShortcut, releasesHold, type HeldKey } from "../voice/shortcut.js";
import { AnswerPreferencesContext, useAnswerPreferences } from "./AnswerPreferences.js";
import { OverlayAppearance, useOverlayAppearance } from "./OverlayAppearance.js";
import type { AnswerAddress, VoiceCode } from "@shared/voice.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { PracticeCard, PracticeRegion, PracticePreview, PracticeDeleteChoice } from "@shared/practice.js";
import { Practice, PracticeContextPreview, PracticeUpdatePreview } from "./Practice.js";
import { PRACTICE_STRINGS } from "../i18n.js";
import { isMobile, isMobileAppActive, isMobileDrawer, isWeb, subscribeMobileLayout, registerMobileShell, registerMobilePaper } from "../mobile-lifecycle.js";
import { shouldCommitSwipe } from "./useInteractiveSwipe.js";
import { useProviderSheetGesture } from "./useProviderSheetGesture.js";
import { bindMobileDrawerSwipe } from "./mobile-drawer-swipe.js";
import { adjacentSettingsTab, bindMobileSettingsSwipe, guardSettingsSwipeDeparture, revealSettingsTab, settingsSwipeDisplacement, SETTINGS_TABS, type SettingsTab } from "./mobile-settings-navigation.js";

type PluginTab = `plugin:${string}`;
type SideTab = "analysis" | "grading" | PluginTab;
type View = "welcome" | "explorer" | "practice" | PluginTab;
type PaperFlush = { current: (() => Promise<DraftFlushStatus>) | null };
type SchemaDeparture = { current: ((after: () => void) => void) | null };
const draftUnitRevision = (unit: GradableUnit) => JSON.stringify([unit.structureRevision, unit.questionRepairRevision, unit.manualQuestion?.revision]);
const emptyCoverSubscribe = () => () => {};
const emptyCoverSnapshot = () => 0;

const VIEWER_MARGIN_KEY = STORAGE_KEYS.viewerMargin;

export function App() {
  const animationSpeed = useAnimationSpeed();
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--motion-factor", String(100 / animationSpeed));
  }, [animationSpeed]);
  const bootstrap = useBootstrap();
  const [notifications, dismiss] = useNotifications();

  // The root bridge remains subscribed while the old session's active page is draining.
  const bridge = useMemo(() => new AnalysisBridge({ harness: window.harness }), []);
  useEffect(() => bridge.start(), [bridge]);
  const [view, setView] = useState<View>("welcome");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");
  const [theme, setTheme] = useState<Theme>(() => {
    try { return resolveTheme(JSON.parse(readStored(STORAGE_KEYS.theme) ?? "null")); }
    catch { return DEFAULT_THEME; }
  });
  const [viewerMargin, setViewerMargin] = useState<number>(() =>
    readStoredNumber(VIEWER_MARGIN_KEY, 48, 0, 300),
  );

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.themeMode = themeMode(theme);
    root.style.colorScheme = themeMode(theme);
    root.toggleAttribute("data-themed", theme.name !== DEFAULT_THEME.name || Object.keys(DEFAULT_THEME).some(key => theme[key as keyof Theme] !== DEFAULT_THEME[key as keyof Theme]));
    root.style.setProperty("--app-bg", theme.background);
    root.style.setProperty("--panel", theme.panel);
    root.style.setProperty("--raised", theme.raised);
    root.style.setProperty("--line", theme.line);
    root.style.setProperty("--muted", theme.muted);
    root.style.setProperty("--dim", theme.dim);
    root.style.setProperty("--text", theme.text);
    root.style.setProperty("--accent", theme.accent);
    root.style.setProperty("--done-dot", themePageMapPalette(theme).paired);
    root.style.setProperty("--viewer-margin", `${viewerMargin}px`);
    writeStored(STORAGE_KEYS.theme, JSON.stringify(theme));
    writeStored(VIEWER_MARGIN_KEY, String(viewerMargin));
  }, [theme, viewerMargin]);

  if (bootstrap.loading) return <div className="loading">Starting…</div>;
  if (bootstrap.error || !bootstrap.data) return <div className="fatal">{bootstrap.error ?? "Unable to start"}</div>;

  return <PageMapThemeContext.Provider value={theme}><Shell
    bootstrap={bootstrap.data}
    bridge={bridge}
    view={view}
    setView={setView}
    settingsTab={settingsTab}
    setSettingsTab={setSettingsTab}
    theme={theme}
    setTheme={setTheme}
    notifications={notifications}
    dismiss={dismiss}
    viewerMargin={viewerMargin}
    setViewerMargin={setViewerMargin}
  /></PageMapThemeContext.Provider>;
}

function Shell({ bootstrap, bridge, view, setView, settingsTab, setSettingsTab, theme, setTheme, notifications, dismiss, viewerMargin, setViewerMargin }: {
  bootstrap: NonNullable<ReturnType<typeof useBootstrap>["data"]>;
  bridge: AnalysisBridge;
  view: View;
  setView: (view: View) => void;
  settingsTab: SettingsTab;
  setSettingsTab: (tab: SettingsTab) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  notifications: ReturnType<typeof useNotifications>[0];
  dismiss: (id: string) => void;
  viewerMargin: number;
  setViewerMargin: (value: number) => void;
}) {
  const [plugins] = useState(() => new PluginHost(bootstrap.appVersion, isMobile()));
  const { sidebarViews } = useSyncExternalStore(plugins.subscribe, plugins.snapshot);
  const activeView = sidebarViews.find(item => "plugin:" + item.key === view);
  useLayoutEffect(() => {
    if (view.startsWith("plugin:") && !activeView) setView("welcome");
  }, [view, activeView]);
  const answerPreferences = useAnswerPreferences();
  const overlayAppearance = useOverlayAppearance();
  const [providers, setProviders] = useState(bootstrap.providers);
  const [subjects, setSubjects] = useState(bootstrap.subjects);
  const [models, setModels] = useState<Record<string, readonly DiscoveredModel[]>>(() => Object.fromEntries(bootstrap.providers.map((provider) => [provider.id, provider.models])));
  const [roleRouting, setRoleRouting] = useState(bootstrap.roleRouting ?? {});
  const [selectedSubject, setSelectedSubject] = useState<string | null>(bootstrap.subjects[0]?.id ?? null);
  const [paperOrigin, setPaperOrigin] = useState<"welcome" | "subject" | "practice">("subject");
  const [initialPracticeUnitId, setInitialPracticeUnitId] = useState<string | null>(null);
  const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null);
  const [configurationSubject, setConfigurationSubject] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(isMobileDrawer);
  const mobile = useSyncExternalStore(subscribeMobileLayout, isMobile, () => false);
  const drawer = useSyncExternalStore(subscribeMobileLayout, isMobileDrawer, () => false);
  useLayoutEffect(() => {
    if (!isWeb()) return;
    setCollapsed(drawer);
    setShowPaperSidebar(false);
  }, [mobile, drawer]);
  /** A paper opens with the sidebar collapsed; the top-left toggle restores it. */
  const paperOpen = view === "explorer" && Boolean(selectedSession);
  const mobilePaperToolbar = mobile && paperOpen && subjects.some(subject => subject.id === selectedSubject && subject.id === selectedSession?.subjectId);
  const [showPaperSidebar, setShowPaperSidebar] = useState(false);
  const sidebarCollapsed = paperOpen ? !showPaperSidebar : collapsed;
  const closeMobileDrawer = () => {
    if (!isMobileDrawer()) return false;
    setCollapsed(true);
    setShowPaperSidebar(false);
    return !sidebarCollapsed;
  };
  const toggleSidebar = () => {
    if (paperOpen) setShowPaperSidebar(value => !value);
    else setCollapsed(value => !value);
  };
  const [query, setQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsClosing, setSettingsClosing] = useState(false);
  const animationSpeed = useAnimationSpeed();
  const showSettings = (tab: SettingsTab) => {
    setSettingsClosing(false);
    setSettingsTab(tab);
    setSettingsOpen(true);
  };
  const finishSettingsClose = () => {
    setSettingsOpen(false);
    setSettingsClosing(false);
    setSettingsTab("appearance");
  };
  useLayoutEffect(() => {
    if (!settingsClosing) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (isMobileDrawer() || reduced.matches) { finishSettingsClose(); return; }
    // Keep the dialog mounted and the underlying shell inert through the exit.
    const timer = window.setTimeout(finishSettingsClose, animationDuration(280, animationSpeed));
    const onReduced = () => { if (reduced.matches) finishSettingsClose(); };
    reduced.addEventListener("change", onReduced);
    return () => {
      window.clearTimeout(timer);
      reduced.removeEventListener("change", onReduced);
    };
  }, [settingsClosing, animationSpeed]);

  const schemaDeparture = useRef<SchemaDeparture["current"]>(null);
  const practiceDeparture = useRef<((after: () => void) => void) | null>(null);
  const paperDeparture = useRef<((after: () => void) => void) | null>(null);
  const paperFlush = useRef<PaperFlush["current"]>(null);
  const [nativeClosing, setNativeClosing] = useState(false);
  useLayoutEffect(() => {
    const offFlush = window.harness.onDraftFlush(({ requestId }) => {
      // Prevent another edit between a successful flush and main tearing down the session.
      flushSync(() => setNativeClosing(true));
      void (async () => {
        let status: DraftFlushStatus = "failed";
        try { status = await (paperFlush.current?.() ?? "saved"); } catch { /* main presents failure */ }
        await window.harness["window:draftFlushResult"]({ requestId, status }).catch(() => {});
      })();
    });
    const offCancel = window.harness.onCloseCancelled(() => setNativeClosing(false));
    return () => { offFlush(); offCancel(); };
  }, []);
  const guardSchema = (after: () => void) => {
    if (settingsOpen && (settingsTab === "schemas" || settingsTab === "agents") && schemaDeparture.current) schemaDeparture.current(after);
    else after();
  };
  const navigation = useRef(false);
  const anki = sidebarViews.find(item => item.ctx.manifest.id === ankiManifest.id)?.ctx;
  useEffect(() => anki && startAnki(anki, bridge, () => navigation.current), [anki, bridge]);
  const checkingDeparture = useRef(false);
  const [departurePrompt, setDeparturePrompt] = useState<{ after: () => void; deleting: boolean; active: boolean } | null>(null);
  const [checkingClose, setCheckingClose] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [voiceActions, setVoiceActions] = useState<AnswerActions | null>(null);
  const [readerRevision, setReaderRevision] = useState(0);
  const [statusRevisions, setStatusRevisions] = useState<ReadonlyMap<string, number>>(() => new Map());
  // Shell stays mounted across paper visits. Retain the last accepted sequence for each row,
  // including settled runs; only a settlement increments that row's read revision.
  const [analysisRows, setAnalysisRows] = useState<ReadonlyMap<string, SidebarAnalysisRow>>(() => new Map());
  const analysisRowsRef = useRef(analysisRows);
  const [statusReads] = useState(() => new Map<string, StatusRead>());
  const selectedAnalysisKey = useRef<string | null>(null);
  const subjectScreenId = useRef<string | null>(null);
  useLayoutEffect(() => {
    selectedAnalysisKey.current = selectedSession ? `${selectedSession.subjectId}/${selectedSession.id}` : null;
    subjectScreenId.current = view === "explorer" && !selectedSession ? selectedSubject : null;
  }, [selectedSession, selectedSubject, view]);
  useEffect(() => window.harness.onAnalysisProgress(event => {
    const key = `${event.subjectId}/${event.sessionId}`;
    const previous = analysisRowsRef.current.get(key);
    const { runId, seq, status, structureState, pagesDone, pagesTotal, pagesFailed } = event;
    const next = advanceSidebarProgress(previous, { runId, seq, status, structureState, pagesDone, pagesTotal, pagesFailed });
    if (!next) return;
    if (analysisCompletedSuccessfully(previous?.progress, next.progress)) {
      feedback("complete", "success");
    }
    const rows = new Map(analysisRowsRef.current);
    rows.set(key, next);
    analysisRowsRef.current = rows;
    setAnalysisRows(rows);
    if (next.revision !== (previous?.revision ?? 0) && selectedAnalysisKey.current !== key) {
      void bridge.releaseSession(event.subjectId, event.sessionId);
    }
  }), [bridge]);
  const forgetAnalysis = (subjectId: string, sessionId?: string) => {
    const rows = new Map(analysisRowsRef.current);
    const matches = (key: string) => sessionId === undefined ? key.startsWith(`${subjectId}/`) : key === `${subjectId}/${sessionId}`;
    for (const key of rows.keys()) if (matches(key)) rows.delete(key);
    for (const key of statusReads.keys()) if (matches(key)) statusReads.delete(key);
    setStatusRevisions(previous => new Map([...previous].filter(([key]) => !matches(key))));
    analysisRowsRef.current = rows;
    setAnalysisRows(rows);
  };

  // A passive status read may open storage and verify both PDFs. Leaving
  // one paper must not reopen every other session in the sidebar.
  const refreshStatus = useCallback((sessions: readonly SessionSummary[]) => {
    setStatusRevisions(previous => {
      const next = new Map(previous);
      for (const session of sessions) {
        const key = `${session.subjectId}/${session.id}`;
        next.set(key, (next.get(key) ?? 0) + 1);
      }
      return next;
    });
  }, []);
  const pdfDocumentKey = selectedSession ? `${selectedSession.subjectId}/${selectedSession.id}` : "unknown";
  const reportPdfError = useCallback((kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => {
    void window.harness["renderer:log"]({ documentKey: pdfDocumentKey, kind, message, ...(page ? { pageNumber: page } : {}) });
  }, [pdfDocumentKey]);

  // Only call inside both reader barriers after main has acknowledged Harness closure.
  const removeClosedSession = async (ids: IpcRequest<"session:delete">) => {
    invalidatePdfRenderCache();
    const result = await window.harness["session:delete"](ids);
    if (result.ok) {
      refreshAnkiCaptures();
      forgetAnalysis(ids.subjectId, ids.sessionId);
      forgetCoverInk(ids.subjectId, ids.sessionId);
      forgetCoverThumb(ids.subjectId, ids.sessionId);
    }
    return result;
  };

  // Flush drafts before leaving. Deletion and mobile hardware Back can require
  // confirmation to stop active analysis; ordinary desktop navigation retains it.
  const leaveSession = (after: () => void, deleting = false, confirmStop = false) => guardSchema(() => {
    if (view === "practice" && practiceDeparture.current) practiceDeparture.current(after);
    else if (!deleting && selectedSession && paperDeparture.current) paperDeparture.current(() => void requestDeparture(after, deleting, confirmStop));
    else void requestDeparture(after, deleting, confirmStop);
  });
  const requestDeparture = async (after: () => void, deleting: boolean, confirmStop = false) => {
    if (navigation.current || checkingDeparture.current || departurePrompt) return;
    if (!selectedSession) { after(); return; }
    if (!deleting && !confirmStop) { void leaveSessionNow(after); return; }
    checkingDeparture.current = true;
    setCheckingClose(true);
    try {
      const result = await window.harness["analysis:closeHarness"]({ subjectId: selectedSession.subjectId, sessionId: selectedSession.id, checkOnly: true });
      if (!result.ok) return;
      if (deleting || result.value.analysisActive === true) setDeparturePrompt({ after, deleting, active: result.value.analysisActive === true });
      else void leaveSessionNow(after);
    } finally {
      checkingDeparture.current = false;
      setCheckingClose(false);
    }
  };
  const leaveSessionNow = async (after: () => void, deleting = false, stopActive = false) => {
    if (navigation.current) return;
    const previous = selectedSession;
    if (!previous) { after(); return; }
    const prefix = `${previous.subjectId}/${previous.id}`;
    if (pdfSlotReaders.isBlocked(`${prefix}/question`) || pdfSlotReaders.isBlocked(`${prefix}/scheme`)) return;
    navigation.current = true;
    if (deleting) bridge.blockSession(previous.subjectId, previous.id);
    let departed = false;
    let restoreViewers = false;
    void stopSessionCapture({ subjectId: previous.subjectId, sessionId: previous.id }); // Stop tracks before requesting main's departure barrier.
    flushSync(() => setLeaving(true));
    try {
      const ids = { subjectId: previous.subjectId, sessionId: previous.id };
      const rowBeforeLeave = analysisRowsRef.current.get(prefix);
      const closed = await window.harness["analysis:closeHarness"](deleting || stopActive ? ids : { ...ids, keepActiveAnalysis: true });
      if (!closed.ok) return; // Main surfaced the error; keep the old screen.
      if (!deleting && (closed.value.analysisActive || closed.value.captureActive || bridge.hasCapture(ids.subjectId, ids.sessionId))) {
        flushSync(() => { after(); });
        departed = true;
        const rowAfter = analysisRowsRef.current.get(prefix);
        if (rowAfter && !isLiveAnalysis(rowAfter.progress) && rowAfter.revision !== (rowBeforeLeave?.revision ?? 0)) {
          void bridge.releaseSession(ids.subjectId, ids.sessionId);
        }
        return;
      }
      if (!closed.value.closed) return;
      await bridge.blockAndDrainSession(ids.subjectId, ids.sessionId);
      await pdfSlotReaders.withSessionClosed(ids.subjectId, ids.sessionId, async () => {
        restoreViewers = true;
        if (deleting && !(await removeClosedSession(ids)).ok) return;
        flushSync(() => {
          if (deleting) removeSession(previous);
          else refreshStatus([previous]);
          after();
        });
        departed = true;
        restoreViewers = false;
      });
    } catch {
      reportPdfError("worker_failure", APP_STRINGS[currentAppLanguage()]["session.close.teardownError"]);
      restoreViewers = true; // The other slot may already have acknowledged release.
    } finally {
      navigation.current = false;
      if (!departed) bridge.allowSession(previous.subjectId, previous.id);
      if (restoreViewers) setReaderRevision((value) => value + 1);
      setLeaving(false);
    }
  };

  // A card can refer to a detached session with a running Analysis or a thumbnail
  // reader. Use the same departure barriers as deletion from the open paper.
  const deleteSessionCard = async (session: SessionSummary, confirmed: boolean): Promise<{ deleted: true } | { deleted: false; active: boolean }> => {
    const { subjectId, id: sessionId } = session;
    if (navigation.current || checkingDeparture.current || subjectScreenId.current !== subjectId) throw new Error("Session is no longer available on this screen.");
    navigation.current = true;
    const ids = { subjectId, sessionId };
    let blocked = false, deleted = false;
    try {
      if (!confirmed) {
        setCheckingClose(true);
        const status = await window.harness["analysis:closeHarness"]({ ...ids, checkOnly: true });
        if (!status.ok) throw new Error(status.error.message);
        return { deleted: false, active: status.value.analysisActive === true };
      }
      flushSync(() => setLeaving(true));
      bridge.blockSession(subjectId, sessionId);
      blocked = true;
      const closed = await window.harness["analysis:closeHarness"](ids);
      if (!closed.ok) throw new Error(closed.error.message);
      if (!closed.value.closed) throw new Error(APP_STRINGS[currentAppLanguage()]["session.close.teardownError"]);
      await bridge.blockAndDrainSession(subjectId, sessionId);
      await pdfSlotReaders.withSessionClosed(ids.subjectId, ids.sessionId, async () => {
        const result = await removeClosedSession(ids);
        if (!result.ok) throw new Error(result.error.message);
        deleted = true;
      });
      removeSession(session);
      await refresh();
      return { deleted: true };
    } finally {
      if (blocked && !deleted) {
        bridge.allowSession(subjectId, sessionId);
        refreshStatus([session]);
      }
      navigation.current = false;
      setCheckingClose(false);
      setLeaving(false);
    }
  };

  // The subject screen can have multiple detached child Harnesses and rasterisers.
  // Hold navigation and both slot barriers until main acknowledges deletion.
  const deleteSubjectSessions = async (request: IpcRequest<"subject:delete">, confirmed: boolean): Promise<{ deleted: true } | { deleted: false; active: boolean }> => {
    const { subjectId } = request;
    if (navigation.current || checkingDeparture.current || subjectScreenId.current !== subjectId) throw new Error(PRACTICE_STRINGS[currentAppLanguage()].failed);
    navigation.current = true;
    if (!confirmed) setCheckingClose(true);
    let children: readonly SessionSummary[] = [];
    let blocked = false;
    let deleted = false;
    try {
      const list = await window.harness["session:list"]({ subjectId });
      if (!list.ok) throw new Error(list.error.message);
      children = list.value;
      if (!confirmed) {
        let active = false;
        for (const child of children) {
          const status = await window.harness["analysis:closeHarness"]({ subjectId, sessionId: child.id, checkOnly: true });
          if (!status.ok) throw new Error(status.error.message);
          active ||= status.value.analysisActive === true;
        }
        if (active || (request.expectedCount ?? 0) > 0) return { deleted: false, active };
      }
      flushSync(() => { setCheckingClose(false); setLeaving(true); });
      for (const child of children) bridge.blockSession(subjectId, child.id);
      blocked = true;
      const closes = await Promise.allSettled(children.map(async child => {
        const closed = await window.harness["analysis:closeHarness"]({ subjectId, sessionId: child.id });
        if (!closed.ok) throw new Error(closed.error.message);
        if (!closed.value.closed) throw new Error(APP_STRINGS[currentAppLanguage()]["session.close.teardownError"]);
      }));
      for (const close of closes) {
        if (close.status === "rejected") throw close.reason;
      }
      await Promise.all(children.map(child => bridge.blockAndDrainSession(subjectId, child.id)));
      const closeReaders = async (index: number): Promise<void> => {
        const child = children[index];
        if (child) {
          await pdfSlotReaders.withSessionClosed(subjectId, child.id, () => closeReaders(index + 1));
        } else {
          invalidatePdfRenderCache();
          const result = await window.harness["subject:delete"](request);
          if (!result.ok) throw new Error(result.error.message);
          deleted = true;
          refreshAnkiCaptures();
          forgetAnalysis(subjectId);
          forgetCoverInk(subjectId);
          forgetCoverThumb(subjectId);
        }
      };
      await closeReaders(0);
      await refresh();
      return { deleted: true };
    } finally {
      if (blocked && !deleted) {
        for (const child of children) bridge.allowSession(subjectId, child.id);
        refreshStatus(children);
      }
      navigation.current = false;
      setCheckingClose(false);
      setLeaving(false);
    }
  };

  const refresh = async () => {
    const [providerResult, subjectResult] = await Promise.all([
      window.harness["provider:list"](undefined),
      window.harness["subject:list"](undefined),
    ]);
    if (providerResult.ok) {
      setProviders(providerResult.value);
      setModels(Object.fromEntries(providerResult.value.map((provider) => [provider.id, provider.models])));
    }
    if (subjectResult.ok) {
      setSubjects(subjectResult.value);
      if (selectedSession && !subjectResult.value.some((subject) => subject.id === selectedSession.subjectId)) setSelectedSession(null);
    }
  };

  const onModels = (id: string, values: readonly DiscoveredModel[]) => setModels((current) => ({ ...current, [id]: values }));

  const openSubjects = () => void leaveSession(() => { closeMobileDrawer(); setView("explorer"); setSelectedSession(null); setSelectedSubject(null); setConfigurationSubject(null); });
  const openHome = () => void leaveSession(() => { closeMobileDrawer(); setView("welcome"); setSelectedSession(null); });
  const openSubject = (id: string, configure = false) => void leaveSession(() => { closeMobileDrawer(); setView("explorer"); setSelectedSession(null); setSelectedSubject(id); setConfigurationSubject(configure ? id : null); });
  const enterPaper = (session: SessionSummary, origin: typeof paperOrigin, unitId: string | null = null) => {
    closeMobileDrawer();
    bridge.allowSession(session.subjectId, session.id);
    setPaperOrigin(origin);
    setInitialPracticeUnitId(unitId);
    setView("explorer"); setSelectedSubject(session.subjectId); setSelectedSession(session); setShowPaperSidebar(false); setConfigurationSubject(null);
  };
  const openSession = (session: SessionSummary, origin: "welcome" | "subject" = "subject") => {
    if (selectedSession?.id === session.id && selectedSession.subjectId === session.subjectId) { closeMobileDrawer(); return; }
    leaveSession(() => enterPaper(session, origin));
  };
  // Practice already persisted its draft before invoking this source action.
  const openPracticeSource = (session: SessionSummary, unitId?: string) => enterPaper(session, "practice", unitId);
  const returnFromPaper = () => {
    setInitialPracticeUnitId(null);
    setSelectedSession(null);
    if (paperOrigin !== "subject") setView(paperOrigin);
  };
  const { fullScreen, toggleFullScreen } = useWindowFullScreen();
  const closeWindow = () => guardSchema(() => { const close = () => { void window.harness["window:close"](undefined); }; if (view === "practice" && practiceDeparture.current) practiceDeparture.current(close); else close(); });
  const paperSubject = paperOpen && selectedSession ? subjects.find(subject => subject.id === selectedSubject && subject.id === selectedSession.subjectId) : undefined;
  const paperChromeInPage = !mobilePaperToolbar && !!paperSubject;
  const chrome = (className?: string, children?: React.ReactNode) => <WindowChrome collapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} onClose={closeWindow} fullScreen={fullScreen} onToggleFullScreen={toggleFullScreen} className={className}>{children}</WindowChrome>;

  const { rows: sessions, loadedCounts, updateSession, removeSession } = useSessions(subjects, view === "explorer" && !selectedSession ? selectedSubject : null);
  const statusDotSeq = useRef<Map<string, number>>(new Map());

  const cycleSessionStatus = async (session: SessionSummary, statusDot: SessionStatusDot) => {
    const key = `${session.subjectId}/${session.id}`;
    const seq = (statusDotSeq.current.get(key) ?? 0) + 1;
    statusDotSeq.current.set(key, seq);
    const apply = (updated: SessionSummary) => {
      updateSession(updated);
      setSelectedSession(current => current?.id === updated.id && current.subjectId === updated.subjectId ? updated : current);
    };
    apply({ ...session, statusDot, done: statusDot === "done" });
    const result = await window.harness["session:setStatusDot"]({ subjectId: session.subjectId, sessionId: session.id, statusDot });
    if (statusDotSeq.current.get(key) !== seq) return;
    apply(result.ok ? result.value : session);
  };

  // Display-only settings can be changed while a paper remains mounted. Keep
  // the existing acknowledged departure for model/provider/schema/agent edits.
  const openSettingsTab = (tab: SettingsTab) => {
    closeMobileDrawer();
    if (selectedSession && tab !== "general" && tab !== "appearance" && tab !== "plugins" && tab !== "debug") {
      setSettingsClosing(false);
      setSettingsOpen(false);
      void leaveSession(() => { setSelectedSession(null); setView("explorer"); showSettings(tab); });
    } else {
      showSettings(tab);
    }
  };

  useLayoutEffect(() => registerMobileShell({
    closeDrawerOrSettings: () => {
      if (settingsOpen) {
        if (!settingsClosing) flushSync(() => guardSchema(() => setSettingsClosing(true)));
        return true;
      }
      if (nativeClosing || checkingClose || leaving || navigation.current || checkingDeparture.current) return true;
      if (!isMobileDrawer() || sidebarCollapsed) return false;
      flushSync(closeMobileDrawer);
      return true;
    },
    leaveSession: () => {
      if (!paperOpen) return false;
      leaveSession(returnFromPaper, false, true);
      return true;
    },
    goHome: () => {
      if (view === "welcome") return false;
      openHome();
      return true;
    },
  }));

  // Keep the listener alive across drawer state changes so a swipe's synthetic
  // click cannot land on the newly revealed sidebar or paper.
  const drawerSwipe = useRef<{ getCollapsed: () => boolean | null; setOpen: (open: boolean) => void } | null>(null);
  useLayoutEffect(() => {
    drawerSwipe.current = {
      getCollapsed: () => isMobileDrawer() && isMobileAppActive() && !settingsOpen && !nativeClosing &&
        !checkingClose && !leaving && !departurePrompt && !navigation.current && !checkingDeparture.current ? sidebarCollapsed : null,
      setOpen: open => {
        if (!open) closeMobileDrawer();
        else if (paperOpen) setShowPaperSidebar(true);
        else setCollapsed(false);
      },
    };
  });
  useLayoutEffect(() => {
    if (!drawer) return;
    // Keep the selected paper tab when it and the drawer become mutually exclusive.
    if (document.querySelector('.question-paper:is([data-active-panel="controls"], [data-active-panel="scheme"])')) {
      setShowPaperSidebar(false);
    }
    return bindMobileDrawerSwipe(() => drawerSwipe.current?.getCollapsed() ?? null, open => drawerSwipe.current?.setOpen(open));
  }, [drawer]);

  useLayoutEffect(() => {
    const update = () => {
      plugins.setApp({ view, subjectId: view === "explorer" ? selectedSubject : null, sessionId: selectedSession?.id ?? null },
        { name: theme.name, dark: themeMode(theme) === "dark" }, isMobileDrawer());
      if (!sidebarCollapsed || settingsOpen || !isMobileDrawer()) plugins.closeMobileTool();
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [plugins, view, theme, selectedSubject, selectedSession, sidebarCollapsed, settingsOpen, drawer]);

  return <AnswerPreferencesContext.Provider value={answerPreferences}><PluginHostProvider host={plugins}><AnswerActionsContext.Provider value={setVoiceActions}>
    <AppUpdateProvider busy={paperOpen || view === "practice" || leaving || [...analysisRows.values()].some(row => isLiveAnalysis(row.progress))}>
    <div className={`app-frame ${sidebarCollapsed ? "rail-collapsed" : ""} ${paperOpen ? "paper-view" : ""}`} inert={nativeClosing}>
      <SessionStatusContext.Provider value={{ statusRevisions, analysisRows, statusReads, onCycleStatus: cycleSessionStatus }}>
      <div className="app-shell" inert={settingsOpen || checkingClose || departurePrompt !== null || leaving}>
        <aside className="sidebar-clip" id="app-sidebar" inert={sidebarCollapsed} aria-hidden={sidebarCollapsed}>
          <div className="sidebar">
          <div className="sidebar-header">
            <SidebarBrand onHome={openHome} />
          </div>
          <div className="sidebar-main-nav">
            <button type="button" className={`nav-item ${view === "welcome" ? "active" : ""}`} onClick={openHome} title="Home"><span className="nav-glyph" aria-hidden="true"><HomeIcon size={15} /></span><span>HOME</span></button>
            <button type="button" className={`nav-item sidebar-subjects-tab ${view === "explorer" && !selectedSession && !selectedSubject ? "active" : ""}`} onClick={openSubjects} title="Subjects"><span className="nav-glyph" aria-hidden="true"><SubjectsIcon size={15} /></span><span>SUBJECTS</span></button>
            <button type="button" className={`nav-item ${view === "practice" ? "active" : ""}`} onClick={() => { if (view !== "practice") leaveSession(() => { closeMobileDrawer(); setSelectedSession(null); setView("practice"); }); else closeMobileDrawer(); }} title={PRACTICE_STRINGS[currentAppLanguage()].title}><span className="nav-glyph" aria-hidden="true"><PracticeIcon size={15} /></span><span>{PRACTICE_STRINGS[currentAppLanguage()].nav}</span></button>
            {sidebarViews.map(item => <button key={item.key} type="button" className={"nav-item" + (activeView === item ? " active" : "")}
              onClick={() => void leaveSession(() => { closeMobileDrawer(); setSelectedSession(null); setView(`plugin:${item.key}`); })}>
              <span className="nav-glyph" aria-hidden="true">{item.ctx.manifest.id === ankiManifest.id ? <AnkiIcon size={15} /> : (item.def.icon ?? "◇")}</span><span>{item.def.label}</span>
            </button>)}
          </div>

          <div className="sidebar-section-head">
            <span className="section-label">SESSIONS</span>
            <label className="search-field"><span className="search-glyph" aria-hidden="true"><SearchIcon size={13} /></span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search sessions…" aria-label="Search sessions" /></label>
          </div>

          <SessionList rows={sessions} subjects={subjects} query={query} selectedSubject={view === "explorer" ? selectedSubject : null} selectedSession={selectedSession} statusReadPaused={leaving || (isMobile() && sidebarCollapsed)} previewPaused={sidebarCollapsed || leaving} onSelectSession={openSession} onOpenSubject={openSubject} />

          <div className="sidebar-footer">
            <button type="button" className={`nav-item ${settingsOpen ? "active" : ""}`} onClick={() => openSettingsTab(selectedSession ? "general" : "appearance")} title="Settings"><span className="nav-glyph" aria-hidden="true"><SettingsIcon size={15} /></span><span>SETTINGS</span></button>
          </div>
          </div>
        </aside>

        {isMobile() && <button type="button" tabIndex={sidebarCollapsed ? -1 : 0} aria-hidden={sidebarCollapsed} className="mobile-drawer-backdrop" aria-label={currentAppLanguage() === "ms" ? "Tutup bar sisi" : "Close sidebar"} onClick={closeMobileDrawer} />}
        <div className="main-column">
          {!mobilePaperToolbar && !paperChromeInPage && chrome()}
          <main className="main-content">
            {activeView && <PluginMount item={activeView} />}
            {view === "welcome" && <RecentSessions rows={sessions} subjects={subjects} selectedSubject={selectedSubject} query={query} sessionArchiveSupported={bootstrap.sessionArchiveSupported} onOpenSession={session => openSession(session, "welcome")} onBrowse={openSubjects} onSubjects={refresh} onOpenSubject={openSubject} />}
            {view === "practice" && <Practice anki={sidebarViews.find(item => item.ctx.manifest.id === ankiManifest.id)?.ctx} subjects={subjects} openSource={openPracticeSource} departure={practiceDeparture} />}
            {view === "explorer" && <ExplorerContent providers={providers} subjects={subjects} selectedSubject={selectedSubject} setSelectedSubject={id => { setSelectedSubject(id); setConfigurationSubject(null); }} configurationSubject={configurationSubject} setConfigurationSubject={setConfigurationSubject} selectedSession={selectedSession} setSelectedSession={setSelectedSession} rows={sessions} loadedCounts={loadedCounts} onSessionUpdated={updateSession} onSessionRemoved={removeSession} onSubjects={refresh} onDeleteSubject={deleteSubjectSessions} onDeleteSession={deleteSessionCard} reportPdfError={reportPdfError} roleRouting={roleRouting} leaving={leaving} readerRevision={readerRevision} onOpenSession={openSession} onConfigureModel={() => openSettingsTab("models")} refreshStatus={refreshStatus} onClose={() => leaveSession(returnFromPaper)}
              sessionArchiveSupported={bootstrap.sessionArchiveSupported}
              fromPractice={paperOrigin === "practice"} initialUnitId={initialPracticeUnitId} consumeInitialUnit={() => setInitialPracticeUnitId(null)}
              onOpenSubject={() => selectedSession && openSubject(selectedSession.subjectId)} onDelete={() => void leaveSession(() => { setSelectedSession(null); void refresh(); }, true)} paperDeparture={paperDeparture} paperFlush={paperFlush} settingsOpen={settingsOpen} mobileSidebarToggle={mobilePaperToolbar ? <SidebarToggle collapsed={sidebarCollapsed} onToggle={toggleSidebar} /> : undefined} paperChrome={paperChromeInPage ? heading => chrome("page-bar paper-chrome", heading) : undefined} />}

          </main>
        </div>
      </div>
      </SessionStatusContext.Provider>

      {settingsOpen && <Settings closing={settingsClosing} tab={settingsTab} schemaDeparture={schemaDeparture} setTab={tab => { if (tab !== settingsTab) guardSchema(() => openSettingsTab(tab)); }} setTabAfterDeparture={openSettingsTab} theme={theme} setTheme={setTheme} viewerMargin={viewerMargin} setViewerMargin={setViewerMargin} overlayAppearance={overlayAppearance} providers={providers} models={models} onModels={onModels} onSaved={refresh} onDeleted={refresh} subjects={subjects} onSubjects={refresh} roleRouting={roleRouting} onRoleRouting={setRoleRouting} onClose={() => { if (dismissSettingsHelp(document)) return; if (!settingsClosing) guardSchema(() => setSettingsClosing(true)); }} />}
      <Toasts notifications={notifications} dismiss={dismiss} actions={leaving ? null : voiceActions}
        openSettings={tab => { if (tab === "schemas" && selectedSubject) openSubject(selectedSubject, true); else void leaveSession(() => { setSelectedSession(null); setView("explorer"); showSettings(tab); }); }} />
      {departurePrompt && <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget) setDeparturePrompt(null); }}>
        <div className="modal small-modal analysis-departure-dialog" role="alertdialog" aria-modal="true" aria-labelledby="analysis-departure-title" aria-describedby="analysis-departure-message" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setDeparturePrompt(null); } }}>
          <div className="modal-header"><h2 id="analysis-departure-title">{APP_STRINGS[currentAppLanguage()][departurePrompt.deleting ? (departurePrompt.active ? "session.close.deleteWarning" : "session.delete.title") : "session.close.warning"]}</h2></div>
          <p className="hint" id="analysis-departure-message">{APP_STRINGS[currentAppLanguage()][departurePrompt.deleting ? (departurePrompt.active ? "session.close.deleteBody" : "session.delete.body") : "session.close.warningBody"]}</p>
          <div className="modal-actions">
            <button type="button" className="secondary-button" data-mobile-back autoFocus onClick={() => setDeparturePrompt(null)}>{APP_STRINGS[currentAppLanguage()][departurePrompt.deleting ? "session.pages.cancel" : "session.close.stay"]}</button>
            <button type="button" className={departurePrompt.deleting ? "danger-link" : "primary-button"} onClick={() => { const next = departurePrompt; setDeparturePrompt(null); void leaveSessionNow(next.after, next.deleting, next.active); }}>{APP_STRINGS[currentAppLanguage()][departurePrompt.deleting ? (departurePrompt.active ? "session.close.stopDelete" : "session.delete.confirm") : "session.close.stopLeave"]}</button>
          </div>
        </div>
      </div>}
      {leaving && <div className="modal-backdrop"><div className="modal small-modal" role="status" aria-live="polite"><div className="modal-header"><h2>{APP_STRINGS[currentAppLanguage()]["session.close.closing"]}</h2></div></div></div>}
    </div>
    </AppUpdateProvider>
  </AnswerActionsContext.Provider></PluginHostProvider></AnswerPreferencesContext.Provider>;
}

/* ------------------------------------------------------------------ sidebar */

type SessionRow = { session: SessionSummary; subjectName: string };

function matchesQuery(row: SessionRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return row.session.name.toLowerCase().includes(needle);
}

function newestFirst(a: SessionRow, b: SessionRow): number {
  return b.session.createdAt.localeCompare(a.session.createdAt);
}

/** Home, the sidebar and subject cards share one list, including imports made outside this window. */
export function useSessions(subjects: readonly Subject[], openSubjectId: string | null) {
  const [bySubject, setBySubject] = useState<ReadonlyMap<string, readonly SessionSummary[]>>(() => new Map());
  const pending = useRef(new Map<string, Promise<unknown>>());
  const reload = useCallback(async (subjectId: string) => {
    const request = window.harness["session:list"]({ subjectId });
    pending.current.set(subjectId, request);
    try {
      const result = await request;
      if (pending.current.get(subjectId) === request && result.ok) {
        setBySubject(previous => new Map(previous).set(subjectId, result.value));
      }
    } catch {
      // Keep the last successful list until the next refresh.
    } finally {
      if (pending.current.get(subjectId) === request) pending.current.delete(subjectId);
    }
  }, []);

  useEffect(() => {
    const ids = new Set(subjects.map(subject => subject.id));
    setBySubject(previous => new Map([...previous].filter(([id]) => ids.has(id))));
    const refreshAll = () => { for (const id of ids) void reload(id); };
    refreshAll();
    window.addEventListener("focus", refreshAll);
    return () => {
      window.removeEventListener("focus", refreshAll);
      pending.current.clear();
    };
  }, [subjects, reload]);

  const openId = subjects.find(subject => subject.id === openSubjectId)?.id;
  useEffect(() => {
    if (openId) void reload(openId);
  }, [openId, reload]);

  const loadedCounts = useMemo(() => new Map(
    Array.from(bySubject, ([id, sessions]) => [id, sessions.length] as const)
  ), [bySubject]);

  const rows = useMemo(() => subjects.flatMap(subject =>
    (bySubject.get(subject.id) ?? []).map(session => ({ session, subjectName: subject.name }))
  ), [subjects, bySubject]);

  const changeSession = (session: SessionSummary, remove: boolean) => {
    const { subjectId, id } = session;
    // A list read started before this edit must not undo it.
    pending.current.delete(subjectId);
    setBySubject(previous => {
      const list = previous.get(subjectId) ?? [];
      return new Map(previous).set(subjectId, remove
        ? list.filter(item => item.id !== id)
        : list.map(item => item.id === id ? session : item));
    });
  };
  return { rows, loadedCounts, updateSession: (session: SessionSummary) => changeSession(session, false),
    removeSession: (session: SessionSummary) => changeSession(session, true) };
}

function SessionList({ rows, subjects, query, selectedSubject, selectedSession, statusReadPaused, previewPaused, onSelectSession, onOpenSubject }: { rows: readonly SessionRow[]; subjects: readonly Subject[]; query: string; selectedSubject: string | null; selectedSession: SessionSummary | null; statusReadPaused: boolean; previewPaused: boolean; onSelectSession: (session: SessionSummary) => void; onOpenSubject: (id: string, configure?: boolean) => void }) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const needle = query.trim().toLowerCase();
  return <div className="session-list">
    {subjects.length === 0 && <div className="session-list-empty">No subjects yet.</div>}
    {subjects.map(subject => {
      const children = rows.filter(row => row.session.subjectId === subject.id && matchesQuery(row, query)).sort(newestFirst);
      if (needle && !children.length) return null;
      const expanded = Boolean(needle) || !collapsed.has(subject.id);
      const selected = !selectedSession && selectedSubject === subject.id;
      return <div className="subject-folder" key={subject.id}>
        <div className={`subject-folder-row ${selected ? "selected" : ""}`}>
          <button type="button" className="folder-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${subject.name}`} aria-expanded={expanded}
            onClick={() => setCollapsed(previous => { const next = new Set(previous); if (next.has(subject.id)) next.delete(subject.id); else next.add(subject.id); return next; })}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">{expanded ? <><path d="M3 19V5a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v2"/><path d="M3 19l3-9h16l-3 9z"/></> : <path d="M3 6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>}</svg></button>
          <button type="button" className="folder-name" aria-current={selected ? "page" : undefined} onClick={() => onOpenSubject(subject.id)}>{subject.name}</button>
          <button type="button" className="folder-toggle" title={`Settings for ${subject.name}`} aria-label={`Settings for ${subject.name}`} onClick={() => onOpenSubject(subject.id, true)}><SettingsIcon size={14} /></button>
        </div>
        {expanded && <div className="subject-folder-children">
          {children.length === 0 && <span className="session-list-empty">No sessions</span>}
          {children.map(row => <div key={row.session.id} className={`session-row ${selectedSession?.id === row.session.id && selectedSession.subjectId === subject.id ? "selected" : ""}`}>
            <button type="button" className="session-entry" aria-current={selectedSession?.id === row.session.id && selectedSession.subjectId === subject.id ? "page" : undefined} onClick={() => onSelectSession(row.session)}>
              <SessionCoverPreview session={row.session} paused={previewPaused} />
              <span className="session-entry-name">{row.session.name}</span>

            </button>
            <SessionStatusAction session={row.session} paused={statusReadPaused} />
          </div>)}
        </div>}
      </div>;
    })}
    {needle && subjects.length > 0 && !subjects.some(subject => rows.some(row => row.session.subjectId === subject.id && matchesQuery(row, query))) && <div className="session-list-empty">No sessions match.</div>}
  </div>;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/* ------------------------------------------------------------------- welcome */

export function RecentSessions({ rows, subjects, selectedSubject, query, sessionArchiveSupported = false, onOpenSession, onBrowse, onSubjects, onOpenSubject }: { rows: readonly SessionRow[]; subjects: readonly Subject[]; selectedSubject: string | null; query: string; sessionArchiveSupported?: boolean; onOpenSession: (session: SessionSummary) => void; onBrowse: () => void; onSubjects: () => Promise<void>; onOpenSubject: (id: string) => void }) {
  const recent = rows.filter((row) => matchesQuery(row, query)).sort(newestFirst);
  const latest = recent[0] ?? null;
  const mobile = isMobile();
  const [showSession, setShowSession] = useState(false);
  const [showSubject, setShowSubject] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [sampleState, setSampleState] = useState<"idle" | "loading" | "error">("idle");
  const installSample = typeof window !== "undefined" && window.installSamplePaper;
  async function trySample() {
    if (!installSample || sampleState === "loading") return;
    setSampleState("loading");
    try {
      const subjectId = await installSample();
      await onSubjects();
      const result = await window.harness["session:list"]({ subjectId });
      if (!result.ok || !result.value[0]) throw new Error();
      setSampleState("idle");
      onOpenSession(result.value[0]);
    } catch { setSampleState("error"); }
  }
  const defaultSubjectId = latest?.session.subjectId ?? (selectedSubject && subjects.some(subject => subject.id === selectedSubject) ? selectedSubject : subjects[0]?.id ?? null);

  return <div className="page home-page">
    <header className="page-hero home-hero">
      <h1 aria-label="YapExam"><span className="wordmark-y" aria-hidden="true" /><span aria-hidden="true">ap</span><span className="wordmark-sum" aria-hidden="true" /><span aria-hidden="true">xam</span></h1>
    </header>

    {isWeb() && <WebStorageNotice />}
    <AppUpdateBanner />
    <section className="page-section home-quick-actions" aria-label="Recent session and actions">
      <div className="home-action-tiles">
        {latest && <button type="button" className="home-tile home-recent-tile" onClick={() => onOpenSession(latest.session)} title={`${latest.session.name} · ${latest.subjectName}`}>
          <span className="home-tile-preview">
            <SessionCoverPreview session={latest.session} />
            {mobile && <span className="home-tile-subject">{latest.subjectName}</span>}
          </span>
          <span className="home-tile-label">{latest.session.name}</span>
          {!mobile && <span className="home-tile-meta">{formatDate(latest.session.createdAt)} · {latest.subjectName}</span>}
        </button>}
        <button type="button" className="home-tile home-new-session-tile" disabled={sampleState === "loading"} aria-label={mobile ? "New session" : undefined} onClick={() => { if (subjects.length > 0) setShowSession(true); else setShowSubject(true); }}>
          <span className="home-tile-preview home-new-session-box" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          {!mobile && <>
            <span className="home-tile-label">New session</span>
            <span className="home-tile-meta">{subjects.length > 0 ? "Import PDFs" : "Create a subject first"}</span>
          </>}
        </button>
      </div>
      {!mobile && recent.length > 1 && <section className="home-recent-strip">
        <h2>Continue studying</h2>
        {recent.slice(1, 4).map(({ session, subjectName }) => <button type="button" key={session.id} className="card" onClick={() => onOpenSession(session)}>
          <SessionCoverPreview session={session} />
          <span><strong>{session.name}</strong><small>{subjectName} · {formatDate(session.createdAt)}</small></span>
        </button>)}
      </section>}
      <div className="home-manage-subjects">
        <button type="button" className="secondary-button" disabled={sampleState === "loading"} onClick={onBrowse}>Manage subjects</button>
        {sessionArchiveSupported && <button type="button" className="secondary-button" disabled={sampleState === "loading"} onClick={() => setShowImport(true)}>{SESSION_ARCHIVE_STRINGS[currentAppLanguage()].importButton}</button>}
        {installSample && !subjects.length && <button className="primary-button" type="button" disabled={sampleState === "loading"} onClick={() => void trySample()}>
          {sampleState === "loading" ? "Opening…" : "Try sample paper"}
        </button>}
        {sampleState === "error" && <p role="alert">Could not open the sample. Check site storage and reload.</p>}
        {mobile && !installSample && !subjects.length && !rows.length && <BackupFolderSettings home />}
      </div>
    </section>

    <SessionHeatmap sessions={rows.map(row => row.session)} />

    {showSession && defaultSubjectId && <SessionDialog subjectId={defaultSubjectId} subjects={subjects} onSubjects={onSubjects} close={() => setShowSession(false)} onCreated={async () => { setShowSession(false); await onSubjects(); }} />}
    {showImport && <ImportSessionDialog subjects={subjects} initialSubjectId={defaultSubjectId} onSubjects={onSubjects} onClose={() => setShowImport(false)} onImported={imported => { setShowImport(false); onOpenSession(imported); }} onSubjectImported={imported => { setShowImport(false); onOpenSubject(imported.subject.id); }} />}
    {showSubject && <SubjectDialog close={() => setShowSubject(false)} onCreated={async created => { setShowSubject(false); await onSubjects(); if (mobile) onOpenSubject(created.id); }} />}
  </div>;
}

/* ------------------------------------------------------------------ explorer */

interface PaperLinks {
  fromPractice: boolean;
  initialUnitId: string | null;
  consumeInitialUnit: () => void;
  onOpenSubject: () => void;
  paperChrome?: (heading: React.ReactNode) => React.ReactNode;
}

export function ExplorerContent({ fromPractice, initialUnitId, consumeInitialUnit, onOpenSubject, paperChrome, providers, subjects, selectedSubject, setSelectedSubject, configurationSubject, setConfigurationSubject, selectedSession, setSelectedSession, rows, loadedCounts, onSessionUpdated, onSessionRemoved, onSubjects, onDeleteSubject, onDeleteSession, reportPdfError, roleRouting, leaving, readerRevision, refreshStatus, onOpenSession, onConfigureModel, onClose, onDelete, paperDeparture, paperFlush, settingsOpen, mobileSidebarToggle, sessionArchiveSupported }: PaperLinks & {
  providers: readonly ProviderSummary[];
  subjects: readonly Subject[];
  selectedSubject: string | null;
  setSelectedSubject: (id: string | null) => void;
  configurationSubject: string | null;
  setConfigurationSubject: (id: string | null) => void;
  selectedSession: SessionSummary | null;
  setSelectedSession: Dispatch<SetStateAction<SessionSummary | null>>;
  rows: readonly SessionRow[];
  loadedCounts: ReadonlyMap<string, number>;
  onSessionUpdated: (session: SessionSummary) => void;
  onSessionRemoved: (session: SessionSummary) => void;
  onSubjects: () => Promise<void>;
  onDeleteSession: (session: SessionSummary, confirmed: boolean) => Promise<{ deleted: true } | { deleted: false; active: boolean }>;
  onDeleteSubject: (request: IpcRequest<"subject:delete">, confirmed: boolean) => Promise<{ deleted: true } | { deleted: false; active: boolean }>;
  reportPdfError: (kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => void;
  roleRouting: RoleRoutingTable;
  leaving: boolean;
  readerRevision: number;
  refreshStatus: (sessions: readonly SessionSummary[]) => void;
  onOpenSession: (session: SessionSummary) => void;
  onConfigureModel: () => void;
  onClose: () => void;
  onDelete: () => void;
  paperDeparture: SchemaDeparture;
  paperFlush: PaperFlush;
  settingsOpen: boolean;
  mobileSidebarToggle?: React.ReactNode;
  sessionArchiveSupported: boolean;
}) {
  const [showSubject, setShowSubject] = useState(false);
  const [showSession, setShowSession] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [exportingSession, setExportingSession] = useState<SessionSummary | null>(null);
  const [exportingSubject, setExportingSubject] = useState<Subject | null>(null);
  const [renaming, setRenaming] = useState<SessionSummary | null>(null);
  const [deletingSession, setDeletingSession] = useState<{ session: SessionSummary; active: boolean } | null>(null);
  const [sessionDeleteBusy, setSessionDeleteBusy] = useState(false);
  const [sessionDeleteError, setSessionDeleteError] = useState<string | null>(null);
  const deleteFocusTarget = useRef<SessionSummary | null>(null);
  const subjectPage = useRef<HTMLDivElement>(null);
  const sessionAdd = useRef<HTMLButtonElement>(null);
  const [practiceDelete, setPracticeDelete] = useState<{ subjectId: string; count: number; active: boolean } | null>(null);
  const [subjectDeleteBusy, setSubjectDeleteBusy] = useState(false);
  const [subjectDeleteError, setSubjectDeleteError] = useState<string | null>(null);
  const subject = subjects.find((value) => value.id === selectedSubject) ?? null;

  // Restore the invoking overflow control after Cancel, Escape, Back or a failed
  // preflight. Successful deletion leaves no invoking card, so focus Add instead.
  useLayoutEffect(() => {
    const target = deleteFocusTarget.current;
    if (!target || sessionDeleteBusy || deletingSession || leaving) return;
    deleteFocusTarget.current = null;
    if (target.subjectId !== subject?.id || selectedSession) return;
    const trigger = subjectPage.current?.querySelector<HTMLButtonElement>(`[data-session-menu-id="${target.id}"]`);
    (trigger ?? sessionAdd.current)?.focus({ preventScroll: true });
  }, [sessionDeleteBusy, deletingSession, leaving, subject?.id, selectedSession]);

  /**
   * Re-read the open session's summary from main.
   *
   * A slot change or a saved selection changes what the session screen must show, and the summary
   * is main's own record of those files. Refreshing it also replaces the `selectedSession` object
   * the screen renders from, so the slot list, the range drafts and the viewer keys all follow one
   * value rather than three copies.
   */
  const refreshOpenSession = async () => {
    if (!selectedSession) return;
    // A slow or failed subject refresh must not delay the paper summary.
    void onSubjects().catch(() => {});
    const list = await window.harness["session:list"]({ subjectId: selectedSession.subjectId });
    if (!list.ok) return;
    const updated = list.value.find((value) => value.id === selectedSession.id);
    if (updated) onSessionUpdated(updated);
    else onSessionRemoved(selectedSession);
    // A removed session leaves the screen rather than rendering a stale summary.
    setSelectedSession((current) => current?.subjectId === selectedSession.subjectId && current.id === selectedSession.id ? updated ?? null : current);
    refreshStatus([selectedSession]);
  };

  const toggleSessionDone = async (session: SessionSummary) => {
    const result = await window.harness["session:setDone"]({ subjectId: session.subjectId, sessionId: session.id, done: !session.done });
    if (!result.ok) { setSessionDeleteError(result.error.message); return; }
    onSessionUpdated(result.value);
    await onSubjects();
  };

  const requestSessionDelete = async (session: SessionSummary) => {
    if (sessionDeleteBusy) return;
    deleteFocusTarget.current = session;
    setSessionDeleteBusy(true); setSessionDeleteError(null);
    try {
      const result = await onDeleteSession(session, false);
      if (!result.deleted) setDeletingSession({ session, active: result.active });
    } catch (error) { setSessionDeleteError(error instanceof Error ? error.message : "Could not delete session."); }
    finally { setSessionDeleteBusy(false); }
  };
  const confirmSessionDelete = async () => {
    if (!deletingSession || sessionDeleteBusy || deletingSession.session.subjectId !== subject?.id) return;
    const session = deletingSession.session;
    setSessionDeleteBusy(true); setSessionDeleteError(null);
    try {
      const result = await onDeleteSession(session, true);
      if (result.deleted) {
        setDeletingSession(null);
      }
    } catch (error) { setSessionDeleteError(error instanceof Error ? error.message : "Could not delete session."); }
    finally { setSessionDeleteBusy(false); }
  };

  // This action is only rendered on the subject screen, with no selected viewer.
  const deleteSubject = async () => {
    if (!subject || subjectDeleteBusy) return;
    setSubjectDeleteBusy(true); setSubjectDeleteError(null);
    try {
      const count = await window.harness["practice:subjectCount"]({ subjectId: subject.id });
      if (!count.ok) { setSubjectDeleteError(count.error.message); return; }
      const result = await onDeleteSubject({ subjectId: subject.id, expectedCount: count.value }, false);
      if (!result.deleted) setPracticeDelete({ subjectId: subject.id, count: count.value, active: result.active });
    } catch (error) { setSubjectDeleteError(error instanceof Error ? error.message : PRACTICE_STRINGS[currentAppLanguage()].failed); }
    finally { setSubjectDeleteBusy(false); }
  };
  const confirmSubjectDelete = async (choice?: PracticeDeleteChoice) => {
    if (!practiceDelete || subjectDeleteBusy || practiceDelete.subjectId !== subject?.id) return;
    setSubjectDeleteBusy(true); setSubjectDeleteError(null);
    try {
      await onDeleteSubject({ subjectId: practiceDelete.subjectId, choice, expectedCount: practiceDelete.count }, true);
    } catch (error) { setSubjectDeleteError(error instanceof Error ? error.message : PRACTICE_STRINGS[currentAppLanguage()].failed); }
    finally { setPracticeDelete(null); setSubjectDeleteBusy(false); }
  };

  if (selectedSession && subject && selectedSession.subjectId === subject.id) {
    return <SessionScreen fromPractice={fromPractice} initialUnitId={initialUnitId} consumeInitialUnit={consumeInitialUnit} onOpenSubject={onOpenSubject} paperChrome={paperChrome} key={`${selectedSession.subjectId}/${selectedSession.id}/${readerRevision}`} session={selectedSession} subject={subject} providers={providers} roleRouting={roleRouting} leaving={leaving} onClose={onClose} onDelete={onDelete} onSessionChanged={refreshOpenSession} reportPdfError={reportPdfError} onConfigureModel={onConfigureModel} paperDeparture={paperDeparture} paperFlush={paperFlush} settingsOpen={settingsOpen} mobileSidebarToggle={mobileSidebarToggle} sessionArchiveSupported={sessionArchiveSupported} />;
  }

  if (subjects.length === 0) {
    return <div className="page">
      <header className="page-hero"><div className="section-label">SUBJECTS</div><h1>Nothing here yet</h1></header>
      <div className="empty-block">
        <strong>No subjects</strong>
        <div className="page-actions">
          <button type="button" className="primary-button" onClick={() => setShowSubject(true)}>Create subject</button>
          {sessionArchiveSupported && <button type="button" className="secondary-button" onClick={() => setShowImport(true)}>{SESSION_ARCHIVE_STRINGS[currentAppLanguage()].importButton}</button>}
        </div>
      </div>
      {showSubject && <SubjectDialog close={() => setShowSubject(false)} onCreated={async created => { setShowSubject(false); await onSubjects(); if (isMobile()) setSelectedSubject(created.id); }} />}
      {showImport && <ImportSessionDialog subjects={subjects} onSubjects={onSubjects} onClose={() => setShowImport(false)} onImported={imported => { setShowImport(false); setSelectedSubject(imported.subjectId); onOpenSession(imported); }} onSubjectImported={imported => { setShowImport(false); setSelectedSubject(imported.subject.id); refreshStatus(imported.sessions); }} />}
    </div>;
  }

  if (!subject) {
    return <div className="page">
      <header className="page-hero"><div className="section-label">SUBJECTS</div><h1>Subjects</h1><p>Organize papers and marking schemas by subject.</p></header>
      <div className="page-actions">
        <button type="button" className="primary-button" onClick={() => setShowSubject(true)}>New subject</button>
        {sessionArchiveSupported && <button type="button" className="secondary-button" onClick={() => setShowImport(true)}>{SESSION_ARCHIVE_STRINGS[currentAppLanguage()].importButton}</button>}
      </div>
      {showSubject && <SubjectDialog close={() => setShowSubject(false)} onCreated={async created => { setShowSubject(false); await onSubjects(); if (isMobile()) setSelectedSubject(created.id); }} />}
      {showImport && <ImportSessionDialog subjects={subjects} onSubjects={onSubjects} onClose={() => setShowImport(false)} onImported={imported => { setShowImport(false); setSelectedSubject(imported.subjectId); onOpenSession(imported); }} onSubjectImported={imported => { setShowImport(false); setSelectedSubject(imported.subject.id); refreshStatus(imported.sessions); }} />}
      <div className="card-list subject-overview-grid">{subjects.map((value) => {
        const count = loadedCounts.get(value.id) ?? value.sessionCount;
        return <button type="button" className="card" key={value.id} onClick={() => setSelectedSubject(value.id)}><span className="card-title">{value.name}</span><span className="card-sub">{count} session{count === 1 ? "" : "s"}</span>
          <span className="schema-pill">{value.settings.schemaId || "No schema"}</span><ChevronRightIcon /></button>;
      })}</div>
    </div>;
  }

  const configurationOpen = configurationSubject === subject.id;
  const subjectSessions = rows.filter(row => row.session.subjectId === subject.id).map(row => row.session);
  return <div className="page" ref={subjectPage}>
    <header className="page-hero subject-hero">
      <button type="button" className="breadcrumb-link" onClick={() => setSelectedSubject(null)}>← Subjects</button>
      <div className="subject-title-row"><h1>{subject.name}</h1>
        <div className="subject-title-actions">
          {sessionArchiveSupported && <button type="button" className="secondary-button" onClick={() => setExportingSubject(subject)}>{SESSION_ARCHIVE_STRINGS[currentAppLanguage()].exportSubjectButton}</button>}
          <button type="button" className="window-control subject-settings-toggle" title="Subject settings" aria-label="Subject settings" aria-expanded={configurationOpen} aria-controls="subject-configuration" onClick={() => setConfigurationSubject(configurationOpen ? null : subject.id)}>
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 2h4l.6 3 2.1 1.2 2.9-1 2 3.5-2.3 2v2.5l2.3 2-2 3.5-2.9-1-2.1 1.2-.6 3h-4l-.6-3-2.1-1.2-2.9 1-2-3.5 2.3-2v-2.5l-2.3-2 2-3.5 2.9 1L9.4 5z"/><circle cx="12" cy="12" r="3"/></svg>
          </button>
        </div>
      </div>
      <p>{subjectSessions.length} session{subjectSessions.length === 1 ? "" : "s"}{subject.settings.schemaId ? ` · schema ${subject.settings.schemaId}` : " · no schema selected"}</p>
    </header>

    {subjectDeleteError && <div className="banner error" role="alert">{subjectDeleteError}</div>}
    {practiceDelete?.subjectId === subject.id && <div className="modal-backdrop"><div className="modal small-modal" role="alertdialog" aria-modal="true" aria-labelledby="practice-delete-subject-title" onKeyDown={event => { if (event.key === "Escape" && !subjectDeleteBusy) setPracticeDelete(null); }}>
      <div className="modal-header"><h2 id="practice-delete-subject-title">{PRACTICE_STRINGS[currentAppLanguage()].subjectDelete}</h2></div>
      {practiceDelete.count > 0 && <p>{PRACTICE_STRINGS[currentAppLanguage()].subjectDeleteBody} ({practiceDelete.count})</p>}
      {practiceDelete.active && <p>{APP_STRINGS[currentAppLanguage()]["subject.delete.activeAnalysis"]}</p>}
      <div className="modal-actions">
        <button type="button" className="secondary-button" data-mobile-back autoFocus disabled={subjectDeleteBusy} onClick={() => setPracticeDelete(null)}>{PRACTICE_STRINGS[currentAppLanguage()].cancel}</button>
        {practiceDelete.count > 0 ? <>
          <button type="button" className="primary-button" disabled={subjectDeleteBusy} onClick={() => void confirmSubjectDelete("keep")}>{PRACTICE_STRINGS[currentAppLanguage()].keepCards}</button>
          <button type="button" className="danger-link" disabled={subjectDeleteBusy} onClick={() => void confirmSubjectDelete("delete")}>{PRACTICE_STRINGS[currentAppLanguage()].deleteCards}</button>
        </> : <button type="button" className="danger-link" disabled={subjectDeleteBusy} onClick={() => void confirmSubjectDelete()}>{APP_STRINGS[currentAppLanguage()]["session.close.stopDelete"]}</button>}
      </div>
    </div></div>}

    <div className={`subject-layout${configurationOpen ? " configuration-open" : ""}`}>
    <section className="page-section">
      <div className="section-head subject-sessions-head">
        <h2>Sessions</h2>
        <div className="subject-sessions-actions">
          {sessionArchiveSupported && <button type="button" className="secondary-button" onClick={() => setShowImport(true)}>{SESSION_ARCHIVE_STRINGS[currentAppLanguage()].importButton}</button>}
          {!isMobile() && <button type="button" className="icon-button" ref={sessionAdd} aria-label="New session" title="New session" onClick={() => setShowSession(true)}><PlusIcon size={16} /></button>}
        </div>
      </div>
      {sessionDeleteError && !deletingSession && <div className="banner error" role="alert">{sessionDeleteError}</div>}
      <SubjectSessionCards key={subject.id} sessions={subjectSessions} addSession={isMobile() ? { ref: sessionAdd, onClick: () => setShowSession(true) } : undefined} paused={leaving} onOpen={onOpenSession} onRename={setRenaming} onExport={sessionArchiveSupported ? setExportingSession : undefined} onToggleDone={session => void toggleSessionDone(session)} onDelete={session => void requestSessionDelete(session)} />
    </section>
    <div id="subject-configuration" hidden={!configurationOpen} inert={!configurationOpen}>
      <SubjectConfiguration key={subject.id} subject={subject} onSaved={onSubjects} />
      <div className="subject-danger-zone"><button type="button" className="danger-link" disabled={subjectDeleteBusy} onClick={() => void deleteSubject()}>Delete subject</button></div>
    </div>
    </div>

    {showSession && <SessionDialog subjectId={subject.id} close={() => setShowSession(false)} onCreated={async () => { setShowSession(false); await onSubjects(); }} />}
    {showImport && <ImportSessionDialog subjects={subjects} initialSubjectId={subject.id} onSubjects={onSubjects} onClose={() => setShowImport(false)} onImported={imported => { setShowImport(false); setSelectedSubject(imported.subjectId); refreshStatus([imported]); }} onSubjectImported={imported => { setShowImport(false); setSelectedSubject(imported.subject.id); refreshStatus(imported.sessions); }} />}
    {exportingSession?.subjectId === subject.id && <ExportSessionDialog session={exportingSession} onClose={() => setExportingSession(null)} />}
    {exportingSubject?.id === subject.id && <ExportSubjectDialog subject={exportingSubject} onClose={() => setExportingSubject(null)} />}
    {deletingSession?.session.subjectId === subject.id && <SessionCardDeleteDialog session={deletingSession.session} active={deletingSession.active} busy={sessionDeleteBusy} error={sessionDeleteError}
      onCancel={() => { setDeletingSession(null); setSessionDeleteError(null); }} onConfirm={() => void confirmSessionDelete()} />}
    {renaming?.subjectId === subject.id && <RenameSessionDialog session={renaming} close={() => setRenaming(null)} onSaved={async updated => { onSessionUpdated(updated); setRenaming(null); await onSubjects(); }} />}
  </div>;
}

/** Assignment is independent of the Markdown editor and preserves unrelated settings. */
function languageLabel(tag: string): string {
  try { return new Intl.DisplayNames([currentAppLanguage()], { type: "language" }).of(tag) ?? tag; }
  catch { return tag; }
}

function SubjectConfiguration({ subject, onSaved }: { subject: Subject; onSaved: () => Promise<void> }) {
  const [schemas, setSchemas] = useState<readonly SchemaRef[] | null>(null);
  const [schemaId, setSchemaId] = useState(subject.settings.schemaId ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let active = true;
    const reload = () => { void window.harness["schema:list"](undefined).then(result => {
      if (active) { if (result.ok) setSchemas(result.value); else setStatus("Could not load schemas."); }
    }); };
    reload();
    window.addEventListener("yapexam:schema-change", reload);
    return () => { active = false; window.removeEventListener("yapexam:schema-change", reload); };
  }, []);
  const missing = Boolean(schemaId && schemas && !schemas.some(schema => schema.id === schemaId));
  const pending = useRef(false);
  const save = async (nextSchema: string) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setStatus("");
    try {
      const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { schemaId: nextSchema || null } });
      if (!result.ok) { setStatus("Could not save subject settings."); return; }
      setSchemaId(result.value.settings.schemaId ?? "");
      await onSaved();
    } catch { setStatus("Could not save subject settings."); }
    finally { pending.current = false; setBusy(false); }
  };
  return <section className="panel subject-settings">
    <div className="panel-body">
      <h2>Subject settings</h2>
      <label className="field">Active schema<select value={schemaId} disabled={busy || !schemas} onChange={event => { void save(event.target.value); }}>
        <option value="">No schema selected</option>
        {schemaId && (!schemas || missing) && <option value={schemaId}>{schemaId}{missing ? " (missing)" : ""}</option>}
        {schemas?.map(schema => <option key={schema.id} value={schema.id}>{schema.fileName}{!schema.language ? " (invalid)" : ""}</option>)}
      </select></label>
      <p className="field-note" data-testid="subject-answer-language">Answer language: {schemas?.find(schema => schema.id === schemaId)?.language ? languageLabel(schemas.find(schema => schema.id === schemaId)!.language!) : "Not configured"}</p>
      {!schemaId && <p className="field-note" role="status">{GRADING_STRINGS[currentAppLanguage()].noSubjectSchema}</p>}
      {(missing || schemas?.find(schema => schema.id === schemaId)?.language === null) && <p className="field-note" role="status">{GRADING_STRINGS[currentAppLanguage()].invalidSubjectSchema}</p>}
      {busy && <span className="status-line" role="status">Saving…</span>}
      {status && <span className="status-line" role="alert">{status}</span>}
    </div>
  </section>;
}

/* -------------------------------------------------------------------- modals */

function SubjectDialog({ close, onCreated }: { close: () => void; onCreated: (subject: Subject) => Promise<void> }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const result = await window.harness["subject:create"]({ name, settings: { schemaId: null, customModels: [], roleOverrides: {} } });
      if (result.ok) await onCreated(result.value);
      else setError(result.error.message);
    } finally { setBusy(false); }
  };
  return <PaperOperationDialog small busy={busy} initialFocus="input" onClose={close}>{titleId =>
    <form className="paper-operation-form" onSubmit={event => { event.preventDefault(); void create(); }}>
      <div className="modal-header"><div><div className="section-label">NEW SUBJECT</div><h2 id={titleId} tabIndex={-1}>Create subject</h2></div><button type="button" className="close-button" disabled={busy} onClick={close} aria-label="Close">×</button></div>
      <label className="field">Subject name<input disabled={busy} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Biology" /></label>
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="primary-button" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create subject"}</button></div>
    </form>}
  </PaperOperationDialog>;
}

function discardPdfPick(selectionId?: string) {
  if (selectionId) void window.harness["session:discardPdfPick"]({ selectionId }).catch(() => undefined);
}

function SessionDialog({ subjectId, subjects, onSubjects, close, onCreated }: { subjectId: string; subjects?: readonly Subject[]; onSubjects?: () => Promise<void>; close: () => void; onCreated: () => Promise<void> }) {
  const [chosenSubjectId, setChosenSubjectId] = useState(subjectId);
  const [addingSubject, setAddingSubject] = useState(false);
  const [newSubject, setNewSubject] = useState<Subject | null>(null);
  const [name, setName] = useState("");
  const [paperType, setPaperType] = useState<import("@shared/types.js").PaperType>("auto");
  const customName = useRef(false);
  const [question, setQuestion] = useState<{ selectionId: string; fileName: string } | null>(null);
  const [scheme, setScheme] = useState<{ selectionId: string; fileName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pendingPicks = useRef<Partial<Record<PdfSlot, string>>>({});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      Object.values(pendingPicks.current).forEach(discardPdfPick);
      pendingPicks.current = {};
    };
  }, []);
  const choose = async (slot: "question" | "scheme") => {
    const result = await window.harness["session:pickPdf"]({ slot });
    if (result.ok && result.value) {
      if (!mounted.current) { discardPdfPick(result.value.selectionId); return; }
      discardPdfPick(pendingPicks.current[slot]);
      pendingPicks.current[slot] = result.value.selectionId;
      if (slot === "question") {
        setQuestion(result.value);
        if (!customName.current) setName(result.value.fileName.replace(/\.pdf$/i, ""));
      } else setScheme(result.value);
    }
    else if (!result.ok) setError(result.error.message);
  };
  const create = async () => {
    if (busy || !name.trim() || !question || !scheme) return;
    setBusy(true);
    try {
      const result = await window.harness["session:create"]({ subjectId: chosenSubjectId, name, paperType, pdfs: [{ slot: "question", selectionId: question.selectionId }, { slot: "scheme", selectionId: scheme.selectionId }] });
      if (result.ok) { pendingPicks.current = {}; await onCreated(); }
      else setError(result.error.message);
    } finally { setBusy(false); }
  };
  return <>
    <PaperOperationDialog busy={busy} initialFocus=".pdf-slot" onClose={close}>{titleId =>
      <form className="paper-operation-form" onSubmit={event => { event.preventDefault(); void create(); }}>
        <div className="modal-header"><div><div className="section-label">NEW SESSION</div><h2 id={titleId} tabIndex={-1}>Import paper pair</h2></div><button type="button" className="close-button" disabled={busy} onClick={close} aria-label="Close">×</button></div>
        {subjects && <div className="field">
          <div className="section-head">
            <label htmlFor={titleId + "-subject"}>Subject</label>
            <button type="button" className="link-button" disabled={busy} onClick={() => setAddingSubject(true)}>+ New subject</button>
          </div>
          <select id={titleId + "-subject"} value={chosenSubjectId} disabled={busy} onChange={event => setChosenSubjectId(event.target.value)}>
            {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            {newSubject && !subjects.some(subject => subject.id === newSubject.id) && <option value={newSubject.id}>{newSubject.name}</option>}
          </select>
        </div>}
        <label className="field">Session name<input value={name} disabled={busy} onChange={event => { customName.current = Boolean(event.target.value.trim()); setName(event.target.value); }} placeholder="Question paper filename" /></label>
        <div className="pdf-slots">
          <PdfSlotButton label="Question paper" value={question?.fileName} onClick={() => void choose("question")} disabled={busy} />
          <PdfSlotButton label="Answer scheme" value={scheme?.fileName} onClick={() => void choose("scheme")} disabled={busy} />
        </div>
        <PaperTypePicker value={paperType} onChange={setPaperType} disabled={busy} />
        <p className="hint">Choose each PDF explicitly. Files are copied into this session folder; originals are unchanged.</p>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="primary-button" disabled={busy || !name.trim() || !question || !scheme}>{busy ? "Importing…" : "Create session"}</button></div>
      </form>}
    </PaperOperationDialog>
    {addingSubject && <SubjectDialog close={() => setAddingSubject(false)} onCreated={async created => {
      setNewSubject(created);
      setChosenSubjectId(created.id);
      setAddingSubject(false);
      await onSubjects?.();
    }} />}
  </>;
}

function RenameSessionDialog({ session, close, onSaved }: { session: SessionSummary; close: () => void; onSaved: (updated: SessionSummary) => Promise<void> }) {
  const [name, setName] = useState(session.name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError("");
    try {
      const result = await window.harness["session:rename"]({ subjectId: session.subjectId, sessionId: session.id, name });
      if (!result.ok) { setError(result.error.message); return; }
      await onSaved(result.value);
    } catch { setError("Could not rename session."); }
    finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onClick={event => { if (!busy && event.target === event.currentTarget) close(); }}>
    <form className="modal small-modal" role="dialog" aria-modal="true" aria-label="Rename session" onSubmit={event => { event.preventDefault(); if (!busy && name.trim()) void save(); }}>
      <div className="modal-header"><h2>Rename session</h2><button type="button" className="close-button" aria-label="Close" disabled={busy} onClick={close}>×</button></div>
      <label className="field">Session name<input autoFocus value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="primary-button" disabled={busy || !name.trim() || name.trim() === session.name}>Save</button></div>
    </form>
  </div>;
}

function PdfSlotButton({ label, value, onClick, disabled }: { label: string; value?: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className={`pdf-slot ${value ? "chosen" : ""}`} onClick={onClick} disabled={disabled}><span className="pdf-icon">PDF</span><span className="pdf-slot-text"><strong>{label}</strong><small>{value ?? "Choose a PDF…"}</small></span><span className="slot-action">{value ? "Change" : "Choose"}</span></button>;
}

/* ------------------------------------------------------------------- settings */

function Settings({ closing, tab, setTab, setTabAfterDeparture, schemaDeparture, theme, setTheme, viewerMargin, setViewerMargin, overlayAppearance, providers, models, onModels, onSaved, onDeleted, subjects, onSubjects, roleRouting, onRoleRouting, onClose }: { closing: boolean; tab: SettingsTab; setTab: (tab: SettingsTab) => void; setTabAfterDeparture: (tab: SettingsTab) => void; schemaDeparture: SchemaDeparture; theme: Theme; setTheme: (theme: Theme) => void; viewerMargin: number; setViewerMargin: (value: number) => void; overlayAppearance: ReturnType<typeof useOverlayAppearance>; providers: readonly ProviderSummary[]; models: Record<string, readonly DiscoveredModel[]>; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void>; subjects: readonly Subject[]; onSubjects: () => Promise<void>; roleRouting: import("@shared/types.js").RoleRoutingTable; onRoleRouting: (routing: import("@shared/types.js").RoleRoutingTable) => void; onClose: () => void }) {
  const { config, host } = usePlugins();
  const agentPlugins = config ? [...host.core.map(core => core.manifest),
    ...(config.thirdPartyEnabled && !config.safeMode ? config.plugins : [])].filter(plugin =>
    config.enabled[plugin.id] === true && !Object.hasOwn(config.crashDisabled, plugin.id) && plugin.agentRoles?.length) : [];
  const update = (key: keyof Theme, value: string) => setTheme({ ...theme, name: "Custom", [key]: value });
  const closeRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const [paging, setPaging] = useState<{ current: SettingsTab; adjacent: SettingsTab; phase: "drag" | "settle" } | null>(null);
  const latestSettings = useRef({ tab, setTab, setTabAfterDeparture, closing });
  useLayoutEffect(() => { latestSettings.current = { tab, setTab, setTabAfterDeparture, closing }; });
  const horizontalTabs = useSyncExternalStore(subscribeMobileLayout, isMobileDrawer, () => false);
  useEffect(() => {
    closeRef.current?.focus();
    return () => { document.querySelector<HTMLButtonElement>('.sidebar-footer button[title="Settings"]')?.focus(); };
  }, []);
  useLayoutEffect(() => {
    if (!horizontalTabs || !navRef.current) return;
    revealSettingsTab(navRef.current, window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [horizontalTabs, tab]);
  // A release selects the tab immediately. Only the inert neighbour waits for
  // the transition, so another drag can replace it in either direction.
  useLayoutEffect(() => {
    if (!paging) return;
    if (paging.current !== tab || !horizontalTabs || closing) { setPaging(null); return; }
    if (paging.phase !== "settle") return;
    const timer = setTimeout(() => setPaging(null), 280);
    return () => clearTimeout(timer);
  }, [paging, tab, horizontalTabs, closing]);
  useLayoutEffect(() => {
    const pager = pagerRef.current;
    if (!horizontalTabs || !pager || closing) return;
    let originTab: SettingsTab | undefined;
    let next: SettingsTab | undefined, direction: 1 | -1 = 1, width = 1;
    let initialScroll = 0, destinationScroll = 0;
    const clearDrag = () => {
      pager.style.removeProperty("--settings-offset");
      navRef.current?.style.removeProperty("--settings-progress");
      navRef.current?.querySelector("[data-swipe-destination]")?.removeAttribute("data-swipe-destination");
    };
    const render = (offset: number) => {
      const advance = Math.max(0, offset * direction);
      pager.style.setProperty("--settings-offset", `${settingsSwipeDisplacement(offset, direction, width)}px`);
      const progress = Math.min(1, advance / (width * .28));
      const nav = navRef.current;
      if (nav) {
        nav.style.setProperty("--settings-progress", String(progress));
        nav.scrollLeft = initialScroll + (destinationScroll - initialScroll) * progress;
      }
    };
    const dispose = bindMobileSettingsSwipe(pager, () => isMobileDrawer() && isMobileAppActive() && !latestSettings.current.closing, d => {
      const { tab, setTab } = latestSettings.current;
      const next = adjacentSettingsTab(tab, d);
      if (next) setTab(next);
    }, {
      start: d => {
        direction = d;
        originTab = latestSettings.current.tab;
        next = adjacentSettingsTab(originTab, d < 0 ? 1 : -1);
        if (!next) return false;
        flushSync(() => setPaging({ current: originTab!, adjacent: next!, phase: "drag" }));
        width = Math.max(1, pager.clientWidth);
        const nav = navRef.current;
        if (nav) {
          initialScroll = nav.scrollLeft;
          const button = nav.querySelector<HTMLElement>(`[data-settings-tab="${next}"]`);
          destinationScroll = button ? Math.max(0, Math.min(nav.scrollWidth - nav.clientWidth, button.offsetLeft + button.offsetWidth / 2 - nav.offsetLeft - nav.clientWidth / 2)) : initialScroll;
          button?.setAttribute("data-swipe-destination", "");
        }
        render(0);
        return true;
      },
      move: render,
      end: result => {
        const origin = originTab, destination = next;
        clearDrag();
        if (!origin || !destination || latestSettings.current.tab !== origin || latestSettings.current.closing) return;
        const navigate = () => latestSettings.current.setTabAfterDeparture(destination);
        const commit = !result.cancelled && result.offset * direction > 0
          && shouldCommitSwipe(result.offset * direction, result.velocity * direction, width * .28)
          && guardSettingsSwipeDeparture(origin, schemaDeparture.current, navigate);
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        flushSync(() => {
          setPaging(reduced ? null : {
            current: commit ? destination : origin, adjacent: commit ? origin : destination, phase: "settle",
          });
          if (commit) navigate();
        });
        if (!commit && navRef.current) revealSettingsTab(navRef.current, reduced);
      },
    });
    return () => { originTab = undefined; dispose(); clearDrag(); };
  }, [horizontalTabs, closing]);
  const renderPage = (pageTab: SettingsTab, preview = false) => <>
    {pageTab === "general" && <GeneralSettings />}
    {pageTab === "plugins" && <PluginsSettings preview={preview} />}
    {pageTab === "debug" && <DebugSettings />}
    {pageTab === "appearance" && <section className="panel">
      <div className="panel-body">
        <h2>Appearance</h2>
        <ThemePresets theme={theme} setTheme={setTheme} />
        <div className="color-grid">
          <ColorControl label="Background" value={theme.background} onChange={(value) => update("background", value)} />
          <ColorControl label="Panel" value={theme.panel} onChange={(value) => update("panel", value)} />
          <ColorControl label="Raised" value={theme.raised} onChange={(value) => update("raised", value)} />
          <ColorControl label="Line" value={theme.line} onChange={(value) => update("line", value)} />
          <ColorControl label="Text" value={theme.text} onChange={(value) => update("text", value)} />
          <ColorControl label="Muted" value={theme.muted} onChange={(value) => update("muted", value)} />
          <ColorControl label="Dim" value={theme.dim} onChange={(value) => update("dim", value)} />
          <ColorControl label="Accent" value={theme.accent} onChange={(value) => update("accent", value)} />
        </div>
        <label className="field">Viewer margin
          {isMobile() ? <MobileViewerMargin value={viewerMargin} onCommit={setViewerMargin} /> : <div className="margin-row"><input type="range" min={0} max={300} value={viewerMargin} onChange={(event) => setViewerMargin(Number(event.target.value))} /><code>{viewerMargin}px</code></div>}
        </label>
        <OverlayAppearance preferences={overlayAppearance} />
        <PageMapColorSettings />
        <SessionHeatmapSettings />
      </div>
    </section>}

    {pageTab === "providers" && <Providers providers={providers} models={models} onModels={onModels} onSaved={onSaved} onDeleted={onDeleted} />}
    {pageTab === "models" && <ModelSelection agentPlugins={agentPlugins} subjects={subjects} providers={providers} roleRouting={roleRouting} onRoleRouting={onRoleRouting} onSubjects={onSubjects} onConfigureProviders={() => setTab("providers")} />}
    {(pageTab === "schemas" || pageTab === "agents") && <SchemaFiles key={pageTab} departure={schemaDeparture} agents={pageTab === "agents"} preview={preview} />}
  </>;
  return <div className="modal-backdrop settings-backdrop" data-closing={closing} onMouseDown={event => { if (!closing && event.target === event.currentTarget) onClose(); }}>
    <section className="settings-window settings-page" inert={closing} role="dialog" aria-modal="true" aria-labelledby="settings-title" onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !(event.target as HTMLElement).closest(".schema-discard-dialog, .provider-modal, .modal-backdrop:not(.settings-backdrop)")) { event.stopPropagation(); onClose(); }
    }}>
    <header className="page-bar">
      <div className="page-bar-heading"><h1 id="settings-title">Settings</h1></div>
      <button ref={closeRef} type="button" className="secondary-button settings-close-button" onClick={onClose} title={isMobile() ? "Back from settings" : "Close settings"}>{isMobile() ? <><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5m7-7-7 7 7 7" /></svg><span>Back</span></> : <><CloseIcon size={14} /><span>Close</span></>}</button>
    </header>
    <div className="settings-layout">
    <div ref={navRef} className="tabs settings-nav" role="tablist" aria-orientation={horizontalTabs ? "horizontal" : "vertical"} aria-label="Settings">
      {SETTINGS_TABS.map((option) => <button type="button" role="tab" data-settings-tab={option} aria-selected={tab === option} key={option} className={tab === option ? "selected" : ""} onClick={() => setTab(option)}>{option === "debug" ? DEBUG_STRINGS[currentAppLanguage()].title : option[0]!.toUpperCase() + option.slice(1)}{option === "providers" ? <span className="tab-count">{providers.length}</span> : null}</button>)}
    </div>

    <div ref={pagerRef} className="settings-pager" data-paging={paging?.phase}>
      {SETTINGS_TABS.filter(page => page === tab || page === paging?.adjacent).map(pageTab => {
        const preview = pageTab !== tab;
        return <div key={pageTab} ref={preview ? undefined : contentRef}
          className={`settings-content ${preview ? "settings-adjacent" : "settings-current"}`}
          data-settings-page={preview ? "adjacent" : "current"}
          inert={preview || closing} aria-hidden={preview || undefined}
          role={preview ? undefined : "tabpanel"}
          aria-label={preview ? undefined : pageTab === "debug" ? DEBUG_STRINGS[currentAppLanguage()].title.toLowerCase() : pageTab}>
          {renderPage(pageTab, preview)}
        </div>;
      })}
    </div></div></section>
  </div>;
}

// Native range movement updates the visual preference and readout without
// rerendering the paper or rewriting storage on every pointer move.
function MobileViewerMargin({ value, onCommit }: { value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  const latest = useRef(value);
  const held = useRef(false);
  const persisted = useRef(value);
  persisted.current = value;
  useLayoutEffect(() => () => {
    if (held.current) {
      held.current = false;
      document.documentElement.style.setProperty("--viewer-margin", `${persisted.current}px`);
    }
  }, []);
  useEffect(() => { if (!held.current) { latest.current = value; setDraft(value); } }, [value]);
  const commit = () => {
    if (!held.current) return;
    held.current = false;
    onCommit(latest.current);
  };
  return <div className="margin-row"><input type="range" min={0} max={300} value={draft}
    onPointerDown={() => { held.current = true; }}
    onPointerUp={commit} onPointerCancel={commit} onLostPointerCapture={commit} onBlur={commit}
    onChange={event => {
      const next = Number(event.target.value);
      latest.current = next;
      setDraft(next);
      document.documentElement.style.setProperty("--viewer-margin", `${next}px`);
      if (!held.current) onCommit(next);
    }} /><code>{draft}px</code></div>;
}

function ColorControl({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="color-control"><span>{label}</span><input type="color" aria-label={isMobile() ? `Edit ${label} color` : undefined} value={value} onChange={(event) => onChange(event.target.value)} /><code>{value}</code></label>;
}

/**
 * One source draft for the selected schema. All navigation routes use the
 * same non-blocking discard confirmation; failed writes keep the draft.
 */
function SchemaFiles({ departure, agents = false, preview = false }: { departure: SchemaDeparture; agents?: boolean; preview?: boolean }) {
  const language = currentAppLanguage();
  const schemaStrings = SCHEMA_EDITOR_STRINGS[language];
  const agentStrings = AGENT_EDITOR_STRINGS[language];
  const t = agents ? { ...schemaStrings, ...agentStrings } : schemaStrings;
  const [files, setFiles] = useState<readonly (SchemaRef | AgentPromptRef)[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [disk, setDisk] = useState("");
  const [editing, setEditing] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [creating, setCreating] = useState<{ id: string; text: string } | null>(null);
  const [discard, setDiscard] = useState<{ after: () => void; deletion?: boolean } | null>(null);
  const file = files.find(f => f.id === open);
  const dirty = open !== null && draft !== disk;
  const prompt = agents || open === "anki:cards";
  const parsed = useMemo(() => prompt || open === null ? null : inspectSchemaDraft(draft), [prompt, draft, open]);

  const reload = useCallback(async () => {
    const prompts = await window.harness["agent:list"](undefined);
    if (!prompts.ok) setStatus(prompts.error.message);
    const available = prompts.ok ? prompts.value : [];
    if (agents) setFiles(available.filter(p => p.id !== "anki:cards"));
    else {
      const guides = await window.harness["schema:list"](undefined);
      if (!guides.ok) setStatus(guides.error.message);
      setFiles([...(guides.ok ? guides.value : []), ...available.filter(p => p.id === "anki:cards")]);
    }
  }, [agents]);
  useEffect(() => { void reload(); }, [reload]);

  const reset = () => {
    setDraft(disk);
    setRawMode(!prompt && inspectSchemaDraft(disk).mode === "raw");
    setEditing(false);
    setStatus(null);
  };
  const requestLeave = (after: () => void) => {
    if (lock.current || discard) return;
    if (dirty || creating) setDiscard({ after });
    else after();
  };
  useLayoutEffect(() => {
    if (preview) return;
    departure.current = requestLeave;
    return () => { departure.current = null; };
  });
  useEffect(() => {
    if (!discard) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); setDiscard(null); }
      if (event.key === "Tab") {
        const buttons = [...document.querySelectorAll<HTMLButtonElement>(".schema-discard-dialog button")];
        if (buttons.length && (!buttons.includes(document.activeElement as HTMLButtonElement) || (!event.shiftKey && document.activeElement === buttons.at(-1)) || (event.shiftKey && document.activeElement === buttons[0]))) {
          event.preventDefault();
          (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [discard]);

  const run = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await work(); } finally { lock.current = false; setBusy(false); }
  };
  const select = (id: string) => {
    if (id === open && !creating) return;
    requestLeave(() => void run(async () => {
      setStatus(null);
      const result = await (agents || id === "anki:cards" ? window.harness["agent:read"]({ id }) : window.harness["schema:read"]({ id }));
      if (!result.ok) { setStatus(result.error.message); return; }
      setCreating(null);
      setDraft(result.value);
      setDisk(result.value);
      setRawMode(!agents && id !== "anki:cards" && inspectSchemaDraft(result.value).mode === "raw");
      setEditing(false);
      setOpen(id);
    }));
  };
  const save = () => {
    if (!open || !dirty) return;
    void run(async () => {
      const result = await (prompt ? window.harness["agent:write"]({ id: open, text: draft }) : window.harness["schema:write"]({ id: open, text: draft }));
      if (!result.ok) { setStatus(result.error.message); return; }
      setDisk(draft);
      setRawMode(!prompt && inspectSchemaDraft(draft).mode === "raw");
      setEditing(false);
      setFiles(current => current.map(item => item.id === open ? result.value : item));
      await reload();
      if (!prompt) window.dispatchEvent(new Event("yapexam:schema-change"));
      setStatus(t.saved);
    });
  };
  const remove = () => {
    if (!open) return;
    const action = () => void run(async () => {
      if (prompt) {
        const result = await window.harness["agent:restore"]({ id: open });
        if (!result.ok) { setStatus(result.error.message); return; }
        setDraft(result.value.text); setDisk(result.value.text); setRawMode(false); setEditing(false);
        setFiles(current => current.map(item => item.id === open ? result.value.file : item));
        setStatus(agentStrings.deleted);
        return;
      }
      const result = await window.harness["schema:delete"]({ id: open });
      if (!result.ok) { setStatus(result.error.message); return; }
      setOpen(null); setDraft(""); setDisk(""); setEditing(false);
      await reload();
      window.dispatchEvent(new Event("yapexam:schema-change"));
      setStatus(t.deleted);
    });
    if (prompt) requestLeave(action);
    else if (!dirty && !lock.current && !discard) setDiscard({ after: action, deletion: true });
  };
  const create = () => {
    if (!creating) return;
    void run(async () => {
      const result = await window.harness["schema:write"]({ id: creating.id, text: creating.text });
      if (!result.ok) { setStatus(result.error.message); return; }
      setCreating(null);
      await reload();
      window.dispatchEvent(new Event("yapexam:schema-change"));
      setStatus(t.created);
    });
  };

  const inlineSchema = isMobile() && !agents;
  const creatingDraft = creating && inspectSchemaDraft(creating.text);
  function changeMark(key: keyof MarkPolicy, value: number | boolean | null) {
    try {
      const text = editMarkSetting(creating?.text ?? draft, key, value);
      if (creating) setCreating({ ...creating, text });
      else setDraft(text);
      setStatus(null);
    } catch { setStatus(t.unsafeEdit); }
  }
  const FileList = inlineSchema ? "div" : "nav";
  const saveButton = file && <button type="button" className="primary-button" disabled={busy || !!discard || !dirty} onClick={save}>{file.source === "bundled" ? t.saveCopy : t.save}</button>;
  const detail = file && (prompt || parsed) && <section className="schema-detail" aria-label={file.fileName} aria-busy={busy}>
          <div className={prompt ? "schema-detail-title" : "schema-detail-title schema-save-header"}><div><h2>{file.fileName}</h2></div>
            {!prompt && saveButton}
            {prompt && <span className="settings-help-label"><button type="button" className="link-button schema-source-toggle" disabled={busy || !!discard} onClick={() => { setRawMode(value => !value); setEditing(false); }}>{rawMode ? agentStrings.useSettings : agentStrings.editSource}</button>
              {prompt && rawMode && <SettingsHelp label={agentStrings.editSource}>{agentStrings.sourceNote}</SettingsHelp>}</span>}
          </div>
          <fieldset className="schema-edit-fields" disabled={busy || !!discard}>
            {(prompt || parsed?.mode === "structured") && !rawMode ? <>
              {!prompt && parsed?.mode === "structured" && <>
                <SchemaLanguageSetting key={file.id + ":" + parsed.language} value={parsed.language}
                  onChange={value => { try { setDraft(editSchemaLanguage(draft, value)); setStatus(null); } catch { setStatus(t.unsafeEdit); } }} />
                <SchemaMarksDefaults parsed={parsed} onChange={changeMark} />
                <div className="schema-checkbox-settings">
                  <SchemaRequireMaxMarksSetting value={parsed.requireMaximumMarks ?? false}
                    onChange={value => changeMark("requireMaximumMarks", value)} />
                  <SchemaVisionGradingSetting value={parsed.visionGrading === true}
                    onChange={value => { try { setDraft(editSchemaVisionGrading(draft, value)); setStatus(null); } catch { setStatus(t.unsafeEdit); } }} />
                </div>
              </>}
              <div className="schema-notebook-head">{prompt
                ? <button type="button" className="secondary-button schema-pencil" aria-pressed={editing} onClick={() => setEditing(value => !value)}><span aria-hidden="true">✎</span> {editing ? t.finishEdit : t.edit}</button>
                : <h3>{t.instructions}</h3>}</div>
              <MarkdownNotebook key={file.id} value={prompt ? draft : parsed!.body} onChange={value => setDraft(current => prompt ? value : editSchemaBody(current, value))} disabled={(prompt && !editing) || busy || !!discard} />
            </> : <div className="schema-file-editor">
              {!prompt && <p className="panel-note">{t.fallback}</p>}
              <textarea value={draft} spellCheck={false} aria-label={`${file.fileName} contents`} onChange={event => setDraft(event.target.value)} />
            </div>}
          </fieldset>
          <div className="schema-actions">
            {prompt && saveButton}
            <button type="button" className="secondary-button" disabled={busy || !!discard || !dirty && !editing && !(rawMode && (prompt || parsed?.mode === "structured"))} onClick={reset}>{t.cancel}</button>
            {(file.source === "user" || !prompt) && <button type="button" className="danger-link" disabled={busy || !!discard || (!prompt && (dirty || file.source === "bundled"))} onClick={remove}>{prompt ? agentStrings.delete : t.delete}</button>}
            {!prompt && file.source === "bundled" && <span className="panel-note">{schemaStrings.protectedSchema}</span>}
            {!prompt && file.source === "user" && dirty && <span className="panel-note">{schemaStrings.deleteDirty}</span>}
            {status && <span className="schema-status" role="status">{status}</span>}
          </div>
        </section>;

  return <div className="panel schema-workspace">
    <div className="panel-head">
      <h2>{t.files}</h2>
      {!agents && <button type="button" className="icon-button" disabled={busy} onClick={() => requestLeave(() => { setOpen(null); setDraft(""); setDisk(""); setEditing(false); setCreating({ id: "", text: `---\nlanguage: en\n---\n\n# Examination guide\n` }); setStatus(null); })} title={t.newFile} aria-label={t.newFile}>＋</button>}
    </div>
    <div className="panel-body tight">
      <div className="schema-layout" data-inline-schema={inlineSchema || undefined}>
        <FileList className="schema-list" role={inlineSchema ? "group" : undefined} aria-label={t.files}>
          {files.map(item => <Fragment key={item.id}><button type="button" className={`schema-list-item ${open === item.id ? "selected" : ""}`} data-schema-id={agents ? undefined : item.id} data-agent-id={agents ? item.id : undefined} aria-pressed={open === item.id} disabled={busy} onClick={() => select(item.id)}>
            <strong>{item.fileName}{item.id === "anki:cards" && files.some(f => f.id.toLowerCase() === "anki") && " · Anki"}</strong>
          </button>{inlineSchema && file?.id === item.id && detail}</Fragment>)}
        </FileList>
        {!inlineSchema && detail}
        {!file && !creating && !files.length && <p className="panel-note">{t.empty}</p>}
      </div>
      {creating && <div className="schema-file creating">
        <div className="schema-file-head">
          <input className="schema-id-input" autoFocus value={creating.id} placeholder="new-schema-id" aria-label="New schema file id" onChange={event => setCreating({ ...creating, id: event.target.value })} />
          <span className="schema-file-meta">.md</span>
        </div>
        <div className="schema-file-editor">
          {creatingDraft?.mode === "structured" && <>
            <SchemaLanguageSetting value={creatingDraft.language}
              onChange={value => setCreating({ ...creating, text: editSchemaLanguage(creating.text, value) })} />
            <SchemaMarksDefaults parsed={creatingDraft} onChange={changeMark} />
            <div className="schema-checkbox-settings">
              <SchemaRequireMaxMarksSetting value={creatingDraft.requireMaximumMarks ?? false}
                onChange={value => changeMark("requireMaximumMarks", value)} />
              <SchemaVisionGradingSetting value={creatingDraft.visionGrading === true}
                onChange={value => setCreating({ ...creating, text: editSchemaVisionGrading(creating.text, value) })} />
            </div>
          </>}
          <textarea value={creating.text} spellCheck={false} aria-label="New schema contents" onChange={event => setCreating({ ...creating, text: event.target.value })} />
          <div className="inline-row">
            <button type="button" className="primary-button" disabled={busy || !/^[a-z0-9][a-z0-9._-]*$/i.test(creating.id)} onClick={create}>Create file</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setCreating(null)}>{t.cancel}</button>
          </div>
        </div>
      </div>}
      {status && !file && <p className="status-line" role="status">{status}</p>}
    </div>
    {discard && <div className="modal-backdrop"><div className="modal small-modal schema-discard-dialog" role="alertdialog" aria-modal="true" aria-labelledby="schema-discard-title">
      <div className="modal-header"><h2 id="schema-discard-title">{discard.deletion ? schemaStrings.deleteTitle : t.discardTitle}</h2></div>
      <p className="hint">{discard.deletion ? <><strong>{file?.fileName}</strong> — {schemaStrings.deleteNote}</> : t.discardNote}</p>
      <div className="modal-actions"><button type="button" className="secondary-button" data-mobile-back autoFocus onClick={() => setDiscard(null)}>{discard.deletion ? t.cancel : t.keepEditing}</button><button type="button" className="primary-button" onClick={() => { const { after, deletion } = discard; setDiscard(null); if (!deletion) { reset(); setCreating(null); } after(); }}>{discard.deletion ? schemaStrings.delete : t.discard}</button></div>
    </div></div>}
  </div>;
}

function SchemaMarksDefaults({ parsed, onChange }: {
  parsed: MarkPolicy;
  onChange: (key: keyof MarkPolicy, value: number | boolean | null) => void;
}) {
  const ms = currentAppLanguage() === "ms";
  return <>
    <div className="schema-marks-defaults">
      {(["defaultMarks", "defaultMcqMarks"] as const).map(key => <label key={key}>
        {key === "defaultMarks" ? ms ? "Markah lalai" : "Default marks" : ms ? "Markah lalai aneka pilihan" : "Multiple-choice default marks"}
        <input type="number" min={1} max={1000} step={1} placeholder="—" value={parsed[key] ?? ""}
          onChange={event => {
            if (event.target.validity.valid) onChange(key, event.target.value === "" ? null : event.target.valueAsNumber);
          }} />
      </label>)}
    </div>
    <p className="panel-note">{ms ? "Markah bercetak diutamakan. Markah lalai aneka pilihan mengatasi markah lalai umum. Kosongkan kedua-duanya untuk membiarkan markah tidak diketahui." :
      "Printed marks take priority. The multiple-choice default overrides the general default. Leave both blank to keep missing marks unknown."}</p>
  </>;
}

function SchemaRequireMaxMarksSetting({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  const ms = currentAppLanguage() === "ms";
  return <label className="schema-settings">
    <input type="checkbox" checked={value} onChange={event => onChange(event.target.checked)} />
    <span>{ms ? "Wajibkan markah maksimum untuk semakan aneka pilihan" : "Require maximum marks for multiple-choice checks"}</span>
  </label>;
}

function SchemaVisionGradingSetting({value, onChange}: {value: boolean; onChange: (value: boolean) => void}) {
  const t = SCHEMA_EDITOR_STRINGS[currentAppLanguage()];
  return <label className="schema-settings">
    <input type="checkbox" data-testid="schema-vision-grading" checked={value} onChange={event => onChange(event.target.checked)} />
    <span>{t.forceVisionGrading}</span>
  </label>;
}

function SchemaLanguageSetting({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = SCHEMA_EDITOR_STRINGS[currentAppLanguage()];
  const tags = [...new Set(["en", "ms", "zh", "ta", "ar", "ja", "fr", "de", "es", "id", "hi", "ko", value])];
  const [custom, setCustom] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const applyCustom = () => {
    if (custom === null) return;
    let canonical: string;
    try { canonical = new Intl.Locale(custom).toString(); }
    catch { setInvalid(true); return; }
    onChange(canonical);
    setCustom(null); setInvalid(false);
  };
  return <div className="schema-settings"><div className="field">
    <SettingsHelpLabel label={t.answerLanguage} htmlFor="schema-answer-language-setting" help={t.languageNote} />
    <SettingsSelect label={t.answerLanguage} id="schema-answer-language-setting" data-testid="schema-answer-language" value={custom === null ? value : ""} onValueChange={nextValue => {
      setInvalid(false);
      if (nextValue === "") setCustom(value);
      else { setCustom(null); onChange(nextValue); }
    }}>
      {tags.map(tag => <option key={tag} value={tag}>{languageLabel(tag)} ({tag})</option>)}
      <option value="">{t.customLanguage}</option>
    </SettingsSelect>
    {custom !== null && <>
      <label className="field">{t.customLanguageTag}
        <input autoFocus value={custom} data-testid="schema-custom-language" spellCheck={false} autoCapitalize="none" aria-invalid={invalid}
          onChange={event => { setCustom(event.target.value); setInvalid(false); }}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); applyCustom(); } }} />
      </label>
      {invalid && <span className="field-note" role="alert">{t.invalidLanguageTag}</span>}
      <div className="inline-row">
        <button type="button" className="secondary-button" data-testid="schema-custom-language-apply" onClick={applyCustom}>{t.applyLanguageTag}</button>
        <button type="button" className="secondary-button" data-testid="schema-custom-language-cancel" onClick={() => { setCustom(null); setInvalid(false); }}>{t.cancel}</button>
      </div>
    </>}
    </div>
  </div>;
}

export function Providers({ providers, models, onModels, onSaved, onDeleted }: { providers: readonly ProviderSummary[]; models: Record<string, readonly DiscoveredModel[]>; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [native, setNative] = useState<{ id: string | null } | null>(null);
  const [notice, setNotice] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const web = globalThis.document?.documentElement?.dataset.platform === "web";
  const acp = !web && providers.find(provider => provider.kind === "antigravity-acp");
  const custom = providers.filter(provider => provider.kind === "api-compatible");
  const selected = custom.find(provider => provider.id === editing?.id);
  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setMenuOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setMenuOpen(false); menu.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, [menuOpen]);
  const count = (provider: ProviderSummary) => (models[provider.id]?.length ?? provider.models.length) + (provider.manualModelIds?.length ?? 0);

  return <div className="split-layout providers-layout">
    {web && <p className="panel-note web-provider-note">
      Use your own OpenAI or Anthropic (Claude) API key, or a compatible HTTPS endpoint that allows browser requests.
      Subscription sign-in is unavailable. Keys and connections last until reload. Only enter keys on a trusted device.
      AI requests send content to the selected provider. Dictation sends audio to Deepgram. Charges may apply.
    </p>}
    <section className="panel provider-list">
      <div className="panel-head"><h2>Providers</h2><div ref={menu} className="provider-add-menu"><button type="button" className="icon-button" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)} title="Add provider" aria-label="Add provider">＋</button>
        {menuOpen && <div className="provider-add-options">
          {web ? <>
            <button type="button" onClick={() => { setNative({ id: "openai" }); setMenuOpen(false); }}>OpenAI</button>
            <button type="button" onClick={() => { setNative({ id: "anthropic" }); setMenuOpen(false); }}>Claude (Anthropic)</button>
          </> : <button type="button" onClick={() => { setNative({ id: null }); setMenuOpen(false); }}>{PI_NATIVE_STRINGS[currentAppLanguage()].title}</button>}
          <button type="button" onClick={() => { setEditing({ id: null }); setMenuOpen(false); setNotice(""); }}>{web ? "OpenAI compatible" : "Custom Provider"}</button></div>}
      </div></div>
      <div className="panel-body tight">
        {acp && <button type="button" className="row native-provider-row" key={acp.id} onClick={() => setNative({ id: acp.id })}>
          <span className="row-avatar">G</span>
          <span className="row-text"><strong>{acp.label}</strong><small>{ANTIGRAVITY_STRINGS[currentAppLanguage()][acp.connectionState]}{acp.accountEmail ? ` · ${acp.accountEmail}` : ""}</small></span>
          <span className="row-meta">{acp.models.length} models</span>
        </button>}
        {providers.filter(provider => provider.kind === "pi-native").map(provider => <button type="button" className="row native-provider-row" key={provider.id} onClick={() => setNative({ id: provider.upstreamId })}>
          <span className="row-avatar">{provider.label.slice(0, 1).toUpperCase()}</span>
          <span className="row-text"><strong>{provider.label}</strong><small>{PROVIDER_STRINGS[currentAppLanguage()][provider.connectionState]}{provider.accountEmail ? ` · ${provider.accountEmail}` : ""}</small></span>
          <span className="row-meta">{provider.models.length} models</span>
        </button>)}
        {custom.map((provider) => <button type="button" className="row" key={provider.id} onClick={() => { setEditing({ id: provider.id }); setNotice(""); }}>
            <span className="row-avatar">{provider.label.slice(0, 1).toUpperCase()}</span>
            <span className="row-text"><strong>{provider.label}</strong><small>{provider.baseUrl}</small></span>
            <span className="row-meta">{count(provider)} models</span>
          </button>)}
        {notice && <p className="banner" role="status">{notice}</p>}
      </div>
    </section>
    <DeepgramSettings />
    {native && <PiNativeSettings initialId={native.id} providers={providers} onChanged={onSaved} onClose={() => setNative(null)} />}
    {editing && <ProviderForm key={editing.id ?? "new"} provider={selected} models={selected ? (models[selected.id] ?? selected.models) : []} onModels={onModels} onClose={() => setEditing(null)} onSaved={async (message) => { await onSaved(); setNotice(message); setEditing(null); }} onDeleted={async () => { await onDeleted(); setEditing(null); }} />}
  </div>;
}

export function ProviderForm({ provider, models, onModels, onSaved, onDeleted, onClose }: { provider?: import("@shared/types.js").ApiCompatibleProviderSummary; models: readonly DiscoveredModel[]; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: (message: string) => Promise<void>; onDeleted: () => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  const [label, setLabel] = useState(provider?.label ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [map] = useState<ThinkingLevelMap>(provider?.thinkingLevelMap ?? {});
  const [configs, setConfigs] = useState(provider?.modelConfigs ?? []);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useProviderSheetGesture(dialog, () => !busy, onClose);
  const [found, setFound] = useState<readonly DiscoveredModel[]>(models);
  const [manualModelIds, setManualModelIds] = useState<readonly string[]>(provider?.manualModelIds ?? []);
  const [manualModelInput, setManualModelInput] = useState("");
  // Each modal is keyed by provider ID. Discovery updates the local catalogue
  // without overwriting any unsaved manual IDs or thinking settings.
  const report = (id: string, values: readonly DiscoveredModel[]) => { setFound(values); if (id) onModels(id, values); };

  const test = async () => {
    setBusy(true); setStatus("");
    const result = await window.harness["provider:test"](provider ? { kind: "saved", providerId: provider.id } : { kind: "draft", baseUrl, apiKey: apiKey || null });
    setBusy(false);
    if (!result.ok) { setStatus(result.error.message); return; }
    report(provider?.id ?? "", result.value.models);
    setStatus(result.value.ok ? `${result.value.models.length} models found` : (result.value.error?.message ?? "Discovery failed"));
  };
  const addCandidateId = (id: string) => {
    if (!id) return;
    if (!manualModelIds.includes(id) && !found.some((model) => model.id === id)) setManualModelIds((current) => [...current, id]);
  };
  const addManualModel = () => {
    addCandidateId(manualModelInput.trim());
    setManualModelInput("");
  };
  const removeManualModel = (id: string) => setManualModelIds((current) => current.filter((value) => value !== id));
  const save = async () => {
    setBusy(true); setStatus("");
    const result = await window.harness["provider:save"]({ id: provider?.id ?? null, label, baseUrl, apiKey: apiKey || null, thinkingLevelMap: map, modelConfigs: configs, manualModelIds });
    if (!result.ok) { setBusy(false); setStatus(result.error.message); return; }
    const saved = result.value;
    setManualModelIds(saved.manualModelIds ?? []);
    if (saved.models.length > 0) report(saved.id, saved.models);
    const discovered = await window.harness["provider:test"]({ kind: "saved", providerId: saved.id });
    if (discovered.ok) report(saved.id, discovered.value.models);
    await onSaved(discovered.ok && discovered.value.ok ? "" : `Saved. ${discovered.ok ? discovered.value.error?.message ?? "Discovery failed" : discovered.error.message}`);
    setBusy(false);
  };
  const del = async () => { if (provider) { setBusy(true); const result = await window.harness["provider:delete"]({ providerId: provider.id }); if (!result.ok) { setStatus(result.error.message); setBusy(false); return; } await onDeleted(); } };
  const policy = (modelId: string) => configs.find((config) => config.modelId === modelId)?.thinking ?? { mode: "reported" as const };
  const setPolicy = (modelId: string, next: import("@shared/types.js").ModelThinkingPolicy) => setConfigs((current) => [...current.filter((config) => config.modelId !== modelId), { modelId, thinking: next }]);
  const manualOnly = manualModelIds.filter((id) => !found.some((model) => model.id === id));

  return <dialog ref={dialog} className="modal provider-modal provider-form" aria-labelledby="provider-form-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-header"><h2 id="provider-form-title">{provider ? `Edit ${provider.label}` : "Add custom provider"}</h2><button type="button" className="close-button" aria-label="Close" disabled={busy} onClick={onClose}>×</button></div>
    <div className="panel-body">
      <label className="field">Provider name<input autoFocus value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. OpenRouter" /></label>
      <label className="field">Base URL<input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" /></label>
      <label className="field">API key{provider?.hasKey && <span className="field-note">Key already stored · leave blank to keep it</span>}<input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={provider?.hasKey ? "••••••••" : "optional"} autoComplete="new-password" /></label>
      <div className="storage-note">The key stays in the main process and is stored with your OS credential store.</div>
      <label className="field">Manual model ID
        <div className="inline-row"><input value={manualModelInput} onChange={(event) => setManualModelInput(event.target.value)} placeholder="model-id" /><button type="button" className="secondary-button" disabled={!manualModelInput.trim()} onClick={addManualModel}>Add</button></div>
      </label>
      {manualOnly.length > 0 && <div className="panel-section"><div className="section-head"><h3>Manual models</h3><span className="section-note">{manualOnly.length}</span></div><div className="provider-model-list">{manualOnly.map((id) => <div className="line-row" key={id}><div><strong>{id}</strong><small>unverified manual ID</small></div><button type="button" className="danger-link" onClick={() => removeManualModel(id)}>Remove</button></div>)}</div></div>}
      <div className="inline-row"><button type="button" className="secondary-button" disabled={busy || !baseUrl} onClick={() => void test()}>{busy ? "Testing…" : "Test & discover"}</button>{status && <span className="status-line">{status}</span>}</div>
      {found.length > 0 && <div className="panel-section"><div className="section-head"><h3>Discovered models</h3><span className="section-note">{found.length}</span></div><div className="provider-model-list">{found.map((model) => <ModelThinkingRow key={model.id} model={model} value={policy(model.id)} onChange={(next) => setPolicy(model.id, next)} />)}</div></div>}
    </div>
    <div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !label.trim() || !baseUrl.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save provider"}</button>{provider && <button type="button" className="danger-link" disabled={busy} onClick={() => void del()}>Delete provider</button>}</div>
  </dialog>;
}

function ModelThinkingRow({ model, value, onChange }: { model: DiscoveredModel; value: import("@shared/types.js").ModelThinkingPolicy; onChange: (value: import("@shared/types.js").ModelThinkingPolicy) => void }) {
  const custom = value.mode === "custom";
  const meta = [
    model.contextLength != null ? `${model.contextLength.toLocaleString()} context` : "context unknown",
    model.ownedBy ? `owner: ${model.ownedBy}` : null,
    model.inputModalities.length > 0 ? `modalities: ${model.inputModalities.join(", ")}` : null,
  ].filter(Boolean).join(" · ");
  return <details className="model-row">
    <summary><strong>{model.id}</strong><small>{meta}</small>
      <SettingsSelect label="Thinking policy" value={value.mode} onClick={event => { event.stopPropagation(); if (isMobile()) event.preventDefault(); }} onValueChange={nextValue => onChange(nextValue === "reported" ? { mode: "reported" } : { mode: "custom", levels: {} })}><option value="reported">Use reported</option><option value="custom">Custom</option></SettingsSelect>
    </summary>
    {custom && <div className="model-levels">{THINKING_LEVELS.map((level) => {
      const entry = value.levels[level] ?? { enabled: false, value: "" };
      return <label key={level}><span>{level}</span><input type="checkbox" checked={entry.enabled} onChange={(event) => onChange({ mode: "custom", levels: { ...value.levels, [level]: { ...entry, enabled: event.target.checked } } })} /><input value={entry.value} placeholder="provider value" onChange={(event) => onChange({ mode: "custom", levels: { ...value.levels, [level]: { ...entry, value: event.target.value } } })} /></label>;
    })}</div>}
  </details>;
}

export function ModelSelection({ agentPlugins, subjects, providers, roleRouting, onRoleRouting, onSubjects, nativeFactories, onConfigureProviders }: { agentPlugins?: readonly import("@shared/plugin-sdk.js").PluginManifest[]; subjects: readonly Subject[]; providers: readonly ProviderSummary[]; roleRouting: import("@shared/types.js").RoleRoutingTable; onRoleRouting: (routing: import("@shared/types.js").RoleRoutingTable) => void; onSubjects: () => Promise<void>; nativeFactories?: readonly import("@shared/types.js").PiNativeFactory[]; onConfigureProviders?: () => void }) {
  const [adding, setAdding] = useState<string | null>(null);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [routingError, setRoutingError] = useState("");
  const [customModelValue, setCustomModelValue] = useState("");
  const [customThinking, setCustomThinking] = useState<import("@shared/types.js").ThinkingLevel>("off");
  const providerLabel = (providerId: string) => providers.find((provider) => provider.id === providerId)?.label ?? providerId;

  const strings = PROVIDER_STRINGS[currentAppLanguage()];
  const nativeStrings = PI_NATIVE_STRINGS[currentAppLanguage()];
  const acpStrings = ANTIGRAVITY_STRINGS[currentAppLanguage()];
  const isAcp = (id?: string) => providers.some(p => p.id === id && p.kind === "antigravity-acp");
  const { providerOptions, allowedThinking, roleAllowed } = useModelOptions(providers, nativeFactories);
  const customOptions: readonly (CustomModel & { label: string })[] = subjects.flatMap((subject) => (subject.settings.customModels ?? []).map((model) => ({
    ...model,
    label: `${subject.name} / ${providerLabel(model.providerId)} / ${model.modelId}`,
  })));
  const isAvailable = (providerId: string, modelId: string, role?: import("@shared/types.js").Role) =>
    roleAllowed(providerId, role) &&
    (role !== "vision" || providers.find(p => p.id === providerId)?.kind === "api-compatible" ||
      !!providers.find(p => p.id === providerId)?.models.find(m => m.id === modelId)?.inputModalities.includes("image")) &&
    providerOptions.some(option => option.providerId === providerId && option.modelId === modelId);
  const pluginRoles = usePluginRoles({ providers, options: providerOptions, levels: allowedThinking });
  const customThinkingAllowed = (() => {
    const [providerId, ...modelParts] = customModelValue.split(":");
    return allowedThinking(providerId ?? "", modelParts.join(":")).includes(customThinking);
  })();
  const unavailableReason = (providerId: string, role?: import("@shared/types.js").Role) => {
    const provider = providers.find(p => p.id === providerId);
    if (provider?.kind === "antigravity-acp") return provider.connectionState !== "connected" ? acpStrings[provider.connectionState] : strings.unavailableCatalog;
    if (provider?.kind === "pi-native") return provider.connectionState !== "connected" ? nativeStrings.unavailableConnection : !roleAllowed(providerId, role) ? nativeStrings.unavailableRole : strings.unavailableCatalog;
    return strings.unavailable;
  };
  const capability = (providerId: string, modelId: string) => {
    const provider = providers.find(p => p.id === providerId);
    if (!provider || provider.kind === "api-compatible") return null;
    const modalities = provider.models.find(m => m.id === modelId)?.inputModalities;
    if (!modalities?.length) return "unknown";
    return modalities.includes("image") ? "supported" : "unsupported";
  };
  const roleCapability = (role: import("@shared/types.js").Role, model: { providerId: string; modelId: string }, short = false) => {
    const image = capability(model.providerId, model.modelId);
    if (image === null || image === "supported") return null;
    if (role === "vision" && isAcp(model.providerId)) return short ? acpStrings.noImage : acpStrings.vision;
    if (role === "vision") return image === "unknown"
      ? (short ? strings.imageUnknownShort : strings.visionUnknown)
      : (short ? strings.imageUnsupportedShort : strings.visionUnsupported);
    return null;
  };
  const optionLabel = (label: string, role: import("@shared/types.js").Role, model: { providerId: string; modelId: string }) => {
    const warning = roleCapability(role, model, true);
    return warning ? `${label} (${warning})` : label;
  };
  const modelLabel = (model: { providerId: string; modelId: string }, role?: import("@shared/types.js").Role) => {
    const provider = providers.find(p => p.id === model.providerId);
    const name = provider?.models.find(m => m.id === model.modelId)?.displayName ?? model.modelId;
    return `${providerLabel(model.providerId)} / ${name}${isAvailable(model.providerId, model.modelId, role) ? "" : ` (${(provider && provider.kind !== "api-compatible" && provider.connectionState === "connected" && provider.models.some(m => m.id === model.modelId) && role && roleCapability(role, model, true)) || unavailableReason(model.providerId, role)})`}`;
  };

  const sharedAvailable = (model: { providerId: string; modelId: string }) => {
    const provider = providers.find(p => p.id === model.providerId);
    const discovered = provider?.models.find(m => m.id === model.modelId);
    return !!discovered?.inputModalities.includes("image") &&
      ROLES.every(role => isAvailable(model.providerId, model.modelId, role)) &&
      allowedThinking(model.providerId, model.modelId).length > 0;
  };
  const sharedOptions = providerOptions.filter(sharedAvailable);
  const common = commonAssignment(roleRouting);
  const commonValue = common.kind === "common" ? `${common.model.providerId}:${common.model.modelId}` : "";
  const commonLabel = common.kind === "mixed" ? "Mixed assignments" : common.kind === "empty" ? "Choose model…"
    : modelLabel(common.model) + (sharedAvailable(common.model) ? "" : " (not eligible for shared assignment)");
  const roleLabel = (role: import("@shared/types.js").Role) => ({ vision: "Vision", grader: "Grading", formatter: "Formatting" })[role];

  const saveRouting = async (routing: import("@shared/types.js").RoleRoutingTable) => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setRoutingError("");
    try {
      const result = await window.harness["settings:updateRoleRouting"]({ routing });
      if (result.ok) onRoleRouting(result.value);
      else setRoutingError(result.error.message);
    } catch { setRoutingError("Unable to save model assignments."); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const setSharedModel = async (value: string) => {
    const model = sharedOptions.find(option => option.value === value);
    if (!model || !sharedAvailable(model)) return;
    const routing = assignModel(roleRouting, ROLES, { providerId: model.providerId, modelId: model.modelId },
      role => isAvailable(model.providerId, model.modelId, role), allowedThinking(model.providerId, model.modelId));
    if (!routing) return;
    await saveRouting(routing);
  };
  const setRoleModel = async (role: import("@shared/types.js").Role, value: string) => {
    const routing = { ...roleRouting };
    if (!value) {
      delete routing[role];
      await saveRouting(routing);
      return;
    }
    const model = providerOptions.find(option => option.value === value);
    if (!model) return;
    const custom = customOptions.find(option => `${option.providerId}:${option.modelId}` === value);
    const next = assignModel(roleRouting, [role], { providerId: model.providerId, modelId: model.modelId },
      candidate => isAvailable(model.providerId, model.modelId, candidate), allowedThinking(model.providerId, model.modelId), custom?.thinkingLevel);
    if (next) await saveRouting(next);
  };
  const setRoleThinking = async (role: import("@shared/types.js").Role, level: import("@shared/types.js").ThinkingLevel) => {
    const prev = roleRouting[role];
    if (!prev?.model || !isAvailable(prev.model.providerId, prev.model.modelId, role) || !allowedThinking(prev.model.providerId, prev.model.modelId).includes(level)) return;
    await saveRouting({ ...roleRouting, [role]: { ...prev, thinking: { kind: "preset", level } } });
  };
  const addCustom = async (subject: Subject) => {
    if (!customModelValue) return;
    const [providerId, ...modelParts] = customModelValue.split(":");
    const modelId = modelParts.join(":");
    if (!providerId || !modelId || !isAvailable(providerId, modelId) || !customThinkingAllowed) return;
    const customModel: CustomModel = { providerId, modelId, thinkingLevel: customThinking };
    const existing = subject.settings.customModels ?? [];
    const customModels = existing.some((m) => m.providerId === providerId && m.modelId === modelId)
      ? existing.map((m) => m.providerId === providerId && m.modelId === modelId ? customModel : m)
      : [...existing, customModel];
    const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { customModels } });
    if (result.ok) { await onSubjects(); setAdding(null); setCustomModelValue(""); setCustomThinking("off"); }
  };
  const removeCustom = async (subject: Subject, index: number) => {
    const customModels = (subject.settings.customModels ?? []).filter((_, i) => i !== index);
    const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { customModels } });
    if (result.ok) await onSubjects();
  };

  return <div>
    <section className="panel">
      <div className="panel-body">
        <h2>Roles</h2>
        {providerOptions.length === 0 ? <div className="model-setup-note">
          <p className="field-note">{providers.length === 0 ? "Add a provider before assigning models." : "No selectable models yet. Connect a provider, or add a supported manual model in Providers."}</p>
          {onConfigureProviders && <button type="button" className="secondary-button" onClick={onConfigureProviders}>Configure providers</button>}
        </div> : null}
        <div className="field"><SettingsHelpLabel label="Model" help="Sets Vision, Grading and Formatting." /><ModelPicker label="Shared model" value={commonValue} triggerLabel={commonLabel} disabled={saving || sharedOptions.length === 0} onChange={value => void setSharedModel(value)} options={sharedOptions.map(option => ({ key: option.value, value: option.value, label: option.label }))} /></div>
        {providerOptions.length > 0 && sharedOptions.length === 0 && <p className="panel-note">No model with verified image support is available for all three shared roles. Individual models can still be assigned below.</p>}
        {providerOptions.some(option => isAcp(option.providerId)) && <p className="field-note">{acpStrings.tuning}</p>}
        {routingError && <p className="panel-note" role="alert">{routingError}</p>}
        <details className="individual-models"><summary>Individual models</summary>
        <div className="routing-grid header"><span>Role</span><span>Model ID</span><span>Thinking</span></div>
        {ROLES.map((role) => {
          const routing = roleRouting[role];
          const selected = routing?.model;
          const current = selected ? `${selected.providerId}:${selected.modelId}` : "";
          const thinking = routing?.thinking.kind === "preset" ? routing.thinking.level : "off";
          const warning = selected ? roleCapability(role, selected) : null;
          const supportedLevels = selected ? allowedThinking(selected.providerId, selected.modelId) : THINKING_LEVELS;
          const hasRoleOptions = providerOptions.some(option => isAvailable(option.providerId, option.modelId, role));
          return <div className="routing-grid" key={role}>
            <span className="routing-role">{roleLabel(role)}</span>
            <ModelPicker label={`${role} model`} emptyTriggerLabel={hasRoleOptions ? "Choose model…" : "Unassigned"} value={current} disabled={saving} onChange={value => void setRoleModel(role, value)} options={[
              { key: "unassigned", value: "", label: "Unassigned" },
              ...(selected && !isAvailable(selected.providerId, selected.modelId, role) ? [{ key: "unavailable", value: current, label: modelLabel(selected, role), disabled: true }] : []),
              ...providerOptions.filter(option => roleAllowed(option.providerId, role) && (option.value !== current || isAvailable(option.providerId, option.modelId, role))).map(option => ({ key: `p:${option.value}`, value: option.value, label: optionLabel(option.label, role, option), disabled: !isAvailable(option.providerId, option.modelId, role) })),
              ...customOptions.filter(option => isAvailable(option.providerId, option.modelId, role)).map(option => ({ key: `c:${option.label}`, value: `${option.providerId}:${option.modelId}`, label: optionLabel(option.label, role, option), group: "Subject selections" })),
            ]} />
            <SettingsSelect aria-label={`${role} thinking level`} label={`${role} thinking level`} value={thinking} disabled={saving || !selected || !isAvailable(selected.providerId, selected.modelId, role)} onValueChange={nextValue => void setRoleThinking(role, nextValue as import("@shared/types.js").ThinkingLevel)}>{(isAcp(selected?.providerId) ? supportedLevels : THINKING_LEVELS).map((level) => <option key={level} value={level} disabled={!supportedLevels.includes(level)}>{level === "off" && isAcp(selected?.providerId) ? acpStrings.defaults : level}</option>)}</SettingsSelect>
            {providerOptions.length > 0 && !hasRoleOptions && <p className="panel-note" style={{ gridColumn: "2 / -1", margin: 0 }}>No available models for this role. {onConfigureProviders && <button type="button" className="secondary-button" onClick={onConfigureProviders}>Configure providers</button>}</p>}
            {warning && <p className="panel-note" style={{ gridColumn: "2 / -1", margin: 0 }} role="status">{warning}</p>}
            {!supportedLevels.includes(thinking) && <p className="panel-note" style={{ gridColumn: "2 / -1", margin: 0 }} role="status">{PI_CATALOG_STRINGS[currentAppLanguage()].incompatible}</p>}
          </div>;
        })}
        {pluginRoles.rows([ankiManifest, ...(agentPlugins ?? []).filter(plugin => plugin.id !== ankiManifest.id)])}
        </details>
        {pluginRoles.error && <p role="alert">{pluginRoles.error}</p>}
      </div>
    </section>

    <section className="panel">
      <div className="panel-body">
        <h2>Subject selections</h2>
        {subjects.length === 0
          ? <p className="muted">No subjects yet</p>
          : subjects.map((subject) => <div className="subject-selection" key={subject.id}>
            <div className="section-head"><h3>{subject.name}</h3><button type="button" className="secondary-button" disabled={providerOptions.length === 0} title={providerOptions.length === 0 ? "Configure a provider with models first" : "Add model selection"} aria-label={`Add model selection for ${subject.name}`} aria-expanded={adding === subject.id} onClick={() => { setAdding(adding === subject.id ? null : subject.id); setCustomModelValue(""); setCustomThinking("off"); }}>＋ Add model</button></div>
            {(subject.settings.customModels ?? []).length === 0 && adding !== subject.id && <div className="muted">{providerOptions.length === 0 ? "Configure a provider with selectable models to add a subject selection." : "No model selections added."}</div>}
            {(subject.settings.customModels ?? []).map((model, index) => <div className="line-row" key={`${model.providerId}:${model.modelId}:${index}`}><div><strong>{modelLabel(model)}</strong><small>{model.thinkingLevel === "off" && isAcp(model.providerId) ? acpStrings.defaults : model.thinkingLevel}</small></div><button type="button" className="danger-link" onClick={() => void removeCustom(subject, index)}>Remove</button></div>)}
            {adding === subject.id && <div className="custom-form">
              <div className="field"><span>Model ID</span><ModelPicker label="Model ID" value={customModelValue} onChange={value => { setCustomModelValue(value); if (isAcp(value.split(":")[0])) setCustomThinking("off"); }} options={[{ key: "empty", value: "", label: "Select model…" }, ...providerOptions.map(option => ({ key: option.value, value: option.value, label: option.label }))]} /></div>
              <div className="field custom-thinking-field"><label htmlFor="custom-thinking-level">Thinking level</label><SettingsSelect id="custom-thinking-level" label="Thinking level" value={customThinking} onValueChange={nextValue => setCustomThinking(nextValue as import("@shared/types.js").ThinkingLevel)}>{(isAcp(customModelValue.split(":")[0]) ? ["off"] as const : THINKING_LEVELS).map((level) => <option key={level} value={level} disabled={!allowedThinking(customModelValue.split(":")[0] ?? "", customModelValue.split(":").slice(1).join(":")).includes(level)}>{level === "off" && isAcp(customModelValue.split(":")[0]) ? acpStrings.defaults : level}</option>)}</SettingsSelect></div>
              {!customThinkingAllowed && <p role="status" className="panel-note">{PI_CATALOG_STRINGS[currentAppLanguage()].incompatible}</p>}
              <div className="inline-row end"><button type="button" className="secondary-button" onClick={() => setAdding(null)}>Cancel</button><button type="button" className="primary-button" disabled={!customModelValue || !customThinkingAllowed} onClick={() => void addCustom(subject)}>Add model</button></div>
            </div>}
          </div>)}
      </div>
    </section>
  </div>;
}

/* --------------------------------------------------------------------- shared */

function Empty({ icon, title, body }: { icon: string; title: string; body: string }) {
  return <div className="empty-block"><span className="empty-icon" aria-hidden="true">{icon}</span><strong>{title}</strong><span>{body}</span></div>;
}

function Toasts({ notifications, dismiss, actions, openSettings }: {
  notifications: readonly AppNotification[]; dismiss: (id: string) => void; actions: AnswerActions | null;
  openSettings: (tab: "providers" | "schemas") => void;
}) {
  const t = VOICE_STRINGS[currentAppLanguage()];
  return <div className="toasts" role="status" aria-live="polite">{notifications.map(notification => {
    const fault = notification.code && Object.hasOwn(t.faults, notification.code) ? t.faults[notification.code as VoiceCode] : null;
    const kind = notification.action?.kind;
    const allowed = currentToastAction(notification, actions);
    return <div className={`toast ${notification.severity}`} key={notification.id}>
      <span className="toast-mark" aria-hidden="true">{notification.severity === "error" ? "!" : "i"}</span>
      <div className="toast-text"><strong>{fault && notification.context ? t.toast : notification.title}
        {notification.count > 1 ? ` ×${notification.count}` : ""}</strong><p>{fault ?? notification.message}</p>
        {kind && Object.hasOwn(t.actions, kind) && <button type="button" className="link-button" disabled={!allowed} onClick={() => {
          if (!currentToastAction(notification, actions)) return;
          if (kind === "open-providers") openSettings("providers");
          else if (kind === "open-schemas") openSettings("schemas");
          else if (kind === "re-record" || kind === "retry") actions?.invoke(kind);
          dismiss(notification.id);
        }}>{t.actions[kind]}</button>}
      </div>
      <button type="button" onClick={() => dismiss(notification.id)} aria-label={t.dismiss}>×</button>
    </div>;
  })}</div>;
}


/* ------------------------------------------------------------ session screen */

/**
 * The session screen: the open paper, its analysis panel, and the question overlay.
 *
 * Assembly only. Every rule it depends on lives in a tested module:
 *
 * - **status and buttons** — `presentStatus` (contract §10.1) and the state machine's own button
 *   per state;
 * - **scope** — `SessionAnalysisPanel`, which validates nothing itself but reports main's refusal;
 * - **the overlay** — `boxesByPage` decides what may be drawn, the viewer decides where, and this
 *   component only supplies the current run's units and the session's status;
 * - **the run binding** — `useSessionAnalysis`, which drops a reply or a push from a superseded run.
 *
 * It holds no analysis state of its own, so there is exactly one place that can be wrong about
 * "which run is on screen".
 */
function SessionScreen({ fromPractice, initialUnitId, consumeInitialUnit, onOpenSubject, paperChrome, session, subject: subjectSnapshot, providers, roleRouting: roleRoutingSnapshot, leaving, onClose, onDelete, onSessionChanged, reportPdfError, onConfigureModel, paperDeparture, paperFlush, settingsOpen, mobileSidebarToggle, sessionArchiveSupported }: PaperLinks & {
  session: SessionSummary;
  subject: Subject;
  providers: readonly ProviderSummary[];
  roleRouting: RoleRoutingTable;
  leaving: boolean;
  onClose: () => void;
  onDelete: () => void;
  onSessionChanged: () => Promise<void>;
  onConfigureModel: () => void;
  paperDeparture: SchemaDeparture;
  paperFlush: PaperFlush;
  settingsOpen: boolean;
  mobileSidebarToggle?: React.ReactNode;
  sessionArchiveSupported: boolean;
  reportPdfError: (kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => void;
}) {
  const t = APP_STRINGS[currentAppLanguage()];
  const archiveT = SESSION_ARCHIVE_STRINGS[currentAppLanguage()];
  const [exportOpen, setExportOpen] = useState(false);
  const analysis = useSessionAnalysis(session.subjectId, session.id, !leaving);
  const [selection, setSelection] = useState<{ runId: string; unitId: string } | null>(null);
  const answerPanel = useRef<PanelHandle>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [removingSlot, setRemovingSlot] = useState<PdfSlot | null>(null);
  const removal = useRef(false);
  const [checkingSlot, setCheckingSlot] = useState<PdfSlot | null>(null);
  const slotVisit = useRef<object | null>(null);
  const coverInk = getCoverInkController(session);
  const coverText = COVER_PREVIEW_STRINGS[currentAppLanguage()];
  const [coverLoss, setCoverLoss] = useState<{ selectionId?: string } | null>(null);
  const pendingCoverPick = useRef<string | undefined>(undefined);
  const cancelCoverLoss = () => {
    discardPdfPick(pendingCoverPick.current);
    pendingCoverPick.current = undefined;
    setCoverLoss(null);
  };
  const preparing = useRef<AbortController | null>(null);
  const coverVersion = useSyncExternalStore(coverInk?.subscribe ?? emptyCoverSubscribe, coverInk?.getSnapshot ?? emptyCoverSnapshot, coverInk?.getSnapshot ?? emptyCoverSnapshot);

  useLayoutEffect(() => {
    slotVisit.current = leaving ? null : {};
    setCoverLoss(null);
    return () => {
      slotVisit.current = null;
      discardPdfPick(pendingCoverPick.current);
      pendingCoverPick.current = undefined;
    };
  }, [session.subjectId, session.id, session.questionPdf?.sha256, leaving]);

  const toggleDone = async () => {
    setActionError(null);
    const result = await window.harness["session:setDone"]({ subjectId: session.subjectId, sessionId: session.id, done: !session.done });
    if (!result.ok) { setActionError(result.error.message); return; }
    await onSessionChanged();
  };

  const mutateSlot = async (slot: PdfSlot, selectionId?: string, allowCoverLoss = false) => {
    const visit = slotVisit.current;
    if (removal.current || !visit) { discardPdfPick(selectionId); return; }
    removal.current = true;
    let awaitingConfirmation = false;
    setCheckingSlot(slot);
    setActionError(null);
    try {
      coverInk?.finishGesture();
      if (slot === "question" && coverInk) {
        const loaded = await coverInk.load();
        if (slotVisit.current !== visit) return;
        if (!loaded) { setActionError(coverText.checkFailed); return; }
      }
      if (coverInk) {
        const saved = await coverInk.flush();
        if (slotVisit.current !== visit) return;
        if (!saved) { setActionError(coverText.saveFailed); return; }
      }
      if (slot === "question" && coverInk?.ink?.strokes.length && !allowCoverLoss) {
        discardPdfPick(pendingCoverPick.current);
        pendingCoverPick.current = selectionId;
        awaitingConfirmation = true;
        setCoverLoss({ selectionId });
        return;
      }
      void stopSessionCapture({ subjectId: session.subjectId, sessionId: session.id });
      flushSync(() => setRemovingSlot(slot));
      const result = await pdfSlotReaders.withClosed(`${session.subjectId}/${session.id}/${slot}`, async () => {
        invalidatePdfRenderCache();
        const address = { subjectId: session.subjectId, sessionId: session.id, slot };
        const outcome = selectionId
          ? await window.harness["session:setPdf"]({ ...address, selectionId })
          : await window.harness["session:removePdf"](address);
        if (outcome.ok) {
          if (slot === "question") {
            forgetCoverInk(session.subjectId, session.id);
            forgetCoverThumb(session.subjectId, session.id);
          }
          await analysis.refresh();
          await onSessionChanged();
        }
        return outcome;
      });
      if (!result.ok) setActionError(result.error.message);
    } catch {
      const message = t["session.slot.teardownError"];
      setActionError(message);
      reportPdfError("worker_failure", message);
    } finally {
      // The slot UI picks a new file for another attempt. Only the cover
      // confirmation still owns this token; the pair dialog has its own retry.
      if (!awaitingConfirmation) discardPdfPick(selectionId);
      removal.current = false;
      setCheckingSlot(null);
      setRemovingSlot(null);
    }
  };

  /**
   * The subject's CURRENT settings, re-read when the screen opens.
   *
   * The shell's subject list is a snapshot taken at start-up. Settings → Models can change a role,
   * and Settings is reachable from this same window, so a session screen that trusted the snapshot
   * would show the pre-edit model — and, worse, would DISABLE Analyze for a model that had just been
   * assigned (measured: the button stayed disabled with "Assign a vision model" after the role was
   * set). Main is the authority for routing, so the screen asks main.
   */
  const [subject, setSubject] = useState(subjectSnapshot);
  const [roleRouting, setRoleRouting] = useState(roleRoutingSnapshot);
  const [schemaRefs, setSchemaRefs] = useState<readonly SchemaRef[]>([]);
  const answerSchemaId = analysis.state?.runId ? subject.settings.schemaId : null;
  useEffect(() => {
    // Only an answer composer needs schema language and digest. Avoid reading
    // every schema while a fresh paper opens or when none is assigned.
    if (!answerSchemaId) { setSchemaRefs([]); return; }
    let alive = true;
    const reload = () => { void window.harness["schema:list"](undefined).then(result => {
      if (alive) setSchemaRefs(result.ok ? result.value : []);
    }); };
    reload();
    window.addEventListener("focus", reload);
    window.addEventListener("yapexam:schema-change", reload);
    return () => { alive = false; window.removeEventListener("focus", reload); window.removeEventListener("yapexam:schema-change", reload); };
  }, [answerSchemaId]);
  const activeSchema = schemaRefs.find(schema => schema.id === answerSchemaId);
  useEffect(() => {
    let alive = true;
    void window.harness["subject:list"](undefined).then((result) => {
      if (!alive || !result.ok) return;
      const current = result.value.find((value) => value.id === session.subjectId);
      if (current) setSubject(current);
    });
    return () => { alive = false; };
  }, [session.subjectId]);

  const status = analysis.state?.stale ? "stale" : analysis.state?.status ?? null;
  const runId = analysis.state?.runId ?? null;
  const structure = analysis.state?.structure;
  const structureBlocked = !!analysis.structureAction || !structureAllowsUnits(analysis.state, analysis.progress);
  const pushedStage = analysis.progress?.structureState;
  const pendingStage = pushedStage === "structuring" || pushedStage === "extracting" ? pushedStage : analysis.structureAction;
  const handwriting = useHandwriting(JSON.stringify([session.subjectId, session.id, session.questionPdf?.sha256, runId]));
  const drafts = useMemo(() => new AnswerDrafts(window.harness), [session.subjectId, session.id, session.questionPdf?.sha256, runId]);
  useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot);
  useLayoutEffect(() => handwriting.subscribeDraft(unitId => {
    if (runId) drafts.setInk({ subjectId: session.subjectId, sessionId: session.id, runId, unitId }, handwriting.draftStrokes(unitId));
  }), [drafts, handwriting, session.subjectId, session.id, runId]);
  useLayoutEffect(() => drafts.subscribeSync((unitId, value, kind) => {
    if (kind === "hydrated") {
      handwriting.syncDraft(unitId, value.ink.filter(s => s.fragment.pageNumber === 0));
    } else if (kind === "structure_changed") {
      handwriting.restoreDraft(unitId, value.ink.filter(s => s.fragment.pageNumber === 0), handwriting.revision(unitId));
    }
  }), [drafts, handwriting]);
  useEffect(() => {
    if (!runId || !session.questionPdf || structureBlocked) return;
    let active = true;
    void drafts.preload({ subjectId: session.subjectId, sessionId: session.id, runId }, () => active);
    return () => { active = false; };
  }, [drafts, session.subjectId, session.id, session.questionPdf?.sha256, runId, structureBlocked, analysis.units, structure]);
  const [draftDeparture, setDraftDeparture] = useState<{ after: () => void; retry?: () => void; onCancel?: () => void } | null>(null);
  const [draftInvalidate, setDraftInvalidate] = useState<{ after: () => void; onCancel?: () => void } | null>(null);
  const abandonedGuard = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => { abandonedGuard.current?.(); abandonedGuard.current = undefined; }, []);
  const flushingDeparture = useRef(false);
  const flushDrafts = async () => {
    handwriting.finishGesture();
    coverInk?.finishGesture();
    const [answersSaved, coverSaved] = await Promise.all([drafts.flushAll(), coverInk?.flush() ?? true, coverInk?.flushPreview?.()]);
    return answersSaved && coverSaved;
  };
  const guardInk = (after: () => void, retry = false, onCancel?: () => void) => {
    if (answerPanel.current?.savingInk() || flushingDeparture.current || (!retry && draftDeparture) || draftInvalidate) {
      if (abandonedGuard.current === onCancel) abandonedGuard.current = undefined;
      onCancel?.();
      return;
    }
    preparing.current?.abort();
    abandonedGuard.current = onCancel;
    answerPanel.current?.cancelReading();
    flushingDeparture.current = true;
    void flushDrafts().then(ok => {
      if (onCancel && abandonedGuard.current !== onCancel) return;
      if (ok) { abandonedGuard.current = undefined; after(); }
      else setDraftDeparture({ after, onCancel });
    }).catch(() => {
      if (!onCancel || abandonedGuard.current === onCancel) setDraftDeparture({ after, onCancel });
    }).finally(() => { flushingDeparture.current = false; });
  };
  const guardInvalidate = (after: () => void, onCancel?: () => void) => {
    if (answerPanel.current?.savingInk() || flushingDeparture.current || draftDeparture || draftInvalidate) { onCancel?.(); return; }
    answerPanel.current?.cancelReading();
    handwriting.finishGesture();
    if (handwriting.hasAnyInk() || drafts.hasAnyDraft || answerPanel.current?.hasDraftText()) {
      preparing.current?.abort();
      abandonedGuard.current = onCancel;
      setDraftInvalidate({ after, onCancel });
    } else {
      guardInk(after, false, onCancel);
    }
  };
  const draftT = DRAFT_STRINGS[currentAppLanguage()];
  useLayoutEffect(() => {
    paperDeparture.current = guardInk;
    paperFlush.current = async () => {
      preparing.current?.abort();
      // Stop the microphone immediately, then allow an admitted finalization to checkpoint.
      heldVoice.current = null;
      await sessionVoice?.close("leave");
      if (!await flushDrafts()) return "failed";
      return answerPanel.current?.draftWorkPending() || draftInvalidate || draftDeparture || flushingDeparture.current ? "busy" : "saved";
    };
    return () => { paperDeparture.current = null; paperFlush.current = null; };
  });
  // The overlay is hidden for a stale analysis (contract §10.2) and for a session with no run yet.
  // The reason is stated rather than left to the user to infer from a blank page.
  const hidden = overlayHiddenReason({
    slot: "question",
    status,
    hasRun: runId !== null,
  });
  const selected = !structureBlocked && hidden === null && selection?.runId === runId
    ? analysis.units.find(unit => unit.runId === runId && unit.unitId === selection.unitId) : undefined;
  const selectedUnit = selected?.unitId ?? null;
  const formatterModel = subject.settings.roleOverrides?.formatter?.model ?? roleRouting.formatter?.model;
  const hasFormatter = !!formatterModel;
  const formatterProvider = providers.find(provider => provider.id === formatterModel?.providerId);
  const formatterBlockReason = !formatterModel ? t["analysis.disabled.noFormatterModel"] :
    !formatterProvider || (formatterProvider.kind === "api-compatible" ? !formatterProvider.hasKey :
      formatterProvider.connectionState !== "connected" || !formatterProvider.models.some(model => model.id === formatterModel.modelId))
      ? t["analysis.disabled.formatterUnavailable"] : null;
  const visionBlocksNormalize = structureBlocked || [status, analysis.progress?.status].some(value =>
    value === "running" || value === "stopping" || value === "stopped");
  const hasQuestion = !!session.questionPdf;
  const answerAddress = useMemo(() => hasQuestion && !leaving && !removingSlot && runId && selectedUnit ?
    { subjectId: session.subjectId, sessionId: session.id, runId, unitId: selectedUnit } : null,
    [session.subjectId, session.id, hasQuestion, leaving, removingSlot, runId, selectedUnit]);
  // The composer publishes only its committed answer. Scope that snapshot to the exact
  // memoized address/visit; a late callback from an old composer cannot replace it.
  const currentAnswerAddress = useRef(answerAddress);
  useLayoutEffect(() => { currentAnswerAddress.current = answerAddress; }, [answerAddress]);
  const [savedAnswer, setSavedAnswer] = useState<(SavedAnswerView & { address: AnswerAddress }) | null>(null);
  const onSavedChange = useCallback((address: AnswerAddress, saved: SavedAnswerView | null) => {
    if (address !== currentAnswerAddress.current) return;
    setSavedAnswer(previous => saved
      ? previous?.address === address && previous.revision > saved.revision ? previous : { address, ...saved }
      : previous?.address === address ? previous : null);
  }, []);
  const selectedSavedAnswer = savedAnswer?.address === answerAddress ? savedAnswer : null;
  const pendingChoice = answerAddress && drafts.pendingChoice(answerAddress);
  const visionActive = !!analysis.structureAction || [status, analysis.progress?.status].some(value => value === "running" || value === "stopping");
  const practiceT = PRACTICE_STRINGS[currentAppLanguage()];
  const [practiceLookup, setPracticeLookup] = useState<{address: AnswerAddress; card: PracticeCard | null} | null>(null);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const practiceLock = useRef(false);
  const [practicePreview, setPracticePreview] = useState<{ card: PracticeCard; candidates: PracticeCard[]; preview: PracticePreview; address: AnswerAddress; regions?: PracticeRegion[]; conflict: boolean } | null>(null);
  const [practiceRemove, setPracticeRemove] = useState<PracticeCard | null>(null);
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const [contextReview, setContextReview] = useState<{ address: AnswerAddress; regions: PracticeRegion[] } | null>(null);
  const [contextPreview, setContextPreview] = useState(false);
  const [practiceMenu, setPracticeMenu] = useState<{ card: PracticeCard; address: AnswerAddress } | null>(null);
  const [practiceLookupVersion, setPracticeLookupVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!answerAddress || visionActive || selected?.structureReview) return;
    void window.harness["practice:lookup"](answerAddress).then(result => {
      if (!alive) return;
      if (result.ok) setPracticeLookup({ address: answerAddress, card: result.value });
      else setPracticeError(result.error.message);
    }).catch(() => { if (alive) setPracticeError(practiceT.failed); });
    return () => { alive = false; };
  }, [answerAddress, visionActive, selected, practiceT, practiceLookupVersion]);
  const practiceLoaded = !!answerAddress && practiceLookup?.address === answerAddress;
  const existingPractice = practiceLoaded ? practiceLookup.card : null;
  const captureReady = !!answerAddress && !!selected?.questionText.trim() && !selected.structureReview && !!selected.fragments.length && !selected.driftFlags.includes("family_uncertain") && !selected.childCollisions?.length && !visionActive &&
    (status === "complete" || status === "complete_with_failures") && !leaving;
  const practiceReady = captureReady && practiceLoaded;
  const savePractice = async (address: AnswerAddress, options: { expected?: {id:string;revision:number}; regions?: PracticeRegion[]; distinct?: boolean } = {}) => {
    if (practiceLock.current || currentAnswerAddress.current !== address || !practiceReady || structureBlocked || selected?.structureReview) return;
    practiceLock.current = true; setPracticeBusy(true); setPracticeError(null); setPracticeMenu(null);
    try {
      const result = await window.harness["practice:save"]({ ...address, ...options });
      if (!result.ok) { setPracticeError(result.error.message); return; }
      const value = result.value;
      if (value.kind === "update" || value.kind === "conflict") {
        if (currentAnswerAddress.current === address) {
          setContextPreview(false);
          setPracticePreview({ card: value.card, candidates: value.kind === "conflict" ? value.candidates : [value.card], preview: value.preview, address, regions: options.regions, conflict: value.kind === "conflict" });
        }
      } else {
        if (currentAnswerAddress.current === address) setPracticeLookup({ address, card: value.card });
        setPracticePreview(null); setContextReview(null); setContextPreview(false);
      }
    } catch { setPracticeError(practiceT.failed); }
    finally { practiceLock.current = false; setPracticeBusy(false); }
  };
  const togglePractice = () => {
    if (!practiceReady || practiceBusy || !answerAddress) return;
    if (existingPractice) setPracticeMenu({ card: existingPractice, address: answerAddress });
    else void savePractice(answerAddress);
  };
  useEffect(() => {
    setPracticeMenu(null); setPracticePreview(null); setPracticeRemove(null); setContextReview(null); setContextPreview(false); setPracticeError(null);
  }, [answerAddress, selected?.structureReview]);
  const gradingAddress = useMemo(() => hasQuestion && !leaving && !removingSlot && runId && !visionActive && !structureBlocked &&
    (status === "complete" || status === "complete_with_failures" || status === "stopped") ?
    { subjectId: session.subjectId, sessionId: session.id, runId } : null,
    [session.subjectId, session.id, hasQuestion, leaving, removingSlot, runId, visionActive, status, structureBlocked]);
  const grading = useGrading(gradingAddress);
  const [preparingInk, setPreparingInk] = useState<{ current: number; total: number } | null>(null);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const paperBoxes = useMemo(() => boxesByPage(analysis.units, { runId, structure, hidden }), [analysis.units, runId, structure, hidden]);
  const detect = useCallback((): ReturnType<typeof detectPaperInkUnits> => {
    if (!gradingAddress || !grading.state || !coverInk?.ready) return new Map();
    return detectPaperInkUnits({ units: analysis.units, boxesByPage: paperBoxes, paperStrokes: coverInk.paperStrokes,
      answeredUnitIds: new Set(grading.state.rows.map(row => row.unitId)) });
  }, [gradingAddress, grading.state, coverInk, analysis.units, paperBoxes]);
  const detectedInkUnitIds = useMemo(() => new Set<string>(detect().keys()), [detect, coverVersion]);
  const currentSelection = useRef(selectedUnit);
  useLayoutEffect(() => { currentSelection.current = selectedUnit; }, [selectedUnit]);
  useLayoutEffect(() => {
    setPrepareError(null);
    return () => { preparing.current?.abort(); };
  }, [gradingAddress, handwriting, checkingSlot]);
  const gradingView = preparingInk ? { ...grading, running: true } : grading;
  const { shortcut: voiceShortcut } = useContext(AnswerPreferencesContext);
  const freshUnits = useRef(new Set<string>());
  const [, setFreshVersion] = useState(0);
  const onVoiceFreshChange = useCallback((unitId: string, fresh: boolean) => {
    const changed = fresh ? !freshUnits.current.has(unitId) : freshUnits.current.has(unitId);
    if (!changed) return;
    if (fresh) freshUnits.current.add(unitId); else freshUnits.current.delete(unitId);
    setFreshVersion(version => version + 1);
  }, []);
  const sessionVoice = useMemo(() => runId ? new SessionVoiceController(
    { subjectId: session.subjectId, sessionId: session.id, runId }, window.harness, {
      onUnitSaved: (unitId, revision, finalText) => {
        const current = currentAnswerAddress.current;
        if (current?.runId === runId && current.unitId === unitId) {
          setSavedAnswer(previous => previous?.address === current && previous.revision > revision
            ? previous : { address: current, revision, text: finalText });
        }
        onVoiceFreshChange(unitId, false);
        grading.refresh();
      },
      onPipeline: event => {
        if (event.state === "queued" || event.state === "failed" || event.state === "handwriting_conflict" || event.state === "saved") {
          void drafts.reload({ subjectId: event.subjectId, sessionId: event.sessionId, runId: event.runId, unitId: event.unitId });
          if (event.state === "queued" || event.state === "handwriting_conflict") onVoiceFreshChange(event.unitId, false);
        }
      },
    }) : undefined, [runId, session.subjectId, session.id, drafts, grading.refresh, onVoiceFreshChange]);
  useEffect(() => {
    freshUnits.current.clear();
    return sessionVoice?.attach();
  }, [sessionVoice]);
  // Observe one session across both mic controls and question changes.
  useEffect(() => {
    if (!sessionVoice) return;
    const recording = () => {
      const snapshot = sessionVoice.getSnapshot();
      return !!snapshot.active && snapshot.sessionState === "streaming";
    };
    let streaming = recording();
    return sessionVoice.subscribe(() => {
      const next = recording();
      if (streaming !== next) playSound(next ? "voiceStart" : "voiceStop");
      streaming = next;
    });
  }, [sessionVoice]);
  const heldVoice = useRef<HeldKey | null>(null);
  const consumedVoiceKeys = useRef(new Set<string>());
  const gradedText = selected && savedTextGrade(grading.state?.rows, selected, selectedSavedAnswer);
  const voiceReadOnly = !!selected?.structureReview || !!selected?.choice || !!gradedText;
  const voiceContext = useRef({ address: answerAddress, readOnly: voiceReadOnly, leaving, handwriting });
  useLayoutEffect(() => {
    voiceContext.current = { address: answerAddress, readOnly: voiceReadOnly, leaving, handwriting };
  }, [answerAddress, voiceReadOnly, leaving, handwriting]);
  useEffect(() => {
    if (!selected?.choice || !sessionVoice) return;
    void sessionVoice.finishForChoice().catch(() => {});
  }, [!!selected?.choice, sessionVoice]);
  const [deepgramConfigured, setDeepgramConfigured] = useState(false);
  useEffect(() => {
    // The orb cannot mount without a run. A status check includes an
    // Android Keystore probe on the same native queue as PDF reads.
    if (!isMobile() || settingsOpen || !sessionVoice) return;
    let current = true;
    void window.harness["deepgram:status"](undefined).then(result => {
      if (current) setDeepgramConfigured(result.ok && result.value.configured);
    }).catch(() => {});
    return () => { current = false; };
  }, [settingsOpen, sessionVoice]);
  const startOrb = async (admit: () => boolean, mode: "hold" | "toggle"): Promise<boolean> => {
    const current = () => {
      const context = voiceContext.current;
      const composer = document.querySelector(".pdf-composer-island");
      return isMobileAppActive() && !context.readOnly && !context.leaving && !heldVoice.current && !sessionVoice?.isStreaming &&
        !document.hidden && !document.querySelector('[aria-modal="true"], dialog[open], .answer-discard') &&
        composer && !composer.hasAttribute("hidden") && !composer.closest("[inert]") && answerPanel.current?.canStartOrb()
        ? context.address : null;
    };
    const address = current();
    if (!sessionVoice || !address || !await drafts.load(address) || !await drafts.flush(address) ||
        current() !== address || !admit()) return false;
    void sessionVoice.startStreaming(address, mode, freshUnits.current.has(address.unitId));
    return sessionVoice.isStreaming;
  };
  useEffect(() => {
    if (!sessionVoice) return;
    const release = (cancel: boolean) => {
      heldVoice.current = null;
      void sessionVoice.stopStreaming(cancel ? "cancel" : "commit", "release");
    };
    const voiceBlocked = () => {
      const composer = document.querySelector(".pdf-composer-island");
      return !!document.querySelector('[aria-modal="true"], dialog[open], .answer-discard') ||
        !composer || composer.hasAttribute("hidden") || !!composer.closest("[inert]");
    };
    const keyup = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      const consumed = consumeHoldKeyUp(event, consumedVoiceKeys.current);
      if (heldVoice.current && releasesHold(event, heldVoice.current)) {
        if (!consumed) { event.preventDefault(); event.stopImmediatePropagation(); }
        release(false);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      // A consumed physical press stays consumed even if focus or the selected unit changes.
      if (event.repeat && wasHoldKeyConsumed(event, consumedVoiceKeys.current)) {
        consumeHoldKeyDown(event, consumedVoiceKeys.current);
        return;
      }
      if (!event.repeat) forgetConsumedHoldKey(event, consumedVoiceKeys.current);
      if (event.defaultPrevented || voiceBlocked()) return;
      if (event.key === "Escape" && (heldVoice.current || sessionVoice.isStreaming)) {
        event.preventDefault(); event.stopImmediatePropagation(); release(true); return;
      }
      const context = voiceContext.current;
      if (!context.address || context.readOnly || context.leaving) return;
      // Paper dictation owns the shortcut on all focused paper controls, including overlay boxes.
      if (!matchesHoldShortcut(event, voiceShortcut)) return;
      if (context.handwriting.enabled && event.key === "Control" && voiceShortcut.key === "Control") return;
      consumeHoldKeyDown(event, consumedVoiceKeys.current);
      if (event.repeat || heldVoice.current || sessionVoice.isStreaming || !answerPanel.current?.canStartOrb() || answerPanel.current.draftWorkPending()) return;
      const held = { code: event.code, shortcut: voiceShortcut };
      heldVoice.current = held;
      const current = () => {
        const context = voiceContext.current;
        return heldVoice.current === held && !context.readOnly && !context.leaving && !voiceBlocked() &&
          answerPanel.current?.canStartOrb() && !answerPanel.current.draftWorkPending() ? context.address : null;
      };
      void prepareHeldUnit(current, async address => {
        const ready = drafts.peek(address) && !drafts.hasPendingFor(address) ||
          !!await drafts.load(address) && await drafts.flush(address);
        // Ordinary navigation may be flushing this same outgoing draft. Let
        // it commit its latest target before prepareHeldUnit rechecks selection.
        const navigation = answerPanel.current?.whenNavigationSettled();
        if (!ready || (navigation && !await navigation)) return false;
        // A hold that began on a ready unit can follow a completed navigation.
        // Wait for the new panel's saved answer before checking its grade lock.
        if (voiceContext.current.address !== address) await answerPanel.current?.whenAnswerLoaded();
        return true;
      }, address => {
        void sessionVoice.startStreaming(address, "hold", freshUnits.current.has(address.unitId));
      }).catch(() => { if (heldVoice.current === held) heldVoice.current = null; });
    };
    const abandon = () => {
      // Browser and native mobile pause handlers own the final commit.
      if (isWeb() || isMobile()) return;
      consumedVoiceKeys.current.clear(); heldVoice.current = null; void sessionVoice.close("leave");
    };
    const hide = () => { if (document.hidden) abandon(); };
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", abandon);
    window.addEventListener("pagehide", abandon);
    document.addEventListener("visibilitychange", hide);
    return () => {
      heldVoice.current = null;
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", abandon);
      window.removeEventListener("pagehide", abandon);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [sessionVoice, voiceShortcut, drafts]);
  useEffect(() => {
    if (leaving || removingSlot || structureBlocked) {
      heldVoice.current = null;
      void sessionVoice?.close("leave");
    }
  }, [leaving, removingSlot, structureBlocked, sessionVoice]);

  const [answerBusy, setAnswerBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ runId: string; unitId: string } | null>(null);
  const [removingQuestion, setRemovingQuestion] = useState(false);
  const questionRemoval = useRef(false);
  const gradeBusy = !!answerAddress && answerBusy || practiceBusy || removingQuestion || !!checkingSlot;
  const gradeWithDetectedInk = async () => {
    if (!gradingAddress || !grading.state || gradeBusy || grading.running || preparing.current || flushingDeparture.current) return;
    const controller = new AbortController();
    preparing.current = controller;
    setPrepareError(null);
    const finish = () => {
      if (preparing.current === controller) {
        preparing.current = null;
        setPreparingInk(null);
      }
    };
    try {
      coverInk?.finishGesture();
      handwriting.finishGesture();
      const detected = detect();
      const entries = questionTargets(paperBoxes).flatMap(({ unitId }) => {
        const strokes = detected.get(unitId);
        return strokes ? [{ unitId, strokes }] : [];
      });
      if (!entries.length) { finish(); await grading.run(); return; }
      setPreparingInk({ current: 0, total: entries.length });
      if (coverInk && !await coverInk.flush()) throw new Error("Paper ink save failed");
      controller.signal.throwIfAborted();
      await gradePaperInk(entries, gradingAddress, handwriting, drafts, controller.signal, id => {
        if (currentSelection.current === id) answerPanel.current?.reloadSaved();
        setPreparingInk(progress => progress && { ...progress, current: progress.current + 1 });
      }, async () => {
        finish();
        grading.refresh();
        await grading.run();
      });
    } catch {
      if (!controller.signal.aborted) setPrepareError(GRADING_STRINGS[currentAppLanguage()].prepareInkFailed);
    } finally {
      if (preparing.current === controller) grading.refresh();
      finish();
    }
  };
  const removalAllowed = !!gradingAddress && !gradingView.running && !removingQuestion;
  const canRemoveQuestion = removalAllowed && !answerBusy;
  // Confirming the composer's unsent-draft dialog runs before its busy state
  // clears. Recheck run/activity, but let that explicit discard proceed.
  const removalContext = useRef({ removalAllowed, runId, units: analysis.units });
  useLayoutEffect(() => {
    removalContext.current = { removalAllowed, runId, units: analysis.units };
    return () => { removalContext.current.removalAllowed = false; };
  }, [removalAllowed, runId, analysis.units]);
  const removeQuestion = async (target: { runId: string; unitId: string }) => {
    const current = removalContext.current;
    if (questionRemoval.current || removal.current || !current.removalAllowed || current.runId !== target.runId ||
        !current.units.some(unit => unit.runId === target.runId && unit.unitId === target.unitId)) return;
    questionRemoval.current = true;
    setRemovingQuestion(true);
    setActionError(null);
    try {
      const result = await window.harness["analysis:removeUnit"]({ subjectId: session.subjectId, sessionId: session.id, ...target });
      if (!result.ok) { setActionError(result.error.message); return; }
      drafts.forget({ subjectId: session.subjectId, sessionId: session.id, ...target });
      handwriting.restoreDraft(target.unitId, [], handwriting.revision(target.unitId));
      setSelection(previous => previous?.runId === target.runId && previous.unitId === target.unitId ? null : previous);
      grading.refresh();
      await analysis.refreshUnits();
      await analysis.refresh();
      await onSessionChanged();
    } catch {
      setActionError(currentAppLanguage() === "ms" ? "Soalan tidak dapat dibuang." : "Could not remove the question.");
    } finally {
      questionRemoval.current = false;
      setRemovingQuestion(false);
    }
  };
  const narrowMobile = useSyncExternalStore(subscribeMobileLayout, isMobileDrawer, () => false);
  const { host: plugins, paperTabs, sidebarViews } = usePlugins();
  const anki = sidebarViews.find(item => item.ctx.manifest.id === ankiManifest.id)?.ctx;
  const [pages, setPages] = useState({ question: 1, scheme: 1 });
  const [paperPanel, setPaperPanel] = useState<"controls" | "scheme" | "sheet" | null>("controls");
  const wasAnalyzing = useRef(visionActive);
  useLayoutEffect(() => {
    if (isMobile() && wasAnalyzing.current && !visionActive && (status === "complete" || status === "complete_with_failures")) {
      const navigating = narrowMobile && document.querySelector(".app-frame:not(.rail-collapsed), .app-frame[data-drawer-motion]");
      if (!navigating) setPaperPanel(panel => panel === null ? "controls" : panel);
    }
    wasAnalyzing.current = visionActive;
  }, [visionActive, status, narrowMobile]);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const [sessionMenuPos, setSessionMenuPos] = useState<{ top: number; right: number } | null>(null);
  const sessionMenu = useRef<HTMLDivElement>(null);
  const sessionMenuPopup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sessionMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!sessionMenu.current?.contains(target) && !sessionMenuPopup.current?.contains(target)) setSessionMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setSessionMenuOpen(false); sessionMenu.current?.querySelector("button")?.focus(); } };
    const reposition = () => setSessionMenuOpen(false);
    const toolbar = paperChrome ? sessionMenu.current?.closest(".pdf-toolbar") : null;
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    if (paperChrome) {
      window.addEventListener("resize", reposition);
      toolbar?.addEventListener("scroll", reposition);
    }
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      if (paperChrome) {
        window.removeEventListener("resize", reposition);
        toolbar?.removeEventListener("scroll", reposition);
      }
    };
  }, [sessionMenuOpen, paperChrome]);
  useEffect(() => { if (paperChrome) setSessionMenuOpen(false); }, [paperPanel, paperChrome]);
  const schemeAvailable = !!session.schemePdf && removingSlot !== "scheme";
  const schemeOpen = paperPanel === "scheme" && removingSlot !== "scheme";
  const sidePanelHidden = paperPanel !== "controls" && !schemeOpen;
  useLayoutEffect(() => registerMobilePaper({
    closeFloatingTool: plugins.closeMobileTool,
    closePanel: () => {
      if (document.querySelector(".app-shell[inert]")) return false;
      if (!window.dispatchEvent(new Event("yapexam:choice-back", { cancelable: true }))) return true;
      if (sessionMenuOpen) {
        flushSync(() => setSessionMenuOpen(false));
        return true;
      }
      const narrowPanel = paperPanel === "sheet"
        ? window.matchMedia("(max-width: 767px)").matches
        : isMobileDrawer() && (paperPanel === "controls" || schemeOpen);
      if (!narrowPanel) return false;
      flushSync(() => setPaperPanel(null));
      return true;
    },
    pause: async () => {
      heldVoice.current = null;
      consumedVoiceKeys.current.clear();
      // Browser tabs must also close the warm session after the queued commit.
      const release = isWeb() ? sessionVoice?.finishForChoice() : sessionVoice?.stopStreaming("commit", "release");
      await Promise.all([flushDrafts(), release]);
    },
  }));
  const [viewerCounts, setViewerCounts] = useState<Partial<Record<PdfSlot, { hash: string; count: number }>>>({});
  const [pageNavigation, setPageNavigation] = useState<{ slot: PdfSlot; page: number; revision: number } | null>(null);
  const pageCounts: Partial<Record<PdfSlot, number>> = {};
  for (const slot of ["question", "scheme"] as const) {
    const pdf = slot === "question" ? session.questionPdf : session.schemePdf;
    const count = viewerCounts[slot];
    if (pdf && count?.hash === pdf.sha256) pageCounts[slot] = count.count;
  }
  const recordPageCount = (slot: PdfSlot, count: number) => {
    const pdf = slot === "question" ? session.questionPdf : session.schemePdf;
    if (pdf) setViewerCounts(previous => ({ ...previous, [slot]: { hash: pdf.sha256, count } }));
  };
  const navigatePage = (slot: PdfSlot, page: number) => {
    setPaperPanel(slot === "scheme" && schemeAvailable ? "scheme" : narrowMobile ? null : "controls");
    setPageNavigation(previous => ({ slot, page, revision: (previous?.revision ?? 0) + 1 }));
  };
  const [sideChoice, setSideChoice] = useState<{ key: string; tab: SideTab } | null>(null);
  const sideKey = JSON.stringify([session.id, runId, grading.enabled]);
  const fallback = grading.enabled ? "grading" : "analysis";
  const requested = sideChoice?.key === sideKey ? sideChoice.tab : fallback;
  const pluginTab = paperTabs.find(item => "plugin:" + item.key === requested);
  const sideTab = requested.startsWith("plugin:") && !pluginTab ? fallback : requested;
  const selectSideTab = (tab: SideTab) => setSideChoice({ key: sideKey, tab });
  const tabs: (SideTab | "scheme")[] = ["analysis", "grading"];
  if (schemeAvailable || schemeOpen) tabs.push("scheme");
  for (const item of paperTabs) tabs.push(`plugin:${item.key}`);
  // SessionScreen is keyed by session. Keep the tab selected after its reader is released.
  const [schemeSelected, setSchemeSelected] = useState(false);
  useLayoutEffect(() => {
    if (!schemeAvailable || paperPanel === "controls") setSchemeSelected(false);
    else if (schemeOpen) setSchemeSelected(true);
  }, [paperPanel, schemeAvailable, schemeOpen]);
  const selectedTab = schemeOpen || (paperPanel === null && schemeAvailable && schemeSelected)
    ? "scheme" : sideTab;
  const chooseTab = (tab: typeof tabs[number]) => {
    if (tab !== "scheme") selectSideTab(tab);
    setPaperPanel(tab === "scheme" ? "scheme" : "controls");
  };
  useLayoutEffect(() => {
    if (requested !== sideTab) setSideChoice(null);
    if (narrowMobile && paperPanel) plugins.closeMobileTool();
  }, [sideTab, requested, narrowMobile, paperPanel, plugins]);
  useLayoutEffect(() => {
    if (sidePanelHidden) return;
    // scrollIntoView can also scroll the paper host while the panel slides in.
    const tab = document.getElementById("session-tab-" + selectedTab);
    const strip = tab?.closest<HTMLElement>(".paper-side-navigation");
    if (!tab || !strip || strip.scrollWidth <= strip.clientWidth) return;
    const { left, right } = tab.getBoundingClientRect();
    const start = strip.getBoundingClientRect().left + strip.clientLeft;
    if (left < start) strip.scrollLeft += left - start;
    else if (right > start + strip.clientWidth) strip.scrollLeft += right - start - strip.clientWidth;
  }, [selectedTab, sidePanelHidden, narrowMobile, paperTabs]);
  useLayoutEffect(() => {
    const grade = selected && selectedSavedAnswer && !pendingChoice && grading.state?.rows.find(row =>
      row.unitId === selected.unitId && row.state === "committed" && row.revision === selectedSavedAnswer.revision)?.grade;
    plugins.setPaper({
      subjectId: session.subjectId, sessionId: session.id, page: pages.question, schemePage: schemeAvailable ? pages.scheme : null,
      selectedUnit: selected ? { id: selected.unitId, label: selected.printedUnitId ?? selected.unitId, choice: !!selected.choice } : null,
    }, {
      insertDraftText(text, mode) {
        if (leaving || !answerAddress || !selected) return { ok: false, reason: "no-selection" };
        if (selected.structureReview) return { ok: false, reason: "structure-review" };
        if (selected.choice) return { ok: false, reason: "mcq-unit" };
        return answerPanel.current?.insertDraftText(text, mode) ?? { ok: false, reason: "read-error" };
      },
      navigatePage(slot, page) {
        if (leaving || (slot !== "question" && slot !== "scheme") || (slot === "scheme" && !schemeAvailable) ||
            !Number.isSafeInteger(page) || page < 1 || page > (pageCounts[slot] ?? 0)) return false;
        navigatePage(slot, page);
        return true;
      },
      toggleTab(key) {
        if (paperPanel === "controls" && sideTab === "plugin:" + key) setPaperPanel(null);
        else chooseTab(`plugin:${key}`);
      },
    }, selected && answerAddress && !leaving ? Object.freeze({
      subjectId: session.subjectId, sessionId: session.id, unitId: selected.unitId,
      label: selected.printedUnitId ?? selected.unitId, choice: !!selected.choice,
      questionText: selected.questionText || null, schemeText: selected.rubric?.schemeText || selected.choice?.key?.id || null,
      answerText: selectedSavedAnswer?.text || null,
      draftText: pendingChoice?.latest ?? (drafts.peek(answerAddress)?.text || null),
      grade: grade ? Object.freeze({
        awarded: grade.finalMarks, maximum: savedMaximum(grade),
        feedback: grade.items.map(item => item.reason).filter(Boolean).join("\n") || null,
        verdict: grade.choiceResult ? choiceVerdict(grade.choiceResult, currentAppLanguage()) : null,
      }) : null,
    }) : null);
  });
  useLayoutEffect(() => () => { plugins.setPaper(null); plugins.closeMobileTool(); }, [plugins]);
  const closeAnswer = () => {
    heldVoice.current = null;
    if (sessionVoice?.isStreaming) void sessionVoice.stopStreaming("commit", "release");
    const close = () => setSelection(null);
    if (answerPanel.current) answerPanel.current.requestNavigate(close);
    else close();
  };

  // The effective vision model, resolved the same way main resolves it (contract §14): the subject
  // override's model, else the global routing's, else nothing. **Never a default** (spec §22 rule 12).
  //
  // Kept as a display projection only: main still resolves the real target at call time, so a wrong
  // label here cannot change which model runs — it can only be wrong on screen, which is why the
  // rule is written once and tested rather than guessed from one of the two sources.
  const modelLabel = useMemo(() => {
    const override = subject.settings.roleOverrides?.vision;
    const global = roleRouting.vision;
    return override?.model?.modelId ?? global?.model?.modelId ?? null;
  }, [subject.settings.roleOverrides, roleRouting]);

  const blockReason = useMemo(() => {
    if (!session.questionPdf || !session.schemePdf) {
      return t["analysis.disabled.missingPdf"](!session.questionPdf ? t["session.slot.question"] : t["session.slot.scheme"]);
    }
    if (!modelLabel) return t["analysis.disabled.noVisionModel"];
    return null;
  }, [session.questionPdf, session.schemePdf, modelLabel, t]);

  const overlay: ViewerOverlayInput | undefined = useMemo(() => {
    if (!runId || hidden !== null || leaving || removingSlot) return undefined;
    return {
      units: structureBlocked ? [] : visionBlocksNormalize ? analysis.units.map(unit => ({ ...unit, questionMarks: null, marks: undefined, rubric: undefined, driftFlags: [] })) : analysis.units,
      structure: pendingStage ? { state: pendingStage, code: null, canRetry: false, reviewRegions: [] } : structure,
      gradeRows: gradingAddress ? grading.state?.rows : undefined,
      savedAnswer: selectedSavedAnswer,
      runId,
      status,
      selectedUnitId: selectedUnit,
      practiceBookmark: selectedUnit && !selected?.structureReview ? {
        unitId: selectedUnit, saved: !!existingPractice, disabled: !practiceReady || practiceBusy,
        label: !practiceReady ? practiceT.notReady : existingPractice ? practiceT.saved : practiceT.bookmark,
        onClick: togglePractice,
      } : undefined,
      ankiBookmark: anki && selectedUnit && !selected?.structureReview ? {
        unitId: selectedUnit,
        disabled: !captureReady || practiceBusy || answerBusy || gradingView.running,
        label: currentAppLanguage() === "ms" ? "Simpan ke Anki" : "Flag for Anki",
      } : undefined,
      onAnki: anki && answerAddress && captureReady && !practiceBusy && !answerBusy && !gradingView.running ? unitId => {
        if (unitId !== answerAddress.unitId || currentAnswerAddress.current !== answerAddress || practiceLock.current) return;
        practiceLock.current = true;
        setPracticeBusy(true);
        void submitAnki(anki, answerAddress).finally(() => { practiceLock.current = false; setPracticeBusy(false); });
      } : undefined,
      onRemoveQuestion: canRemoveQuestion ? unitId => {
        if (analysis.units.some(unit => unit.runId === runId && unit.unitId === unitId)) setRemoveTarget({ runId, unitId });
      } : undefined,
      onSelect: (unitId, onAccepted) => {
        const nextUnit = analysis.units.find(unit => unit.runId === runId && unit.unitId === unitId);
        if (unitId === selectedUnit || !nextUnit) return;
        const select = () => {
          const stopVoice = nextUnit.structureReview || nextUnit.choice || grading.state?.rows.some(row =>
            row.unitId === unitId && row.state === "committed" && !!row.grade && row.inputBasis !== "handwriting" && row.inputBasis !== "choice");
          if (stopVoice) heldVoice.current = null;
          if (sessionVoice?.isStreaming) {
            handwriting.finishGesture();
            if (stopVoice) {
              void sessionVoice.stopStreaming("commit", "release");
            } else {
              void sessionVoice.switchUnit({ subjectId: session.subjectId, sessionId: session.id, runId, unitId }, freshUnits.current.has(unitId));
            }
          }
          onAccepted?.(); setSelection({ runId, unitId });
        };
        if (sessionVoice?.isStreaming) select();
        else if (answerPanel.current) answerPanel.current.requestNavigate(select);
        else select();
      },
      onDrawSelect: unitId => {
        if (structureBlocked || sessionVoice?.isStreaming || answerBusy || !analysis.units.some(unit =>
          unit.runId === runId && unit.unitId === unitId && !unit.structureReview)) return false;
        if (unitId === selectedUnit) return true;
        let switched = false;
        flushSync(() => {
          const select = () => { switched = true; setSelection({ runId, unitId }); };
          if (answerPanel.current) answerPanel.current.requestNavigate(select, { drawSwitch: true });
          else select();
        });
        return switched;
      },
    };
  }, [hidden, answerBusy, analysis.units, pendingStage, structure, structureBlocked, gradingAddress, grading.state?.rows, gradingView.running, selectedSavedAnswer, runId, status, selected, selectedUnit, leaving, removingSlot, visionBlocksNormalize, canRemoveQuestion, anki, captureReady, existingPractice, practiceReady, practiceBusy, practiceT, answerAddress, sessionVoice, session.subjectId, session.id, handwriting]);

  const [unitReveal, setUnitReveal] = useState<{ runId: string; unitId: string } | null>(null);
  const jumpToUnit = (unitId: string) => {
    if (!runId || !overlay?.onSelect || !overlay.units.some(unit => unit.unitId === unitId && !unit.structureReview)) return;
    const reveal = () => {
      if (narrowMobile) setPaperPanel(null);
      setUnitReveal({ runId, unitId });
    };
    if (selectedUnit === unitId) reveal();
    else overlay.onSelect(unitId, reveal);
  };
  useLayoutEffect(() => {
    if (!initialUnitId) return;
    if (selection) { consumeInitialUnit(); return; }
    if (!overlay?.units.some(unit => unit.runId === runId && unit.unitId === initialUnitId && !unit.structureReview)) return;
    consumeInitialUnit();
    jumpToUnit(initialUnitId);
  }, [initialUnitId, selection, overlay, runId, consumeInitialUnit]);
  const paperHeading = <div className="page-bar-heading">
    <div className="paper-links">
      <button type="button" className="breadcrumb-link" disabled={leaving || removingSlot !== null || removingQuestion} onClick={onOpenSubject}>{subject.name}</button>
      {fromPractice && <button type="button" className="breadcrumb-link practice-return" disabled={leaving || removingSlot !== null || removingQuestion} onClick={onClose}>{currentAppLanguage() === "ms" ? "Kembali ke Latihan" : "Back to Practice"}</button>}
    </div>
    <h1>{session.name}</h1>
  </div>;
  const sessionMenuItems = <div ref={sessionMenuPopup} className={paperChrome ? "paper-session-options paper-session-options-portal" : "paper-session-options"} style={paperChrome && sessionMenuPos ? sessionMenuPos : undefined}>
    <button type="button" disabled={leaving || removingSlot !== null || removingQuestion} onClick={() => { setSessionMenuOpen(false); void toggleDone(); }}>{session.done ? t["session.unmarkDone"] : t["session.markDone"]}</button>
    {sessionArchiveSupported && <button type="button" disabled={leaving || removingSlot !== null || removingQuestion} onClick={() => { setSessionMenuOpen(false); void flushDrafts().finally(() => setExportOpen(true)); }}>{archiveT.exportMenu}</button>}
    <button type="button" className="danger-link" disabled={leaving || removingSlot !== null || removingQuestion} onClick={() => { setSessionMenuOpen(false); onDelete(); }}>{t["session.delete.confirm"]}</button>
  </div>;
  const paperActions = <div className="page-bar-actions paper-toolbar-actions">
    {!narrowMobile && <button type="button" className="window-control paper-controls-toggle" aria-label={sidePanelHidden ? "Show paper controls" : "Hide paper controls"} title={sidePanelHidden ? "Show paper controls" : "Hide paper controls"} aria-expanded={!sidePanelHidden} aria-controls="paper-controls" onClick={() => setPaperPanel(sidePanelHidden ? (selectedTab === "scheme" ? "scheme" : "controls") : null)}><PanelRightIcon size={15} /></button>}
    <div className="paper-session-menu" ref={sessionMenu}>
      <button type="button" className="window-control paper-session-menu-toggle" aria-label="Session actions" title="Session actions" aria-expanded={sessionMenuOpen} disabled={leaving || removingSlot !== null || removingQuestion} onClick={event => {
        if (paperChrome && !sessionMenuOpen) {
          const box = event.currentTarget.getBoundingClientRect();
          setSessionMenuPos({ top: box.bottom + 5, right: Math.max(4, window.innerWidth - box.right) });
        }
        setSessionMenuOpen(open => !open);
      }}><MoreHorizontalIcon size={15} /><span className="sr-only">⋯</span></button>
      {sessionMenuOpen && (paperChrome && typeof document !== "undefined" ? createPortal(sessionMenuItems, document.body) : sessionMenuItems)}
    </div>
    <button type="button" className="secondary-button" disabled={leaving || removingSlot !== null || removingQuestion} onClick={onClose}>Close</button>
  </div>;

  return <div className="question-paper-page" onClickCapture={event => {
    // Pointer use should not leave a paper control primed for the next shortcut.
    // Keyboard activation (detail=0), editable fields and dialogs keep normal focus.
    if (!event.detail || !(event.target instanceof Element) ||
        !event.currentTarget.contains(event.target) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
    const control = event.target.closest<HTMLElement>('button, summary, a[href], [role="button"], [role="tab"], [role="menuitem"]');
    if (!control || document.activeElement !== control || control.isContentEditable ||
        control.closest('.plugin-mount, .plugin-tools, input, textarea, select, [role="textbox"], [role="dialog"], [inert]')) return;
    const overlayLayer = control.closest(".pdf-overlay-layer");
    requestAnimationFrame(() => {
      const active = document.activeElement;
      // PDF overlay updates replace nodes and restore focus by fragment identity.
      // Treat that replacement as the clicked control, never another focus target.
      const sameOverlay = active instanceof HTMLElement && overlayLayer && overlayLayer.contains(active) &&
        !!control.dataset.boxId && active.dataset.boxId === control.dataset.boxId &&
        active.className === control.className;
      if (active instanceof HTMLElement && (active === control || sameOverlay) &&
          !document.querySelector('[aria-modal="true"], dialog[open]') &&
          !active.matches('[aria-expanded="true"]:not(.paper-controls-toggle)')) active.blur();
    });
  }}>
    {paperChrome ? paperChrome(paperHeading) : <header className="page-bar">{paperHeading}{paperActions}</header>}

    {/* The reason a hidden overlay is hidden, stated once, above the paper. */}
    {hidden === "stale" ? <div className="banner" role="status">{t["overlay.hiddenStale"]}</div> : null}
    {actionError ? <div className="banner error" role="alert">{actionError}</div> : null}
    {drafts.hasSaveError && pendingChoice?.error !== "reload" && <div className="banner error" role="alert">{draftT.saveFailed} <button type="button" className="secondary-button" onClick={() => void drafts.flushAll()}>{draftT.retry}</button></div>}
    {coverInk?.hasSaveError && <div className="banner error" role="alert">{COVER_PREVIEW_STRINGS[currentAppLanguage()].saveFailed} <button type="button" className="secondary-button" onClick={() => void coverInk.flush()}>{draftT.retry}</button></div>}
    {practiceError && <div className="banner error" role="alert">{practiceError} {practiceReady && answerAddress && !practiceBusy && !contextReview && <button type="button" className="secondary-button" onClick={() => setContextReview({ address: answerAddress, regions: [] })}>{practiceT.context}</button>}</div>}
    {contextReview && <div className="practice-context">
      <strong>{practiceT.context}</strong><p>{practiceT.contextBody}</p>
      {contextReview.regions.map((region, index) => <div key={index} className="practice-actions">
        <span>{practiceT.region} {index + 1} · {region.pageKey}</span>
        <button type="button" className="secondary-button" disabled={practiceBusy || index === 0} aria-label={practiceT.moveUp} onClick={() => setContextReview(previous => { if (!previous) return null; const regions = [...previous.regions]; [regions[index-1], regions[index]] = [regions[index]!, regions[index-1]!]; return {...previous, regions}; })}>↑</button>
        <button type="button" className="secondary-button" disabled={practiceBusy || index === contextReview.regions.length - 1} aria-label={practiceT.moveDown} onClick={() => setContextReview(previous => { if (!previous) return null; const regions = [...previous.regions]; [regions[index+1], regions[index]] = [regions[index]!, regions[index+1]!]; return {...previous, regions}; })}>↓</button>
        <button type="button" className="secondary-button" disabled={practiceBusy} onClick={() => setContextReview(previous => previous && ({...previous, regions: previous.regions.filter((_, i) => i !== index)}))}>{practiceT.removeRegion}</button>
      </div>)}
      {!contextReview.regions.length && <span className="hint">{practiceT.noRegions}</span>}
      <button type="button" className="secondary-button" data-mobile-back disabled={practiceBusy} onClick={() => setContextReview(null)}>{practiceT.cancel}</button>
      <button type="button" className="primary-button" disabled={practiceBusy || !contextReview.regions.length || contextReview.regions.length > 24} onClick={() => setContextPreview(true)}>{practiceT.previewRegions}</button>
    </div>}

    <div className="session-screen-body" inert={leaving || removingQuestion}>
      <div className="question-paper-host">
        <QuestionPaper
          subjectId={subject.id}
          session={session}
          activePanel={paperPanel === "sheet" ? "sheet" : schemeOpen ? "scheme" : sidePanelHidden ? null : "controls"}
          schemeSelected={selectedTab === "scheme"}
          sheetLocked={!!gradedText}
          onPanelChange={setPaperPanel}
          onPluginPage={(slot, page) => setPages(prev => prev[slot] === page ? prev : { ...prev, [slot]: page })}
          headerEnd={paperChrome ? <><ToolsButton narrow={narrowMobile} />{paperActions}</> : <ToolsButton narrow={narrowMobile} />}
          floatingTools={<FloatingToolsLayer narrow={narrowMobile} />}
          mobileSidebarToggle={mobileSidebarToggle}
          suspendedSlot={removingSlot}
          backgroundPaused={visionActive || gradingView.running || answerBusy || leaving || !!removingSlot}
          onError={reportPdfError}
          overlay={overlay}
          audioOrb={isMobile() && !selected?.choice && deepgramConfigured && sessionVoice ? navigate =>
            <FloatingAudioOrb key={`${runId}/${session.questionPdf?.sha256}`} controller={sessionVoice} disabled={!answerAddress || !!selected?.structureReview || leaving || !!removingSlot || settingsOpen || !!contextReview || !!coverLoss || !!checkingSlot}
              locked={!!gradedText} start={startOrb} navigate={navigate}
              canReset={() => !!answerPanel.current?.canResetOrb()}
              reset={async () => {
                if (answerPanel.current) return answerPanel.current.resetOrb();
                await sessionVoice.stopStreaming("commit", "release");
                return null;
              }} /> : undefined}
          handwriting={structureBlocked ? undefined : handwriting}
          coverInk={coverInk}
          practiceSelection={contextReview ? {
            enabled: !practiceBusy && !contextPreview && !practicePreview,
            regions: contextReview.regions.map(region => ({ pageNumber: Number(region.pageKey.slice(2)), box: region.box })),
            onSelect: regions => setContextReview(previous => previous && ({ ...previous, regions: [...previous.regions, ...regions.map(region => ({ pageKey: `q:${String(region.pageNumber).padStart(2, "0")}`, box: region.box }))] })),
            onCancel: () => setContextReview(null),
          } : undefined}
          onPageCount={recordPageCount}
          navigation={pageNavigation} unitReveal={unitReveal}
          onRepairChanged={async () => {
            const previousUnits = new Map(analysis.units.map(unit => [unit.unitId, draftUnitRevision(unit)]));
            grading.refresh();
            await analysis.refresh();
            const next = await analysis.refreshUnits();
            if (runId && next) {
              for (const unit of next) if (previousUnits.has(unit.unitId) && previousUnits.get(unit.unitId) !== draftUnitRevision(unit)) {
                drafts.forget({ subjectId: session.subjectId, sessionId: session.id, runId, unitId: unit.unitId });
                handwriting.restoreDraft(unit.unitId, [], handwriting.revision(unit.unitId));
              }
              void drafts.preload({ subjectId: session.subjectId, sessionId: session.id, runId });
            }
            const added = next?.filter(unit => unit.runId === runId && unit.manualQuestion && !previousUnits.has(unit.unitId));
            if (runId && added?.length === 1 && analysis.isActive()) setSelection({ runId, unitId: added[0]!.unitId });
          }}
          repairBlocked={!runId || leaving || !!removingSlot || visionActive || status === "stale" || (!gradingAddress && structure?.state !== "interrupted") || (!structure && status === "stopped") || gradingView.running || answerBusy || practiceBusy || drafts.hasPending}
          narrowMobile={narrowMobile}
          panelNavigation={<div className={paperTabs.length ? "paper-side-navigation with-plugins" : "paper-side-navigation"}>
            <div className="session-side-tabs" role="tablist" aria-label={t["session.tabs.label"]}>
              {tabs.map((tab, index) => <button key={tab} type="button" role="tab" className={tab === "scheme" ? "paper-scheme-toggle" : undefined} id={`session-tab-${tab}`}
                aria-controls={tab === "scheme" ? "paper-scheme" : `session-panel-${tab}`} aria-selected={selectedTab === tab} tabIndex={selectedTab === tab ? 0 : -1}
                onClick={() => chooseTab(tab)} onKeyDown={event => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  event.preventDefault();
                  const next = event.key === "Home" ? tabs[0]! : event.key === "End" ? tabs[tabs.length - 1]!
                    : tabs[(index + (event.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length]!;
                  chooseTab(next);
                  document.getElementById(`session-tab-${next}`)?.focus();
                }}>{tab === "scheme" ? t["viewer.markingScheme"] : tab === "analysis" || tab === "grading" ? t[`session.tabs.${tab}`] : paperTabs.find(item => "plugin:" + item.key === tab)?.def.label}</button>)}
            </div>
          </div>}
          controls={<>
            {pluginTab && <div className="session-tab-panel" role="tabpanel" id={"session-panel-" + sideTab} aria-labelledby={"session-tab-" + sideTab}>
              <PluginMount item={pluginTab} />
            </div>}
            <div className="session-tab-panel" role="tabpanel" id="session-panel-analysis" aria-labelledby="session-tab-analysis" hidden={sideTab !== "analysis"}>
            <SessionAnalysisPanel
              session={session}
              analysis={analysis}
              active={sideTab === "analysis"}
              pageCounts={pageCounts}
              onNavigatePage={navigatePage}
              modelLabel={modelLabel}
              blockReason={blockReason}
              formatterBlockReason={formatterBlockReason}
              onConfigureModel={onConfigureModel}
              hasProvider={true}
              removingSlot={removingSlot ?? checkingSlot}
              onRemoveSlot={async slot => guardInvalidate(() => void mutateSlot(slot))}
              onSetSlot={async (slot, selectionId) => guardInvalidate(() => void mutateSlot(slot, selectionId), () => discardPdfPick(selectionId))}
              beforeInvalidate={guardInvalidate}
              onSelectReviewUnit={unitId => {
                if (!overlay || structureBlocked) return;
                overlay.onSelect?.(unitId);
                const page = analysis.units.find(unit => unit.unitId === unitId)?.fragments.find(fragment => /^q:\d+$/.test(fragment.pageKey));
                if (page) navigatePage("question", Number(page.pageKey.slice(2)));
              }}
              onError={setActionError}
              onSessionChanged={async () => { setActionError(null); await onSessionChanged(); }}
            />
            <PdfDisplayFilter />
            </div>
            <div className="session-tab-panel" role="tabpanel" id="session-panel-grading" aria-labelledby="session-tab-grading" hidden={sideTab !== "grading"}>
              <GradingControls onSelectUnit={jumpToUnit} grading={grading} busy={gradeBusy || !!preparingInk}
                onFlagAnki={anki && gradingAddress && status !== "stopped" ? async batch => {
                  if (practiceLock.current) return;
                  practiceLock.current = true;
                  setPracticeBusy(true);
                  try {
                    if (batch.kind === "all") await flagUnitsForAnki(anki, gradingAddress, batch.unitIds);
                    else await flagGradesForAnki(anki, gradingAddress, batch.rows);
                  } finally { practiceLock.current = false; setPracticeBusy(false); }
                } : undefined}
                onSavePractice={gradingAddress && status !== "stopped" ? async unitIds => {
                  if (practiceLock.current) return null;
                  practiceLock.current = true;
                  setPracticeBusy(true);
                  try {
                    const result = await window.harness["practice:saveBatch"]({ ...gradingAddress, unitIds });
                    if (!result.ok) return null;
                    setPracticeLookupVersion(version => version + 1);
                    return result.value;
                  } catch {
                    return null;
                  } finally { practiceLock.current = false; setPracticeBusy(false); }
                } : undefined}
                detectedInkUnitIds={detectedInkUnitIds} preparingInk={preparingInk} prepareError={prepareError}
                onGradeAll={gradeWithDetectedInk} onCancelPrepare={() => preparing.current?.abort()} units={analysis.units} selectedUnitId={selectedUnit} runId={runId} analysisPending={visionActive || pendingStage === "extracting" || pendingStage === "structuring" ||
                structure?.state === "extracting" || structure?.state === "structuring" ? "active"
                : !analysis.loading && !runId && status === "not_started" ? "notStarted" : undefined} />
              {!grading.enabled && !visionActive && !removingSlot && <div className="inspector-recovery">
                <button type="button" className="secondary-button" onClick={() => { selectSideTab("analysis"); document.getElementById("session-tab-analysis")?.focus(); }}>{t["analysis.open"]}</button>
                {!modelLabel && <button type="button" className="secondary-button" onClick={onConfigureModel}>{t["analysis.configureModel"]}</button>}
              </div>}
            </div>
            <hr className="paper-controls-divider" />
            {!leaving && analysis.state !== null && <AgentLogPanel subjectId={session.subjectId} sessionId={session.id} language={currentAppLanguage()} />}
            </>}
          composer={answerAddress && selected ? advance => selected.structureReview ? <ReadOnlyAnswerPanel key={JSON.stringify(answerAddress)} address={answerAddress} unit={selected} close={closeAnswer} onSavedChange={onSavedChange} /> : <AnswerPanel onAdvance={advance} ref={answerPanel} key={JSON.stringify([answerAddress, draftUnitRevision(selected)])}
            address={answerAddress} unit={selected} hasFormatter={hasFormatter} visionBlocksNormalize={visionBlocksNormalize}
            policyKey={JSON.stringify([subject.settings.schemaId, activeSchema?.digest ?? null])} policyLanguage={activeSchema?.language ?? null} close={closeAnswer} grading={gradingView} handwriting={selected?.choice ? undefined : handwriting} drafts={drafts} onBusyChange={setAnswerBusy} onSavedChange={onSavedChange}
            sessionVoice={sessionVoice} voiceFresh={freshUnits.current.has(answerAddress.unitId)} onVoiceFreshChange={onVoiceFreshChange}
            onReloadChoice={analysis.refreshUnits}
            onNavigateSaveFailed={after => setDraftDeparture({ after, retry: () => answerPanel.current?.requestNavigate(after) })} />
            : undefined}
        />
      </div>
    </div>
    {exportOpen && <ExportSessionDialog session={session} onBeforeExport={flushDrafts} onClose={() => setExportOpen(false)} />}
    {coverLoss && <PaperOperationDialog small alert initialFocus="[data-mobile-back]" onClose={cancelCoverLoss}>{titleId =>
      <>
        <div className="modal-header"><h2 id={titleId} tabIndex={-1}>{coverLoss.selectionId ? coverText.replaceTitle : coverText.removeTitle}</h2></div>
        <p className="hint" id={titleId + "-body"}>{coverText.clearWarning}</p>
        <div className="modal-actions">
          <button type="button" data-mobile-back className="secondary-button" onClick={cancelCoverLoss}>{coverText.cancel}</button>
          <button type="button" className="danger-link" onClick={() => {
            const { selectionId } = coverLoss;
            pendingCoverPick.current = undefined;
            setCoverLoss(null);
            void mutateSlot("question", selectionId, true);
          }}>{coverLoss.selectionId ? coverText.replace : coverText.remove}</button>
        </div>
      </>}
    </PaperOperationDialog>}
    {draftDeparture && <div className="modal-backdrop"><div className="modal small-modal draft-departure-dialog" role="alertdialog" aria-modal="true" aria-labelledby="draft-departure-title" aria-describedby="draft-departure-message" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); draftDeparture.onCancel?.(); abandonedGuard.current = undefined; setDraftDeparture(null); } }}>
      <div className="modal-header"><h2 id="draft-departure-title">{draftT.leaveTitle}</h2></div>
      <p id="draft-departure-message">{draftT.leaveMessage}</p>
      <div className="modal-actions">
        <button type="button" className="secondary-button" data-mobile-back autoFocus onClick={() => { draftDeparture.onCancel?.(); abandonedGuard.current = undefined; setDraftDeparture(null); }}>{draftT.cancel}</button>
        {pendingChoice?.error !== "reload" && <button type="button" className="secondary-button" onClick={() => { const { after, retry, onCancel } = draftDeparture; setDraftDeparture(null); if (retry) retry(); else guardInk(after, true, onCancel); }}>{draftT.retry}</button>}
        <button type="button" className="danger-link" onClick={() => { const after = draftDeparture.after; abandonedGuard.current = undefined; drafts.discardFailedChoices(); setDraftDeparture(null); after(); }}>{draftT.leaveAnyway}</button>
      </div>
    </div></div>}
    {draftInvalidate && <div className="modal-backdrop"><div className="modal small-modal draft-invalidate-dialog" role="alertdialog" aria-modal="true" aria-labelledby="draft-invalidate-title" aria-describedby="draft-invalidate-message" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); draftInvalidate.onCancel?.(); abandonedGuard.current = undefined; setDraftInvalidate(null); } }}>
      <div className="modal-header"><h2 id="draft-invalidate-title">{draftT.invalidateTitle}</h2></div>
      <p id="draft-invalidate-message">{draftT.invalidateMessage}</p>
      <div className="modal-actions">
        <button type="button" className="secondary-button" data-mobile-back autoFocus onClick={() => { draftInvalidate.onCancel?.(); abandonedGuard.current = undefined; setDraftInvalidate(null); }}>{draftT.cancel}</button>
        <button type="button" className="danger-link" onClick={() => { const after = draftInvalidate.after; abandonedGuard.current = undefined; setDraftInvalidate(null); after(); }}>{draftT.invalidateConfirm}</button>
      </div>
    </div></div>}
    {practiceMenu && <div className="modal-backdrop"><div className="modal small-modal" role="dialog" aria-modal="true" aria-label={practiceT.saved} onKeyDown={event => { if (event.key === "Escape") setPracticeMenu(null); }}>
      <div className="modal-header"><h2>{practiceT.saved}</h2></div>
      <button type="button" className="secondary-button" onClick={() => {
        if (practiceMenu.card.capture === "reviewed") {
          setContextReview({ address: practiceMenu.address, regions: practiceMenu.card.assets.filter(asset => asset.figureId === null).map(asset => ({pageKey: asset.pageKey, box: asset.box})) });
          setPracticeMenu(null);
        } else void savePractice(practiceMenu.address);
      }}>{practiceT.update}</button>
      <button type="button" className="secondary-button" onClick={() => { setContextReview({ address: practiceMenu.address, regions: practiceMenu.card.assets.filter(asset => asset.figureId === null).map(asset => ({pageKey: asset.pageKey, box: asset.box})) }); setPracticeMenu(null); }}>{practiceT.context}</button>
      <div className="modal-actions"><button type="button" data-mobile-back autoFocus className="secondary-button" onClick={() => setPracticeMenu(null)}>{practiceT.cancel}</button><button type="button" className="danger-link" onClick={() => { setPracticeRemove(practiceMenu.card); setPracticeMenu(null); }}>{practiceT.remove}</button></div>
    </div></div>}
    {contextPreview && contextReview && <PracticeContextPreview address={contextReview.address} regions={contextReview.regions} question={selected?.questionText ?? ""} busy={practiceBusy}
      onClose={() => setContextPreview(false)} onConfirm={() => void savePractice(contextReview.address, {regions: contextReview.regions})} />}
    {practicePreview && <PracticeUpdatePreview preview={practicePreview.preview} card={practicePreview.card} candidates={practicePreview.candidates} busy={practiceBusy}
      onClose={() => setPracticePreview(null)} onConfirm={card => void savePractice(practicePreview.address, {expected: {id: card.id, revision: card.revision}, regions: practicePreview.regions})}
      conflict={practicePreview.conflict} onDistinct={() => void savePractice(practicePreview.address, {distinct: true, regions: practicePreview.regions})} />}
    {practiceRemove && <div className="modal-backdrop"><div className="modal small-modal" role="alertdialog" aria-modal="true" aria-label={practiceT.remove}>
      <p>{practiceT.removeWarning}</p><div className="modal-actions"><button type="button" data-mobile-back autoFocus className="secondary-button" disabled={practiceBusy} onClick={() => setPracticeRemove(null)}>{practiceT.cancel}</button><button type="button" className="danger-link" disabled={practiceBusy} onClick={async () => {
        if (practiceLock.current) return; practiceLock.current = true; setPracticeBusy(true);
        try { const result = await window.harness["practice:remove"]({id: practiceRemove.id, revision: practiceRemove.revision});
          if (result.ok) setPracticeLookup(previous => previous?.card?.id === practiceRemove.id ? { ...previous, card: null } : previous);
          else setPracticeError(result.error.message);
        } catch { setPracticeError(practiceT.failed); }
        finally { practiceLock.current = false; setPracticeBusy(false); setPracticeRemove(null); }
      }}>{practiceT.remove}</button></div>
    </div></div>}
    {removeTarget && <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget) setRemoveTarget(null); }}>
      <div className="modal small-modal" role="alertdialog" aria-modal="true" aria-labelledby="remove-question-title" aria-describedby="remove-question-description" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setRemoveTarget(null); } }}>
        <div className="modal-header"><h2 id="remove-question-title">{currentAppLanguage() === "ms" ? "Buang soalan" : "Remove question"} {analysis.units.find(unit => unit.unitId === removeTarget.unitId)?.printedUnitId ?? removeTarget.unitId}?</h2></div>
        <p id="remove-question-description">{currentAppLanguage() === "ms" ? "Semua kotak soalan ini akan dibuang daripada analisis dan pemarkahan semasa. PDF asal tidak berubah." : "All boxes for this question will be removed from the current analysis and grading. The original PDF will not change."}</p>
        <div className="modal-actions">
          <button type="button" className="secondary-button" data-mobile-back autoFocus onClick={() => setRemoveTarget(null)}>{currentAppLanguage() === "ms" ? "Batal" : "Cancel"}</button>
          <button type="button" className="danger-link" disabled={!canRemoveQuestion || removeTarget.runId !== runId} onClick={() => {
            const target = removeTarget;
            setRemoveTarget(null);
            const apply = () => { void removeQuestion(target); };
            guardInk(apply);
          }}>{currentAppLanguage() === "ms" ? "Buang soalan" : "Remove question"}</button>
        </div>
      </div>
    </div>}
  </div>;
}
