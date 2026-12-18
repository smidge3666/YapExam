import type { Angle } from "../engine/evaluator.js";
import type { Format } from "../engine/rational.js";

export type Preferences = Format & { angle: Angle };
export const angles = ["Deg", "Rad", "Grad"] as const;
export const formats = ["Norm1", "Norm2", "Fix", "Sci"] as const;
export const fractions = ["d/c", "a b/c"] as const;
const categories = ["Angle", "Display", "Fraction"] as const;
type Page = "SETUP" | typeof categories[number] | "Fix" | "Sci";

/** The LCD and keypad share the same numbered choices. Commit Fix/Sci only after a digit. */
export class Setup {
  page: Page = "SETUP";
  cursor = 0;

  get digits() { return this.page === "Fix" || this.page === "Sci"; }
  get columns() { return this.digits ? 5 : this.page === "Display" ? 2 : 1; }
  get items() {
    switch (this.page) {
      case "SETUP": return categories;
      case "Angle": return angles;
      case "Display": return formats;
      case "Fraction": return fractions;
      default: return Array.from({ length: 10 }, (_, i) => String(i));
    }
  }
  press(key: string, prefs: Preferences): "open" | "close" | "save" {
    if (key === "AC" || key === "ON") return "close";
    if (key === "DEL" || key === "◀" && this.columns === 1) {
      if (this.page === "SETUP") return "close";
      if (this.page === "Fix" || this.page === "Sci") {
        this.cursor = formats.indexOf(this.page);
        this.page = "Display";
      } else {
        this.cursor = categories.indexOf(this.page);
        this.page = "SETUP";
      }
      return "open";
    }
    const count = this.items.length;
    const step = key === "▲" ? -this.columns : key === "▼" ? this.columns :
      key === "◀" ? -1 : key === "▶" && this.columns > 1 ? 1 : 0;
    if (step) {
      this.cursor = (this.cursor + step + count) % count;
      return "open";
    }
    const index = key === "=" || key === "▶" ? this.cursor :
      /^\d$/.test(key) ? Number(key) - (this.digits ? 0 : 1) : -1;
    if (index < 0 || index >= count) return "open";
    switch (this.page) {
      case "SETUP":
        this.page = categories[index]!;
        this.cursor = [angles.indexOf(prefs.angle), formats.indexOf(prefs.display), Number(prefs.mixed)][index]!;
        return "open";
      case "Angle": prefs.angle = angles[index]!; break;
      case "Fraction": prefs.mixed = index === 1; break;
      case "Display": {
        const display = formats[index]!;
        if (display === "Fix" || display === "Sci") {
          this.page = display;
          this.cursor = prefs.digits;
          return "open";
        }
        prefs.display = display;
        break;
      }
      case "Fix": case "Sci":
        prefs.display = this.page;
        prefs.digits = index;
        break;
    }
    return "save";
  }
}
