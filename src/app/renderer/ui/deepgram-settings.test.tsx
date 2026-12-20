// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEEPGRAM_PROFILES, type DeepgramProfile } from "@shared/types.js";
import { DeepgramProfileControl, DeepgramSettings } from "./DeepgramSettings.js";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot> | null = null;
function mount(control: React.ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  return act(async () => { root?.render(control); });
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
});

// scripts/custom-provider-layout-offline.mjs also checks mobile credential geometry.
describe("Deepgram transcription profile control", () => {
  it("requires a password and disables submission without storage", async () => {
    const status = { storageAvailable: false, configured: false };
    vi.stubGlobal("harness", { "deepgram:status": async () => ({ ok: true, value: status }) });
    await mount(<DeepgramSettings />);
    const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(input.required).toBe(true);
    expect(input.autocomplete).toBe("new-password");
    expect(input.form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("groups labelled mobile radios without preselecting a null profile", async () => {
    await mount(<DeepgramProfileControl mobile profile={null} onChange={vi.fn()} />);
    const group = host.querySelector('[role="radiogroup"]')!;
    const legend = group.querySelector("legend")!;
    expect(legend.textContent).toBe("Transcription profile");
    expect(group.getAttribute("aria-labelledby")).toBe(legend.id);
    expect(host.querySelector("select")).toBeNull();
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(new Set(radios.map(radio => radio.name)).size).toBe(1);
    expect(radios.map(radio => radio.value)).toEqual(DEEPGRAM_PROFILES);
    expect(radios.map(radio => radio.labels?.[0]?.textContent)).toEqual(DEEPGRAM_PROFILES);
    expect(group.querySelector(":checked")).toBeNull();
  });

  it.each([...DEEPGRAM_PROFILES])("selects only the persisted mobile profile %s", async profile => {
    await mount(<DeepgramProfileControl mobile profile={profile} onChange={vi.fn()} />);
    expect(Array.from(host.querySelectorAll<HTMLInputElement>(":checked"), input => input.value)).toEqual([profile]);
  });

  it.each([...DEEPGRAM_PROFILES])("changes to %s only on activation", async profile => {
    const onChange = vi.fn<(profile: DeepgramProfile) => void>();
    await mount(<DeepgramProfileControl mobile profile={null} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLInputElement>(`input[value="${profile}"]`)!.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(profile);
  });

  it("preserves the desktop select with its disabled placeholder and persisted selection", async () => {
    const control = (profile: DeepgramProfile | null) =>
      <DeepgramProfileControl mobile={false} profile={profile} onChange={vi.fn()} />;
    await mount(control(null));
    const select = host.querySelector("select")!;
    expect(select.value).toBe("");
    expect(select.selectedOptions[0]?.disabled).toBe(true);
    expect(select.selectedOptions[0]?.text).toBe("Select a profile");
    expect(host.querySelector('[type="radio"]')).toBeNull();
    for (const profile of DEEPGRAM_PROFILES) {
      act(() => root?.render(control(profile)));
      expect(select.value).toBe(profile);
      expect(select.selectedOptions[0]?.text).toBe(profile);
    }
  });
});
