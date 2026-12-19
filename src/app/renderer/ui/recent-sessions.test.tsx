import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionSummary, Subject } from "@shared/types.js";
import { RecentSessions } from "./App.js";

const subject = { id: "subject", name: "Biology" } as Subject;
const row = (name: string, createdAt: string) => ({ subjectName: subject.name, session: { id: name, subjectId: subject.id, name, createdAt } as SessionSummary });
const rows = [row("Older paper", "2026-12-09T12:00:00Z"), row("Latest paper with a long title", "2026-12-10T12:00:00Z")];

function render(mobile: boolean, sessions = rows, subjects = [subject], query = "") {
  vi.stubGlobal("document", { documentElement: { dataset: { mobile: String(mobile) } } });
  return renderToStaticMarkup(<RecentSessions rows={sessions} subjects={subjects} selectedSubject={null} query={query}
    onOpenSession={vi.fn()} onBrowse={vi.fn()} onOpenSubject={vi.fn()} onSubjects={vi.fn(async () => {})} />);
}

afterEach(() => vi.unstubAllGlobals());

describe("Home recent paper and new session", () => {
  it("shows the actual recent cover and subject overlay with a plus-only accessible mobile action", () => {
    const html = render(true);
    expect(html).toContain('title="Latest paper with a long title · Biology"');
    expect(html).toContain('class="session-cover-preview"');
    expect(html).toContain('class="home-tile-subject">Biology</span>');
    expect(html).toContain('class="home-tile-label">Latest paper with a long title</span>');
    expect(html).not.toContain("home-tile-meta");
    expect(html).toContain('class="home-tile home-new-session-tile" aria-label="New session"');
    expect(html).not.toContain("Import PDFs");
    expect(html).not.toContain("Older paper");
    expect(html).not.toContain("home-recent-strip");
    expect(html).toContain("Manage subjects");
  });

  it("retains desktop tile labels and metadata", () => {
    const html = render(false);
    expect(html).not.toContain("home-tile-subject");
    expect(html).toContain("Continue studying");
    expect(html).toContain("Older paper");
    expect(render(false, rows.slice(1))).not.toContain("home-recent-strip");
    expect(html).toContain('class="home-tile-meta">2026-12-10 · Biology</span>');
    expect(html).toContain('class="home-tile-label">New session</span>');
    expect(html).toContain('class="home-tile-meta">Import PDFs</span>');
    expect(render(false, [], [])).toContain("Create a subject first");
  });

  it("keeps an accessible new-session and Manage subjects action on an empty mobile Home", () => {
    const html = render(true, [], []);
    expect(html).not.toContain("home-recent-tile");
    expect(html).toContain('aria-label="New session"');
    expect(html).not.toContain("Create a subject first");
    expect(html).toContain("Manage subjects");
  });

  it("preserves recent selection by search", () => {
    expect(render(true, rows, [subject], "older")).toContain('class="home-tile-label">Older paper</span>');
  });
});
