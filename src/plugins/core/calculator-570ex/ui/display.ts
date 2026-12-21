import { tokenText, type Editor, type Row } from "../engine/editor.js";

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function fraction(a: HTMLElement, b: HTMLElement) {
  const group = element("span", "ex-fraction");
  group.append(a, b);
  return group;
}

function radical(body: HTMLElement, index?: HTMLElement) {
  const root = element("span", "ex-root");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 14 24");
  svg.setAttribute("preserveAspectRatio", "none");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M0 14 L3 12 L7 22 L13 1 H14");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("fill", "none");
  svg.append(path);
  if (index) { const sup = element("sup", ""); sup.append(index); root.append(sup); }
  body.classList.add("ex-radicand");
  root.append(svg, body);
  return root;
}

export function expression(row: Row, editor?: Editor, select?: (row: Row) => void): HTMLElement {
  const group = element("span", "ex-math");
  const caret = (i: number) => {
    if (editor?.cursor.row === row && editor.cursor.offset === i) group.append(element("i", "ex-caret"));
  };
  row.forEach((node, i) => {
    caret(i);
    if (typeof node === "string") { group.append(tokenText(node, row[i - 1])); return; }
    const fields = node.fields.map(field => {
      const child = expression(field, editor, select);
      if (editor && select) {
        child.classList.add("ex-field");
        child.onclick = event => { event.stopPropagation(); select(field); };
      }
      return child;
    });
    const a = fields[0]!, b = fields[1]!, c = fields[2]!;
    switch (node.kind) {
      case "integral": case "sum": {
        const sum = node.kind === "sum";
        const limits = element("span", "ex-limits");
        const lower = element("span", "ex-math", sum ? "x=" : "");
        lower.append(b);
        limits.append(c, element("span", "", sum ? "Σ" : "∫"), lower);
        group.append(limits, sum ? "(" : "", a, sum ? ")" : " dx");
        break;
      }
      case "diff": {
        const at = element("sub", "", "x=");
        at.append(b);
        group.append(fraction(element("span", "", "d"), element("span", "", "dx")), "(", a, ")│", at);
        break;
      }
      case "fraction": group.append(fraction(a, b)); break;
      case "mixed": group.append(a, fraction(b, c)); break;
      case "power": {
        const sup = element("sup", ""); sup.append(a); group.append(sup); break;
      }
      case "log": {
        const sub = element("sub", ""); sub.append(a); group.append("log", sub, "(", b, ")"); break;
      }
      case "sqrt": group.append(radical(a)); break;
      case "cbrt": group.append(radical(a, element("span", "", "3"))); break;
      case "root": group.append(radical(b, a)); break;
    }
  });
  caret(row.length);
  if (!row.length && row !== editor?.tree) group.append(element("span", "ex-placeholder", "□"));
  return group;
}

export function resultLine(value: string) {
  const line = element("span", "ex-math");
  const [numerator, denominator] = value.replace(/^\((.+)\)\//, "$1/").split("/");
  const [whole, remainder] = numerator!.split(" ");
  if (remainder) line.append(whole!);
  const [prefix, root, suffix = ""] = (remainder ?? whole!).split(/√(\d+)/);
  const body = element("span", "ex-math", prefix);
  if (root) body.append(radical(element("span", "", root)), suffix);
  line.append(denominator ? fraction(body, element("span", "", denominator)) : body);
  return line;
}
