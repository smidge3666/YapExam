import { describe, expect, it } from "vitest";
import {
  RELEASES_PAGE_URL,
  classifyAssets,
  detectPlatform,
  formatBytes,
  formatReleaseDate,
  isTrustedDownloadUrl,
  isTrustedReleasePageUrl,
  normalizeRelease,
  selectRelease,
  serializeReleaseSnapshot,
} from "../site/releases.js";

describe("download page release resolution", () => {
  it("validates only trusted GitHub URLs for this repository", () => {
    expect(
      isTrustedDownloadUrl("https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-win-x64-setup.exe"),
    ).toBe(true);
    expect(
      isTrustedDownloadUrl("https://objects.githubusercontent.com/github-production-release-asset/123"),
    ).toBe(true);
    expect(isTrustedDownloadUrl("http://github.com/smidge3666/YapExam/releases/download/v0.2.0/a.exe")).toBe(false);
    expect(isTrustedDownloadUrl("https://github.com/other/repo/releases/download/v0.2.0/a.exe")).toBe(false);
    expect(isTrustedDownloadUrl("javascript:alert(1)")).toBe(false);

    expect(isTrustedReleasePageUrl("https://github.com/smidge3666/YapExam/releases/tag/v0.2.0")).toBe(true);
    expect(isTrustedReleasePageUrl("https://evil.example/smidge3666/YapExam/releases/tag/v0.2.0")).toBe(false);
  });

  it("classifies Windows, Linux, and Android assets while ignoring blockmaps and untrusted URLs", () => {
    const classified = classifyAssets([
      {
        name: "YapExam-0.2.0-win-x64-setup.exe.blockmap",
        browser_download_url:
          "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-win-x64-setup.exe.blockmap",
        size: 120000,
      },
      {
        name: "YapExam-0.2.0-win-x64-setup.exe",
        browser_download_url:
          "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-win-x64-setup.exe",
        size: 112_000_000,
        digest: "sha256:" + "a".repeat(64),
      },
      {
        name: "YapExam-0.2.0-linux-amd64.deb",
        browser_download_url:
          "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-linux-amd64.deb",
        size: 137_340_000,
      },
      {
        name: "YapExam-0.2.0-linux-x86_64.AppImage",
        browser_download_url:
          "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-linux-x86_64.AppImage",
        size: 177_800_000,
      },
      {
        name: "YapExam-0.2.0-android-debug.apk",
        browser_download_url:
          "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-android-debug.apk",
        size: 9_280_000,
      },
      {
        name: "YapExam-0.2.0-android-arm64-agy.apk",
        browser_download_url:
          "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-android-arm64-agy.apk",
        size: 28_000_000,
      },
      {
        name: "malicious.exe",
        browser_download_url: "https://evil.example/malicious.exe",
        size: 1000,
      },
    ]);

    expect(classified.windows.setup?.name).toBe("YapExam-0.2.0-win-x64-setup.exe");
    expect(classified.windows.setup?.digest).toBe("sha256:" + "a".repeat(64));
    expect(classified.linux.deb?.name).toBe("YapExam-0.2.0-linux-amd64.deb");
    expect(classified.linux.appImage?.name).toBe("YapExam-0.2.0-linux-x86_64.AppImage");
    expect(classified.android.standard?.name).toBe("YapExam-0.2.0-android-debug.apk");
    expect(classified.android.agy?.name).toBe("YapExam-0.2.0-android-arm64-agy.apk");
    expect(classified.all).toHaveLength(5);
  });

  it("skips drafts and picks the newest release with downloadable assets", () => {
    const selected = selectRelease([
      {
        tag_name: "v0.2.1-draft",
        draft: true,
        prerelease: true,
        assets: [
          {
            name: "YapExam-0.2.1-win-x64-setup.exe",
            browser_download_url:
              "https://github.com/smidge3666/YapExam/releases/download/v0.2.1-draft/YapExam-0.2.1-win-x64-setup.exe",
          },
        ],
      },
      {
        tag_name: "v0.2.0-empty",
        draft: false,
        prerelease: true,
        assets: [],
      },
      {
        tag_name: "v0.2.0",
        name: "YapExam v0.2.0",
        draft: false,
        prerelease: false,
        published_at: "2026-12-27T08:00:00Z",
        html_url: "https://github.com/smidge3666/YapExam/releases/tag/v0.2.0",
        assets: [
          {
            name: "YapExam-0.2.0-win-x64-setup.exe",
            browser_download_url:
              "https://github.com/smidge3666/YapExam/releases/download/v0.2.0/YapExam-0.2.0-win-x64-setup.exe",
            size: 100_000_000,
          },
        ],
      },
      {
        tag_name: "v0.1.0",
        draft: false,
        prerelease: true,
        assets: [
          {
            name: "YapExam-0.1.0-linux-amd64.deb",
            browser_download_url:
              "https://github.com/smidge3666/YapExam/releases/download/v0.1.0/YapExam-0.1.0-linux-amd64.deb",
          },
        ],
      },
    ]);

    expect(selected?.tagName).toBe("v0.2.0");
    expect(selected?.prerelease).toBe(false);
    expect(selected?.assets.windows.setup?.name).toBe("YapExam-0.2.0-win-x64-setup.exe");

    const snapshot = serializeReleaseSnapshot(selected);
    const roundTripped = normalizeRelease(snapshot);
    expect(roundTripped).toEqual(selected);
  });

  it("falls back safely when a release has an untrusted html_url", () => {
    const normalized = normalizeRelease({
      tag_name: "v0.1.0",
      draft: false,
      prerelease: true,
      html_url: "https://evil.example/phish",
      assets: [],
    });
    expect(normalized?.htmlUrl).toBe(RELEASES_PAGE_URL);
  });

  it("detects Android before Linux, plus Windows and unknown platforms", () => {
    expect(
      detectPlatform({
        userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36",
        platform: "Linux armv8l",
      }),
    ).toBe("android");
    expect(
      detectPlatform({
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        userAgentData: { platform: "Windows" },
      }),
    ).toBe("windows");
    expect(
      detectPlatform({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
        platform: "Linux x86_64",
      }),
    ).toBe("linux");
    expect(
      detectPlatform({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15",
        platform: "MacIntel",
      }),
    ).toBeNull();
  });

  it("formats asset byte sizes and UTC release dates cleanly", () => {
    expect(formatBytes(9_280_000)).toBe("8.9 MB");
    expect(formatBytes(137_340_000)).toBe("131 MB");
    expect(formatBytes(null)).toBe("");
    expect(formatReleaseDate("2026-12-19T10:00:00Z")).toBe("19 Dec 2026");
    expect(formatReleaseDate("not-a-date")).toBe("");
  });
});
