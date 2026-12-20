// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { BackupStatus } from "@shared/backup-ipc.js";
import { BackupFolderSettings } from "./BackupFolderSettings.js";

const ok = <T,>(value: T) => ({ ok: true, value });
const initial: BackupStatus = {
  supported: true, configured: false, folderName: null, state: "idle",
  lastSyncedAt: null, lastError: null, pendingChanges: false,
};

let root: ReturnType<typeof createRoot> | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom lacks the native dialog methods. Real placement and reload run in Electron.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function mount({ home = false, supported = true, localHasData = false } = {}) {
  let update!: (s: BackupStatus) => void;
  const linked = { ...initial, configured: true, folderName: "Documents" };
  const api = {
    onBackupStatus: (fn: typeof update) => { update = fn; return () => {}; },
    "backup:status": async () => ok({ ...initial, supported }),
    "backup:chooseFolder": async () => ok({ token: "pick", folderName: "Documents", localHasData,
      inspection: { kind: "existing_backup", updatedAt: "2026-01-02", sessionCount: 2, subjectCount: 1 } }),
    "backup:discardPick": vi.fn(async () => ok(undefined)),
    "backup:linkFolder": vi.fn(async () => ok(linked)),
    "backup:disconnect": vi.fn(async () => ok(initial)),
    "backup:restore": vi.fn(async () => ok({ reloadRequired: false })),
  };
  vi.stubGlobal("harness", api);
  root = createRoot(document.body.appendChild(document.createElement("main")));
  await act(async () => root?.render(<BackupFolderSettings home={home}/>));
  return { api, linked, update };
}

const button = (label: string) => [...document.querySelectorAll("button")].find(b => b.textContent === label);
async function click(label: string) {
  const control = button(label);
  expect(control?.disabled, label).toBe(false);
  await act(async () => control!.click());
  for (const b of document.querySelectorAll("button")) {
    expect(b.matches('button[type="button"]:is(.secondary-button, .primary-button, .danger-link)')).toBe(true);
  }
  const dialog = document.querySelector("dialog[open]");
  if (dialog) {
    expect(dialog.querySelector(".modal-header h2")).toBeTruthy();
    expect(dialog.querySelector(".hint")).toBeTruthy();
    for (const b of dialog.querySelectorAll("button")) expect(b.closest(".modal-actions")).toBeTruthy();
  }
}

it("hides unsupported storage and discards a cancelled pick without overwriting remote data", async () => {
  const { api, update } = await mount({ supported: false });
  expect(document.querySelector("button")).toBeNull();
  act(() => update(initial));
  await click("Choose backup folder");
  expect(button("Restore & enable auto-backup")).toBeDefined();
  expect(button("Overwrite backup with this device’s data")).toBeUndefined();
  await click("Cancel");
  expect(api["backup:discardPick"]).toHaveBeenCalledExactlyOnceWith({ token: "pick" });
  expect(api["backup:linkFolder"]).not.toHaveBeenCalled();
});

it("links the chosen folder, reports sync failures and confirms disconnection", async () => {
  const { api, linked, update } = await mount({ localHasData: true });
  await click("Choose backup folder");
  await click("Overwrite backup with this device’s data");
  expect(api["backup:linkFolder"]).toHaveBeenCalledExactlyOnceWith({ token: "pick", mode: "overwrite_remote" });
  expect(button("Back up now")).toBeDefined();
  expect(button("Change folder")).toBeDefined();
  act(() => update({ ...linked, state: "permission_lost" }));
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Folder access lost");
  act(() => update({ ...linked, state: "conflict" }));
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Backup conflict");
  await click("Restore from folder");
  await click("Cancel");
  expect(api["backup:restore"]).not.toHaveBeenCalled();
  await click("Disconnect");
  await click("Disconnect folder");
  expect(api["backup:disconnect"]).toHaveBeenCalledOnce();
  expect(button("Choose backup folder")).toBeDefined();
});

it("restores from Home only after confirmation and consumes the pick", async () => {
  const { api } = await mount({ home: true });
  await click("Restore from backup folder");
  expect(api["backup:restore"]).not.toHaveBeenCalled();
  await click("Restore & enable auto-backup");
  expect(api["backup:restore"]).toHaveBeenCalledExactlyOnceWith({ token: "pick", confirmedOverwriteLocal: true });
  onTestFinished(() => { expect(api["backup:discardPick"]).not.toHaveBeenCalled(); });
});
