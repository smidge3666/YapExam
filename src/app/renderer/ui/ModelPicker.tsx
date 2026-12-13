import { useEffect, useId, useRef, useState } from "react";

export interface ModelPickerOption {
  readonly key: string;
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly group?: string;
}

/** Open on click (not pointer-down); a separate click or keyboard activation commits. */
export function ModelPicker({ label, value, options, onChange, emptyTriggerLabel, triggerLabel, disabled, id, testId }: {
  label: string; value: string; options: readonly ModelPickerOption[]; onChange: (value: string) => void; emptyTriggerLabel?: string; triggerLabel?: string; disabled?: boolean; id?: string; testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const enabled = () => Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? []);
  const close = (restore = false) => { setOpen(false); if (restore) trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (open) (enabled().find(el => el.getAttribute("aria-selected") === "true") ?? enabled()[0])?.focus();
  }, [open]);
  const selected = options.find(option => option.value === value);
  return <div className="model-picker" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }} onKeyDown={event => {
    if (disabled) return;
    if (event.key === "Escape" && open) { event.preventDefault(); close(true); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      const items = enabled(), index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }}>
    <button type="button" ref={trigger} id={id} data-testid={testId} className="model-picker-trigger" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={menuId} data-value={value} disabled={disabled} onClick={() => setOpen(previous => !previous)}><span>{triggerLabel ?? (!value && emptyTriggerLabel ? emptyTriggerLabel : selected?.label ?? value)}</span><span aria-hidden="true">⌄</span></button>
    <div role="listbox" aria-label={label} id={menuId} className="model-picker-menu" hidden={!open}>
      {options.map((option, index) => <div key={option.key}>
        {option.group && option.group !== options[index - 1]?.group && <div className="model-picker-group">{option.group}</div>}
        <button type="button" role="option" tabIndex={-1} data-value={option.value} aria-selected={option.value === value && option === selected} disabled={disabled || option.disabled} onClick={() => { if (!disabled && !option.disabled) { close(true); onChange(option.value); } }}>{option.label}</button>
      </div>)}
    </div>
  </div>;
}
