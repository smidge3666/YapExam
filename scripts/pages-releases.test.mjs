import { describe, expect, it } from "vitest";
import {
  RELEASES_PAGE_URL,
  classifyAssets,
  detectPlatform,
  formatBytes,
  formatReleaseDate,
  isNightlyRelease,
  isTrustedDownloadUrl,
  isTrustedReleasePageUrl,
  normalizeRelease,
  buildUrl,
  latestBuildId,
  selectRelease,
  serializeReleaseSnapshot,
} from "../site/releases.js";

describe("download page release resolution", () => {
  it("keeps the release-signed APK and its digest in the standard slot", () => {
    const name = "YapExam-0.3.0-android.apk";
    const asset = { name, browser_download_url: RELEASES_PAGE_URL + "/download/v0.3.0/" + name,
      digest: "sha256:" + "a".repeat(64), size: 123 };
    const release = normalizeRelease({ tag_name: "v0.3.0", assets: [asset] });
    expect(release.assets.android.standard.name).toBe(name);
    expect(release.assets.android.agy).toBeNull();
    expect(serializeReleaseSnapshot(release).assets).toEqual([asset]);
  });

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

  it("skips drafts and rolling nightly releases", () => {
    expect(isNightlyRelease("nightly")).toBe(true);
    expect(isNightlyRelease("nightly-20261227")).toBe(true);
    expect(isNightlyRelease("v0.2.0")).toBe(false);

    const rawList = [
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
        tag_name: "nightly",
        name: "YapExam Nightly",
        draft: false,
        prerelease: true,
        published_at: "2026-12-28T02:00:00Z",
        html_url: "https://github.com/smidge3666/YapExam/releases/tag/nightly",
        assets: [
          {
            name: "YapExam-nightly-win-x64-setup.exe",
            browser_download_url:
              "https://github.com/smidge3666/YapExam/releases/download/nightly/YapExam-nightly-win-x64-setup.exe",
            size: 164_000_000,
          },
          {
            name: "YapExam-nightly-linux-amd64.deb",
            browser_download_url:
              "https://github.com/smidge3666/YapExam/releases/download/nightly/YapExam-nightly-linux-amd64.deb",
            size: 150_000_000,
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
    ];

    const selected = selectRelease(rawList);
    expect(selected?.tagName).toBe("v0.2.0");
    expect(normalizeRelease(serializeReleaseSnapshot(selected))).toEqual(selected);
    const preview = { ...rawList[3], tag_name: "v0.3.0-beta", prerelease: true };
    expect(selectRelease([preview, ...rawList])?.tagName).toBe("v0.2.0");
    expect(selectRelease([preview])?.tagName).toBe("v0.3.0-beta");
    expect(selectRelease([rawList[1]])).toBeNull();
  });

  it("links only to successful main builds and ignores arbitrary URLs", () => {
    const run = { id: 25, head_branch: "main", event: "push", conclusion: "success" };
    const invalid = [
      { ...run, id: 30, event: "pull_request" },
      { ...run, id: 29, head_branch: "work" },
      { ...run, id: 28, conclusion: "failure" },
      { ...run, id: 27, conclusion: null },
      { ...run, id: "https://evil.example" },
    ];
    expect(latestBuildId(invalid)).toBeNull();
    for (const event of ["push", "schedule", "workflow_dispatch"]) {
      expect(latestBuildId([...invalid, { ...run, event }, { ...run, id: 24 }])).toBe(25);
    }
    expect(buildUrl("desktop", 25)).toBe("https://github.com/smidge3666/YapExam/actions/runs/25#artifacts");
    expect(buildUrl("android", null)).toContain("/actions/workflows/build-android.yml?");
    expect(buildUrl("agy", "https://evil.example")).toContain("/actions/workflows/build-android-agy.yml?");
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
