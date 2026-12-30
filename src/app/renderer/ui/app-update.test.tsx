// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "@shared/storage-keys.js";
import { UNSUPPORTED_UPDATE, type UpdateStatus } from "@shared/update-ipc.js";
import { AppUpdateBanner, AppUpdateProvider } from "./AppUpdateBanner.js";
import { AppUpdateSettings } from "./AppUpdateSettings.js";

const available = { tagName: "v2.0.0", version: "2.0.0", publishedAt: null, assetName: "a.apk",
  releaseUrl: "https://github.com/smidge3666/YapExam/releases/tag/v2.0.0", assetSize: 3000000,
  downloadUrl: "https://objects.githubusercontent.com/a.apk", sha256: "a".repeat(64) };
const initial: UpdateStatus = { ...UNSUPPORTED_UPDATE, supported: true, mode: "android_apk", variant: "android-agy",
  phase: "available", currentVersion: "1.0.0", available };

let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(status = initial, settings = false) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let publish!: (next: UpdateStatus) => void;
  const api = {
    onUpdateState: (fn: typeof publish) => { publish = fn; return () => {}; },
    "update:status": vi.fn(async () => ({ ok: true, value: status })),
    "update:check": vi.fn(), "update:download": vi.fn(), "update:cancel": vi.fn(),
    "update:install": vi.fn(), "update:openReleaseNotes": vi.fn(),
  };
  vi.stubGlobal("harness", api);
  root = createRoot(document.body.appendChild(document.createElement("main")));
  const render = (busy: boolean) => act(async () => root.render(<AppUpdateProvider busy={busy}>
    {settings ? <AppUpdateSettings /> : <AppUpdateBanner />}
  </AppUpdateProvider>));
  await render(false);
  return { api, render, push: (patch: Partial<UpdateStatus>) => act(() => publish({ ...status, ...patch })) };
}
const button = (name: string) => [...document.querySelectorAll("button")].find(b => b.textContent === name);
const click = (name: string) => act(() => button(name)!.click());

it("dismisses only the current tag on Home and hides updates during study", async () => {
  const { api, render, push } = await mount();
  expect(api["update:check"]).toHaveBeenCalledWith({ manual: false });
  expect(document.body.textContent).toContain("YapExam v2.0.0 is available");
  click("Update");
  click("Release notes");
  expect(api["update:download"]).toHaveBeenCalledOnce();
  expect(api["update:openReleaseNotes"]).toHaveBeenCalledOnce();
  click("×");
  expect(document.body.textContent).toBe("");
  expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.updatePrefs)!)).toMatchObject({ dismissedTag: "v2.0.0" });
  push({ available: { ...available, tagName: "v3.0.0", version: "3.0.0" } });
  expect(document.body.textContent).toContain("v3.0.0");
  await render(true);
  expect(document.body.textContent).toBe("");
});

it("shows progress, cancellation, verification and foreground permission refresh after dismissal", async () => {
  const { api, push } = await mount();
  click("×");
  push({ phase: "downloading", downloadedBytes: 2000000, totalBytes: 3000000 });
  expect(document.querySelector("progress")?.value).toBe(2000000);
  expect(document.body.textContent).toContain("2.0 / 3.0 MB");
  click("Cancel");
  expect(api["update:cancel"]).toHaveBeenCalledOnce();
  push({ phase: "verifying" });
  expect(document.body.textContent).toContain("Verifying");
  push({ phase: "permission_required" });
  click("Open settings");
  act(() => { window.dispatchEvent(new Event("focus")); });
  expect(api["update:status"]).toHaveBeenCalledTimes(2);
  push({ phase: "ready_to_install" });
  expect(button("Open settings")).toBeUndefined();
  click("Install now");
  expect(api["update:install"]).toHaveBeenCalledTimes(2);
});

it("keeps manual checks and download page fallback in Settings", async () => {
  const lastCheckedAt = new Date().toISOString();
  localStorage.setItem(STORAGE_KEYS.updatePrefs, JSON.stringify({ lastCheckedAt, dismissedTag: available.tagName }));
  const { api, push } = await mount(initial, true);
  expect(document.body.textContent).toContain("v1.0.0 · Android (AGY)");
  expect(api["update:check"]).not.toHaveBeenCalled();
  click("Check for updates");
  expect(api["update:check"]).toHaveBeenCalledWith({ manual: true });
  const checkedAt = new Date(Date.now() + 1000).toISOString();
  push({ phase: "checking", checkedAt });
  expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.updatePrefs)!)).toMatchObject({ lastCheckedAt: checkedAt });
  push({ available: { ...available, sha256: null } });
  expect(button("Update")).toBeUndefined();
  click("Download page");
  expect(api["update:openReleaseNotes"]).toHaveBeenCalledOnce();
  push({ phase: "error", error: "Back up in Settings → General → Backup folder" });
  expect(document.body.textContent).toContain("Backup folder");
});

it.each([true, false])("leaves unsupported platforms quiet (settings=%s)", async settings => {
  const { api } = await mount(UNSUPPORTED_UPDATE, settings);
  expect(document.body.textContent).toBe("");
  expect(api["update:check"]).not.toHaveBeenCalled();
  expect(localStorage.getItem(STORAGE_KEYS.updatePrefs)).toBeNull();
});
