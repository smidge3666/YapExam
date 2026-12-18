import type { Mount } from "@shared/plugin-sdk.js";
import type { Calculator } from "../calculator.js";
import { functions, hyperbolic, keyboard, numbers, options, type Key } from "./keypad.js";
import { element, expression, resultLine } from "./display.js";

function button(label: string, run: () => void, className = "") {
  const node = element("button", className, label);
  node.type = "button";
  node.onclick = run;
  return node;
}

function setup(calc: Calculator, full: boolean) {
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
  group("Angle", "angle", [["Deg", "Deg"], ["Rad", "Rad"], ["Grad", "Grad"]]);
  group("Display", "display", [["Norm1", "Norm1"], ["Norm2", "Norm2"], ["Fix", "Fix"], ["Sci", "Sci"]]);
  if (["Fix", "Sci"].includes(calc.prefs.display)) {
    group("Decimals", "digits", Array.from({ length: 10 }, (_, i) => [String(i), i]));
  }
  group("Fraction", "mixed", [["d/c", false], ["a b/c", true]]);
  if (full) {
    pane.append(button("Clear history", () => { calc.history = []; void calc.save(); }),
      button("Clear memories", () => { calc.memory = {}; void calc.save(); }));
  }
  return pane;
}

export function mountSettings(calc: Calculator): Mount {
  return el => calc.subscribe(() => el.replaceChildren(setup(calc, true)));
}

export function calculatorKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if ((event.key === "Enter" || event.key === " ") && event.target !== event.currentTarget &&
      (event.target as Element)?.closest("button")) return;
  return keyboard[event.key] ?? (/^[0-9+().,%!=]$/.test(event.key) ? event.key : undefined);
}

export function mountCalculator(calc: Calculator): Mount {
  return el => {
    const root = element("section", "ex-calculator");
    root.setAttribute("aria-label", "Scientific calculator");
    root.dataset.gestureExclude = "true";
    root.tabIndex = 0;
    const lcd = element("div", "ex-lcd");
    const status = element("div", "ex-status"), input = element("div", "ex-input"), output = element("output", "ex-output");
    lcd.append(status, input, output);
    const actions = element("div", "ex-actions"), message = element("div", "ex-message");
    message.setAttribute("role", "status");
    const copy = button("Copy", async () => {
      try { await navigator.clipboard.writeText(calc.text); message.textContent = "Copied."; }
      catch { message.textContent = "Clipboard unavailable."; }
    });
    actions.append(button("Insert into answer", () => calc.insert()), copy, button("History", () => calc.press(["History"])));
    const body = element("div", "ex-body"), menu = element("div", "ex-menu");
    const key = (spec: Key) => {
      const [face, shift, alpha] = spec;
      const node = button("", () => calc.press(spec), "ex-key");
      node.dataset.key = face;
      node.setAttribute("aria-label", face);
      if (shift || alpha) {
        const legend = element("span", "ex-legend");
        legend.append(element("span", "", shift), element("span", "", alpha));
        node.append(legend);
      }
      node.append(element("span", "ex-face", face));
      return node;
    };
    const top = element("div", "ex-top"), dpad = element("div", "ex-pad");
    for (const arrow of ["◀", "▲", "▼", "▶"]) dpad.append(key([arrow]));
    top.append(key(["SHIFT"]), key(["ALPHA"]), dpad, key(["SETUP"]), key(["ON"]));
    const fn = element("div", "ex-functions"), num = element("div", "ex-numbers");
    fn.append(...functions.map(key));
    num.append(...numbers.map(key));
    body.append(top, fn, num, menu);
    root.append(lcd, actions, message, body);
    el.append(root);

    root.onkeydown = event => {
      const action = calculatorKey(event);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      calc.press([action]);
    };
    root.onclick = event => {
      if ((event.target as Element).closest(".ex-key")) root.focus({ preventScroll: true });
    };
    const dispose = calc.subscribe(() => {
      const layer = calc.editor.layer;
      root.dataset.layer = layer ?? "";
      status.textContent = [layer === "SHIFT" ? "S" : layer === "ALPHA" ? "A" : layer, calc.memory.M?.value ? "M" : "",
        calc.prefs.angle[0], "Math", calc.prefs.display].filter(Boolean).join("  ");
      input.replaceChildren(expression(calc.editor.tree, calc.result ? undefined : calc.editor));
      const caret = input.querySelector(".ex-caret");
      if (caret) {
        const rect = caret.getBoundingClientRect(), box = input.getBoundingClientRect();
        if (rect.right > box.right || rect.left < box.left) input.scrollLeft += rect.left - box.left - box.width / 2;
      }
      output.replaceChildren(resultLine(calc.output));
      message.textContent = calc.status;
      menu.hidden = !calc.menu;
      menu.replaceChildren();
      if (calc.menu) {
        const title = element("div", "ex-options");
        title.append(element("strong", "", calc.menu), button("Close", () => calc.press([calc.menu])));
        menu.append(title);
        if (calc.menu === "SETUP") menu.append(setup(calc, false));
        else if (calc.menu === "History") {
          if (!calc.history.length) menu.append(element("small", "", "No calculations yet."));
          for (const entry of calc.history) {
            const history = button("", () => calc.recall(entry.tree), "ex-history");
            history.append(expression(entry.tree), " = " + entry.result);
            menu.append(history);
          }
        } else for (const item of calc.menu === "hyp" ? hyperbolic : options) menu.append(key([item]));
      }
    });
    return () => { dispose(); root.remove(); };
  };
}
