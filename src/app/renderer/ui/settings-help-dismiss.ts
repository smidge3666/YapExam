/** Consume a single Settings help layer before navigating out of Settings. */
export function dismissSettingsHelp(doc: Document, except?: HTMLButtonElement | null): boolean {
  const open = Array.from(doc.querySelectorAll<HTMLButtonElement>("[data-settings-help-open]"))
    .filter(button => button !== except && button.getClientRects().length && !button.closest("[hidden], [inert], [aria-hidden='true']")).at(-1);
  if (!open) return false;
  open.dispatchEvent(new Event("yapexam:settings-help-dismiss"));
  return true;
}
