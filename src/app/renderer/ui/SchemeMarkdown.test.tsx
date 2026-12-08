import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SchemeMarkdown } from "./SchemeMarkdown.js";

const render = (source: string) => renderToStaticMarkup(<SchemeMarkdown source={source} />);

describe("safe scheme Markdown", () => {
  it("preserves bilingual wording, equations, nested emphasis and ordered alternatives", () => {
    const html = render("**<u>Tenaga</u> / Energy**\nE = mc² [1]\n1. Method one\n2. Method two\n- OR\n- *alternative*");
    expect(html).toContain("<strong><u>Tenaga</u> / Energy</strong>");
    expect(html).toContain("E = mc² [1]");
    expect(html).toContain("<ol><li>Method one</li><li>Method two</li></ol>");
    expect(html).toContain("<ul><li>OR</li><li><em>alternative</em></li></ul>");
  });
  it("renders printed table headings and rows without altering mark labels", () => {
    const html = render("| Method | Marks |\n| --- | ---: |\n| M1: **10 g** | [1] |\n| REJECT | 0 |");
    expect(html).toContain("<table>");
    expect(html).toContain("<th>Method</th>");
    expect(html).toContain("<td>M1: <strong>10 g</strong></td><td>[1]</td>");
    expect(html).toContain("<td>REJECT</td>");
  });
  it("keeps arbitrary HTML, event handlers, scripts, links and images inert", () => {
    const html = render('<script>alert(1)</script>\n<img src="https://example.com/x" onerror="alert(1)">\n![x](https://example.com/x)\n[click](javascript:alert(1))\n<u onclick="alert(1)">x</u>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
    expect(html).toContain("&lt;u onclick=");
    for (const unsafe of ["<script", "<img", "<a ", "<u onclick="]) expect(html).not.toContain(unsafe);
  });
  it("keeps code spans and malformed markup literal", () => {
    const html = render("`<u>literal</u>`\n**unfinished\n<u>open");
    expect(html).toContain("<code>&lt;u&gt;literal&lt;/u&gt;</code>");
    expect(html).toContain("**unfinished");
    expect(html).toContain("&lt;u&gt;open");
  });
});
