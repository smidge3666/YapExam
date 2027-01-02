import { useEffect, useRef, useState, type Ref } from "react";
import type { SessionSummary } from "@shared/types.js";
import { APP_STRINGS, currentAppLanguage, SESSION_ARCHIVE_STRINGS } from "../i18n.js";
import { SessionStatusAction } from "./SessionStatusAction.js";
import { SessionCoverPreview } from "./SessionCoverPreview.js";
import { MoreHorizontalIcon, PlusIcon } from "./icons.js";

type Props = {
  sessions: readonly SessionSummary[];
  paused?: boolean;
  addSession?: { ref: Ref<HTMLButtonElement>; onClick: () => void };
  onOpen: (session: SessionSummary) => void;
  onRename: (session: SessionSummary) => void;
  onExport?: (session: SessionSummary) => void;
  onToggleDone?: (session: SessionSummary) => void;
  onDelete: (session: SessionSummary) => void;
};

/** Subject presentation only. Reuses the same lazy cover/ink cache as Home and sidebar. */
export function SubjectSessionCards({ sessions, paused, addSession, onOpen, onRename, onExport, onToggleDone, onDelete }: Props) {
  const t = APP_STRINGS[currentAppLanguage()];
  const archiveT = SESSION_ARCHIVE_STRINGS[currentAppLanguage()];
  const [menuId, setMenuId] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuId) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setMenuId(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        menu.current?.querySelector("button")?.focus();
        setMenuId(null);
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menuId]);
  if (!sessions.length && !addSession) return <div className="empty-block"><strong>No sessions yet</strong></div>;
  return <div className="subject-session-grid">
    {sessions.map(session => <div className="subject-session-card" key={session.id}>
      <button type="button" className="subject-session-open" title={session.name} onClick={() => onOpen(session)}>
        <span className="subject-session-preview"><SessionCoverPreview session={session} paused={paused} /></span>
        <span className="subject-session-title">{session.name}</span>
      </button>
      <SessionStatusAction session={session} paused={paused} />
      <div className="subject-session-menu" ref={menuId === session.id ? menu : undefined}>
        <button type="button" className="icon-button subject-session-menu-toggle" data-session-menu-id={session.id} title="Session actions" aria-label={`Session actions for ${session.name}`} aria-expanded={menuId === session.id} onClick={() => setMenuId(id => id === session.id ? null : session.id)}><MoreHorizontalIcon size={16} /></button>
        {menuId === session.id && <div className="subject-session-options" aria-label="Session actions">
          {onToggleDone && <button type="button" aria-label={`${session.done ? t["session.unmarkDone"] : t["session.markDone"]} ${session.name}`} onClick={() => { setMenuId(null); onToggleDone(session); }}>{session.done ? t["session.unmarkDone"] : t["session.markDone"]}</button>}
          {onExport && <button type="button" aria-label={`${archiveT.exportMenu} ${session.name}`} onClick={() => { setMenuId(null); onExport(session); }}>{archiveT.exportMenu}</button>}
          <button type="button" aria-label={`Rename ${session.name}`} onClick={() => { setMenuId(null); onRename(session); }}>Rename</button>
          <button type="button" className="danger-link" aria-label={`Delete ${session.name}`} onClick={() => { setMenuId(null); onDelete(session); }}>Delete</button>
        </div>}
      </div>
    </div>)}
    {addSession && <button type="button" className="subject-new-session-card home-new-session-box" ref={addSession.ref} aria-label="New session" title="New session" onClick={addSession.onClick}><PlusIcon size={24} /></button>}
  </div>;
}
