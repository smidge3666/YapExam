import type { Card } from "./library.js";

// Model text and old drafts are literal. Only the editor can opt into this
// small formatting vocabulary. Never pass attributes, links or media markup.
export function html(text: string, rich = false) {
  const escaped = text.trim().replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\[(?=sound:|\/?latex\]|\/?\$)/gi, "&#91;").replace(/\r?\n/g, "<br>");
  return rich ? escaped.replace(/&lt;(\/?(?:b|i|u|s|sub|sup)|br)&gt;/gi, "<$1>")
    .replace(/&amp;(lt|gt|amp|nbsp|#91);/g, "&$1;") : escaped;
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
  const front = html(card.front, card.rich);
  if (!plain(front) || card.front.length > 20000 || card.back.length > 20000) return false;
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
