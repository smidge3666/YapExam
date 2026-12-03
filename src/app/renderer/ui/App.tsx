import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { QuestionPaper } from "./QuestionPaper.js";
import { SidebarBrand, WindowChrome } from "./WindowChrome.js";
import type {
  AppNotification,
  CustomModel,
  DiscoveredModel,
  ProviderSummary,
  PdfSlot,
  SchemaRef,
  SessionSummary,
  Subject,
  SubjectSettings,
  ThinkingLevelMap,
} from "@shared/types.js";
import { MEDIUMS, ROLES, THINKING_LEVELS } from "@shared/types.js";
import { DeepgramSettings } from "./DeepgramSettings.js";
import { useBootstrap, useNotifications } from "./hooks.js";
import { readStored, readStoredNumber, STORAGE_KEYS, writeStored } from "../storage.js";
import { AnalysisBridge } from "../analysis-bridge.js";
import { DEFAULT_THEME, resolveTheme, THEME_PRESETS, type Theme } from "./palette.js";
import type { RoleRoutingTable } from "@shared/types.js";
import { APP_STRINGS, VOICE_STRINGS, currentAppLanguage } from "../i18n.js";
import { presentStatus } from "./session-status.js";
import { overlayHiddenReason } from "../pdf/overlay-evidence.js";
import type { ViewerOverlayInput } from "./PdfViewer.js";
import { SessionAnalysisPanel } from "./SessionAnalysisPanel.js";
import { useSessionAnalysis } from "./use-session-analysis.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import { AnswerActionsContext, AnswerPanel, GradingControls, useGrading, currentToastAction, type AnswerActions, type PanelHandle } from "./AnswerPanel.js";
import { AgentLogPanel } from "./AgentLogPanel.js";
import { stopSessionCapture } from "../voice/capture.js";
import { AnswerPreferenceControls, AnswerPreferencesContext, useAnswerPreferences } from "./AnswerPreferences.js";
import { OverlayAppearance, useOverlayAppearance } from "./OverlayAppearance.js";
import type { AnswerAddress, VoiceCode } from "@shared/voice.js";

type View = "welcome" | "explorer" | "settings";
type SettingsTab = "appearance" | "providers" | "models" | "schemas";

const VIEWER_MARGIN_KEY = STORAGE_KEYS.viewerMargin;

export function App() {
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
    root.style.setProperty("--app-bg", theme.background);
    root.style.setProperty("--panel", theme.panel);
    root.style.setProperty("--raised", theme.raised);
    root.style.setProperty("--line", theme.line);
    root.style.setProperty("--muted", theme.muted);
    root.style.setProperty("--dim", theme.dim);
    root.style.setProperty("--text", theme.text);
    root.style.setProperty("--accent", theme.accent);
    root.style.setProperty("--viewer-margin", `${viewerMargin}px`);
    writeStored(STORAGE_KEYS.theme, JSON.stringify(theme));
    writeStored(VIEWER_MARGIN_KEY, String(viewerMargin));
  }, [theme, viewerMargin]);

  if (bootstrap.loading) return <div className="loading">Starting…</div>;
  if (bootstrap.error || !bootstrap.data) return <div className="fatal">{bootstrap.error ?? "Unable to start"}</div>;

  return <Shell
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
  />;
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
  const answerPreferences = useAnswerPreferences();
  const overlayAppearance = useOverlayAppearance();
  const [providers, setProviders] = useState(bootstrap.providers);
  const [subjects, setSubjects] = useState(bootstrap.subjects);
  const [models, setModels] = useState<Record<string, readonly DiscoveredModel[]>>(() => Object.fromEntries(bootstrap.providers.map((provider) => [provider.id, provider.models])));
  const [roleRouting, setRoleRouting] = useState(bootstrap.roleRouting ?? {});
  const [selectedSubject, setSelectedSubject] = useState<string | null>(bootstrap.subjects[0]?.id ?? null);
  const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null);
  const [configurationSubject, setConfigurationSubject] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  /** A paper opens with the sidebar collapsed; the top-left toggle restores it. */
  const paperOpen = view === "explorer" && Boolean(selectedSession);
  const [showPaperSidebar, setShowPaperSidebar] = useState(false);
  const sidebarCollapsed = paperOpen ? !showPaperSidebar : collapsed;
  const toggleSidebar = () => {
    if (paperOpen) setShowPaperSidebar(value => !value);
    else setCollapsed(value => !value);
  };
  const [query, setQuery] = useState("");

  const navigation = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const [voiceActions, setVoiceActions] = useState<AnswerActions | null>(null);
  const [readerRevision, setReaderRevision] = useState(0);
  const [statusRevision, setStatusRevision] = useState(0);
  const refreshStatus = useCallback(() => setStatusRevision((value) => value + 1), []);
  const pdfDocumentKey = selectedSession ? `${selectedSession.subjectId}/${selectedSession.id}` : "unknown";
  const reportPdfError = useCallback((kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => {
    void window.harness["renderer:log"]({ documentKey: pdfDocumentKey, kind, message, ...(page ? { pageNumber: page } : {}) });
  }, [pdfDocumentKey]);

  // Every path out of a session uses the same acknowledged departure. Disable screen I/O
  // before issuing close so a focus/progress refresh cannot reopen the old database behind it.
  const leaveSession = async (after: () => void, deleting = false) => {
    if (navigation.current) return;
    const previous = selectedSession;
    if (!previous) { after(); return; }
    const prefix = `${previous.subjectId}/${previous.id}`;
    if (pdfSlotReaders.isBlocked(`${prefix}/question`) || pdfSlotReaders.isBlocked(`${prefix}/scheme`)) return;
    navigation.current = true;
    let restoreViewers = false;
    void stopSessionCapture({ subjectId: previous.subjectId, sessionId: previous.id }); // Stop tracks before requesting main's departure barrier.
    flushSync(() => setLeaving(true));
    try {
      const ids = { subjectId: previous.subjectId, sessionId: previous.id };
      const closed = await window.harness["analysis:closeHarness"](ids);
      if (!closed.ok) return; // Main surfaced the error; keep the old screen.
      await bridge.drain();
      await pdfSlotReaders.withClosed(`${prefix}/question`, () =>
        pdfSlotReaders.withClosed(`${prefix}/scheme`, async () => {
          restoreViewers = true;
          if (deleting && !(await window.harness["session:delete"](ids)).ok) return;
          flushSync(() => { after(); refreshStatus(); });
          restoreViewers = false;
        }),
      );
    } catch {
      reportPdfError("worker_failure", APP_STRINGS[currentAppLanguage()]["session.close.teardownError"]);
      restoreViewers = true; // The other slot may already have acknowledged release.
    } finally {
      navigation.current = false;
      if (restoreViewers) setReaderRevision((value) => value + 1);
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

  const openSubject = (id: string, configure = false) => void leaveSession(() => { setView("explorer"); setSelectedSession(null); setSelectedSubject(id); setConfigurationSubject(configure ? id : null); });
  const openSession = (session: SessionSummary) => {
    if (selectedSession?.id === session.id && selectedSession.subjectId === session.subjectId) return;
    void leaveSession(() => { setView("explorer"); setSelectedSubject(session.subjectId); setSelectedSession(session); setShowPaperSidebar(false); setConfigurationSubject(null); });
  };

  const sessions = useSessions(subjects);

  return <AnswerPreferencesContext.Provider value={answerPreferences}><AnswerActionsContext.Provider value={setVoiceActions}>
    <div className={`app-frame ${sidebarCollapsed ? "rail-collapsed" : ""}`}>
      <div className="app-shell">
        <aside className="sidebar-clip" id="app-sidebar" inert={sidebarCollapsed} aria-hidden={sidebarCollapsed}>
          <div className="sidebar">
          <div className="sidebar-header">
            <SidebarBrand onHome={() => void leaveSession(() => { setView("welcome"); setSelectedSession(null); })} />
          </div>
          <div className="sidebar-main-nav">
            <button type="button" className="nav-item" onClick={() => setView("explorer")} title="Sessions"><span className="nav-glyph" aria-hidden="true">＋</span><span>SESSIONS</span></button>
            {/* Practice is reserved: the space is kept in the menu, the action is not built yet. */}
            <span className="nav-item reserved" aria-disabled="true" title="Practice — not available yet"><span className="nav-glyph" aria-hidden="true">∘</span><span>PRACTICE</span></span>
          </div>

          <div className="sidebar-section-head">
            <span className="section-label">SUBJECTS</span>
            <label className="search-field"><span className="search-glyph" aria-hidden="true">⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search…" aria-label="Search subjects and sessions" /></label>
          </div>

          <SessionList rows={sessions} subjects={subjects} query={query} selectedSubject={view === "explorer" ? selectedSubject : null} selectedSession={selectedSession} statusRevision={statusRevision} onSelectSession={openSession} onOpenSubject={openSubject} />

          <div className="sidebar-footer">
            <button type="button" className={`nav-item ${view === "settings" ? "active" : ""}`} onClick={() => void leaveSession(() => { setSelectedSession(null); setView("settings"); setSettingsTab("appearance"); })} title="Settings"><span className="nav-glyph" aria-hidden="true">⚙</span><span>SETTINGS</span></button>
          </div>
          </div>
        </aside>

        <div className="main-column">
          <WindowChrome collapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} />
          <main className="main-content">
            {view === "welcome" && <RecentSessions rows={sessions} subjects={subjects} query={query} onOpenSubject={openSubject} onOpenSession={openSession} onBrowse={() => setView("explorer")} />}
            {view === "explorer" && <ExplorerContent subjects={subjects} selectedSubject={selectedSubject} setSelectedSubject={id => { setSelectedSubject(id); setConfigurationSubject(null); }} configurationSubject={configurationSubject} setConfigurationSubject={setConfigurationSubject} selectedSession={selectedSession} setSelectedSession={setSelectedSession} onSubjects={refresh} reportPdfError={reportPdfError} roleRouting={roleRouting} leaving={leaving} readerRevision={readerRevision} onOpenSession={openSession} refreshStatus={refreshStatus} onClose={() => void leaveSession(() => setSelectedSession(null))} onDelete={() => void leaveSession(() => { setSelectedSession(null); void refresh(); }, true)} />}
            {view === "settings" && <Settings tab={settingsTab} setTab={setSettingsTab} theme={theme} setTheme={setTheme} viewerMargin={viewerMargin} setViewerMargin={setViewerMargin} overlayAppearance={overlayAppearance} providers={providers} models={models} onModels={onModels} onSaved={refresh} onDeleted={refresh} subjects={subjects} onSubjects={refresh} roleRouting={roleRouting} onRoleRouting={setRoleRouting} onClose={() => { setSettingsTab("appearance"); setView("explorer"); }} />}
          </main>
        </div>
      </div>

      <Toasts notifications={notifications} dismiss={dismiss} actions={leaving ? null : voiceActions}
        openSettings={tab => { if (tab === "schemas" && selectedSubject) openSubject(selectedSubject, true); else void leaveSession(() => { setSelectedSession(null); setView("settings"); setSettingsTab(tab); }); }} />
    </div>
  </AnswerActionsContext.Provider></AnswerPreferencesContext.Provider>;
}

/* ------------------------------------------------------------------ sidebar */

type SessionRow = { session: SessionSummary; subjectName: string };

function matchesQuery(row: SessionRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return row.session.name.toLowerCase().includes(needle) || row.subjectName.toLowerCase().includes(needle);
}

function newestFirst(a: SessionRow, b: SessionRow): number {
  return b.session.createdAt.localeCompare(a.session.createdAt);
}

/** Every session in every subject, loaded once per subject-list change. */
function useSessions(subjects: readonly Subject[]): readonly SessionRow[] {
  const [rows, setRows] = useState<readonly SessionRow[]>([]);
  useEffect(() => {
    let alive = true;
    void Promise.all(subjects.map(async (subject) => {
      const result = await window.harness["session:list"]({ subjectId: subject.id });
      return (result.ok ? result.value : []).map((session) => ({ session, subjectName: subject.name }));
    })).then((perSubject) => { if (alive) setRows(perSubject.flat()); });
    return () => { alive = false; };
  }, [subjects]);
  return rows;
}

function SessionList({ rows, subjects, query, selectedSubject, selectedSession, statusRevision, onSelectSession, onOpenSubject }: { rows: readonly SessionRow[]; subjects: readonly Subject[]; query: string; selectedSubject: string | null; selectedSession: SessionSummary | null; statusRevision: number; onSelectSession: (session: SessionSummary) => void; onOpenSubject: (id: string, configure?: boolean) => void }) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const needle = query.trim().toLowerCase();
  return <div className="session-list">
    {subjects.length === 0 && <div className="session-list-empty">No subjects yet.</div>}
    {subjects.map(subject => {
      const children = rows.filter(row => row.session.subjectId === subject.id && matchesQuery(row, query)).sort(newestFirst);
      if (needle && !subject.name.toLowerCase().includes(needle) && !children.length) return null;
      const expanded = Boolean(needle) || !collapsed.has(subject.id);
      const selected = !selectedSession && selectedSubject === subject.id;
      return <div className="subject-folder" key={subject.id}>
        <div className={`subject-folder-row ${selected ? "selected" : ""}`}>
          <button type="button" className="folder-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${subject.name}`} aria-expanded={expanded}
            onClick={() => setCollapsed(previous => { const next = new Set(previous); if (next.has(subject.id)) next.delete(subject.id); else next.add(subject.id); return next; })}>{expanded ? "▾" : "▸"}</button>
          <button type="button" className="folder-name" aria-current={selected ? "page" : undefined} onClick={() => onOpenSubject(subject.id)}><span aria-hidden="true">▰</span>{subject.name}</button>
          <button type="button" className="folder-toggle" title={`Settings for ${subject.name}`} aria-label={`Settings for ${subject.name}`} onClick={() => onOpenSubject(subject.id, true)}>⚙</button>
        </div>
        {expanded && <div className="subject-folder-children">
          {children.length === 0 && <span className="session-list-empty">No sessions</span>}
          {children.map(row => <div key={row.session.id} className={`session-row ${selectedSession?.id === row.session.id && selectedSession.subjectId === subject.id ? "selected" : ""}`}>
            <button type="button" className="session-entry" onClick={() => onSelectSession(row.session)}>
              <span className="session-entry-name">{row.session.name}</span>
              <span className="session-entry-meta">{formatDate(row.session.createdAt)}</span>
            </button>
            <ExplorerStatusAction session={row.session} revision={statusRevision} onOpen={() => onSelectSession(row.session)} />
          </div>)}
        </div>}
      </div>;
    })}
    {needle && subjects.length > 0 && !subjects.some(subject => subject.name.toLowerCase().includes(needle) || rows.some(row => row.session.subjectId === subject.id && matchesQuery(row, query))) && <div className="session-list-empty">No subjects or sessions match.</div>}
  </div>;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The explorer's per-session analysis status (Gate 4, contract §10.1).
 *
 * A real button with an accessible name in both languages, carrying the state as text and as a
 * tooltip; the colour is decoration on top. The state is read once per row rather than opening a
 * Harness per row (contract §16b's "do not open a Harness for every explorer row"): a single
 * `analysis:state` background read per visible row, with no retained handle.
 */
function ExplorerStatusAction({ session, revision, onOpen }: { session: SessionSummary; revision: number; onOpen: () => void }) {
  const t = APP_STRINGS[currentAppLanguage()];
  const [status, setStatus] = useState<{ status: string | null; pagesDone: number; pagesFailed: number }>({
    status: null,
    pagesDone: 0,
    pagesFailed: 0,
  });

  useEffect(() => {
    let alive = true;
    void window.harness["analysis:state"]({ subjectId: session.subjectId, sessionId: session.id, background: true }).then((result) => {
      if (!alive || !result.ok) return;
      setStatus({ status: result.value.status, pagesDone: result.value.pagesDone, pagesFailed: result.value.pagesFailed });
    });
    return () => {
      alive = false;
    };
  }, [session.subjectId, session.id, revision]);

  const presented = presentStatus({ status: status.status, pagesDone: status.pagesDone, pagesFailed: status.pagesFailed, strings: t });
  return <button
    type="button"
    className={`session-status-action ${presented.tone}`}
    onClick={onOpen}
    title={`${t["analysis.openSessionScreen"]} — ${presented.tooltip}`}
    aria-label={`${t["analysis.openSessionScreen"]} — ${presented.label}`}
  >
    <span className={`status-dot ${presented.tone}`} aria-hidden="true" />
    <span className="sr-only">{presented.label}</span>
  </button>;
}

/* ------------------------------------------------------------------- welcome */

function RecentSessions({ rows, subjects, query, onOpenSubject, onOpenSession, onBrowse }: { rows: readonly SessionRow[]; subjects: readonly Subject[]; query: string; onOpenSubject: (id: string) => void; onOpenSession: (session: SessionSummary) => void; onBrowse: () => void }) {
  const recent = rows.filter((row) => matchesQuery(row, query)).sort(newestFirst).slice(0, 5);

  return <div className="page">
    <header className="page-hero">
      <div className="section-label">WELCOME</div>
      <h1>SPM Harness</h1>
      <p>Practise SPM Paper 2 out loud. Pick a subject on the left, open a session, and read the paper. Answers will be graded once a provider is configured.</p>
    </header>

    <section className="page-section">
      <div className="section-head"><h2>Recent sessions</h2><span className="section-note">{recent.length > 0 ? `${recent.length}` : ""}</span></div>
      {recent.length > 0
        ? <div className="card-list">{recent.map((row) => <button type="button" className="card" key={row.session.id} onClick={() => onOpenSession(row.session)}><span className="card-title">{row.session.name}</span><span className="card-sub">{formatDate(row.session.createdAt)} · {row.subjectName}</span></button>)}</div>
        : <div className="empty-block"><span className="empty-icon" aria-hidden="true">▤</span><strong>No sessions yet</strong><span>Import a question paper and an answer scheme to create one.</span><button type="button" className="secondary-button" onClick={onBrowse}>Open subjects</button></div>}
    </section>

    <section className="page-section">
      <div className="section-head"><h2>Subjects</h2><span className="section-note">{subjects.length}</span></div>
      {subjects.length === 0
        ? <div className="empty-block"><span className="empty-icon" aria-hidden="true">▰</span><strong>No subjects</strong><span>Create a subject to group sessions, then import its papers.</span><button type="button" className="secondary-button" onClick={onBrowse}>Create a subject</button></div>
        : <div className="card-list">{subjects.map((subject) => <button type="button" className="card" key={subject.id} onClick={() => onOpenSubject(subject.id)}><span className="card-title">{subject.name}</span><span className="card-sub">{subject.sessionCount} session{subject.sessionCount === 1 ? "" : "s"}</span></button>)}</div>}
    </section>
  </div>;
}

/* ------------------------------------------------------------------ explorer */

function ExplorerContent({ subjects, selectedSubject, setSelectedSubject, configurationSubject, setConfigurationSubject, selectedSession, setSelectedSession, onSubjects, reportPdfError, roleRouting, leaving, readerRevision, refreshStatus, onOpenSession, onClose, onDelete }: {
  subjects: readonly Subject[];
  selectedSubject: string | null;
  setSelectedSubject: (id: string) => void;
  configurationSubject: string | null;
  setConfigurationSubject: (id: string | null) => void;
  selectedSession: SessionSummary | null;
  setSelectedSession: Dispatch<SetStateAction<SessionSummary | null>>;
  onSubjects: () => Promise<void>;
  reportPdfError: (kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => void;
  roleRouting: RoleRoutingTable;
  leaving: boolean;
  readerRevision: number;
  refreshStatus: () => void;
  onOpenSession: (session: SessionSummary) => void;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [showSubject, setShowSubject] = useState(false);
  const [showSession, setShowSession] = useState(false);
  const subject = subjects.find((value) => value.id === selectedSubject) ?? null;

  useEffect(() => {
    let current = true;
    setSessions([]);
    if (selectedSubject) void window.harness["session:list"]({ subjectId: selectedSubject }).then((result) => { if (current && result.ok) setSessions(result.value); });
    return () => { current = false; };
  }, [selectedSubject, subjects]);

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
    const [list, ...rest] = await Promise.all([
      window.harness["session:list"]({ subjectId: selectedSession.subjectId }),
      onSubjects(),
    ]);
    void rest;
    if (!list.ok) return;
    setSessions(list.value);
    const updated = list.value.find((value) => value.id === selectedSession.id);
    // A removed session leaves the screen rather than rendering a stale summary.
    setSelectedSession((current) => current?.id === selectedSession.id ? updated ?? null : current);
    refreshStatus();
  };

  // This action is only rendered on the subject screen, with no selected viewer.
  const deleteSubject = async () => {
    await window.harness["subject:delete"]({ subjectId: subject!.id });
    await onSubjects();
  };

  if (selectedSession && subject && selectedSession.subjectId === subject.id) {
    return <SessionScreen key={`${selectedSession.subjectId}/${selectedSession.id}/${readerRevision}`} session={selectedSession} subject={subject} roleRouting={roleRouting} leaving={leaving} onClose={onClose} onDelete={onDelete} onSessionChanged={refreshOpenSession} reportPdfError={reportPdfError} />;
  }

  if (subjects.length === 0) {
    return <div className="page">
      <header className="page-hero"><div className="section-label">SUBJECTS</div><h1>Nothing here yet</h1><p>Create your first subject to start grouping papers.</p></header>
      <div className="empty-block"><span className="empty-icon" aria-hidden="true">▰</span><strong>No subjects</strong><span>Each subject holds its own sessions, papers and schemes.</span><button type="button" className="primary-button" onClick={() => setShowSubject(true)}>Create subject</button></div>
      {showSubject && <SubjectDialog close={() => setShowSubject(false)} onCreated={async () => { setShowSubject(false); await onSubjects(); }} />}
    </div>;
  }

  if (!subject) {
    return <div className="page">
      <header className="page-hero"><div className="section-label">SUBJECTS</div><h1>Subjects</h1><p>Pick a subject from the sidebar.</p></header>
      <div className="page-actions"><button type="button" className="primary-button" onClick={() => setShowSubject(true)}>New subject</button></div>
      {showSubject && <SubjectDialog close={() => setShowSubject(false)} onCreated={async () => { setShowSubject(false); await onSubjects(); }} />}
      <div className="card-list">{subjects.map((value) => <button type="button" className="card" key={value.id} onClick={() => setSelectedSubject(value.id)}><span className="card-title">{value.name}</span><span className="card-sub">{value.sessionCount} session{value.sessionCount === 1 ? "" : "s"}</span></button>)}</div>
    </div>;
  }

  const configurationOpen = configurationSubject === subject.id;
  return <div className="page">
    <header className="page-hero subject-hero">
      <div className="section-label">SUBJECT</div>
      <div className="subject-title-row"><h1>{subject.name}</h1>
        <button type="button" className="window-control subject-settings-toggle" title="Subject settings" aria-label="Subject settings" aria-expanded={configurationOpen} aria-controls="subject-configuration" onClick={() => setConfigurationSubject(configurationOpen ? null : subject.id)}>
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 2h4l.6 3 2.1 1.2 2.9-1 2 3.5-2.3 2v2.5l2.3 2-2 3.5-2.9-1-2.1 1.2-.6 3h-4l-.6-3-2.1-1.2-2.9 1-2-3.5 2.3-2v-2.5l-2.3-2 2-3.5 2.9 1L9.4 5z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
      </div>
      <p>{sessions.length} session{sessions.length === 1 ? "" : "s"} · answer medium {subject.settings.medium}{subject.settings.schemaId ? ` · schema ${subject.settings.schemaId}` : " · no schema selected"}</p>
    </header>

    <div className="page-actions">
      <button type="button" className="primary-button" onClick={() => setShowSession(true)}>＋ New session</button>
      <button type="button" className="secondary-button" onClick={() => setShowSubject(true)}>New subject</button>
      <button type="button" className="danger-link" onClick={() => void deleteSubject()}>Delete subject</button>
    </div>

    <div className={`subject-layout${configurationOpen ? " configuration-open" : ""}`}>
    <section className="page-section">
      <div className="section-head"><h2>Sessions</h2><span className="section-note">question papers and answer schemes</span></div>
      {sessions.length === 0
        ? <div className="empty-block"><span className="empty-icon" aria-hidden="true">▤</span><strong>No sessions yet</strong><span>Import a question paper and answer scheme to create one.</span><button type="button" className="secondary-button" onClick={() => setShowSession(true)}>Import PDFs</button></div>
        : <div className="card-list">{sessions.map((session) => <button type="button" className="card" key={session.id} onClick={() => onOpenSession(session)}><span className="card-title">{session.name}</span><span className="card-sub">{formatDate(session.createdAt)} · {session.schemePdf ? "question + scheme ready" : "question paper only"}</span></button>)}</div>}
    </section>
    <div id="subject-configuration" hidden={!configurationOpen} inert={!configurationOpen}>
      <SubjectConfiguration key={subject.id} subject={subject} onSaved={onSubjects} />
    </div>
    </div>

    {showSession && <SessionDialog subjectId={subject.id} close={() => setShowSession(false)} onCreated={async () => { setShowSession(false); await onSubjects(); }} />}
    {showSubject && <SubjectDialog close={() => setShowSubject(false)} onCreated={async () => { setShowSubject(false); await onSubjects(); }} />}
  </div>;
}

/** Assignment is independent of the Markdown editor and preserves unrelated settings. */
function SubjectConfiguration({ subject, onSaved }: { subject: Subject; onSaved: () => Promise<void> }) {
  const [schemas, setSchemas] = useState<readonly SchemaRef[] | null>(null);
  const [medium, setMedium] = useState(subject.settings.medium);
  const [schemaId, setSchemaId] = useState(subject.settings.schemaId ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let active = true;
    void window.harness["schema:list"](undefined).then(result => {
      if (active) { if (result.ok) setSchemas(result.value); else setStatus("Could not load schemas."); }
    });
    return () => { active = false; };
  }, []);
  const dirty = medium !== subject.settings.medium || schemaId !== (subject.settings.schemaId ?? "");
  const missing = Boolean(schemaId && schemas && !schemas.some(schema => schema.id === schemaId));
  const save = async () => {
    setBusy(true); setStatus("");
    try {
      const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { ...subject.settings, medium, schemaId: schemaId || null } });
      if (!result.ok) { setStatus("Could not save subject settings."); return; }
      await onSaved(); setStatus("Subject settings saved.");
    } finally { setBusy(false); }
  };
  return <section className="panel subject-settings">
    <form className="panel-body" onSubmit={event => { event.preventDefault(); void save(); }}>
      <h2>Subject settings</h2>
      <label className="field">Answer medium<select value={medium} disabled={busy} onChange={event => { const next = MEDIUMS.find(value => value === event.target.value); if (next) setMedium(next); setStatus(""); }}>
        {MEDIUMS.map(value => <option key={value} value={value}>{value === "DLP" ? "DLP (English)" : value}</option>)}
      </select></label>
      <label className="field">Active schema<select value={schemaId} disabled={busy || !schemas} onChange={event => { setSchemaId(event.target.value); setStatus(""); }}>
        <option value="">No schema selected</option>
        {schemaId && (!schemas || missing) && <option value={schemaId}>{schemaId}{missing ? " (missing)" : ""}</option>}
        {schemas?.map(schema => <option key={schema.id} value={schema.id}>{schema.displayName} · {schema.fileName}</option>)}
      </select></label>
      <p className="panel-note">Select the schema for this subject before recording. To edit its Markdown rules, use Settings → Schemas.</p>
      {(!schemaId || missing) && <p className="field-note" role="status">Voice needs a valid schema for this subject.</p>}
      <button type="submit" className="secondary-button" disabled={busy || !dirty || !schemas || missing}>Save subject settings</button>
      {status && <span className="status-line" role="status">{status}</span>}
    </form>
  </section>;
}

/* -------------------------------------------------------------------- modals */

function SubjectDialog({ close, onCreated }: { close: () => void; onCreated: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    const result = await window.harness["subject:create"]({ name, settings: { medium: "BM", schemaId: null, customModels: [], roleOverrides: {} } });
    setBusy(false);
    if (result.ok) await onCreated();
    else setError(result.error.message);
  };
  return <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal small-modal">
      <div className="modal-header"><div><div className="section-label">NEW SUBJECT</div><h2>Create subject</h2></div><button type="button" className="close-button" onClick={close} aria-label="Close">×</button></div>
      <label className="field">Subject name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Biology (SPM)" /></label>
      {error && <div className="inline-error">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={close}>Cancel</button><button type="button" className="primary-button" disabled={busy || !name.trim()} onClick={() => void create()}>{busy ? "Creating…" : "Create subject"}</button></div>
    </div>
  </div>;
}

function SessionDialog({ subjectId, close, onCreated }: { subjectId: string; close: () => void; onCreated: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [question, setQuestion] = useState<{ selectionId: string; fileName: string } | null>(null);
  const [scheme, setScheme] = useState<{ selectionId: string; fileName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choose = async (slot: "question" | "scheme") => {
    const result = await window.harness["session:pickPdf"]({ slot });
    if (result.ok && result.value) { if (slot === "question") setQuestion(result.value); else setScheme(result.value); }
    else if (!result.ok) setError(result.error.message);
  };
  const create = async () => {
    setBusy(true);
    const result = await window.harness["session:create"]({ subjectId, name, pdfs: question && scheme ? [{ slot: "question", selectionId: question.selectionId }, { slot: "scheme", selectionId: scheme.selectionId }] : [] });
    setBusy(false);
    if (result.ok) await onCreated();
    else setError(result.error.message);
  };
  return <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal">
      <div className="modal-header"><div><div className="section-label">NEW SESSION</div><h2>Import paper pair</h2></div><button type="button" className="close-button" onClick={close} aria-label="Close">×</button></div>
      <label className="field">Session name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. 2023 Trial Paper 2" /></label>
      <div className="pdf-slots">
        <PdfSlotButton label="Question paper" value={question?.fileName} onClick={() => void choose("question")} />
        <PdfSlotButton label="Answer scheme" value={scheme?.fileName} onClick={() => void choose("scheme")} />
      </div>
      <p className="hint">Choose each PDF explicitly. Files are copied into this session folder; originals are unchanged.</p>
      {error && <div className="inline-error">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={close}>Cancel</button><button type="button" className="primary-button" disabled={busy || !name.trim() || !question || !scheme} onClick={() => void create()}>{busy ? "Importing…" : "Create session"}</button></div>
    </div>
  </div>;
}

function PdfSlotButton({ label, value, onClick }: { label: string; value?: string; onClick: () => void }) {
  return <button type="button" className={`pdf-slot ${value ? "chosen" : ""}`} onClick={onClick}><span className="pdf-icon">PDF</span><span className="pdf-slot-text"><strong>{label}</strong><small>{value ?? "Choose a PDF…"}</small></span><span className="slot-action">{value ? "Change" : "Choose"}</span></button>;
}

/* ------------------------------------------------------------------- settings */

function Settings({ tab, setTab, theme, setTheme, viewerMargin, setViewerMargin, overlayAppearance, providers, models, onModels, onSaved, onDeleted, subjects, onSubjects, roleRouting, onRoleRouting, onClose }: { tab: SettingsTab; setTab: (tab: SettingsTab) => void; theme: Theme; setTheme: (theme: Theme) => void; viewerMargin: number; setViewerMargin: (value: number) => void; overlayAppearance: ReturnType<typeof useOverlayAppearance>; providers: readonly ProviderSummary[]; models: Record<string, readonly DiscoveredModel[]>; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void>; subjects: readonly Subject[]; onSubjects: () => Promise<void>; roleRouting: import("@shared/types.js").RoleRoutingTable; onRoleRouting: (routing: import("@shared/types.js").RoleRoutingTable) => void; onClose: () => void }) {
  const update = (key: keyof Theme, value: string) => setTheme({ ...theme, name: "Custom", [key]: value });
  return <div className="page">
    <header className="page-bar">
      <div className="page-bar-heading"><span className="section-label">SETTINGS</span><h1>Settings</h1></div>
      <button type="button" className="secondary-button" onClick={onClose} title="Close settings">✕ Close</button>
    </header>
    <div className="tabs" role="tablist">
      {(["appearance", "providers", "models", "schemas"] as const).map((option) => <button type="button" role="tab" aria-selected={tab === option} key={option} className={tab === option ? "selected" : ""} onClick={() => setTab(option)}>{option[0]!.toUpperCase() + option.slice(1)}{option === "providers" ? <span className="tab-count">{providers.length}</span> : null}</button>)}
    </div>

    {tab === "appearance" && <section className="panel">
      <div className="panel-body">
        <h2>Appearance</h2>
        <p className="panel-note">The reference palette ships as the default. Colour edits are saved locally on this device.</p>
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
        <label className="field">Viewer margin<span className="field-note">Space around the PDF viewer</span>
          <div className="margin-row"><input type="range" min={0} max={300} value={viewerMargin} onChange={(event) => setViewerMargin(Number(event.target.value))} /><code>{viewerMargin}px</code></div>
        </label>
        <div className="presets"><span className="section-label">PRESETS</span>{Object.entries(THEME_PRESETS).map(([name, palette]) => <button type="button" key={name} className={theme.name === name ? "selected" : ""} onClick={() => setTheme({ name, ...palette })}>{name}</button>)}</div>
        <OverlayAppearance preferences={overlayAppearance} />
        <AnswerPreferenceControls />
      </div>
    </section>}

    {tab === "providers" && <><DeepgramSettings /><Providers providers={providers} models={models} onModels={onModels} onSaved={onSaved} onDeleted={onDeleted} /></>}
    {tab === "models" && <ModelSelection subjects={subjects} providers={providers} roleRouting={roleRouting} onRoleRouting={onRoleRouting} onSubjects={onSubjects} />}
    {tab === "schemas" && <SchemaFiles />}
  </div>;
}

function ColorControl({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="color-control"><span>{label}</span><input type="color" value={value} onChange={(event) => onChange(event.target.value)} /><code>{value}</code></label>;
}

/**
 * Schema files: a list of the `.md` schemas on disk, each expandable into an
 * inline editor (the Learn Harness prompt-segment pattern: file row, "Show
 * text", a plain textarea, Save enabled only when the draft differs from the
 * disk copy).
 *
 * A bundled schema is read-only — saving it writes *your* copy into the user
 * schema directory, which then shadows the bundled file of the same name.
 * Editing a file's text does not change which schema a subject uses; that is
 * the subject's own `schemaId`.
 */
function SchemaFiles() {
  const [files, setFiles] = useState<readonly SchemaRef[]>([]);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState<{ id: string; text: string } | null>(null);

  const reload = useCallback(async () => {
    const result = await window.harness["schema:list"](undefined);
    if (result.ok) setFiles(result.value);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  /** The editor mounts after the read resolves, so focus and scroll it here
   *  rather than on the click that only started the read. */
  useEffect(() => {
    if (!open) return;
    const el = editorRef.current;
    el?.focus();
    el?.scrollIntoView({ block: "nearest" });
  }, [open]);

  /** Opening reads the file fresh: the disk copy is the only truth, and it is
   *  kept beside the draft so "dirty" means "differs from what is on disk". */
  const toggle = async (id: string) => {
    setStatus(null);
    if (open === id) { setOpen(null); return; }
    const result = await window.harness["schema:read"]({ id });
    if (!result.ok) { setStatus(result.error.message); return; }
    setDrafts((current) => ({ ...current, [id]: result.value, [`${id}::disk`]: result.value }));
    setOpen(id);
  };

  const save = async (id: string) => {
    const text = drafts[id];
    if (text === undefined) return;
    setBusy(true);
    const result = await window.harness["schema:write"]({ id, text });
    setBusy(false);
    if (!result.ok) { setStatus(result.error.message); return; }
    await reload();
    setDrafts((current) => ({ ...current, [`${id}::disk`]: text }));
    setStatus("Saved");
  };

  const remove = async (id: string) => {
    setBusy(true);
    const result = await window.harness["schema:delete"]({ id });
    setBusy(false);
    if (!result.ok) { setStatus(result.error.message); return; }
    setOpen(null);
    await reload();
    setStatus("Deleted");
  };

  const create = async () => {
    if (!creating) return;
    setBusy(true);
    const result = await window.harness["schema:write"]({ id: creating.id, text: creating.text });
    setBusy(false);
    if (!result.ok) { setStatus(result.error.message); return; }
    await reload();
    setCreating(null);
    setStatus("Created");
  };

  return <div className="panel">
    <div className="panel-head">
      <div><div className="section-label">SCHEMAS</div><h2>Schema files</h2></div>
      <button type="button" className="icon-button" onClick={() => { setCreating({ id: "", text: `---\nschema_id: my-schema\ndisplay_name: "My schema"\n---\n\n` }); setStatus(null); }} title="New schema" aria-label="New schema">＋</button>
    </div>
    <div className="panel-body tight">
      <p className="panel-note">Markdown files the analyser reads. Files you save live in <code>schemas/</code> inside your data folder and shadow a bundled file of the same name. Bundled files are never edited in place.</p>

      {files.length === 0
        ? <div className="empty-block"><span className="empty-icon" aria-hidden="true">▤</span><strong>No schema files</strong><span>Schemas are <code>.md</code> files in the schemas folder.</span></div>
        : files.map((file) => {
          const isOpen = open === file.id;
          const draft = drafts[file.id];
          const dirty = draft !== undefined && draft !== drafts[`${file.id}::disk`];
          return <div className="schema-file" key={file.id}>
            <div className="schema-file-head">
              <span className="schema-file-name"><code>{file.fileName}</code></span>
              <span className="schema-file-meta">{file.displayName}</span>
              <span className={`schema-file-source ${file.source}`}>{file.source === "bundled" ? "bundled" : "yours"}</span>
              <button type="button" className="link-button" onClick={() => void toggle(file.id)}>{isOpen ? "Hide text" : "Show text"}</button>
            </div>
            {isOpen && <div className="schema-file-editor">
              <textarea
                ref={editorRef}
                value={draft ?? ""}
                spellCheck={false}
                aria-label={`${file.fileName} contents`}
                onChange={(event) => { const text = event.target.value; setDrafts((current) => ({ ...current, [file.id]: text })); }}
              />
              <div className="inline-row">
                {dirty && <button type="button" className="primary-button" disabled={busy} onClick={() => void save(file.id)}>Save{file.source === "bundled" ? " as your copy" : ""}</button>}
                {file.source === "bundled"
                  ? <span className="field-note">Bundled and read-only. Saving writes your own copy, which then shadows it.</span>
                  : <span className="field-note">Your file.</span>}
                {file.source === "user" && <button type="button" className="danger-link" disabled={busy} onClick={() => void remove(file.id)}>Delete</button>}
              </div>
            </div>}
          </div>;
        })}

      {creating && <div className="schema-file creating">
        <div className="schema-file-head">
          <input className="schema-id-input" autoFocus value={creating.id} placeholder="new-schema-id" aria-label="New schema file id" onChange={(event) => setCreating({ ...creating, id: event.target.value })} />
          <span className="schema-file-meta">.md</span>
        </div>
        <div className="schema-file-editor">
          <textarea value={creating.text} spellCheck={false} aria-label="New schema contents" onChange={(event) => setCreating({ ...creating, text: event.target.value })} />
          <div className="inline-row">
            <button type="button" className="primary-button" disabled={busy || !/^[a-z0-9][a-z0-9._-]*$/i.test(creating.id)} onClick={() => void create()}>Create file</button>
            <button type="button" className="secondary-button" onClick={() => setCreating(null)}>Cancel</button>
          </div>
        </div>
      </div>}

      {status && <p className="status-line" role="status">{status}</p>}
    </div>
  </div>;
}

function Providers({ providers, models, onModels, onSaved, onDeleted }: { providers: readonly ProviderSummary[]; models: Record<string, readonly DiscoveredModel[]>; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(providers[0]?.id ?? null);
  const [showForm, setShowForm] = useState(true);
  useEffect(() => {
    if (!showForm) setShowForm(providers.length > 0 || editing === null);
    if (editing && !providers.some((provider) => provider.id === editing)) setEditing(providers[0]?.id ?? null);
  }, [providers, editing, showForm]);
  const selected = providers.find((provider) => provider.id === editing);
  const count = (provider: ProviderSummary) => (models[provider.id]?.length ?? provider.models.length) + (provider.manualModelIds?.length ?? 0);

  return <div className="split-layout">
    <section className="panel provider-list">
      <div className="panel-head"><h2>Providers</h2><button type="button" className="icon-button" onClick={() => { setEditing(null); setShowForm(true); }} title="Add provider" aria-label="Add provider">＋</button></div>
      <div className="panel-body tight">
        {providers.length === 0
          ? <Empty icon="◈" title="No providers" body="Add an OpenAI-compatible endpoint, test it, and save it." />
          : providers.map((provider) => <button type="button" className={`row ${editing === provider.id ? "selected" : ""}`} key={provider.id} onClick={() => { setEditing(provider.id); setShowForm(true); }}>
            <span className="row-avatar">{provider.label.slice(0, 1).toUpperCase()}</span>
            <span className="row-text"><strong>{provider.label}</strong><small>{provider.baseUrl}</small></span>
            <span className="row-meta">{count(provider)} models</span>
          </button>)}
      </div>
    </section>
    {showForm
      ? <ProviderForm key={editing ?? "new"} provider={selected} models={selected ? (models[selected.id] ?? selected.models ?? []) : []} onModels={onModels} onSaved={async (savedId) => { await onSaved(); if (savedId) setEditing(savedId); }} onDeleted={async () => { await onDeleted(); setEditing(null); }} />
      : <Empty icon="◈" title="Select a provider" body="Choose a provider or add a new one." />}
  </div>;
}

function ProviderForm({ provider, models, onModels, onSaved, onDeleted }: { provider?: ProviderSummary; models: readonly DiscoveredModel[]; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: (savedId?: string) => Promise<void>; onDeleted: () => Promise<void> }) {
  const [label, setLabel] = useState(provider?.label ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [map] = useState<ThinkingLevelMap>({});
  const [configs, setConfigs] = useState(provider?.modelConfigs ?? []);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<readonly DiscoveredModel[]>(models);
  const [manualModelIds, setManualModelIds] = useState<readonly string[]>(provider?.manualModelIds ?? []);
  const [manualModelInput, setManualModelInput] = useState("");
  useEffect(() => { setFound(models); setManualModelIds(provider?.manualModelIds ?? []); setConfigs(provider?.modelConfigs ?? []); }, [provider?.id, models.length, provider?.manualModelIds?.length, provider?.modelConfigs?.length]);
  const report = (id: string, values: readonly DiscoveredModel[]) => { setFound(values); if (id) onModels(id, values); };

  const test = async () => {
    setBusy(true); setStatus("");
    const result = await window.harness["provider:test"](provider ? { kind: "saved", providerId: provider.id } : { kind: "draft", baseUrl, apiKey: apiKey || null });
    setBusy(false);
    if (!result.ok) { setStatus(result.error.message); return; }
    report(provider?.id ?? "", result.value.models);
    setStatus(result.value.ok ? `${result.value.models.length} models found` : (result.value.error?.message ?? "Discovery failed"));
  };
  const addManualModel = () => {
    const id = manualModelInput.trim();
    if (!id) return;
    if (!manualModelIds.includes(id) && !found.some((model) => model.id === id)) setManualModelIds((current) => [...current, id]);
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
    if (discovered.ok) {
      report(saved.id, discovered.value.models);
      setStatus(discovered.value.ok ? `${discovered.value.models.length} models found` : `Saved. ${discovered.value.error?.message ?? "Discovery failed"}`);
    } else {
      setStatus(`Saved. ${discovered.error.message}`);
    }
    await onSaved(saved.id);
    setBusy(false);
  };
  const del = async () => { if (provider) { await window.harness["provider:delete"]({ providerId: provider.id }); await onDeleted(); } };
  const policy = (modelId: string) => configs.find((config) => config.modelId === modelId)?.thinking ?? { mode: "reported" as const };
  const setPolicy = (modelId: string, next: import("@shared/types.js").ModelThinkingPolicy) => setConfigs((current) => [...current.filter((config) => config.modelId !== modelId), { modelId, thinking: next }]);
  const manualOnly = manualModelIds.filter((id) => !found.some((model) => model.id === id));

  return <section className="panel provider-form">
    <div className="panel-head"><div><div className="section-label">{provider ? "EDIT PROVIDER" : "NEW PROVIDER"}</div><h2>{provider ? provider.label : "Add provider"}</h2></div></div>
    <div className="panel-body">
      <label className="field">Provider label<input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. OpenRouter" /></label>
      <label className="field">Base URL<input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" /></label>
      <label className="field">API key{provider?.hasKey && <span className="field-note">Key already stored · leave blank to keep it</span>}<input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={provider?.hasKey ? "••••••••" : "optional"} autoComplete="new-password" /></label>
      <div className="storage-note">The key stays in the main process and is stored with your OS credential store.</div>
      <label className="field">Manual model ID<span className="field-note">Add a model ID even if discovery does not return it</span>
        <div className="inline-row"><input value={manualModelInput} onChange={(event) => setManualModelInput(event.target.value)} placeholder="model-id" /><button type="button" className="secondary-button" disabled={!manualModelInput.trim()} onClick={addManualModel}>Add</button></div>
      </label>
      {manualOnly.length > 0 && <div className="panel-section"><div className="section-head"><h3>Manual models</h3><span className="section-note">{manualOnly.length}</span></div>{manualOnly.map((id) => <div className="line-row" key={id}><div><strong>{id}</strong><small>typed manually</small></div><button type="button" className="danger-link" onClick={() => removeManualModel(id)}>Remove</button></div>)}</div>}
      <div className="inline-row"><button type="button" className="secondary-button" disabled={busy || !baseUrl} onClick={() => void test()}>{busy ? "Testing…" : "Test & discover"}</button>{status && <span className="status-line">{status}</span>}</div>
      {found.length > 0 && <div className="panel-section"><div className="section-head"><h3>Discovered models</h3><span className="section-note">{found.length}</span></div>{found.map((model) => <ModelThinkingRow key={model.id} model={model} value={policy(model.id)} onChange={(next) => setPolicy(model.id, next)} />)}</div>}
      <div className="inline-row end"><button type="button" className="primary-button" disabled={busy || !label || !baseUrl} onClick={() => void save()}>{busy ? "Saving…" : "Save provider"}</button>{provider && <button type="button" className="danger-link" onClick={() => void del()}>Delete provider</button>}</div>
    </div>
  </section>;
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
      <select value={value.mode} onClick={(event) => event.stopPropagation()} onChange={(event) => onChange(event.target.value === "reported" ? { mode: "reported" } : { mode: "custom", levels: {} })}><option value="reported">Use reported</option><option value="custom">Custom</option></select>
    </summary>
    {custom && <div className="model-levels">{THINKING_LEVELS.map((level) => {
      const entry = value.levels[level] ?? { enabled: false, value: "" };
      return <label key={level}><span>{level}</span><input type="checkbox" checked={entry.enabled} onChange={(event) => onChange({ mode: "custom", levels: { ...value.levels, [level]: { ...entry, enabled: event.target.checked } } })} /><input value={entry.value} placeholder="provider value" onChange={(event) => onChange({ mode: "custom", levels: { ...value.levels, [level]: { ...entry, value: event.target.value } } })} /></label>;
    })}</div>}
  </details>;
}

function ModelSelection({ subjects, providers, roleRouting, onRoleRouting, onSubjects }: { subjects: readonly Subject[]; providers: readonly ProviderSummary[]; roleRouting: import("@shared/types.js").RoleRoutingTable; onRoleRouting: (routing: import("@shared/types.js").RoleRoutingTable) => void; onSubjects: () => Promise<void> }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [customModelValue, setCustomModelValue] = useState("");
  const [customThinking, setCustomThinking] = useState<import("@shared/types.js").ThinkingLevel>("off");
  const providerLabel = (providerId: string) => providers.find((provider) => provider.id === providerId)?.label ?? providerId;

  const providerOptions = providers.flatMap((provider) => {
    const discovered = provider.models.map((model) => ({ value: `${provider.id}:${model.id}`, label: `${provider.label} / ${model.id}` }));
    const manual = (provider.manualModelIds ?? [])
      .filter((id) => !provider.models.some((model) => model.id === id))
      .map((id) => ({ value: `${provider.id}:${id}`, label: `${provider.label} / ${id} (manual)` }));
    return [...discovered, ...manual];
  });
  const customOptions: readonly (CustomModel & { label: string })[] = subjects.flatMap((subject) => (subject.settings.customModels ?? []).map((model) => ({
    ...model,
    label: `${subject.name} / ${providerLabel(model.providerId)} / ${model.modelId}`,
  })));
  const modelLabel = (model: { providerId: string; modelId: string }) => `${providerLabel(model.providerId)} / ${model.modelId}`;

  const saveRouting = async (routing: import("@shared/types.js").RoleRoutingTable) => {
    const result = await window.harness["settings:updateRoleRouting"]({ routing });
    onRoleRouting(result.ok ? result.value : routing);
  };
  const setRoleModel = async (role: import("@shared/types.js").Role, value: string) => {
    const routing = { ...roleRouting };
    if (!value) delete routing[role];
    else {
      const [providerId, ...modelParts] = value.split(":");
      const modelId = modelParts.join(":");
      const prev = roleRouting[role];
      const custom = customOptions.find((option) => `${option.providerId}:${option.modelId}` === value);
      routing[role] = {
        model: { providerId: providerId ?? "", modelId },
        thinking: { kind: "preset", level: custom?.thinkingLevel ?? (prev?.thinking.kind === "preset" ? prev.thinking.level : "off") },
        temperature: prev?.temperature ?? null,
        maxOutputTokens: prev?.maxOutputTokens ?? null,
      };
    }
    await saveRouting(routing);
  };
  const setRoleThinking = async (role: import("@shared/types.js").Role, level: import("@shared/types.js").ThinkingLevel) => {
    const prev = roleRouting[role];
    if (!prev?.model) return;
    await saveRouting({ ...roleRouting, [role]: { ...prev, thinking: { kind: "preset", level } } });
  };
  const addCustom = async (subject: Subject) => {
    if (!customModelValue) return;
    const [providerId, ...modelParts] = customModelValue.split(":");
    const modelId = modelParts.join(":");
    if (!providerId || !modelId) return;
    const customModel: CustomModel = { providerId, modelId, thinkingLevel: customThinking };
    const existing = subject.settings.customModels ?? [];
    const customModels = existing.some((m) => m.providerId === providerId && m.modelId === modelId)
      ? existing.map((m) => m.providerId === providerId && m.modelId === modelId ? customModel : m)
      : [...existing, customModel];
    const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { ...subject.settings, customModels } });
    if (result.ok) { await onSubjects(); setAdding(null); setCustomModelValue(""); setCustomThinking("off"); }
  };
  const removeCustom = async (subject: Subject, index: number) => {
    const customModels = (subject.settings.customModels ?? []).filter((_, i) => i !== index);
    const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { ...subject.settings, customModels } });
    if (result.ok) await onSubjects();
  };

  return <div>
    <section className="panel">
      <div className="panel-body">
        <h2>Roles</h2>
        <p className="panel-note">Universal across subjects. Each role picks one model and one thinking level. Subject selections can be assigned here too.</p>
        <div className="routing-grid header"><span>Role</span><span>Model ID</span><span>Thinking</span></div>
        {ROLES.map((role) => {
          const routing = roleRouting[role];
          const selected = routing?.model;
          const current = selected ? `${selected.providerId}:${selected.modelId}` : "";
          const thinking = routing?.thinking.kind === "preset" ? routing.thinking.level : "off";
          return <div className="routing-grid" key={role}>
            <span className="routing-role">{role}</span>
            <select value={current} onChange={(event) => void setRoleModel(role, event.target.value)}>
              <option value="">Unassigned</option>
              {providerOptions.map((option) => <option key={`p:${option.value}`} value={option.value}>{option.label}</option>)}
              {customOptions.length > 0 && <optgroup label="Subject selections">{customOptions.map((option) => <option key={`c:${option.label}`} value={`${option.providerId}:${option.modelId}`}>{option.label}</option>)}</optgroup>}
            </select>
            <select value={thinking} disabled={!selected} onChange={(event) => void setRoleThinking(role, event.target.value as import("@shared/types.js").ThinkingLevel)}>{THINKING_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}</select>
          </div>;
        })}
      </div>
    </section>

    <section className="panel">
      <div className="panel-body">
        <h2>Subject selections</h2>
        <p className="panel-note">An extra model per subject, with its own default thinking level.</p>
        {subjects.length === 0
          ? <Empty icon="◌" title="No subjects yet" body="Create a subject to add a selection for it." />
          : subjects.map((subject) => <div className="subject-selection" key={subject.id}>
            <div className="section-head"><h3>{subject.name}</h3><button type="button" className="icon-button" title="Add model selection" aria-label={`Add model selection for ${subject.name}`} onClick={() => { setAdding(adding === subject.id ? null : subject.id); setCustomModelValue(""); setCustomThinking("off"); }}>＋</button></div>
            {(subject.settings.customModels ?? []).length === 0 && adding !== subject.id && <div className="muted">No model selections added.</div>}
            {(subject.settings.customModels ?? []).map((model, index) => <div className="line-row" key={`${model.providerId}:${model.modelId}:${index}`}><div><strong>{modelLabel(model)}</strong><small>{model.thinkingLevel}</small></div><button type="button" className="danger-link" onClick={() => void removeCustom(subject, index)}>Remove</button></div>)}
            {adding === subject.id && <div className="custom-form">
              <label><span>Model ID</span><select value={customModelValue} onChange={(event) => setCustomModelValue(event.target.value)}><option value="">Select model…</option>{providerOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
              <label><span>Thinking level</span><select value={customThinking} onChange={(event) => setCustomThinking(event.target.value as import("@shared/types.js").ThinkingLevel)}>{THINKING_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}</select></label>
              <div className="inline-row end"><button type="button" className="secondary-button" onClick={() => setAdding(null)}>Cancel</button><button type="button" className="primary-button" disabled={!customModelValue} onClick={() => void addCustom(subject)}>Add model</button></div>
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
function SessionScreen({ session, subject: subjectSnapshot, roleRouting: roleRoutingSnapshot, leaving, onClose, onDelete, onSessionChanged, reportPdfError }: {
  session: SessionSummary;
  subject: Subject;
  roleRouting: RoleRoutingTable;
  leaving: boolean;
  onClose: () => void;
  onDelete: () => void;
  onSessionChanged: () => Promise<void>;
  reportPdfError: (kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => void;
}) {
  const t = APP_STRINGS[currentAppLanguage()];
  const analysis = useSessionAnalysis(session.subjectId, session.id, !leaving);
  const [selection, setSelection] = useState<{ runId: string; unitId: string } | null>(null);
  const answerPanel = useRef<PanelHandle>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [removingSlot, setRemovingSlot] = useState<PdfSlot | null>(null);
  const removal = useRef(false);

  const removeSlot = async (slot: PdfSlot) => {
    if (removal.current) return;
    void stopSessionCapture({ subjectId: session.subjectId, sessionId: session.id });
    removal.current = true;
    setRemovingSlot(slot);
    setActionError(null);
    try {
      const result = await pdfSlotReaders.withClosed(`${session.subjectId}/${session.id}/${slot}`, async () => {
        const outcome = await window.harness["session:removePdf"]({ subjectId: session.subjectId, sessionId: session.id, slot });
        if (outcome.ok) {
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
      removal.current = false;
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
  // The overlay is hidden for a stale analysis (contract §10.2) and for a session with no run yet.
  // The reason is stated rather than left to the user to infer from a blank page.
  const hidden = overlayHiddenReason({
    slot: "question",
    status,
    hasRun: runId !== null,
  });
  const selected = hidden === null && selection?.runId === runId
    ? analysis.units.find(unit => unit.runId === runId && unit.unitId === selection.unitId) : undefined;
  const selectedUnit = selected?.unitId ?? null;
  const hasFormatter = !!(subject.settings.roleOverrides?.formatter?.model ?? roleRouting.formatter?.model);
  const visionBlocksNormalize = [status, analysis.progress?.status].some(value =>
    value === "running" || value === "stopping" || value === "stopped");
  const hasQuestion = !!session.questionPdf;
  const answerAddress = useMemo(() => hasQuestion && !leaving && !removingSlot && runId && selectedUnit ?
    { subjectId: session.subjectId, sessionId: session.id, runId, unitId: selectedUnit } : null,
    [session.subjectId, session.id, hasQuestion, leaving, removingSlot, runId, selectedUnit]);
  // The composer publishes only its committed answer. Scope that snapshot to the exact
  // memoized address/visit; a late callback from an old composer cannot replace it.
  const currentAnswerAddress = useRef(answerAddress);
  useLayoutEffect(() => { currentAnswerAddress.current = answerAddress; }, [answerAddress]);
  const [savedAnswer, setSavedAnswer] = useState<{ address: AnswerAddress; revision: number; text: string } | null>(null);
  const onSavedChange = useCallback((address: AnswerAddress, saved: { revision: number; text: string } | null) => {
    if (address !== currentAnswerAddress.current) return;
    setSavedAnswer(saved ? { address, ...saved } : null);
  }, []);
  const selectedSavedAnswer = savedAnswer?.address === answerAddress ? savedAnswer : null;
  const gradingAddress = useMemo(() => hasQuestion && !leaving && !removingSlot && runId && !visionBlocksNormalize &&
    (status === "complete" || status === "complete_with_failures") ?
    { subjectId: session.subjectId, sessionId: session.id, runId } : null,
    [session.subjectId, session.id, hasQuestion, leaving, removingSlot, runId, visionBlocksNormalize, status]);
  const grading = useGrading(gradingAddress);
  const [answerBusy, setAnswerBusy] = useState(false);
  const [sideChoice, setSideChoice] = useState<{ key: string; tab: "analysis" | "grading" } | null>(null);
  const sideKey = JSON.stringify([session.id, runId, grading.enabled]);
  const sideTab = sideChoice?.key === sideKey ? sideChoice.tab : grading.enabled ? "grading" : "analysis";
  const selectSideTab = (tab: "analysis" | "grading") => setSideChoice({ key: sideKey, tab });
  const closeAnswer = () => {
    const close = () => setSelection(null);
    if (answerPanel.current) answerPanel.current.requestDiscard(close);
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
      units: analysis.units,
      gradeRows: grading.state?.rows,
      savedAnswer: selectedSavedAnswer,
      runId,
      status,
      selectedUnitId: selectedUnit,
      onSelect: (unitId) => {
        if (unitId === selectedUnit || !analysis.units.some(unit => unit.runId === runId && unit.unitId === unitId)) return;
        const select = () => setSelection({ runId, unitId });
        if (answerPanel.current) answerPanel.current.requestDiscard(select);
        else select();
      },
    };
  }, [hidden, analysis.units, grading.state?.rows, selectedSavedAnswer, runId, status, selectedUnit, leaving, removingSlot]);

  return <div className="question-paper-page">
    <header className="page-bar">
      <div className="page-bar-heading">
        <span className="section-label">{t["session.screen.title"]}</span>
        <h1>{session.name}</h1>
      </div>
      <div className="page-bar-actions">
        <button type="button" className="danger-link" disabled={leaving || removingSlot !== null} onClick={onDelete}>Delete session</button>
        <button type="button" className="secondary-button" disabled={leaving || removingSlot !== null} onClick={onClose}>Close</button>
      </div>
    </header>

    {/* The reason a hidden overlay is hidden, stated once, above the paper. */}
    {hidden === "stale" ? <div className="banner" role="status">{t["overlay.hiddenStale"]}</div> : null}
    {hidden === "not_analysed" ? <div className="banner quiet" role="status">{t["overlay.hiddenNotAnalysed"]}</div> : null}
    {actionError ? <div className="banner error" role="alert">{actionError}</div> : null}

    <div className="session-screen-body" inert={leaving}>
      <div className="question-paper-host">
        <QuestionPaper
          subjectId={subject.id}
          session={session}
          suspendedSlot={removingSlot}
          onError={reportPdfError}
          overlay={overlay}
          composer={answerAddress && selected ? <AnswerPanel ref={answerPanel} key={JSON.stringify(answerAddress)}
            address={answerAddress} unit={selected} hasFormatter={hasFormatter} visionBlocksNormalize={visionBlocksNormalize}
            policyKey={JSON.stringify([subject.settings.schemaId, subject.settings.medium])} close={closeAnswer} grading={grading} onBusyChange={setAnswerBusy} onSavedChange={onSavedChange} />
            : null}
        />
      </div>
      <aside className="session-side-panel">
      {!leaving && analysis.state !== null && <AgentLogPanel subjectId={session.subjectId} sessionId={session.id} language={currentAppLanguage()} />}
      <div className="session-side-tabs" role="tablist" aria-label={t["session.tabs.label"]}>
        {(["analysis", "grading"] as const).map(tab => <button key={tab} type="button" role="tab" id={`session-tab-${tab}`}
          aria-controls={`session-panel-${tab}`} aria-selected={sideTab === tab} tabIndex={sideTab === tab ? 0 : -1}
          onClick={() => selectSideTab(tab)} onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "analysis" : event.key === "End" ? "grading" : tab === "analysis" ? "grading" : "analysis";
            selectSideTab(next);
            document.getElementById(`session-tab-${next}`)?.focus();
          }}>{t[`session.tabs.${tab}`]}</button>)}
      </div>
      <div className="session-tab-panel" role="tabpanel" id="session-panel-analysis" aria-labelledby="session-tab-analysis" hidden={sideTab !== "analysis"}>
      <SessionAnalysisPanel
        session={session}
        analysis={analysis}
        modelLabel={modelLabel}
        blockReason={blockReason}
        hasProvider={true}
        removingSlot={removingSlot}
        onRemoveSlot={removeSlot}
        onError={setActionError}
        onSessionChanged={async () => { setActionError(null); await onSessionChanged(); }}
      />
      </div>
      <div className="session-tab-panel" role="tabpanel" id="session-panel-grading" aria-labelledby="session-tab-grading" hidden={sideTab !== "grading"}>
        <GradingControls grading={grading} busy={!!answerAddress && answerBusy} />
      </div>
      </aside>
    </div>


  </div>;
}
