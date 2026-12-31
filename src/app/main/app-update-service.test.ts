import { afterEach, expect, it, vi } from "vitest";
import { UPDATE_INTERVAL_MS, type UpdateStatus } from "@shared/update-ipc.js";
import { createAppUpdateService } from "./app-update-service.js";

const page = "https://github.com/smidge3666/YapExam/releases/tag/v2.0.0";
const url = page.replace("/tag/", "/download/") + "/YapExam-android.apk";
const hash = "a".repeat(64);
function fixture(android = true, digest: string | null = "sha256:" + hash) {
  const native = {
    download: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    canInstall: vi.fn(async () => ({ granted: false, hasStagedApk: true })),
    install: vi.fn(async () => ({ outcome: "permission_required" as const })),
  };
  const latest = { tag_name: "v2.0.0", html_url: page, assets: [
    { name: "YapExam-android.apk", browser_download_url: url, digest, size: 150 },
    { name: "linux.deb", browser_download_url: page + "/linux.deb" },
  ] };
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ latest }));
  vi.stubGlobal("fetch", fetcher);
  const openExternalUrl = vi.fn(async () => {});
  const states: UpdateStatus[] = [];
  const service = createAppUpdateService({
    ...(android ? { native, variant: "android-standard", mode: "android_apk" } as const
      : { variant: "desktop", mode: "external" } as const),
    currentVersion: "1.0.0", platform: "linux", openExternalUrl,
    broadcast(channel, value) { expect(channel).toBe("update:stateChanged"); states.push(value); },
  });
  return { service, states, fetcher, native, openExternalUrl, latest };
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it("uses only the bounded Pages check and throttles auto checks for 24 h", async () => {
  vi.useFakeTimers();
  const { service, fetcher, latest } = fixture();
  await service["update:check"]({});
  expect(fetcher).toHaveBeenCalledWith("https://smidge3666.github.io/YapExam/latest-release.json",
    expect.objectContaining({ redirect: "error", credentials: "omit", cache: "no-store", signal: expect.any(AbortSignal) }));
  vi.advanceTimersByTime(UPDATE_INTERVAL_MS - 1);
  await service["update:check"]({});
  expect(fetcher).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  latest.tag_name = "1.0.0";
  expect((await service["update:check"]({})).phase).toBe("up_to_date");
  expect(fetcher).toHaveBeenCalledTimes(2);
  await service["update:check"]({ manual: true });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("keeps known updates on silent offline checks and reports safe manual errors", async () => {
  vi.useFakeTimers();
  const { service, fetcher } = fixture();
  const offline = new Error("secret redirect ?token=abc");
  fetcher.mockRejectedValueOnce(offline);
  expect(await service["update:check"]({})).toMatchObject({ phase: "idle", checkedAt: null, error: null });
  const known = await service["update:check"]({ manual: true });
  expect(known.checkedAt).not.toBeNull();
  vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
  fetcher.mockRejectedValue(offline);
  expect(await service["update:check"]({})).toMatchObject({
    phase: "available", available: known.available, checkedAt: known.checkedAt, error: null,
  });
  const manual = await service["update:check"]({ manual: true });
  expect(manual.checkedAt).toBe(known.checkedAt);
  expect(manual.error).toMatch(/try again/);
  expect(manual.error).not.toContain("token");
});

it("rejects oversized responses with or without a Content-Length and refuses redirects", async () => {
  const { service, fetcher, latest } = fixture();
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ latest, padding: " ".repeat(65536) })))
    .mockResolvedValueOnce(Response.json({ latest }, { headers: { "content-length": "65537" } }))
    .mockResolvedValueOnce(Response.redirect(page, 302));
  for (let i = 0; i < 3; i++) expect((await service["update:check"]({ manual: true })).phase).toBe("error");
});

it("does not touch the network, browser or downloader under the QA guard", async () => {
  const { service, fetcher, openExternalUrl, native } = fixture();
  await service["update:check"]({});
  vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", "guard");
  await service["update:check"]({ manual: true });
  await service["update:download"]();
  await service["update:openReleaseNotes"]();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(native.download).not.toHaveBeenCalled();
  expect(openExternalUrl).not.toHaveBeenCalled();
});

it("serializes and cancels checks without a stale completion", async () => {
  const { service, fetcher } = fixture();
  fetcher.mockImplementation(async (_, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(new Error("aborted")));
  }));
  const check = service["update:check"]({});
  expect((await service["update:check"]({ manual: true })).phase).toBe("checking");
  expect(fetcher).toHaveBeenCalledOnce();
  await service["update:cancel"]();
  expect(await check).toMatchObject({ phase: "idle", checkedAt: null });
});

it("opens only validated desktop links with release fallback", async () => {
  const { service, latest, openExternalUrl } = fixture(false);
  await service["update:check"]({});
  await service["update:download"]();
  expect(openExternalUrl).toHaveBeenLastCalledWith(page + "/linux.deb");
  latest.assets.pop();
  await service["update:check"]({ manual: true });
  await service["update:openExternalDownload"]();
  expect(openExternalUrl).toHaveBeenLastCalledWith(page);
  const state = await service["update:status"]();
  // Simulate a corrupted host snapshot at the point of use.
  Object.assign(state.available!, { releaseUrl: "https://example.org/" });
  await service["update:openReleaseNotes"]();
  expect(openExternalUrl).toHaveBeenCalledTimes(2);
});

it("clears a browser error on retry without wiping verification guidance", async () => {
  const { service, openExternalUrl, states } = fixture(false);
  await service["update:check"]({});
  openExternalUrl.mockRejectedValueOnce(new Error("Browser unavailable"));
  await service["update:openReleaseNotes"]();
  expect(states.at(-1)?.error).toContain("Could not open the browser");
  await service["update:openReleaseNotes"]();
  expect(openExternalUrl).toHaveBeenCalledTimes(2);
  expect(states.at(-1)).toMatchObject({ phase: "available", error: null });

  const android = fixture(true);
  await android.service["update:check"]({});
  android.native.download.mockRejectedValueOnce({ code: "E_UPDATE_SIGNATURE_MISMATCH" });
  expect((await android.service["update:download"]()).error).toContain("Backup folder");
  await android.service["update:openReleaseNotes"]();
  expect(android.openExternalUrl).toHaveBeenCalledWith(page);
  expect((await android.service["update:status"]()).error).toContain("Backup folder");
});

it("requires a digest and only offers the release page without it", async () => {
  const { service, native, openExternalUrl } = fixture(true, null);
  await service["update:check"]({});
  expect((await service["update:download"]()).phase).toBe("error");
  await service["update:install"]();
  expect(native.download).not.toHaveBeenCalled();
  expect(native.install).not.toHaveBeenCalled();
  await service["update:openExternalDownload"]();
  expect(openExternalUrl).toHaveBeenCalledWith(page);
});

it("cancels a single download and ignores late progress and success", async () => {
  const { service, native } = fixture();
  await service["update:check"]({});
  let finish!: () => void;
  native.download.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const downloading = service["update:download"]();
  service.progress({ downloadedBytes: 75 });
  expect(await service["update:download"]()).toMatchObject({ phase: "downloading", downloadedBytes: 75 });
  expect(native.download).toHaveBeenCalledOnce();
  expect((await service["update:cancel"]()).phase).toBe("available");
  expect(native.cancel).toHaveBeenCalledOnce();
  service.progress({ downloadedBytes: 150, verifying: true });
  finish();
  expect(await downloading).toMatchObject({ phase: "available", downloadedBytes: 0 });
});

it.each(["permission_required", "ready_to_install"] as const)(
  "preserves %s on a manual same-tag check and replaces it for a newer release", async phase => {
    vi.useFakeTimers();
    const { service, native, latest, fetcher } = fixture();
    native.canInstall.mockResolvedValue({ granted: phase === "ready_to_install", hasStagedApk: true });
    await service["update:check"]({});
    const staged = await service["update:download"]();
    expect(staged.phase).toBe(phase);
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    await service["update:check"]({ manual: false });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(await service["update:check"]({ manual: true })).toMatchObject({
      phase, available: staged.available, totalBytes: 150, error: null,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(native.download).toHaveBeenCalledOnce();

    latest.assets[0]!.digest = "sha256:" + "c".repeat(64);
    expect(await service["update:check"]({ manual: true })).toMatchObject({
      phase: "available", available: { tagName: "v2.0.0", sha256: "c".repeat(64) }, downloadedBytes: 0, totalBytes: null,
    });
    expect((await service["update:install"]()).outcome).toBe("canceled");
    expect(native.install).not.toHaveBeenCalled();

    expect((await service["update:download"]()).phase).toBe(phase);
    latest.tag_name = "v3.0.0";
    expect(await service["update:check"]({ manual: true })).toMatchObject({
      phase: "available", available: { tagName: "v3.0.0" }, downloadedBytes: 0, totalBytes: null,
    });
    expect((await service["update:install"]()).outcome).toBe("canceled");
    expect(native.install).not.toHaveBeenCalled();
  });

it("keeps a staged APK on failed and canceled checks, then drops it when up to date", async () => {
  const { service, native, latest, fetcher } = fixture();
  await service["update:check"]({});
  const staged = await service["update:download"]();
  fetcher.mockRejectedValueOnce(new Error("offline"));
  expect(await service["update:check"]({ manual: true })).toMatchObject({
    phase: staged.phase, available: staged.available, error: expect.stringContaining("try again"),
  });
  const check = service["update:check"]({ manual: true });
  expect(await service["update:cancel"]()).toMatchObject({ phase: staged.phase, error: null });
  expect((await check).phase).toBe(staged.phase);
  expect(native.cancel).not.toHaveBeenCalled();
  latest.tag_name = "v1.0.0";
  expect(await service["update:check"]({ manual: true })).toMatchObject({
    phase: "up_to_date", available: null, downloadedBytes: 0, totalBytes: null, error: null,
  });
  await service["update:install"]();
  expect(native.install).not.toHaveBeenCalled();
});

it("rejects digest and signature errors, then supports permission refresh without another download", async () => {
  const { service, native, states } = fixture();
  await service["update:check"]({});
  native.download.mockRejectedValueOnce({ code: "E_UPDATE_CANCELED" }).mockRejectedValueOnce({ code: "E_UPDATE_DIGEST" })
    .mockRejectedValueOnce({ code: "E_UPDATE_SIGNATURE_MISMATCH" });
  expect((await service["update:download"]()).phase).toBe("available");
  expect((await service["update:download"]()).error).toContain("checksum");
  expect((await service["update:download"]()).error).toContain("Backup folder");
  expect((await service["update:install"]()).outcome).toBe("canceled");
  expect(native.install).not.toHaveBeenCalled();
  expect((await service["update:download"]()).phase).toBe("permission_required");
  expect(native.download).toHaveBeenCalledWith({ url, expectedSha256: hash, tagName: "v2.0.0" });
  expect(states.map(s => s.phase)).toContain("verifying");
  expect((await service["update:install"]()).outcome).toBe("permission_required");
  native.canInstall.mockResolvedValue({ granted: true, hasStagedApk: true });
  expect((await service["update:status"]()).phase).toBe("ready_to_install");
  expect(native.download).toHaveBeenCalledTimes(4);
});
