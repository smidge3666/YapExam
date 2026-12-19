import type { Mount } from "@shared/plugin-sdk.js";
import type { Calculator } from "../calculator.js";
import { functions, keyboard, numbers, type Key } from "./keypad.js";
import { menuScreen, modeScreen } from "./mode-screen.js";
import { element, expression, resultLine } from "./display.js";
import { angles, formats, fractions, type Setup } from "./setup.js";

function button(label: string, run: () => void, className = "") {
  const node = element("button", className, label);
  node.type = "button";
  node.onclick = run;
  return node;
}

function settings(calc: Calculator) {
  const pane = element("div", "ex-setup");
  const group = <K extends keyof typeof calc.prefs>(label: string, key: K, choices: [string, typeof calc.prefs[K]][]) => {
    const row = element("div", "ex-options");
    row.append(element("small", "", label));
    for (const [name, value] of choices) {
      const control = button(name, () => { calc.prefs[key] = value; void calc.save(); });
      control.setAttribute("aria-pressed", String(calc.prefs[key] === value));
      row.append(control);
    }
    pane.append(row);
  };
  group("Angle", "angle", angles.map(value => [value, value]));
  group("Display", "display", formats.map(value => [value, value]));
  if (["Fix", "Sci"].includes(calc.prefs.display)) {
    group("Decimals", "digits", Array.from({ length: 10 }, (_, i) => [String(i), i]));
  }
  group("Fraction", "mixed", fractions.map((label, i) => [label, i === 1]));
  pane.append(button("Clear history", () => { calc.history = []; void calc.save(); }),
    button("Clear memories", () => { for (const key of Object.keys(calc.memory)) delete calc.memory[key as keyof typeof calc.memory]; void calc.save(); }));
  return pane;
}

export function mountSettings(calc: Calculator): Mount {
  return el => calc.subscribe(() => el.replaceChildren(settings(calc)));
}

function setupScreen(calc: Calculator, setup: Setup) {
  const screen = element("div", "ex-screen");
  const title = setup.digits ? setup.page + " · Decimals" : setup.page;
  const header = element("div", "ex-screen-title", title);
  header.append(button(setup.page === "SETUP" ? "Close" : "Back", () => calc.press(["DEL"])));
  const grid = element("div", "ex-choices");
  grid.style.gridTemplateColumns = `repeat(${setup.columns}, 1fr)`;
  const { angle, display, digits, mixed } = calc.prefs;
  const values = [angle, display.startsWith("Norm") ? display : display + " " + digits, fractions[Number(mixed)]];
  setup.items.forEach((label, i) => {
    const number = String(setup.digits ? i : i + 1);
    const item = button(setup.digits ? label : number + "  " + label, () => calc.press([number]));
    if (setup.page === "SETUP") item.append(element("span", "", values[i] + " ▸"));
    if (i === setup.cursor) item.setAttribute("aria-current", "true");
    grid.append(item);
  });
  screen.append(header, grid);
  return screen;
}

export function calculatorKey(event: KeyboardEvent, calc?: Calculator) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if ((event.key === "Enter" || event.key === " ") && event.target !== event.currentTarget &&
      (event.target as Element)?.closest("button")) return;
  if (calc?.menu) return event.key === "Escape" ? "History" : undefined;
  if (event.key === "e" && calc?.session?.base !== "HEX" && calc?.mode !== "Spreadsheet") return "e";
  if (event.key === "=" && calc?.mode === "Spreadsheet" && calc.session?.page?.kind === "grid" &&
      !calc.editor.tree.length && !calc.setup && calc.menuIndex === undefined) return "equalsSign";
  if (/^[a-fA-F]$/.test(event.key)) return event.key.toUpperCase();
  if (/^[ixy:]$/.test(event.key)) return event.key;
  return keyboard[event.key] ?? (/^[0-9+().,%!=]$/.test(event.key) ? event.key : undefined);
}

export function keepActionFocus(detail: number, button: Element, focusInside: boolean) {
  return detail === 0 && focusInside && !!button.closest(".ex-actions");
}

function keyFace(face: string) {
  const cap = element("span", "ex-face", face === "." ? "•" : face);
  if (face === "□/□") {
    const fraction = element("span", "ex-fraction");
    fraction.append(element("span", "", "□"), element("span", "", "□"));
    cap.replaceChildren(fraction);
  } else if (face === "∫") {
    const bounds = element("span", "ex-bounds");
    bounds.append(element("span","","□"),element("span","","□"));
    cap.replaceChildren("∫", bounds, element("span","", "▬"));
  } else if (face === "logₐ□") cap.replaceChildren("log", element("sub", "", "□"), "□");
  else if (face === "x^□") cap.replaceChildren("x", element("sup", "", "□"));
  return cap;
}

export function mountCalculator(calc: Calculator): Mount {
  return el => {
    const root = element("section", "ex-calculator");
    root.setAttribute("aria-label", "Scientific calculator");
    root.dataset.gestureExclude = "true";
    root.tabIndex = 0;
    const shell = element("div", "ex-shell"), front = element("div", "ex-front");
    const badge = element("div", "ex-badge");
    badge.append(element("strong", "", "YAPEXAM"), element("i", "", "570EX"), element("span", "", "SCIENTIFIC"));
    const bezel = element("div", "ex-bezel"), lcd = element("div", "ex-lcd");
    const status = element("div", "ex-status"), input = element("div", "ex-input"), output = element("output", "ex-output");
    const actions = element("div", "ex-actions"), message = element("div", "ex-message");
    message.setAttribute("role", "status");
    const unit = element("b", ""), indicator = element("span", ""), mode = element("span", "");
    status.append(unit, indicator, message, mode);
    lcd.append(status, input, output);
    bezel.append(lcd);
    const copy = button("Copy", async () => {
      try { await navigator.clipboard.writeText(calc.text); copy.textContent = "Copied"; }
      catch { copy.textContent = "Copy failed"; }
    });
    copy.setAttribute("aria-live", "polite");
    const history = button("History", () => calc.press(["History"]));
    actions.append(copy, history);
    const body = element("div", "ex-body"), menu = element("div", "ex-menu");
    const key = (spec: Key, round = false) => {
      const [face, shift, alpha, base] = spec;
      const node = button("", () => calc.press(spec), round ? "ex-key ex-round" : "ex-key");
      node.dataset.key = face;
      node.setAttribute("aria-label", face);
      if (shift || alpha || base) node.title = [shift && "SHIFT  " + shift, alpha && "ALPHA  " + alpha, base && "Base-N  " + base].filter(Boolean).join("   ");
      if (round || shift || alpha || base) {
        const legend = element("span", "ex-legend");
        if (face === "MENU") legend.append("MENU", element("b", "", "SETUP"));
        else if (round) legend.textContent = face;
        else if (face === "ENG") legend.append("∠ ←", element("b", "", "i"));
        else legend.append(element("span", "", shift === "RCL" ? "RECALL" : shift), element("span", "", alpha));
        if (base) legend.append(element("b", "", base));
        node.append(legend);
      }
      node.append(keyFace(round ? "" : face));
      return node;
    };
    const fn = element("div", "ex-functions"), dpad = element("div", "ex-pad"), num = element("div", "ex-numbers");
    for (const arrow of ["◀", "▲", "▼", "▶"]) dpad.append(key([arrow]));
    const shift = key(["SHIFT"], true), alpha = key(["ALPHA"], true), setup = key(["MENU", "SETUP"], true);
    fn.append(shift, alpha, dpad, setup, key(["ON"], true));
    for (const spec of functions) fn.append(key(spec));
    for (const spec of numbers) num.append(key(spec));
    body.append(fn, num, menu);
    front.append(badge, bezel, body);
    shell.append(front);
    root.append(shell, actions);
    el.append(root);

    root.onkeydown = event => {
      const action = calculatorKey(event, calc);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      root.focus({ preventScroll: true });
      calc.press([action]);
    };
    root.onclick = event => {
      const button = (event.target as Element).closest("button");
      if (button && !keepActionFocus(event.detail, button, root.contains(document.activeElement))) {
        root.focus({ preventScroll: true });
      }
    };
    const dispose = calc.subscribe(() => {
      const layer = calc.editor.layer;
      shift.setAttribute("aria-pressed", String(layer === "SHIFT"));
      alpha.setAttribute("aria-pressed", String(layer === "ALPHA"));
      setup.setAttribute("aria-pressed", String(!!calc.setup || calc.menuIndex !== undefined));
      history.setAttribute("aria-expanded", String(calc.menu === "History"));
      copy.disabled = !calc.text;
      if (copy.textContent !== "Copy") copy.textContent = "Copy";
      menu.hidden = !calc.menu;
      fn.inert = num.inert = !!calc.menu;
      menu.replaceChildren();
      if (calc.menu === "History") {
        const title = element("div", "ex-options");
        title.append(element("strong", "", calc.menu), button("Close", () => calc.press([calc.menu])));
        menu.append(title);
        if (!calc.history.length) menu.append(element("small", "", "No calculations yet."));
        for (const entry of calc.history) {
          const item = button("", () => calc.recall(entry.tree), "ex-history");
          item.append(expression(entry.tree), " = " + entry.result);
          menu.append(item);
        }
      }
      lcd.querySelector(".ex-screen, .ex-mode-screen")?.remove();
      if (!calc.setup && (calc.menuIndex !== undefined || calc.session?.page)) {
        status.hidden = input.hidden = output.hidden = true;
        const screen = calc.menuIndex !== undefined ? menuScreen(calc) : modeScreen(calc, calc.session!);
        lcd.append(screen);
        const current = screen.querySelector<HTMLElement>(".ex-coefficients [aria-current]");
        if (current) {
          const line = current.parentElement!;
          const x = current.getBoundingClientRect().right - line.getBoundingClientRect().right;
          if (x > 0) line.scrollLeft = x + 28;
        }
        const cursor = screen.querySelector(".ex-caret");
        if (cursor) {
          const line = cursor.closest<HTMLElement>(".ex-readout, button")!;
          line.scrollLeft = cursor.getBoundingClientRect().left - line.getBoundingClientRect().left - line.clientWidth * .75;
        }
        return;
      }
      status.hidden = input.hidden = output.hidden = !!calc.setup;
      if (calc.setup) {
        lcd.append(setupScreen(calc, calc.setup));
        return;
      }
      const { angle, display, digits } = calc.prefs;
      unit.textContent = angle[0]!;
      const modifier = layer === "SHIFT" ? "S" : layer === "ALPHA" ? "A" : layer;
      indicator.textContent = [modifier, calc.memory.M?.value ? "M" : ""].filter(Boolean).join(" ");
      indicator.hidden = !!calc.status || !indicator.textContent;
      mode.textContent = calc.mode === "Base-N" ? calc.session!.base : calc.session ? calc.mode :
        "Math  " + display + (display.startsWith("Norm") ? "" : digits);
      unit.hidden = mode.hidden = !!calc.status;
      if (message.textContent !== calc.status) message.textContent = calc.status;
      const empty = !calc.editor.tree.length;
      input.replaceChildren(empty && calc.output ? "" : expression(calc.editor.tree, calc.output ? undefined : calc.editor, row => { calc.focusField(row); root.focus({ preventScroll: true }); }));
      output.classList.toggle("ex-binary", calc.mode === "Base-N" && calc.session?.base === "BIN");
      const binary = output.classList.contains("ex-binary");
      const modeOutput = binary ? calc.output.match(/.{4}/g)?.join(" ").replace(/^(.{19}) /, "$1\n") ?? "" : calc.output;
      const plain = calc.session || calc.output.includes("=");
      output.replaceChildren(plain ? modeOutput : calc.output || empty ? resultLine(calc.output || "0") : "");
      if (calc.output) input.scrollLeft = input.scrollTop = 0;
      const caret = input.querySelector(".ex-caret");
      if (caret) {
        const rect = caret.getBoundingClientRect(), box = input.getBoundingClientRect();
        if (rect.right > box.right || rect.left < box.left) input.scrollLeft += rect.left - box.left - box.width / 2;
        if (rect.bottom > box.bottom || rect.top < box.top) input.scrollTop += rect.top - box.top - box.height / 2;
      }
    });
    return () => { dispose(); root.remove(); };
  };
}
