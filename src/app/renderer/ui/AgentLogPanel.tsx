import { useEffect, useState } from "react";
import type { AgentLogCode, AgentLogMetadata, AgentLogPage, AgentLogRow, AgentLogScope, AgentLogStatus, AgentWorker } from "@shared/analysis.js";
import type { AppLanguage } from "../i18n.js";
import { GRADING_STRINGS, VOICE_STRINGS } from "../i18n.js";

type Translation = readonly [en: string, ms: string];
const words = {
  title: ["Agent log", "Log ejen"],
  recent: ["Recent activity", "Aktiviti terkini"],
  recentError: ["Could not read recent activity.", "Aktiviti terkini tidak dapat dibaca."],
  export: ["Export", "Eksport"],
  saved: ["Log exported.", "Log dieksport."],
  shared: ["Share menu opened", "Menu perkongsian dibuka"],
  exportError: ["Could not export log.", "Log tidak dapat dieksport."],
  loading: ["Loading activity…", "Memuatkan aktiviti…"],
  empty: ["No agent activity yet.", "Belum ada aktiviti ejen."],
  emptyPage: ["No activity on this page. More log entries may follow.", "Tiada aktiviti pada halaman ini. Entri log lain mungkin menyusul."],
  oldestFirst: ["Oldest activity first. The current page refreshes while open.", "Aktiviti terawal dahulu. Halaman semasa dikemas kini selagi dibuka."],
  firstPage: ["First page", "Halaman pertama"],
  previousPage: ["Previous page", "Halaman sebelumnya"],
  nextPage: ["Next page", "Halaman seterusnya"],
  readError: ["Could not read the agent log. Retrying while open.", "Log ejen tidak dapat dibaca. Mencuba lagi selagi dibuka."],
  unavailable: ["Unavailable", "Tidak tersedia"],
  timestamp: ["Time", "Masa"],
  model: ["Model", "Model"],
  thinking: ["Thinking level", "Tahap pemikiran"],
  duration: ["Duration", "Tempoh"],
  page: ["Page", "Halaman"],
  attempt: ["Attempt", "Percubaan"],
  pagesDone: ["Pages completed", "Halaman selesai"],
  pagesTotal: ["Total pages", "Jumlah halaman"],
  imageCount: ["Images", "Imej"],
  imageBytes: ["Image bytes", "Bait imej"],
  markCount: ["Mark items", "Butiran markah"],
  input: ["Input tokens", "Token input"],
  output: ["Output tokens", "Token output"],
  reasoning: ["Thinking tokens", "Token pemikiran"],
  cost: ["Reported cost", "Kos dilaporkan"],
  estimate: ["Grader estimate", "Anggaran pemeriksa"],
  native: ["Native probabilities", "Kebarangkalian asli"],
  error: ["Error", "Ralat"],
  unknownError: ["An operation failed.", "Operasi gagal."],
} as const satisfies Record<string, Translation>;

const workers = {
  vision: ["Vision", "Penglihatan"], formatter: ["Formatter", "Pengemas teks"], grader: ["Grader", "Pemeriksa"],
} as const satisfies Record<AgentWorker, Translation>;
const statuses = {
  admitted: ["Queued", "Dalam giliran"], running: ["Running", "Sedang berjalan"],
  responded: ["Response received", "Respons diterima"], committed: ["Saved", "Disimpan"],
  failed: ["Failed", "Gagal"], uncertain: ["Uncertain — may have been charged", "Tidak pasti — mungkin telah dikenakan caj"],
  aborted: ["Cancelled", "Dibatalkan"], retrying: ["Retrying", "Mencuba lagi"],
  stopped: ["Stopped", "Dihentikan"], reopened: ["Reopened", "Dibuka semula"], warning: ["Warning", "Amaran"],
} as const satisfies Record<AgentLogStatus, Translation>;
const phases = {
  "analysis.task.admit": ["Page task queued", "Tugas halaman dalam giliran"],
  "analysis.task.start": ["Page task started", "Tugas halaman dimulakan"],
  "analysis.task.checkpoint": ["Page checkpoint", "Titik semak halaman"],
  "analysis.task.commit": ["Page task settled", "Tugas halaman selesai"],
  "analysis.task.retry": ["Page retry", "Cuba halaman lagi"],
  "analysis.task.joined": ["Existing page task", "Tugas halaman sedia ada"],
  "analysis.task.join_failed": ["Page task join failed", "Gagal menyertai tugas halaman"],
  "analysis.task.faulted_on_resume": ["Interrupted page task", "Tugas halaman terganggu"],
  "analysis.page.zero_anchor": ["No anchors detected", "Tiada penanda dikesan"],
  "analysis.page.low_confidence": ["Low page confidence", "Keyakinan halaman rendah"],
  "analysis.model.slow": ["Slow model", "Model perlahan"],
  "analysis.scan.settled": ["Page scans settled", "Imbasan halaman selesai"],
  "analysis.structure.dispatch": ["Structuring request started", "Permintaan penyusunan dimulakan"],
  "analysis.structure.response": ["Structuring response", "Respons penyusunan"],
  "analysis.structure.settle": ["Structure verification settled", "Pengesahan struktur selesai"],
  "analysis.run.start": ["Analysis started", "Analisis dimulakan"],
  "analysis.run.finished": ["Analysis settled", "Analisis selesai"],
  "analysis.run.failed": ["Analysis failed", "Analisis gagal"],
  "analysis.run.stop": ["Analysis stopped", "Analisis dihentikan"],
  "analysis.run.resume": ["Analysis reopened", "Analisis dibuka semula"],
  "analysis.harness.fault": ["Session storage fault", "Ralat storan sesi"],
  "analysis.harness.already_open": ["Session storage open", "Storan sesi terbuka"],
  "analysis.harness.close_failed": ["Session storage close failed", "Gagal menutup storan sesi"],
  "analysis.log.attached": ["Log opened", "Log dibuka"],
  "voice.format.admit": ["Formatting queued", "Pengemasan dalam giliran"],
  "voice.format.start": ["Formatting started", "Pengemasan dimulakan"],
  "voice.format.response": ["Formatting response", "Respons pengemasan"],
  "voice.format.settle": ["Formatting settled", "Pengemasan selesai"],
  "voice.format.failure": ["Formatting failed", "Pengemasan gagal"],
  "grading.admit": ["Grading queued", "Pemarkahan dalam giliran"],
  "grading.dispatch": ["Grading request dispatched", "Permintaan pemarkahan dihantar"],
  "grading.start": ["Grading started", "Pemarkahan dimulakan"],
  "grading.response": ["Grading response", "Respons pemarkahan"],
  "grading.settle": ["Grading settled", "Pemarkahan selesai"],
  "grading.failure": ["Grading failed", "Pemarkahan gagal"],
} as const satisfies Record<AgentLogScope, Translation>;
const thinking = {
  off: ["Off", "Mati"], minimal: ["Minimal", "Minimum"], low: ["Low", "Rendah"],
  medium: ["Medium", "Sederhana"], high: ["High", "Tinggi"], xhigh: ["Very high", "Sangat tinggi"],
  max: ["Maximum", "Maksimum"], custom: ["Custom", "Tersuai"],
} as const satisfies Record<NonNullable<AgentLogMetadata["thinking"]>, Translation>;

const errors: Partial<Record<AgentLogCode, Translation>> = {
  unauthorized: ["Provider rejected authentication.", "Pembekal menolak pengesahan."],
  rate_limited: ["Provider rate limit reached.", "Had kadar pembekal dicapai."],
  server_error: ["Provider service failed.", "Perkhidmatan pembekal gagal."],
  timeout: ["Request timed out.", "Permintaan tamat masa."],
  network: ["Network connection failed.", "Sambungan rangkaian gagal."],
  malformed_output: ["Model returned invalid output.", "Model memberikan output tidak sah."],
  empty_model_result: ["Model returned no result.", "Model tidak memberikan hasil."],
  null_mark_value: ["A mark value is missing.", "Nilai markah tiada."],
  image_too_large: ["Image exceeds the allowed size.", "Imej melebihi saiz yang dibenarkan."],
  page_failed: ["Page processing failed.", "Pemprosesan halaman gagal."],
  missing_provider: ["Provider is not configured.", "Pembekal belum ditetapkan."],
  missing_model: ["Model is not assigned.", "Model belum ditetapkan."],
  missing_pdf: ["Required PDF is missing.", "PDF yang diperlukan tiada."],
  invalid_schema: ["Schema is invalid.", "Skema tidak sah."],
  missing_role_prompt: ["Agent instructions are missing.", "Arahan ejen tiada."],
  harness_fault: ["Session storage failed.", "Storan sesi gagal."],
  E_PROVIDER_ERROR: ["Provider request failed.", "Permintaan kepada pembekal gagal."],
  E_KEY_STORE_UNAVAILABLE: ["Credential storage unavailable.", "Storan kelayakan akses tidak tersedia."],
  E_INTERNAL: ["An internal operation failed.", "Operasi dalaman gagal."],
  E_INVALID: ["Invalid request.", "Permintaan tidak sah."],
  E_NOT_FOUND: ["Required record not found.", "Rekod yang diperlukan tidak dijumpai."],
  E_CONFLICT: ["The operation conflicts with another change.", "Operasi bercanggah dengan perubahan lain."],
};

function localize(value: Translation, language: AppLanguage) {
  return value[language === "ms" ? 1 : 0];
}

function errorLabel(code: AgentLogCode, language: AppLanguage): string {
  const voice = VOICE_STRINGS[language].faults;
  if (Object.hasOwn(voice, code)) return voice[code as keyof typeof voice];
  const grading = GRADING_STRINGS[language].faults;
  if (Object.hasOwn(grading, code)) return grading[code as keyof typeof grading];
  return localize(errors[code] ?? words.unknownError, language);
}

const countFields = [
  "attempt", "pagesDone", "pagesTotal", "imageCount", "imageBytes", "markCount",
] as const;

function LogRow({ row, language }: { row: AgentLogRow; language: AppLanguage }) {
  const t = (value: Translation) => localize(value, language);
  const num = new Intl.NumberFormat(language === "ms" ? "ms-MY" : "en", { maximumFractionDigits: 8 });
  const unavailable = t(words.unavailable);
  const numeric = (value: number | null | undefined) => value == null ? unavailable : num.format(value);
  const c = row.context;
  const fields: [string, string][] = [
    [t(words.timestamp), new Date(row.ts).toLocaleString(language === "ms" ? "ms-MY" : "en")],
    [t(words.model), c.model ?? unavailable],
    [t(words.thinking), c.thinking === undefined ? unavailable : t(thinking[c.thinking])],
    [t(words.duration), c.ms === undefined ? unavailable : numeric(c.ms) + " ms"],
    [t(words.attempt), numeric(c.attempt)],
    [t(words.input), numeric(c.usage?.inputTokens)],
    [t(words.output), numeric(c.usage?.outputTokens)],
    [t(words.reasoning), numeric(c.usage?.reasoningTokens)],
    [t(words.cost), numeric(c.usage?.cost)],
  ];
  if (c.pageKey !== undefined) fields.push([t(words.page), c.pageKey]);
  for (const key of countFields) {
    if (key !== "attempt" && c[key] !== undefined) fields.push([t(words[key]), numeric(c[key])]);
  }
  if (row.worker === "grader") {
    fields.push([t(words.estimate), c.confidence?.source === "grader_estimate"
      ? new Intl.NumberFormat(language === "ms" ? "ms-MY" : "en", { style: "percent", maximumFractionDigits: 2 }).format(c.confidence.value)
      : unavailable]);
    fields.push([t(words.native), unavailable]);
  }

  return <li className="agent-log-row" data-worker={row.worker} data-status={row.status}>
    <header><strong>{t(workers[row.worker])}</strong><span>{t(statuses[row.status])}</span></header>
    <div>{t(phases[row.scope])}</div>
    <dl>{fields.map(([label, value]) => <div key={label} style={{ display: "contents" }}><dt>{label}</dt><dd>{value}</dd></div>)}
      {c.code !== undefined && <div style={{ display: "contents" }}><dt>{t(words.error)}</dt><dd>{errorLabel(c.code, language)} <code>{c.code}</code></dd></div>}
    </dl>
  </li>;
}

export interface AgentLogPanelProps {
  subjectId: string;
  sessionId: string;
  language: AppLanguage;
}

/** Remount the disclosure for each identity. Even a reply arriving during a switch
 * cannot populate the new paper's component or leave old rows visible. */
export function AgentLogPanel(props: AgentLogPanelProps) {
  return <SessionAgentLog key={JSON.stringify([props.subjectId, props.sessionId])} {...props} />;
}

const PAGE_SIZE = 50;
const RECENT_SIZE = 5;
const REFRESH_MS = 1500;
const MAX_PREVIOUS_PAGES = 100;
type Position = { cursor: string | undefined; number: number; previous: (string | undefined)[] };
const FIRST_PAGE: Position = { cursor: undefined, number: 1, previous: [] };
type ReadState = { position: Position; page: AgentLogPage | null; error: boolean };

export function RecentAgentActivity({ rows, language, error = false }: { rows: readonly AgentLogRow[] | null; language: AppLanguage; error?: boolean }) {
  const t = (value: Translation) => localize(value, language);
  return <div className="agent-log-recent" data-testid="agent-log-recent">
    {error ? <p className="agent-log-error">{t(words.recentError)}</p>
      : rows === null ? <p className="agent-log-empty">{t(words.loading)}</p>
      : rows.length === 0 ? <p className="agent-log-empty">{t(words.empty)}</p>
      : <ol aria-label={t(words.recent)}>
        {rows.slice(0, RECENT_SIZE).map((row, index) => <li key={index} data-status={row.status}>
          <time dateTime={row.ts}>{new Date(row.ts).toLocaleTimeString(language === "ms" ? "ms-MY" : "en", { hour: "2-digit", minute: "2-digit" })}</time>
          <span>{row.context.pageKey && <code>{row.context.pageKey} · </code>}{t(phases[row.scope])}
            {row.status === "failed" || row.status === "uncertain" ? ` · ${t(statuses[row.status])}` : ""}
            {row.context.code && <small>{errorLabel(row.context.code, language)}</small>}</span>
        </li>)}
      </ol>}
  </div>;
}

function SessionAgentLog({ subjectId, sessionId, language }: AgentLogPanelProps) {
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<{ rows: AgentLogRow[] | null; error: boolean }>({ rows: null, error: false });
  const [exportState, setExportState] = useState<"idle" | "busy" | "saved" | "shared" | "failed">("idle");
  const save = async () => {
    setExportState("busy");
    try {
      const result = await window.harness["agentLog:export"]({subjectId, sessionId});
      setExportState(result.ok ? result.value === "canceled" ? "idle" : result.value : "failed");
    } catch { setExportState("failed"); }
  };
  const [position, setPosition] = useState<Position>(FIRST_PAGE);
  const [read, setRead] = useState<ReadState | null>(null);
  // A page navigation invalidates the previous view immediately, even before
  // React runs the effect cleanup for the in-flight request.
  const current = read?.position === position ? read : null;
  const rows = current?.page?.rows ?? [];
  const nextCursor = current?.page?.nextCursor ?? null;
  const t = (value: Translation) => localize(value, language);

  // Poll the bounded recent tail only while the disclosure is expanded.
  useEffect(() => {
    if (!open) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const result = await window.harness["agentLog:read"]({ subjectId, sessionId, recent: true, limit: RECENT_SIZE });
        if (!result.ok) throw new Error("recent activity unavailable");
        if (active) setRecent({ rows: result.value.rows, error: false });
      } catch {
        if (active) setRecent({ rows: null, error: true });
      } finally {
        if (active) timer = setTimeout(() => void refresh(), REFRESH_MS);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [open, subjectId, sessionId]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One bounded IPC read per refresh. The renderer holds at most one page
    // of rows and never walks the cursor chain without an explicit click.
    async function refresh() {
      try {
        const result = await window.harness["agentLog:read"]({
          subjectId, sessionId, limit: PAGE_SIZE,
          ...(position.cursor === undefined ? {} : { cursor: position.cursor }),
        });
        if (!active) return;
        if (!result.ok) {
          // Cursors belong to a particular open log handle. If main rejects
          // an old cursor after reopening, return to the first page.
          if (position.cursor !== undefined && result.error.code === "E_INVALID") {
            setPosition(FIRST_PAGE);
            return;
          }
          throw new Error("agent log read failed");
        }
        if (result.value.nextCursor !== null && result.value.nextCursor === position.cursor)
          throw new Error("agent log cursor did not advance");
        setRead({ position, page: result.value, error: false });
      } catch {
        if (!active) return;
        // Never render IPC message/detail.
        setRead({ position, page: null, error: true });
      } finally {
        if (active) timer = setTimeout(() => { void refresh(); }, REFRESH_MS);
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, subjectId, sessionId, position]);

  const navigate = (cursor: string) => {
    setPosition({
      cursor, number: position.number + 1,
      previous: [...position.previous, position.cursor].slice(-MAX_PREVIOUS_PAGES),
    });
  };
  const previous = () => {
    if (position.previous.length === 0) return;
    setPosition({
      cursor: position.previous.at(-1), number: position.number - 1,
      previous: position.previous.slice(0, -1),
    });
  };

  return <div className="agent-log-dock"><details className="agent-log-panel" data-testid="agent-log-panel"
    onToggle={event => {
      const expanded = event.currentTarget.open;
      setOpen(expanded);
      if (!expanded) { setPosition(FIRST_PAGE); setRead(null); setRecent({ rows: null, error: false }); }
    }}>
    <summary className="agent-log-toggle">{t(words.title)}</summary>
    {open && <div>
      <RecentAgentActivity rows={recent.rows} error={recent.error} language={language} />
      <p>{t(words.oldestFirst)}</p>
      <nav aria-label={t(words.title)} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <button type="button" className="agent-log-first" disabled={position.number === 1}
          onClick={() => setPosition(FIRST_PAGE)}>{t(words.firstPage)}</button>
        <button type="button" className="agent-log-prev" disabled={position.previous.length === 0}
          onClick={previous}>{t(words.previousPage)}</button>
        <button type="button" className="agent-log-next" disabled={nextCursor === null}
          onClick={() => { if (nextCursor !== null) navigate(nextCursor); }}>{t(words.nextPage)}</button>
        <button type="button" className="agent-log-export" disabled={exportState === "busy"} onClick={() => void save()}>{t(words.export)}</button>
        <span role="status">{exportState === "saved" ? t(words.saved) : exportState === "shared" ? t(words.shared) : exportState === "failed" ? t(words.exportError) : ""}</span>
        <span className="agent-log-page" aria-live="polite">{t(words.page)} {position.number}</span>
      </nav>
      {current?.error ? <p className="agent-log-error" role="status">{t(words.readError)}</p>
        : current === null ? <p role="status">{t(words.loading)}</p>
        : rows.length === 0 ? <p className="agent-log-empty">{t(position.number === 1 && nextCursor === null ? words.empty : words.emptyPage)}</p> : null}
      {rows.length > 0 && <ol className="agent-log-rows" aria-label={t(words.title)}>
        {rows.map((row, index) => <LogRow key={index} row={row} language={language} />)}
      </ol>}
    </div>}
  </details>
  </div>;
}
