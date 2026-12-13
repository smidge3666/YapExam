import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { SessionSummary } from "@shared/types.js";
import { SubjectSessionCards } from "./SubjectSessionCards.js";

const rows = [
  { id: "one", subjectId: "subject", name: "Long name of the question paper", createdAt: "2026-12-10" },
  { id: "two", subjectId: "subject", name: "Paper two", createdAt: "2026-12-11" },
] as SessionSummary[];
function render(sessions = rows) {
  return renderToStaticMarkup(<SubjectSessionCards sessions={sessions} onOpen={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
}
describe("subject session cards", () => {
  it("reuses original cover previews and renders independent accessible actions with no metadata", () => {
    const html = render();
    expect(html.match(/class="subject-session-card"/g)).toHaveLength(2);
    expect(html.match(/class="session-cover-preview"/g)).toHaveLength(2);
    expect(html).toContain('title="Long name of the question paper"');
    expect(html).toContain('class="subject-session-title">Long name of the question paper</span>');
    expect(html).toContain('aria-label="Session actions for Long name of the question paper"');
    expect(html).toContain('aria-label="Session actions for Paper two"');
    expect(html).not.toContain("2026-12");
    expect(html).not.toContain("Import PDFs");
    expect(html).not.toContain("question + scheme");
    expect(html).not.toContain("subject-session-options");
  });
  it("does not duplicate the heading's add action when empty", () => {
    const html = render([]);
    expect(html).toContain("No sessions yet");
    expect(html).not.toContain("<button");
  });
  it("renders exactly one mobile plus card, including an empty subject", () => {
    for (const sessions of [[], rows]) {
      const html = renderToStaticMarkup(<SubjectSessionCards sessions={sessions} addSession={{ref: {current: null}, onClick: vi.fn()}} onOpen={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
      expect(html.match(/aria-label="New session"/g)).toHaveLength(1);
      expect(html).toContain("subject-new-session-card home-new-session-box");
      expect(html).not.toContain("empty-block");
    }
  });
  it("keeps the preview square, title on one line, and mobile actions touch sized", () => {
    const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
    const mobile = readFileSync(new URL("./mobile.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.subject-session-preview \{[^}]*aspect-ratio:1;/);
    expect(css).toMatch(/\.subject-session-title \{[^}]*text-overflow:ellipsis; white-space:nowrap;/);
    expect(css).toMatch(/\.subject-session-grid \{[^}]*auto-fill,minmax\(min\(100%, 160px\),1fr\)/);
    expect(mobile).toMatch(/\.subject-session-grid \{[^}]*auto-fill,minmax\(min\(100%, 124px\),1fr\)/);
    expect(mobile).toMatch(/\.subject-session-options button \{[^}]*min-height:44px/);
  });
});
