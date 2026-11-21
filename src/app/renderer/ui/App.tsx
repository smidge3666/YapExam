import { useCallback, useEffect, useMemo, useState } from "react";
import { QuestionPaper } from "./QuestionPaper.js";
import { WindowChrome } from "./WindowChrome.js";
import type {
  AppNotification,
  CustomModel,
  DiscoveredModel,
  ProviderSummary,
  RoleRoutingTable,
  SessionSummary,
  Subject,
  SubjectSettings,
  ThinkingLevelMap,
} from "@shared/types.js";
import { ROLES, THINKING_LEVELS } from "@shared/types.js";
import { useBootstrap, useNotifications } from "./hooks.js";
import { readStored, readStoredNumber, STORAGE_KEYS, writeStored } from "../storage.js";
import { currentAppLanguage, setAppLanguage, type AppLanguage } from "../i18n.js";
import { AnalysisBridge } from "../analysis-bridge.js";

type View = "welcome" | "explorer" | "settings";
type SettingsTab = "appearance" | "providers" | "models";

type Theme = {
  accent: string;
  background: string;
  panel: string;
  text: string;
  muted: string;
};

const DEFAULT_THEME: Theme = {
  accent: "#8e86d8",
  background: "#15171c",
  panel: "#1d2027",
  text: "#e7e8ec",
  muted: "#9196a3",
};

const THEME_KEY = STORAGE_KEYS.theme;
const VIEWER_MARGIN_KEY = STORAGE_KEYS.viewerMargin;

export function App() {
  const bootstrap = useBootstrap();
  const [notifications, dismiss] = useNotifications();

  /**
   * Answer main's page-rasterisation requests for the whole app lifetime (contract §9.1).
   *
   * Mounted once, at the app root, because analysis is not tied to any one screen: a run
   * continues while the user navigates, and the bridge must be listening the whole time.
   * It owns its own PDF.js instance and never touches the visible viewers (owner §4).
   */
  useEffect(() => {
    const bridge = new AnalysisBridge({ harness: window.harness });
    const stop = bridge.start();
    return () => {
      stop();
      bridge.stop();
    };
  }, []);
  const [view, setView] = useState<View>("welcome");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");
  const [theme, setTheme] = useState<Theme>(() => {
    try { return { ...DEFAULT_THEME, ...JSON.parse(readStored(THEME_KEY) ?? "{}") }; }
    catch { return DEFAULT_THEME; }
  });
  const [viewerMargin, setViewerMargin] = useState<number>(() =>
    readStoredNumber(VIEWER_MARGIN_KEY, 48, 0, 300),
  );

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--accent", theme.accent);
    root.style.setProperty("--app-bg", theme.background);
    root.style.setProperty("--panel", theme.panel);
    root.style.setProperty("--text", theme.text);
    root.style.setProperty("--muted", theme.muted);
    writeStored(THEME_KEY, JSON.stringify(theme));
    root.style.setProperty("--viewer-margin", `${viewerMargin}px`);
    writeStored(VIEWER_MARGIN_KEY, String(viewerMargin));
  }, [theme, viewerMargin]);

  if (bootstrap.loading) return <div className="loading">Starting…</div>;
  if (bootstrap.error || !bootstrap.data) return <div className="fatal">{bootstrap.error ?? "Unable to start"}</div>;

  return <Shell
    bootstrap={bootstrap.data}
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

function Shell({ bootstrap, view, setView, settingsTab, setSettingsTab, theme, setTheme, notifications, dismiss, viewerMargin, setViewerMargin }: {
  bootstrap: NonNullable<ReturnType<typeof useBootstrap>["data"]>;
  view: View;
  setView: (view: View) => void;
  settingsTab: SettingsTab;
  setSettingsTab: (tab: SettingsTab) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  notifications: readonly AppNotification[];
  dismiss: (id: string) => void;
  viewerMargin: number;
  setViewerMargin: (value: number) => void;
}) {
  const [providers, setProviders] = useState(bootstrap.providers);
  const [subjects, setSubjects] = useState(bootstrap.subjects);
  const [models, setModels] = useState<Record<string, readonly DiscoveredModel[]>>(() => Object.fromEntries(bootstrap.providers.map((provider) => [provider.id, provider.models])));
  const [roleRouting, setRoleRouting] = useState<RoleRoutingTable>(bootstrap.roleRouting ?? {});
  const [selectedSubject, setSelectedSubject] = useState<string | null>(bootstrap.subjects[0]?.id ?? null);
  const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null);
  const selectSession = (session: SessionSummary | null) => setSelectedSession(session);
  const reportPdfError = useCallback((kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => {
    void window.harness["renderer:log"]({ documentKey: selectedSession ? `${selectedSession.subjectId}/${selectedSession.id}` : "unknown", kind, message, ...(page ? { pageNumber: page } : {}) });
  }, [selectedSession]);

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

  return <>
    <WindowChrome onHome={() => { setView("welcome"); setSelectedSession(null); }} />
    <div className="app-shell">
    <aside className="sidebar">
      <FileExplorer subjects={subjects} selectedSubject={selectedSubject} onSelectSubject={(id) => { setView("explorer"); setSelectedSession(null); setSelectedSubject(id); }} selectedSession={selectedSession} onSelectSession={(session) => { setView("explorer"); if (session) setSelectedSubject(session.subjectId); selectSession(session); }} onSubjects={refresh} />
      <div className="sidebar-bottom">
        <button className={`sidebar-tool ${view === "settings" ? "active" : ""}`} onClick={() => { setView("settings"); setSettingsTab("appearance"); }} title="Settings"><span>⚙</span><span>Settings</span></button>
      </div>
    </aside>
    <main className="main-content">
      {view === "welcome" && <Welcome subjects={subjects} onOpenSubject={(id) => { setView("explorer"); setSelectedSession(null); setSelectedSubject(id); }} />}
      {view === "explorer" && <ExplorerContent subjects={subjects} selectedSubject={selectedSubject} setSelectedSubject={setSelectedSubject} selectedSession={selectedSession} setSelectedSession={setSelectedSession} onSubjects={refresh} reportPdfError={reportPdfError} />}
      {view === "settings" && <Settings tab={settingsTab} setTab={setSettingsTab} theme={theme} setTheme={setTheme} viewerMargin={viewerMargin} setViewerMargin={setViewerMargin} providers={providers} models={models} onModels={onModels} onSaved={refresh} onDeleted={refresh} subjects={subjects} onSubjects={refresh} roleRouting={roleRouting} onRoleRouting={setRoleRouting} onClose={() => { setSettingsTab("appearance"); setView("explorer"); }} />}
    </main>
    <Toasts notifications={notifications} dismiss={dismiss} />
    </div>
  </>;
}

function FileExplorer({ subjects, selectedSubject, onSelectSubject, selectedSession, onSelectSession, onSubjects }: { subjects: readonly Subject[]; selectedSubject: string | null; onSelectSubject: (id: string) => void; selectedSession: SessionSummary | null; onSelectSession: (session: SessionSummary | null) => void; onSubjects: () => Promise<void> }) {
  const selected = selectedSubject;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sessions, setSessions] = useState<Record<string, readonly SessionSummary[]>>({});
  const [showCreate, setShowCreate] = useState(false);
  const [creatingFor, setCreatingFor] = useState<string | null>(null);

  const load = async (id: string) => {
    const result = await window.harness["session:list"]({ subjectId: id });
    if (result.ok) setSessions((current) => ({ ...current, [id]: result.value }));
  };
  const toggle = (id: string) => {
    const next = !expanded[id];
    setExpanded((current) => ({ ...current, [id]: next }));
    if (next) void load(id);
  };

  return <>
    <div className="explorer-heading"><span>SUBJECTS</span><button className="icon-button" onClick={() => setShowCreate(true)} title="New subject" aria-label="New subject">＋</button></div>
    <div className="file-tree">
      {subjects.length === 0 && <div className="tree-empty">No subjects</div>}
      {subjects.map((subject) => <div key={subject.id}>
        {/* The folder name selects the subject; the chevron only expands or
            collapses it, and the trailing control adds a session. */}
        <div className={`tree-row ${selected === subject.id ? "selected" : ""}`}>
          <button type="button" className="tree-toggle" onClick={() => toggle(subject.id)} title={expanded[subject.id] ? "Collapse" : "Expand"} aria-expanded={Boolean(expanded[subject.id])} aria-label={`${expanded[subject.id] ? "Collapse" : "Expand"} ${subject.name}`}><span className="chevron">{expanded[subject.id] ? "⌄" : "›"}</span></button>
          <span className="folder" aria-hidden="true">▰</span>
          <button type="button" className="tree-label" onClick={() => onSelectSubject(subject.id)} title={`Open ${subject.name}`}>{subject.name}</button>
          <button type="button" className="tree-add" onClick={() => { onSelectSubject(subject.id); setCreatingFor(subject.id); }} title="New session" aria-label={`New session in ${subject.name}`}>＋</button>
        </div>
        {expanded[subject.id] && <div className="tree-child">
          {(sessions[subject.id] ?? []).map((session) => <button className={`session-row ${selectedSession?.id === session.id ? "selected" : ""}`} key={session.id} onClick={() => onSelectSession(session)}><span className="file">▱</span>{session.name}</button>)}
        </div>}
      </div>)}
    </div>
    {showCreate && <SubjectDialog close={() => setShowCreate(false)} onCreated={async () => { setShowCreate(false); await onSubjects(); }} />}
    {creatingFor && <SessionDialog subjectId={creatingFor} close={() => setCreatingFor(null)} onCreated={async () => { setCreatingFor(null); await onSubjects(); }} />}
  </>;
}

/**
 * Landing screen. The recent-sessions list is a layout placeholder: nothing is
 * recorded yet, so the section shows dimmed slots instead of fabricated data.
 */
function Welcome({ subjects, onOpenSubject }: { subjects: readonly Subject[]; onOpenSubject: (id: string) => void }) {
  const RECENT_PLACEHOLDER_ROWS = 3;
  return <div className="welcome-page">
    <header className="welcome-hero">
      <div className="eyebrow">WELCOME</div>
      <h1>Practise SPM Paper 2 out loud</h1>
      <p>Open a subject, choose a session, and read the paper. Answers will be graded once a provider is configured.</p>
    </header>
    <section className="welcome-section">
      <div className="welcome-section-heading"><h2>Recent sessions</h2><span>Placeholder</span></div>
      <div className="recent-list" aria-hidden="true">{Array.from({ length: RECENT_PLACEHOLDER_ROWS }, (_, index) => <div className="recent-slot" key={index}><span className="recent-slot-icon" /><span className="recent-slot-line" /><span className="recent-slot-meta" /></div>)}</div>
      <p className="welcome-note">Sessions you open will be listed here.</p>
    </section>
    {subjects.length > 0 && <section className="welcome-section">
      <div className="welcome-section-heading"><h2>Subjects</h2><span>{subjects.length}</span></div>
      <div className="welcome-subjects">{subjects.map((subject) => <button className="welcome-subject" key={subject.id} onClick={() => onOpenSubject(subject.id)}><span className="card-icon">▰</span><strong>{subject.name}</strong><span aria-hidden="true">›</span></button>)}</div>
    </section>}
  </div>;
}

function ExplorerContent({ subjects, selectedSubject, setSelectedSubject, selectedSession, setSelectedSession, onSubjects, reportPdfError }: { subjects: readonly Subject[]; selectedSubject: string | null; setSelectedSubject: (id: string) => void; selectedSession: SessionSummary | null; setSelectedSession: (session: SessionSummary | null) => void; onSubjects: () => Promise<void>; reportPdfError: (kind: import("@shared/types.js").PdfViewerErrorKind, message: string, page?: number) => void }) {
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [showSession, setShowSession] = useState(false);
  const subject = subjects.find((value) => value.id === selectedSubject) ?? null;

  useEffect(() => {
    if (!selectedSubject) return;
    void window.harness["session:list"]({ subjectId: selectedSubject }).then((result) => { if (result.ok) setSessions(result.value); });
  }, [selectedSubject, subjects]);

  const afterViewerUnmount = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const deleteOpenSession = async () => {
    if (!selectedSession) return;
    const deleting = selectedSession;
    setSelectedSession(null);
    await afterViewerUnmount();
    await window.harness["session:delete"]({ subjectId: deleting.subjectId, sessionId: deleting.id });
    await onSubjects();
  };
  const deleteSubject = async () => {
    setSelectedSession(null);
    await afterViewerUnmount();
    await window.harness["subject:delete"]({ subjectId: subject!.id });
    await onSubjects();
  };
  if (!subject) return <div className="empty-page"><span className="empty-icon">⌁</span><h1>No subjects</h1><p>Create a subject from the file explorer.</p></div>;
  if (selectedSession && selectedSession.subjectId === subject.id) return <div className="question-paper-page"><header className="page-heading"><div><div className="eyebrow">QUESTION PAPER</div><h1>{selectedSession.name}</h1></div></header><div className="question-paper-host"><QuestionPaper subjectId={subject.id} session={selectedSession} onError={reportPdfError} headerEnd={<button className="secondary-button" onClick={() => setSelectedSession(null)}>Close</button>} footerStart={<button className="danger-link" onClick={() => void deleteOpenSession()}>Delete session</button>} /></div></div>;
  return <div className="explorer-page">
    <header className="page-heading"><div><div className="eyebrow">SUBJECT</div><h1>{subject.name}</h1></div><div><button className="danger-link" onClick={() => void deleteSubject()}>Delete subject</button><button className="primary-button" onClick={() => setShowSession(true)}>＋ New session</button></div></header>
    <div className="subject-card"><div className="subject-card-icon">▰</div><div><strong>{subject.name}</strong><span>{sessions.length} session{sessions.length === 1 ? "" : "s"}</span></div><button className="secondary-button" onClick={() => setShowSession(true)}>Import PDFs</button></div>
    <div className="sessions-heading"><div><h2>Sessions</h2><span>Question papers and answer schemes</span></div></div>
    {sessions.length === 0 ? <div className="empty-section"><span className="empty-icon">▤</span><strong>No sessions yet</strong><span>Import a question paper and answer scheme to create a session.</span><button className="secondary-button" onClick={() => setShowSession(true)}>Import PDFs</button></div> : <div className="session-cards">{sessions.map((session) => <button className="session-card" key={session.id} onClick={() => setSelectedSession(session)}><span className="card-icon">▤</span><span><strong>{session.name}</strong><small>{session.schemePdf ? "Question + scheme ready" : "Question paper only"}</small></span><span>›</span></button>)}</div>}
    {showSession && <SessionDialog subjectId={subject.id} close={() => setShowSession(false)} onCreated={async () => { setShowSession(false); await onSubjects(); }} />}
  </div>;
}

function SubjectDialog({ close, onCreated }: { close: () => void; onCreated: () => Promise<void> }) {
  const [name, setName] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const create = async () => { setBusy(true); const result = await window.harness["subject:create"]({ name, settings: { medium: "BM", schemaId: null, customModels: [], roleOverrides: {} } }); setBusy(false); if (result.ok) await onCreated(); else setError(result.error.message); };
  return <div className="modal-backdrop"><div className="modal small-modal"><div className="modal-header"><div><div className="eyebrow">NEW SUBJECT</div><h2>Create folder</h2></div><button className="close-button" onClick={close}>×</button></div><label className="field">Subject name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Biology (SPM)" /></label>{error && <div className="inline-error">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={busy || !name.trim()} onClick={() => void create()}>{busy ? "Creating…" : "Create subject"}</button></div></div></div>;
}

function SubjectDetail({ subject, sessions, onSubjects, onSession }: { subject: Subject; sessions: readonly SessionSummary[]; onSubjects: () => Promise<void>; onSession: (session: SessionSummary) => void }) {
  const [settings, setSettings] = useState(subject.settings); const [name, setName] = useState(subject.name); const [showSession, setShowSession] = useState(false);
  const saveSettings = async (next: SubjectSettings) => { const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: next }); if (result.ok) { setSettings(result.value.settings); await onSubjects(); } };
  const rename = async () => { if (name.trim() && name !== subject.name) { await window.harness["subject:rename"]({ subjectId: subject.id, name }); await onSubjects(); } };
  const remove = async () => { await window.harness["subject:delete"]({ subjectId: subject.id }); await onSubjects(); };
  return <div className="subject-detail"><div className="detail-heading"><div><div className="eyebrow">SUBJECT</div><div className="title-edit"><input value={name} onChange={(event) => setName(event.target.value)} onBlur={() => void rename()} /></div></div><button className="danger-link" onClick={() => void remove()}>Delete</button></div><div className="settings-section"><h3>Subject settings</h3><div className="settings-row"><label>Answer medium<span>Language for normalized answers</span></label><div className="segmented">{["BM", "DLP"].map((medium) => <button className={settings.medium === medium ? "selected" : ""} key={medium} onClick={() => void saveSettings({ ...settings, medium: medium as "BM" | "DLP" })}>{medium}</button>)}</div></div><div className="settings-row"><label>Active schema<span>Schema files are editable Markdown</span></label><select value={settings.schemaId ?? ""} onChange={(event) => void saveSettings({ ...settings, schemaId: event.target.value || null })}><option value="">No schema selected</option><option value="spm-science">Spm Science</option><option value="spm-sejarah">Spm Sejarah</option><option value="generic-keyword">Generic Keyword</option></select></div></div><div className="sessions-heading"><div><h2>Sessions</h2><span>{sessions.length} imported paper{sessions.length === 1 ? "" : "s"}</span></div><button className="primary-button" onClick={() => setShowSession(true)}>＋ New session</button></div>{sessions.length === 0 ? <div className="empty-section"><span className="empty-icon">▤</span><strong>No sessions yet</strong><span>Import a question paper and answer scheme to create one.</span></div> : <div className="session-cards">{sessions.map((session) => <button className="session-card" key={session.id} onClick={() => onSession(session)}><span className="card-icon">▤</span><span><strong>{session.name}</strong><small>{session.schemePdf ? "Question + scheme ready" : "Question paper only"}</small></span><span>›</span></button>)}</div>}{showSession && <SessionDialog subjectId={subject.id} close={() => setShowSession(false)} onCreated={async () => { setShowSession(false); await onSubjects(); }} />}</div>;
}

function SessionDialog({ subjectId, close, onCreated }: { subjectId: string; close: () => void; onCreated: () => Promise<void> }) {
  const [name, setName] = useState(""); const [question, setQuestion] = useState<{ selectionId: string; fileName: string } | null>(null); const [scheme, setScheme] = useState<{ selectionId: string; fileName: string } | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const choose = async (slot: "question" | "scheme") => { const result = await window.harness["session:pickPdf"]({ slot }); if (result.ok && result.value) slot === "question" ? setQuestion(result.value) : setScheme(result.value); else if (!result.ok) setError(result.error.message); };
  const create = async () => { setBusy(true); const result = await window.harness["session:create"]({ subjectId, name, pdfs: question && scheme ? [{ slot: "question", selectionId: question.selectionId }, { slot: "scheme", selectionId: scheme.selectionId }] : [] }); setBusy(false); if (result.ok) await onCreated(); else setError(result.error.message); };
  return <div className="modal-backdrop"><div className="modal"><div className="modal-header"><div><div className="eyebrow">NEW SESSION</div><h2>Import paper pair</h2></div><button className="close-button" onClick={close}>×</button></div><label className="field">Session name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. 2023 Trial Paper 2" /></label><div className="pdf-slots"><PdfSlotButton label="Question paper" value={question?.fileName} onClick={() => void choose("question")} /><PdfSlotButton label="Answer scheme" value={scheme?.fileName} onClick={() => void choose("scheme")} /></div><p className="hint">Choose each PDF explicitly. Files are copied into this session folder; originals are unchanged.</p>{error && <div className="inline-error">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={busy || !name.trim() || !question || !scheme} onClick={() => void create()}>{busy ? "Importing…" : "Create session"}</button></div></div></div>;
}
function PdfSlotButton({ label, value, onClick }: { label: string; value?: string; onClick: () => void }) { return <button className={`pdf-slot ${value ? "chosen" : ""}`} onClick={onClick}><span className="pdf-icon">PDF</span><span><strong>{label}</strong><small>{value ?? "Choose a PDF…"}</small></span><span className="slot-action">{value ? "Change" : "Choose"}</span></button>; }

function Settings({ tab, setTab, theme, setTheme, viewerMargin, setViewerMargin, providers, models, onModels, onSaved, onDeleted, subjects, onSubjects, roleRouting, onRoleRouting, onClose }: { tab: SettingsTab; setTab: (tab: SettingsTab) => void; theme: Theme; setTheme: (theme: Theme) => void; viewerMargin: number; setViewerMargin: (value: number) => void; providers: readonly ProviderSummary[]; models: Record<string, readonly DiscoveredModel[]>; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void>; subjects: readonly Subject[]; onSubjects: () => Promise<void>; roleRouting: RoleRoutingTable; onRoleRouting: (routing: RoleRoutingTable) => void; onClose: () => void }) {
  const update = (key: keyof Theme, value: string) => setTheme({ ...theme, [key]: value });
  return <div className="settings-page" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}><header className="page-heading"><div><div className="eyebrow">SETTINGS</div><h1>Settings</h1></div><button className="secondary-button" onClick={onClose} title="Close settings">✕ Close</button></header><div className="settings-nav"><button className={`settings-nav-item ${tab === "appearance" ? "active" : ""}`} onClick={() => setTab("appearance")}>Appearance</button><button className={`settings-nav-item ${tab === "providers" ? "active" : ""}`} onClick={() => setTab("providers")}>Providers <span>{providers.length}</span></button><button className={`settings-nav-item ${tab === "models" ? "active" : ""}`} onClick={() => setTab("models")}>Models</button></div>{tab === "appearance" && <section className="settings-card"><div><h2>Appearance</h2><p>Adjust the shell colors and viewer layout. Changes are saved locally on this device.</p></div><div className="color-controls"><ColorControl label="Accent" value={theme.accent} onChange={(value) => update("accent", value)} /><ColorControl label="Background" value={theme.background} onChange={(value) => update("background", value)} /><ColorControl label="Panel" value={theme.panel} onChange={(value) => update("panel", value)} /><ColorControl label="Text" value={theme.text} onChange={(value) => update("text", value)} /></div><label className="field margin-control"><span>Viewer margin <span className="field-note">Space around the PDF viewer (px)</span></span><div className="margin-control-row"><input type="range" min={0} max={300} value={viewerMargin} onChange={(event) => setViewerMargin(Number(event.target.value))} /><code>{viewerMargin}px</code></div></label><div className="theme-presets"><span>Presets</span><button onClick={() => setTheme(DEFAULT_THEME)}>Neutral</button><button onClick={() => setTheme({ ...DEFAULT_THEME, accent: "#7aa6a0", background: "#151a19", panel: "#1d2423" })}>Sage</button><button onClick={() => setTheme({ ...DEFAULT_THEME, accent: "#b58c74", background: "#1b1716", panel: "#29201d" })}>Clay</button></div></section>}{tab === "providers" && <Providers providers={providers} models={models} onModels={onModels} onSaved={onSaved} onDeleted={onDeleted} />}{tab === "models" && <ModelSelection subjects={subjects} providers={providers} roleRouting={roleRouting} onRoleRouting={onRoleRouting} onSubjects={onSubjects} />}</div>;
}
function ColorControl({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) { return <label className="color-control"><span>{label}</span><input type="color" value={value} onChange={(event) => onChange(event.target.value)} /><code>{value}</code></label>; }

function Providers({ providers, models, onModels, onSaved, onDeleted }: { providers: readonly ProviderSummary[]; models: Record<string, readonly DiscoveredModel[]>; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(providers[0]?.id ?? null);
  const [showForm, setShowForm] = useState(true);
  useEffect(() => {
    if (!showForm) setShowForm(providers.length > 0 || editing === null);
    if (editing && !providers.some((provider) => provider.id === editing)) setEditing(providers[0]?.id ?? null);
  }, [providers, editing, showForm]);
  const selected = providers.find((provider) => provider.id === editing);
  const count = (provider: ProviderSummary) => (models[provider.id]?.length ?? provider.models.length) + (provider.manualModelIds?.length ?? 0);
  return <div className="providers-layout"><section className="panel provider-list"><div className="panel-header"><div><div className="eyebrow">SETTINGS</div><h2>Providers</h2></div><button className="icon-button" onClick={() => { setEditing(null); setShowForm(true); }} title="Add provider">＋</button></div>{providers.length === 0 ? <Empty icon="◈" title="Discover models from an OpenAI-compatible endpoint." body="Add a provider, test the connection, and save it." /> : providers.map((provider) => <button className={`provider-row ${editing === provider.id ? "selected" : ""}`} key={provider.id} onClick={() => { setEditing(provider.id); setShowForm(true); }}><span className="provider-avatar">{provider.label.slice(0, 1).toUpperCase()}</span><span><strong>{provider.label}</strong><small>{provider.baseUrl}</small></span><span className="provider-model-count">{count(provider)} models</span></button>)}</section>{showForm ? <ProviderForm key={editing ?? "new"} provider={selected} models={selected ? (models[selected.id] ?? selected.models ?? []) : []} onModels={onModels} onSaved={async (savedId) => { await onSaved(); if (savedId) setEditing(savedId); }} onDeleted={async () => { await onDeleted(); setEditing(null); }} /> : <Empty icon="◈" title="Select a provider" body="Choose a provider or add a new one." />}</div>;
}

function ProviderForm({ provider, models, onModels, onSaved, onDeleted }: { provider?: ProviderSummary; models: readonly DiscoveredModel[]; onModels: (id: string, values: readonly DiscoveredModel[]) => void; onSaved: (savedId?: string) => Promise<void>; onDeleted: () => Promise<void> }) {
  const [label, setLabel] = useState(provider?.label ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [map, setMap] = useState<ThinkingLevelMap>({});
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
  return <section className="panel provider-form"><div className="panel-header"><div><div className="eyebrow">{provider ? "EDIT PROVIDER" : "NEW PROVIDER"}</div><h2>{provider ? provider.label : "Add provider"}</h2></div></div><label className="field">Provider label<input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. OpenRouter" /></label><label className="field">Base URL<input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" /></label><label className="field">API key {provider?.hasKey && <span className="field-note">Key already stored · leave blank to keep it</span>}<input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={provider?.hasKey ? "••••••••" : "Optional for local endpoints"} autoComplete="new-password" /></label><div className="storage-note"><span>♢</span><span>Key stays in the main process and is stored using your OS credential store.</span></div><label className="field">Manual model ID<span className="field-note">Add a model ID even if discovery does not return it</span><div className="test-area"><input value={manualModelInput} onChange={(event) => setManualModelInput(event.target.value)} placeholder="e.g. my-model-id" /><button className="secondary-button" type="button" disabled={!manualModelInput.trim()} onClick={addManualModel}>Add model</button></div></label>{manualOnly.length > 0 && <div className="models"><div className="section-title-line"><h3>Manual models</h3><span className="muted">{manualOnly.length}</span></div>{manualOnly.map((id) => <div className="custom-model-row" key={id}><div><strong>{id}</strong><small>typed manually</small></div><button className="danger-link" type="button" onClick={() => removeManualModel(id)}>Remove</button></div>)}</div>}<div className="test-area"><button className="secondary-button" disabled={busy || !baseUrl} onClick={() => void test()}>{busy ? "Testing…" : "Test & discover"}</button>{status && <span className="test-status">{status}</span>}</div>{found.length > 0 && <div className="models"><div className="section-title-line"><h3>Discovered models</h3><span className="muted">{found.length}</span></div>{found.map((model) => <ModelThinkingRow key={model.id} model={model} value={policy(model.id)} onChange={(next) => setPolicy(model.id, next)} />)}</div>}<div className="form-actions"><button className="primary-button" disabled={busy || !label || !baseUrl} onClick={() => void save()}>{busy ? "Saving…" : "Save provider"}</button>{provider && <button className="danger-link" onClick={() => void del()}>Delete provider</button>}</div></section>;
}

function ModelThinkingRow({ model, value, onChange }: { model: DiscoveredModel; value: import("@shared/types.js").ModelThinkingPolicy; onChange: (value: import("@shared/types.js").ModelThinkingPolicy) => void }) {
  const custom = value.mode === "custom";
  const meta = [
    model.contextLength != null ? `${model.contextLength.toLocaleString()} context` : "context unknown",
    model.ownedBy ? `owner: ${model.ownedBy}` : null,
    model.inputModalities.length > 0 ? `modalities: ${model.inputModalities.join(", ")}` : null,
  ].filter(Boolean).join(" · ");
  return <details className="model-thinking-row"><summary><span>◉</span><strong>{model.id}</strong><small>{meta}</small><select value={value.mode} onClick={(event) => event.stopPropagation()} onChange={(event) => onChange(event.target.value === "reported" ? { mode: "reported" } : { mode: "custom", levels: {} })}><option value="reported">Use reported</option><option value="custom">Custom</option></select></summary>{custom && <div className="model-levels">{THINKING_LEVELS.map((level) => { const entry = value.levels[level] ?? { enabled: false, value: "" }; return <label key={level}><span>{level}</span><input type="checkbox" checked={entry.enabled} onChange={(event) => onChange({ mode: "custom", levels: { ...value.levels, [level]: { ...entry, enabled: event.target.checked } } })} /><input value={entry.value} placeholder="provider value" onChange={(event) => onChange({ mode: "custom", levels: { ...value.levels, [level]: { ...entry, value: event.target.value } } })} /></label>; })}</div>}</details>;
}

function ModelSelection({ subjects, providers, roleRouting, onRoleRouting, onSubjects }: { subjects: readonly Subject[]; providers: readonly ProviderSummary[]; roleRouting: RoleRoutingTable; onRoleRouting: (routing: RoleRoutingTable) => void; onSubjects: () => Promise<void> }) {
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
  const customOptions = subjects.flatMap((subject) => (subject.settings.customModels ?? []).map((model) => ({
    value: `${model.providerId}:${model.modelId}`,
    label: `${subject.name} / ${providerLabel(model.providerId)} / ${model.modelId} (custom)`,
    thinkingLevel: model.thinkingLevel,
  })));
  const modelLabel = (model: { providerId: string; modelId: string }) => `${providerLabel(model.providerId)} / ${model.modelId}`;

  const saveRouting = async (routing: RoleRoutingTable) => {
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
      const custom = customOptions.find((option) => option.value === value);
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
    const customModel = { providerId, modelId, thinkingLevel: customThinking };
    const customModels = (subject.settings.customModels ?? []).some((m) => m.providerId === providerId && m.modelId === modelId)
      ? (subject.settings.customModels ?? []).map((m) => m.providerId === providerId && m.modelId === modelId ? customModel : m)
      : [...(subject.settings.customModels ?? []), customModel];
    const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { ...subject.settings, customModels } });
    if (result.ok) { await onSubjects(); setAdding(null); setCustomModelValue(""); setCustomThinking("off"); }
  };
  const removeCustom = async (subject: Subject, index: number) => {
    const customModels = (subject.settings.customModels ?? []).filter((_, i) => i !== index);
    const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: { ...subject.settings, customModels } });
    if (result.ok) await onSubjects();
  };

  return <section className="model-selection"><div className="page-heading"><div><div className="eyebrow">SETTINGS</div><h1>Model selection</h1></div></div><p className="selection-intro">Assign models and thinking levels to roles for later model-backed tasks. These assignments are universal across subjects. Use ＋ to add a subject model selection (model ID and thinking level).</p>
    <div className="role-routing-card"><div className="role-routing-header"><h2>Roles</h2><span>Universal</span></div><div className="routing-columns"><span>Role</span><span>Model ID</span><span>Thinking level</span></div>
      {ROLES.map((role) => {
        const routing = roleRouting[role];
        const selected = routing?.model;
        const current = selected ? `${selected.providerId}:${selected.modelId}` : "";
        const thinking = routing?.thinking.kind === "preset" ? routing.thinking.level : "off";
        return <div className="routing-row routing-row-3" key={role}><span className="routing-role">{role}</span>
          <select value={current} onChange={(event) => void setRoleModel(role, event.target.value)}><option value="">Unassigned</option>{providerOptions.map((option) => <option key={`p:${option.value}`} value={option.value}>{option.label}</option>)}{customOptions.length > 0 && <optgroup label="Subject selections">{customOptions.map((option) => <option key={`c:${option.label}:${option.value}`} value={option.value}>{option.label}</option>)}</optgroup>}</select>
          <select value={thinking} disabled={!selected} onChange={(event) => void setRoleThinking(role, event.target.value as import("@shared/types.js").ThinkingLevel)}>{THINKING_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}</select>
        </div>;
      })}
    </div>
    {subjects.length === 0 ? <Empty icon="◌" title="No subjects yet" body="Create a subject to add custom model selections for it." /> : subjects.map((subject) => <div className="role-routing-card subject-model-card" key={subject.id}><div className="role-routing-header"><h2>{subject.name}</h2><button className="icon-button" title="Add model selection" onClick={() => { setAdding(adding === subject.id ? null : subject.id); setCustomModelValue(""); setCustomThinking("off"); }}>＋</button></div><p className="card-note">Subject model selections (model ID and thinking level). These can be chosen when assigning roles.</p>{(subject.settings.customModels ?? []).length === 0 && adding !== subject.id && <div className="muted">No model selections added.</div>}{(subject.settings.customModels ?? []).map((model, index) => <div className="custom-model-row" key={`${model.providerId}:${model.modelId}:${index}`}><div><strong>{modelLabel(model)}</strong><small>{model.thinkingLevel}</small></div><button className="danger-link" onClick={() => void removeCustom(subject, index)}>Remove</button></div>)}{adding === subject.id && <div className="custom-model-form"><div className="custom-model-fields"><label><span>Model ID</span><select value={customModelValue} onChange={(event) => setCustomModelValue(event.target.value)}><option value="">Select model…</option>{providerOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label><span>Thinking level</span><select value={customThinking} onChange={(event) => setCustomThinking(event.target.value as import("@shared/types.js").ThinkingLevel)}>{THINKING_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}</select></label></div><div className="custom-model-actions"><button className="secondary-button" onClick={() => setAdding(null)}>Cancel</button><button className="primary-button" disabled={!customModelValue} onClick={() => void addCustom(subject)}>Add model</button></div></div>}</div>)}
  </section>;
}

function Empty({ icon, title, body }: { icon: string; title: string; body: string }) { return <div className="empty"><span className="empty-icon">{icon}</span><strong>{title}</strong><span>{body}</span></div>; }
function Toasts({ notifications, dismiss }: { notifications: readonly AppNotification[]; dismiss: (id: string) => void }) { return <div className="toasts">{notifications.map((notification) => <div className={`toast ${notification.severity}`} key={notification.id}><span>{notification.severity === "error" ? "!" : "i"}</span><div><strong>{notification.title}</strong><p>{notification.message}</p></div><button onClick={() => dismiss(notification.id)}>×</button></div>)}</div>; }
