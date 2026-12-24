import type { Card } from "./library.js";

// Escape every field first. Reintroduce only fixed formatting elements and a
// validated foreground colour, never arbitrary attributes, CSS, links or images.
export const palette = {
  "light blue": "#99c1f1",
  "light green": "#8ff0a4",
  "light yellow": "#f9f06b",
  "light orange": "#ffbe6f",
  "light red": "#f66151",
  "light purple": "#dc8add",
  "light brown": "#cdab8f",
  white: "#ffffff",
  blue: "#62a0ea",
  green: "#57e389",
  yellow: "#f8e45c",
  orange: "#ffa348",
  red: "#ed333b",
  purple: "#c061cb",
  brown: "#b5835a",
  "off-white": "#f6f5f4",
} as const;
const legacyClassPalette: Record<string, string> = {
  red: palette.red,
  orange: palette.orange,
  yellow: palette.yellow,
  green: palette.green,
  blue: palette.blue,
  purple: palette.purple,
  pink: "#d75b96",
};
const color = (input: string) => {
  const value = input.trim().toLowerCase();
  if (/^(?:black|white|gray|grey|silver|red|maroon|orange|yellow|olive|green|lime|aqua|teal|blue|navy|purple|pink|fuchsia)$/i.test(value)) return value;
  if (/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/.test(value)) return value;
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(value);
  if (rgb && rgb.slice(1).every(n => Number(n) <= 255)) return "#" + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, "0")).join("");
  return null;
};
export function html(text: string, rich = false) {
  const escaped = text.trim().replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\[(?=sound:|\/?latex\]|\/?\$)/gi, "&#91;").replace(/\r?\n/g, "<br>");
  // Older generated notes may contain paired formatting tags without a rich flag.
  // Bare angle brackets, scientific inequalities and unknown tags remain literal.
  if (!rich && !/<br\s*\/?>|<\/(?:b|strong|i|em|u|s|sub|sup|span|font)>/i.test(text)) return escaped;
  return escaped.replace(/&lt;(\/?(?:b|strong|i|em|u|s|sub|sup)|br\s*\/?)&gt;/gi,
    (_, tag: string) => tag.toLowerCase().startsWith("br") ? "<br>" : "<" + tag.toLowerCase() + ">")
    .replace(/&lt;b class=["'](red|orange|yellow|green|blue|purple|pink)["']&gt;/gi,
      (_, name: string) => '<b style="color:' + legacyClassPalette[name.toLowerCase()] + '">')
    .replace(/&lt;(span|b) style=["']\s*color\s*:\s*([^;'"&]{1,35})\s*;?\s*["']&gt;|&lt;font color=["']([^'"&]{1,35})["']&gt;/gi,
      (source, tag: string | undefined, style: string | undefined, font: string) => {
        const safe = color(style ?? font);
        return safe ? '<' + (tag?.toLowerCase() ?? "span") + ' style="color:' + safe + '">' : source;
      })
    .replace(/&lt;\/(?:font|span)&gt;/gi, "</span>")
    .replace(/&amp;(lt|gt|amp|nbsp|#91);/g, "&$1;");
}
export const deletion = /\{\{c([1-9]\d?)::([^{}]+?)\}\}/g;
export function ordinals(card: Card) {
  if (card.type !== "Cloze") return [0];
  return [...new Set(Array.from(card.front.matchAll(deletion), m => Number(m[1]) - 1))].sort((a,b) => a-b);
}
export function plain(value: string) {
  return value.replace(/<br>/gi, " ").replace(/<[^>]*>/g, "").replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&#91;", "[").replaceAll("&amp;", "&").trim();
}
export function complete(card: Card) {
  if (card.front.length > 20000 || card.back.length > 20000) return false;
  const front = html(card.front, card.rich);
  if (!plain(front)) return false;
  if (card.type !== "Cloze") return !!plain(html(card.back, card.rich));
  const ids = ordinals(card);
  return ids.length > 0 && ids.every((id,i) => id === i) && !/\{\{|\}\}/.test(front.replace(deletion, ""))
    && Array.from(front.matchAll(deletion)).every(m => plain(m[2]!) && !m[2]!.includes("::"));
}
export function fieldsFor(card: Card) {
  const front = html(card.front, card.rich);
  const back = html(card.back, card.rich);
  return { front, back: card.accent === "blue" || card.accent === "green" ? `<b class="${card.accent}">${back}</b>` : back };
}
