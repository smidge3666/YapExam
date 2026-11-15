import { useMemo, useState } from "react";
import type { ProviderInput, SubjectSettings, PdfSlot, Subject, SessionSummary, ThinkingLevelMap } from "@shared/types.js";
import { ROLES, THINKING_LEVELS } from "@shared/types.js";
import { useBootstrap, useIpc, useNotifications } from "./hooks.js";

export function App() {
  const bootstrap = useBootstrap();
  const [notifications, dismiss] = useNotifications();
  const [section, setSection] = useState<"workspace" | "providers">("workspace");
  if (bootstrap.loading) return <div className="loading">Starting workspace…</div>;
  if (bootstrap.error || !bootstrap.data) return <div className="fatal">{bootstrap.error ?? "Unable to start"}</div>;
  return <Shell bootstrap={bootstrap.data} section={section} setSection={setSection} notifications={notifications} dismiss={dismiss} />;
}

function Shell({ bootstrap, section, setSection, notifications, dismiss }: {
  bootstrap: NonNullable<ReturnType<typeof useBootstrap>["data"]>;
  section: "workspace" | "providers";
  setSection: (value: "workspace" | "providers") => void;
  notifications: readonly import("@shared/types.js").AppNotification[];
  dismiss: (id: string) => void;
}) {
  const [providers, setProviders] = useState(bootstrap.providers);
  const [subjects, setSubjects] = useState(bootstrap.subjects);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(subjects[0]?.id ?? null);
  const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null);
  const [readOnly, setReadOnly] = useState(bootstrap.workspace.readOnly);
  const [models, setModels] = useState<Record<string, readonly import("@shared/types.js").DiscoveredModel[]>>({});

  const refresh = async () => {
    const p = await window.harness["provider:list"](undefined);
    const s = await window.harness["subject:list"](undefined);
    if (p.ok) { setProviders(p.value); setReadOnly(p.value.length === 0); }
    if (s.ok) setSubjects(s.value);
  };

  const onProviderSaved = async () => { await refresh(); setSection("providers"); };
  const onModels = (id: string, values: readonly import("@shared/types.js").DiscoveredModel[]) => setModels((m) => ({ ...m, [id]: values }));

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">✦</span><div><strong>SPM Grader</strong><small>Practice workspace</small></div></div>
      <div className="side-section-title">WORKSPACE</div>
      <button className={`nav-button ${section === "workspace" ? "active" : ""}`} onClick={() => setSection("workspace")}><span>⌂</span> Subjects</button>
      <button className={`nav-button ${section === "providers" ? "active" : ""}`} onClick={() => setSection("providers")}><span>◈</span> Providers <em>{providers.length}</em></button>
      <div className="sidebar-footer"><span className={`status-dot ${readOnly ? "off" : "on"}`} />{readOnly ? "Read-only workspace" : "Workspace ready"}<small>Pi Durable {bootstrap.durableVersion}</small></div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div><div className="eyebrow">PRACTICE PAPER GRADER</div><h1>{section === "workspace" ? "Subjects" : "Model providers"}</h1></div><div className="top-meta">Phase 1 <span className="phase-pill">Shell</span></div></header>
      {readOnly && <div className="read-only-banner"><span className="banner-icon">!</span><div><strong>Add a provider to unlock your workspace</strong><span>Subjects and sessions are read-only until at least one provider is configured.</span></div><button onClick={() => setSection("providers")}>Add provider <span>→</span></button></div>}
      {section === "workspace" ? <Workspace subjects={subjects} selectedSubject={selectedSubject} selectedSession={selectedSession} setSelectedSubject={setSelectedSubject} setSelectedSession={setSelectedSession} readOnly={readOnly} onSubjects={refresh} /> : <Providers providers={providers} models={models} onModels={onModels} onSaved={onProviderSaved} onDeleted={refresh} />}
    </main>
    <Toasts notifications={notifications} dismiss={dismiss} />
  </div>;
}

function Workspace({ subjects, selectedSubject, selectedSession, setSelectedSubject, setSelectedSession, readOnly, onSubjects }: { subjects: readonly Subject[]; selectedSubject: string | null; selectedSession: SessionSummary | null; setSelectedSubject: (id: string | null) => void; setSelectedSession: (session: SessionSummary | null) => void; readOnly: boolean; onSubjects: () => Promise<void> }) {
  const [showCreate, setShowCreate] = useState(false);
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const subject = subjects.find((s) => s.id === selectedSubject) ?? null;
  const loadSessions = async (id: string) => { const result = await window.harness["session:list"]({ subjectId: id }); if (result.ok) setSessions(result.value); };
  const selectSubject = (id: string) => { setSelectedSubject(id); setSelectedSession(null); void loadSessions(id); };
  return <div className="workspace-grid">
    <section className="panel explorer-panel"><div className="panel-header"><div><div className="eyebrow">EXPLORER</div><h2>Subjects</h2></div><button className="icon-button" disabled={readOnly} onClick={() => setShowCreate(true)} title="Create subject">＋</button></div>
      {subjects.length === 0 ? <Empty icon="⌁" title="No subjects yet" body={readOnly ? "Add a provider to create your first subject." : "Create a subject to begin."} /> : <div className="tree">{subjects.map((s) => <div key={s.id}><button className={`tree-row ${s.id === selectedSubject ? "selected" : ""}`} onClick={() => selectSubject(s.id)}><span className="chevron">{s.id === selectedSubject ? "⌄" : "›"}</span><span className="folder">▰</span><span>{s.name}</span><span className="count">{s.sessionCount}</span></button>{s.id === selectedSubject && <div className="tree-child"><div className="tree-label">SETTINGS <span>⚙</span></div><div className="tree-label">SESSIONS <span>＋</span></div>{sessions.map((session) => <button key={session.id} className={`session-row ${selectedSession?.id === session.id ? "selected" : ""}`} onClick={() => setSelectedSession(session)}><span className="file">▱</span>{session.name}</button>)}</div>}</div>)}</div>}
    </section>
    <section className="panel detail-panel">{subject ? <SubjectDetail subject={subject} sessions={sessions} readOnly={readOnly} showCreate={showCreate} setShowCreate={setShowCreate} onSubjects={onSubjects} onSession={(session) => setSelectedSession(session)} /> : <Empty icon="◫" title="Select a subject" body="Choose a subject from the explorer to see its settings and sessions." />}</section>
  </div>;
}

function SubjectDetail({ subject, sessions, readOnly, showCreate, setShowCreate, onSubjects, onSession }: { subject: Subject; sessions: readonly SessionSummary[]; readOnly: boolean; showCreate: boolean; setShowCreate: (v: boolean) => void; onSubjects: () => Promise<void>; onSession: (s: SessionSummary) => void }) {
  const [settings, setSettings] = useState(subject.settings);
  const [name, setName] = useState(subject.name);
  const saveSettings = async (next: SubjectSettings) => { const result = await window.harness["subject:updateSettings"]({ subjectId: subject.id, settings: next }); if (result.ok) { setSettings(result.value.settings); await onSubjects(); } };
  const rename = async () => { if (name.trim() && name !== subject.name) { await window.harness["subject:rename"]({ subjectId: subject.id, name }); await onSubjects(); } };
  const del = async () => { await window.harness["subject:delete"]({ subjectId: subject.id }); await onSubjects(); };
  return <><div className="detail-heading"><div><div className="eyebrow">SUBJECT</div><div className="title-edit"><input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void rename()} /><span>↗</span></div></div><button className="danger-link" onClick={() => void del()}>Delete subject</button></div><div className="settings-section"><h3>Subject settings</h3><div className="settings-row"><label>Answer medium<span>Language used for normalized answers</span></label><div className="segmented">{["BM", "DLP"].map((m) => <button key={m} disabled={readOnly} className={settings.medium === m ? "selected" : ""} onClick={() => void saveSettings({ ...settings, medium: m as "BM" | "DLP" })}>{m === "DLP" ? "DLP · English" : "BM · Bahasa Melayu"}</button>)}</div></div><div className="settings-row"><label>Active schema<span>Phase 1 lists schemas; parsing begins in Phase 3</span></label><select disabled={readOnly} value={settings.schemaId ?? ""} onChange={(e) => void saveSettings({ ...settings, schemaId: e.target.value || null })}><option value="">No schema selected</option><option value="spm-science">Spm Science · skeleton</option><option value="spm-sejarah">Spm Sejarah · skeleton</option><option value="generic-keyword">Generic Keyword · skeleton</option></select></div></div><div className="settings-section"><div className="section-title-line"><h3>Role routing</h3><span className="muted">No default models</span></div><div className="roles">{ROLES.map((role) => <div className="role-row" key={role}><span className="role-name">{role}</span><span className="unassigned">Unassigned</span><span className="role-chevron">›</span></div>)}</div></div><div className="sessions-heading"><div><h3>Sessions</h3><span>{sessions.length} imported paper{sessions.length === 1 ? "" : "s"}</span></div><button className="primary-button" disabled={readOnly} onClick={() => setShowCreate(true)}>＋ New session</button></div>{sessions.length === 0 ? <Empty icon="▤" title="No sessions" body="Import a question paper and answer scheme to create one." /> : <div className="session-cards">{sessions.map((s) => <button key={s.id} className="session-card" onClick={() => onSession(s)}><span className="card-icon">▤</span><span><strong>{s.name}</strong><small>{s.pairing === "paired" ? "Question + scheme ready" : s.pairingNote}</small></span><span>›</span></button>)}</div>}{showCreate && <SessionDialog subjectId={subject.id} close={() => setShowCreate(false)} onCreated={async () => { setShowCreate(false); await onSubjects(); }} />}</>;
}

function SessionDialog({ subjectId, close, onCreated }: { subjectId: string; close: () => void; onCreated: () => Promise<void> }) {
  const [name, setName] = useState(""); const [question, setQuestion] = useState<{ selectionId: string; fileName: string } | null>(null); const [scheme, setScheme] = useState<{ selectionId: string; fileName: string } | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const choose = async (slot: PdfSlot) => { const r = await window.harness["session:pickPdf"]({ slot }); if (r.ok && r.value) slot === "question" ? setQuestion(r.value) : setScheme(r.value); else if (!r.ok) setError(r.error.message); };
  const create = async () => { setBusy(true); const r = await window.harness["session:create"]({ subjectId, name, pdfs: question && scheme ? [{ slot: "question", selectionId: question.selectionId }, { slot: "scheme", selectionId: scheme.selectionId }] : [] }); setBusy(false); if (r.ok) await onCreated(); else setError(r.error.message); };
  return <div className="modal-backdrop"><div className="modal"><div className="modal-header"><div><div className="eyebrow">NEW SESSION</div><h2>Import paper pair</h2></div><button className="close-button" onClick={close}>×</button></div><label className="field">Session name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 2023 Trial Paper 2" /></label><div className="pdf-slots"><PdfSlotButton label="Question paper" value={question?.fileName} onClick={() => void choose("question")} /><PdfSlotButton label="Answer scheme" value={scheme?.fileName} onClick={() => void choose("scheme")} /></div><p className="hint">Choose each PDF explicitly. Files are copied into this session folder; your originals are unchanged.</p>{error && <div className="inline-error">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={busy || !name.trim() || !question || !scheme} onClick={() => void create()}>{busy ? "Importing…" : "Create session"}</button></div></div></div>;
}
function PdfSlotButton({ label, value, onClick }: { label: string; value?: string; onClick: () => void }) { return <button className={`pdf-slot ${value ? "chosen" : ""}`} onClick={onClick}><span className="pdf-icon">PDF</span><span><strong>{label}</strong><small>{value ?? "Choose a PDF…"}</small></span><span className="slot-action">{value ? "Change" : "Choose"}</span></button>; }

function Providers({ providers, models, onModels, onSaved, onDeleted }: { providers: readonly import("@shared/types.js").ProviderSummary[]; models: Record<string, readonly import("@shared/types.js").DiscoveredModel[]>; onModels: (id: string, values: readonly import("@shared/types.js").DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null); const [showForm, setShowForm] = useState(providers.length === 0);
  return <div className="providers-layout"><section className="panel provider-list"><div className="panel-header"><div><div className="eyebrow">CONFIGURATION</div><h2>Providers</h2></div><button className="icon-button" onClick={() => { setEditing(null); setShowForm(true); }}>＋</button></div><p className="panel-intro">Connect an OpenAI-compatible endpoint. Keys are stored using the OS keychain and never sent to the renderer.</p>{providers.length === 0 ? <Empty icon="◈" title="No providers" body="Add one to unlock the workspace." /> : providers.map((p) => <button className={`provider-row ${editing === p.id ? "selected" : ""}`} key={p.id} onClick={() => { setEditing(p.id); setShowForm(true); }}><span className="provider-avatar">{p.label.slice(0, 1).toUpperCase()}</span><span><strong>{p.label}</strong><small>{p.baseUrl}</small></span><span className="provider-model-count">{models[p.id]?.length ?? p.lastDiscovery?.modelCount ?? 0} models</span></button>)}</section>{showForm ? <ProviderForm provider={providers.find((p) => p.id === editing)} models={models[editing ?? ""] ?? []} onModels={(v) => editing && onModels(editing, v)} onSaved={onSaved} onDeleted={onDeleted} /> : <Empty icon="◈" title="Select a provider" body="Choose a provider or add a new one." />}</div>;
}

function ProviderForm({ provider, models, onModels, onSaved, onDeleted }: { provider?: import("@shared/types.js").ProviderSummary; models: readonly import("@shared/types.js").DiscoveredModel[]; onModels: (values: readonly import("@shared/types.js").DiscoveredModel[]) => void; onSaved: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [label, setLabel] = useState(provider?.label ?? ""); const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? ""); const [apiKey, setApiKey] = useState(""); const [map, setMap] = useState<ThinkingLevelMap>(provider?.thinkingLevelMap ?? {}); const [status, setStatus] = useState(""); const [busy, setBusy] = useState(false);
  const test = async () => { setBusy(true); const result = await window.harness["provider:test"](provider ? { kind: "saved", providerId: provider.id } : { kind: "draft", baseUrl, apiKey: apiKey || null }); setBusy(false); if (result.ok) { onModels(result.value.models); setStatus(`${result.value.models.length} models found in ${result.value.latencyMs}ms`); } else setStatus(result.error.message); };
  const save = async () => {
    setBusy(true);
    const result = await window.harness["provider:save"]({ id: provider?.id ?? null, label, baseUrl, apiKey: apiKey || null, thinkingLevelMap: map });
    if (!result.ok) { setBusy(false); setStatus(result.error.message); return; }
    // Spec §20: saving a provider immediately attempts discovery. The explicit
    // Test button remains useful for retrying without changing metadata.
    const discovered = await window.harness["provider:test"]({ kind: "saved", providerId: result.value.id });
    if (discovered.ok && discovered.value.ok) {
      onModels(discovered.value.models);
      setStatus(`${discovered.value.models.length} models found in ${discovered.value.latencyMs}ms`);
    } else {
      setStatus(discovered.ok ? (discovered.value.error?.message ?? "Discovery failed") : discovered.error.message);
    }
    setBusy(false);
    await onSaved();
  };
  const del = async () => { if (provider) { await window.harness["provider:delete"]({ providerId: provider.id }); await onDeleted(); } };
  return <section className="panel provider-form"><div className="panel-header"><div><div className="eyebrow">{provider ? "EDIT PROVIDER" : "NEW PROVIDER"}</div><h2>{provider ? provider.label : "Add provider"}</h2></div></div><p className="panel-intro">Any OpenAI-compatible API works. There are no shipped providers or default models.</p><label className="field">Provider label<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. OpenRouter, Local Ollama" /></label><label className="field">Base URL<input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" /></label><label className="field">API key {provider?.hasKey && <span className="field-note">Key already stored · leave blank to keep it</span>}<input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={provider?.hasKey ? "••••••••" : "Optional for local endpoints"} autoComplete="new-password" /></label><div className="storage-note"><span>♢</span><span>Key stays in the main process and is encrypted with your OS credential store. Never logged or sent to the renderer.</span></div><div className="thinking-map"><div className="section-title-line"><h3>Thinking-level mapping</h3><span className="muted">provider-specific</span></div><p className="hint">Map app levels to this provider's values. Leave blank to use its default; use <code>null</code> to disable a level.</p>{THINKING_LEVELS.map((level) => <label key={level} className="map-row"><span>{level}</span><input value={map[level] ?? ""} onChange={(e) => setMap({ ...map, [level]: e.target.value || null })} placeholder="provider default" /></label>)}</div><div className="test-area"><button className="secondary-button" disabled={busy || !baseUrl} onClick={() => void test()}>{busy ? "Testing…" : "Test connection & discover"}</button>{status && <span className="test-status">{status}</span>}</div>{models.length > 0 && <div className="models"><div className="section-title-line"><h3>Discovered models</h3><span className="muted">{models.length}</span></div>{models.map((model) => <div className="model-row" key={model.id}><span>◉</span><strong>{model.id}</strong><small>{model.contextLength ? `${model.contextLength.toLocaleString()} context` : "context unknown"}</small></div>)}</div>}<div className="form-actions"><button className="primary-button" disabled={busy || !label || !baseUrl} onClick={() => void save()}>Save provider</button>{provider && <button className="danger-link" onClick={() => void del()}>Delete provider</button>}</div></section>;
}

function Empty({ icon, title, body }: { icon: string; title: string; body: string }) { return <div className="empty"><span className="empty-icon">{icon}</span><strong>{title}</strong><span>{body}</span></div>; }
function Toasts({ notifications, dismiss }: { notifications: readonly import("@shared/types.js").AppNotification[]; dismiss: (id: string) => void }) { return <div className="toasts">{notifications.map((n) => <div className={`toast ${n.severity}`} key={n.id}><span>{n.severity === "error" ? "!" : "i"}</span><div><strong>{n.title}</strong><p>{n.message}</p></div><button onClick={() => dismiss(n.id)}>×</button></div>)}</div>; }
