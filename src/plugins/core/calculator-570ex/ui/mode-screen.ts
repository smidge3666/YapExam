import type { Calculator } from "../calculator.js";
import { numberText } from "../engine/algebra.js";
import { address } from "../engine/sheet.js";
import { modes, shortcuts, type Grid, type ModeSession } from "../modes.js";
import { element, expression, resultLine } from "./display.js";

// Original single-colour strokes on a 32 × 20 LCD grid.
const paths = [
  "M6 3l6 6M6 9l6-6M20 6h8M24 1v2m0 6v2M5 15h8m-4-4v8m11-4h8",
  "M4 3h24v14H4zM10 6v8m-2 0h4M18 13h7m-7 0 6-7",
  "",
  "M6 2H3v16h3m20-16h3v16h-3M9 4h4v4H9zM19 4h4v4h-4zM9 12h4v4H9zM19 12h4v4h-4z",
  "M7 2v14h20M3 6l4-4 4 4m12 6 4 4-4 4M7 16 22 3m-7 0h7v7",
  "M3 2v15h27M8 17V9h6v8m0 0V3h6v14m0 0V7h6v10",
  "M1 17h30M2 14C10 14 11 3 16 3S22 14 30 14M16 1v16",
  "M4 2h24v16H4zM4 7h24M4 12h24M10 2v16M16 2v16M22 2v16",
  "M4 2h24v16H4zM4 6h24M16 6v12M8 10h4m-4 4h4m8-4h4m-4 4h4",
  "", "",
  "M2 5h10v10H2zM20 5h10v10H20zM16 6v3m0 2v3",
];

function icon(index: number) {
  if (!paths[index]) return element("span", "ex-glyph", index === 2 ? "2  8\n10 16" : index === 9 ? "x y\n= 0" : "x y\n> 0");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 32 20");
  path.setAttribute("d", paths[index]!);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2.2");
  svg.append(path);
  return svg;
}

function control(text: string, run: () => void, selected: boolean) {
  const button = element("button", "", text);
  button.type = "button";
  button.onclick = run;
  if (selected) button.setAttribute("aria-current", "true");
  return button;
}
function live(text: string) {
  const label = element("div", "ex-readout", text);
  label.setAttribute("aria-live", "polite");
  return label;
}

export function menuScreen(calc: Calculator) {
  const screen = element("div", "ex-mode-screen ex-launcher");
  const index = calc.menuIndex!;
  const header = element("div", "ex-annunciators", (calc.editor.layer ?? "") + "  " + calc.prefs.angle[0]);
  header.append(element("span", "", calc.menuStart ? "▲" : "▼"));
  screen.append(header);
  for (let i = calc.menuStart; i < calc.menuStart + 8; i++) {
    const code = shortcuts[i]!;
    const tile = control("", () => calc.press([code]), i === index);
    tile.setAttribute("aria-label", code + " " + modes[i]);
    tile.title = modes[i]!;
    tile.append(icon(i), element("b", "", code));
    screen.append(tile);
  }
  screen.append(live(shortcuts[index] + ":" + modes[index]));
  return screen;
}

function cellButton(calc: Calculator, p: Grid, i: number, j: number) {
  const value = p.cells[i]![j]!;
  const cell = control(value, () => calc.select(i, j), i === p.row && j === p.col);
  cell.setAttribute("aria-label", p.headers[j] + " " + (i+1) + " " + value);
  return cell;
}

function coefficients(calc: Calculator, p: Grid) {
  const equations = element("div", "ex-equations");
  const system = p.cells.length > 1;
  const degree = p.headers.length - 1;
  const first = Math.max(0, p.row - 1);
  for (let i = first; i < Math.min(p.cells.length, first + 2); i++) {
    const line = element("div", "ex-coefficients");
    if (system) line.append(element("small", "", String(i+1)));
    for (let j = 0; j <= degree; j++) {
      const cell = cellButton(calc, p, i, j);
      if (j === degree && system) line.append("=");
      else if (j && !cell.textContent?.startsWith("-")) line.append("+");
      line.append(cell);
      if (j < degree) line.append(system ? p.headers[j]! : "x" + "  ²³⁴"[degree-j]!.trim());
    }
    if (!system) line.append(p.title.slice(-2));
    equations.append(line);
  }
  return equations;
}

function gridScreen(screen: HTMLElement, calc: Calculator, session: ModeSession, p: Grid) {
  const matrix = session.mode === "Matrix" || session.mode === "Vector";
  if (session.mode === "Equation/Func" || session.mode === "Inequality") {
    screen.append(coefficients(calc, p));
  } else {
    const grid = element("div", matrix ? "ex-array" : "ex-data");
    const count = Math.min(p.headers.length, 4);
    const col = Math.max(0, p.col - count + 1);
    const visible = matrix ? 4 : 3;
    const row = Math.max(0, p.row - visible + 1);
    grid.style.gridTemplateColumns = (matrix ? "" : "2em ") + "repeat(" + count + ", minmax(0, 1fr))";
    if (!matrix) {
      grid.append(element("span", "", row ? "▲" : p.cells.length > visible ? "▼" : ""));
      for (const label of p.headers.slice(col, col+count)) grid.append(element("b", "", label));
    }
    for (let i = row; i < Math.min(p.cells.length, row+visible); i++) {
      if (!matrix) grid.append(element("b", "", String(i+1)));
      for (let j = col; j < col+count; j++) grid.append(cellButton(calc, p, i, j));
    }
    screen.append(grid);
  }
  const raw = p.raw?.[p.row]?.[p.col];
  const label = p.raw ? address(p.row,p.col) : matrix ? p.title + "[" + (p.row+1) + "," + (p.col+1) + "]" : p.headers[p.col];
  const line = live(label + " ");
  if (session.editor.tree.length) line.append(expression(session.editor.tree, session.editor));
  else line.append(raw ?? p.cells[p.row]![p.col]!);
  screen.append(line);
}

export function modeScreen(calc: Calculator, session: ModeSession) {
  const p = session.page!;
  const screen = element("div", "ex-mode-screen ex-" + p.kind);
  const title = element("div", "ex-annunciators", calc.status || ("title" in p ? p.title : session.mode));
  title.setAttribute("role", "status");
  const info = element("span", "", calc.editor.layer ?? "");
  title.append(info);
  screen.append(title);
  switch (p.kind) {
    case "choices": {
      const first = Math.floor(p.index / p.size) * p.size;
      const items = element("div", "ex-list");
      if (p.items.length > p.size) info.textContent = first ? "▲" : "▼";
      if (p.prompt) {
        screen.classList.add("ex-prompt");
        screen.append(live(p.prompt));
      } else if (p.size > 4 || /^(Define|Edit) (Matrix|Vector)$/.test(p.title)) items.classList.add("ex-pairs");
      for (let i = first; i < Math.min(p.items.length, first+p.size); i++) {
        const code = String(i - first + p.offset);
        const label = p.items[i] === code ? code : code + ":" + p.items[i];
        items.append(control(label, () => calc.press([code]), i === p.index));
      }
      screen.append(items);
      break;
    }
    case "fields": {
      if (session.mode === "Ratio") {
        const ratio = element("div", "ex-coefficients");
        for (const symbol of p.title) {
          const i = p.labels.indexOf(symbol);
          if (i < 0) ratio.append(symbol);
          else ratio.append(control(numberText(p.values[i]!), () => calc.select(i), i === p.index));
        }
        const line = live(p.labels[p.index] + "=");
        line.append(session.editor.tree.length ? expression(session.editor.tree, session.editor) : numberText(p.values[p.index]!));
        screen.classList.add("ex-grid");
        screen.append(ratio, line);
        break;
      }
      const items = element("div", "ex-list");
      p.labels.forEach((label,i) => {
        if (Math.floor(p.index/4) !== Math.floor(i/4)) return;
        const field = control(label + "=", () => calc.select(i), i === p.index);
        field.append(i === p.index && session.editor.tree.length ? expression(session.editor.tree, session.editor) : numberText(p.values[i]!));
        items.append(field);
      });
      screen.append(items);
      break;
    }
    case "function": {
      const line = live(p.name);
      line.append(expression(session.editor.tree, session.editor));
      screen.append(line);
      break;
    }
    case "grid": gridScreen(screen, calc, session, p); break;
    case "results": {
      info.textContent = (p.index+1) + "/" + p.lines.length;
      const list = element("div", "ex-list");
      if (session.mode === "Equation/Func") {
        const line = p.lines[p.index]!;
        const [name, solution] = line.split("=");
        const answer = control("", () => calc.press(["="]), false);
        answer.className = "ex-solution";
        answer.setAttribute("aria-label", line);
        if (solution) answer.append(element("span", "", name + "="));
        const value = element("strong", "");
        value.append(solution ? resultLine(solution) : line);
        answer.append(value);
        screen.append(answer);
        break;
      }
      const first = Math.floor(p.index/3)*3;
      for (let i = first; i < Math.min(p.lines.length, first+3); i++) {
        list.append(control(p.lines[i]!, () => p.index === i ? calc.press(["="]) : calc.select(i), p.index === i));
      }
      screen.append(list);
      break;
    }
  }
  return screen;
}
