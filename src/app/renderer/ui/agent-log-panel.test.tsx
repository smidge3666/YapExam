import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentLogRow } from "@shared/analysis.js";
import { AgentLogPanel, RecentAgentActivity } from "./AgentLogPanel.js";

const row = (pageKey: string, scope: AgentLogRow["scope"], status: AgentLogRow["status"], context: AgentLogRow["context"] = {}): AgentLogRow => ({
  ts: "2026-12-05T12:00:00.000Z", worker: "vision", scope, status, context: { pageKey, ...context },
});

describe("compact recent agent activity", () => {
  it("renders only five newest safe rows with localized phases and failure context", () => {
    const rows = [
      row("q:06","analysis.task.commit","failed",{code:"timeout"}),
      row("q:05","analysis.task.retry","retrying"),
      row("s:04","analysis.page.zero_anchor","warning"),
      row("s:03","analysis.page.low_confidence","warning"),
      row("q:02","analysis.model.slow","warning"),
      row("q:01","analysis.task.commit","committed"),
    ];
    const en = renderToStaticMarkup(createElement(RecentAgentActivity, { rows, language:"en" }));
    for (const label of ["q:06","q:05","s:04","s:03","q:02","Page task settled","Request timed out.","No anchors detected","Low page confidence","Slow model"])
      expect(en).toContain(label);
    expect(en).not.toContain("q:01");
    expect(en.indexOf("q:06")).toBeLessThan(en.indexOf("q:05"));
    const ms = renderToStaticMarkup(createElement(RecentAgentActivity, { rows, language:"ms" }));
    expect(ms).toContain("Aktiviti terkini");
    expect(ms).toContain("Model perlahan");
    expect(ms).toContain("Permintaan tamat masa.");
  });
  it("shows safe loading, empty and read failure states", () => {
    const render = (rows: AgentLogRow[] | null, error = false) =>
      renderToStaticMarkup(createElement(RecentAgentActivity, { rows, error, language:"en" }));
    expect(render(null)).toContain("Loading activity");
    expect(render([])).toContain("No agent activity yet.");
    expect(render(null,true)).toContain("Could not read recent activity.");
  });
});

it("initially renders only the closed Agent log disclosure", () => {
  const html = renderToStaticMarkup(createElement(AgentLogPanel, { subjectId: "subject", sessionId: "session", language: "en" }));
  expect(html).toContain('<summary class="agent-log-toggle">Agent log</summary>');
  expect(html).not.toMatch(/<details[^>]*\bopen=/);
  expect(html).not.toContain("agent-log-recent");
  expect(html).not.toContain("agent-log-export");
});
