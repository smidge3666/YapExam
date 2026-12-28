import { createContext, useContext, useEffect, useState } from "react";
import type { SessionStatusDot, SessionSummary } from "@shared/types.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import { nextStatusDot, presentSidebarStatus, type presentStatus, type SidebarAnalysisRow } from "./session-status.js";

type Status = Parameters<typeof presentStatus>[0];
export type StatusRead = { revision: number; status?: Status; result: Promise<Status | null> };

export const SessionStatusContext = createContext<{
  statusRevisions: ReadonlyMap<string, number>;
  analysisRows: ReadonlyMap<string, SidebarAnalysisRow>;
  statusReads: Map<string, StatusRead>;
  onCycleStatus: (session: SessionSummary, next: SessionStatusDot) => void;
} | null>(null);

async function readStatus(subjectId: string, sessionId: string): Promise<Status | null> {
  try {
    const result = await window.harness["analysis:state"]({ subjectId, sessionId, background: true });
    if (!result.ok) return null;
    const { stale, status, pagesDone, pagesFailed, structure } = result.value;
    return { status: stale ? "stale" : status, pagesDone, pagesFailed, structure };
  } catch {
    return null;
  }
}

type Props = { session: SessionSummary; paused?: boolean };

export function SessionStatusAction(props: Props) {
  const key = `${props.session.subjectId}/${props.session.id}`;
  return <StatusButton key={key} sessionKey={key} {...props} />;
}

function StatusButton({ session, paused, sessionKey: key }: Props & { sessionKey: string }) {
  const context = useContext(SessionStatusContext);
  const t = APP_STRINGS[currentAppLanguage()];
  const row = context?.analysisRows.get(key);
  const revision = (context?.statusRevisions.get(key) ?? 0) + (row?.revision ?? 0);
  const liveProgress = row?.progress;
  const statusReads = context?.statusReads;
  const [loaded, setLoaded] = useState<{ revision: number; status: Status }>(() => {
    const cached = statusReads?.get(key);
    if (cached?.revision === revision && cached.status) return { revision, status: cached.status };
    return { revision: -1, status: { status: null, pagesDone: 0, pagesFailed: 0 } };
  });

  useEffect(() => {
    // One passive read can verify both PDFs. Share it across the card and sidebar,
    // and never start a read during paper teardown.
    if (paused || !statusReads || loaded.revision === revision) return;
    let read = statusReads.get(key);
    if (read?.revision !== revision) {
      const entry: StatusRead = {
        revision,
        result: readStatus(session.subjectId, session.id).then(status => {
          if (status) entry.status = status;
          else if (statusReads.get(key) === entry) statusReads.delete(key);
          return status;
        }),
      };
      statusReads.set(key, entry);
      read = entry;
    }
    let alive = true;
    void read.result.then(status => {
      if (alive && status) setLoaded({ revision, status });
    });
    return () => { alive = false; };
  }, [statusReads, key, session.subjectId, session.id, revision, paused, loaded.revision]);

  if (!context) return null;
  const { onCycleStatus } = context;
  const presented = presentSidebarStatus({ ...loaded.status, done: session.done, statusDot: session.statusDot }, loaded.revision, revision, liveProgress, t);
  const busy = presented.tone === "busy";
  return <button
    type="button"
    className={`session-status-action ${presented.tone}`}
    aria-disabled={busy || undefined}
    onClick={() => { if (!busy) onCycleStatus(session, nextStatusDot(presented.tone)); }}
    title={busy ? presented.tooltip : `${presented.tooltip} — ${t["session.status.cycle"]}`}
    aria-label={`${session.name} — ${presented.label}${busy ? "" : " — " + t["session.status.cycle"]}`}
  >
    <span className={`status-dot ${presented.tone}`} aria-hidden="true" />
    <span className="sr-only">{presented.label}</span>
  </button>;
}
