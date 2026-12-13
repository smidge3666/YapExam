import { Children, isValidElement, type ReactNode, type MouseEventHandler, type SelectHTMLAttributes } from "react";
import { isMobile } from "../mobile-lifecycle.js";
import { ModelPicker, type ModelPickerOption } from "./ModelPicker.js";

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value" | "onClick"> & {
  label: string;
  onClick?: MouseEventHandler<HTMLElement>;
  value: string | number;
  onValueChange: (value: string) => void;
  "data-testid"?: string;
};

type OptionProps = { children?: ReactNode; value?: string | number; label?: string; disabled?: boolean };
function optionText(children: ReactNode): string {
  return Children.toArray(children).map(child => typeof child === "string" || typeof child === "number" ? String(child) : "").join("");
}

function pickerOptions(children: ReactNode, group?: string, disabled = false): ModelPickerOption[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child)) return [];
    const props = child.props;
    if (child.type === "optgroup") return pickerOptions(props.children, props.label, disabled || props.disabled);
    if (child.type !== "option") return [];
    const label = props.label ?? optionText(props.children);
    const value = String(props.value ?? label);
    return [{ key: value, value, label, group, disabled: disabled || props.disabled }];
  });
}

/** Preserve native desktop controls; mobile uses the existing click-only YapExam picker. */
export function SettingsSelect({ label, value, onValueChange, children, ...props }: Props) {
  if (!isMobile()) return <select {...props} value={value} onChange={event => onValueChange(event.target.value)}>{children}</select>;
  return <div className="mobile-settings-select" onClick={props.onClick}>
    <ModelPicker label={label} id={props.id} testId={props["data-testid"]} value={String(value)} disabled={props.disabled}
      options={pickerOptions(children)} onChange={onValueChange} />
  </div>;
}
