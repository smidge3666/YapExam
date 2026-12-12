import { Children, isValidElement, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEEPGRAM_PROFILES, type DeepgramProfile } from "@shared/types.js";
import { DeepgramProfileControl } from "./DeepgramSettings.js";

const render = (mobile: boolean, profile: DeepgramProfile | null) =>
  renderToStaticMarkup(<DeepgramProfileControl mobile={mobile} profile={profile} onChange={vi.fn()} />);

describe("Deepgram transcription profile control", () => {
  it("stacks the mobile credential field and full-width button instead of shrinking the field", () => {
    const css = readFileSync(new URL("./mobile.css", import.meta.url), "utf8");
    const rule = (selector: string) => css.split(`:root[data-mobile="true"] ${selector} {`)[1]?.split("}")[0] ?? "";
    expect(rule(".deepgram-settings button")).toContain("width: 100%;");
    expect(rule(".deepgram-form")).toContain("flex-direction: column;");
    expect(rule(".deepgram-form")).toContain("align-items: stretch;");
    expect(rule(".deepgram-form .field")).toContain("flex: none;");
  });

  it("offers every supported profile as a labelled native radio in a single mobile group without preselecting a null profile", () => {
    const html = render(true, null);
    const labelId = html.match(/role="radiogroup" aria-labelledby="([^"]+)"/)?.[1];
    expect(labelId).toBeTruthy();
    expect(html).toContain(`<legend id="${labelId}">Transcription profile</legend>`);
    expect(html).not.toContain("<select");
    const radios = [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map(match => match[0]);
    expect(radios).toHaveLength(DEEPGRAM_PROFILES.length);
    expect(new Set(radios.map(radio => radio.match(/name="([^"]+)"/)?.[1])).size).toBe(1);
    for (const [index, profile] of DEEPGRAM_PROFILES.entries()) {
      expect(radios[index]).toContain(`value="${profile}"`);
      expect(html).toContain(`/><span>${profile}</span></label>`);
    }
    expect(html).not.toContain('checked=""');
  });

  it.each([...DEEPGRAM_PROFILES])("marks the persisted mobile profile %s as the only checked choice", profile => {
    const html = render(true, profile);
    const checked = [...html.matchAll(/<input[^>]*checked=""[^>]*>/g)];
    expect(checked).toHaveLength(1);
    expect(checked[0]?.[0]).toContain(`value="${profile}"`);
  });

  it.each([...DEEPGRAM_PROFILES])("only requests a profile change when the mobile radio for %s is activated", profile => {
    const onChange = vi.fn<(profile: DeepgramProfile) => void>();
    let activate: (() => void) | undefined;
    // Capture the native input's real React callback during a server render.
    // The offline Vitest environment has no DOM event implementation.
    function Capture() {
      const control = DeepgramProfileControl({ mobile: true, profile: null, onChange });
      for (const label of Children.toArray(control.props.children as ReactNode)) {
        if (!isValidElement<{ children: ReactNode }>(label) || label.type !== "label") continue;
        const radio = Children.toArray(label.props.children).find(child =>
          isValidElement<{ type: string; value: string }>(child) &&
          child.type === "input" && child.props.type === "radio" && child.props.value === profile);
        if (isValidElement<{ onChange: () => void }>(radio)) activate = radio.props.onChange;
      }
      return control;
    }
    renderToStaticMarkup(<Capture />);
    expect(onChange).not.toHaveBeenCalled();
    expect(activate).toBeTypeOf("function");
    activate!();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(profile);
  });

  it("preserves the desktop select, including its disabled placeholder and persisted selection", () => {
    const empty = render(false, null);
    expect(empty).toContain("<select>");
    expect(empty).toContain('<option disabled="" value="" selected="">Select a profile</option>');
    expect(empty).not.toContain('type="radio"');
    for (const profile of DEEPGRAM_PROFILES) {
      const html = render(false, profile);
      expect(html).toContain(`<option value="${profile}" selected="">${profile}</option>`);
    }
  });
});
