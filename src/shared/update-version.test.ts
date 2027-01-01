import { expect, it } from "vitest";
import { compareVersions, parseLatestReleaseManifest, parseVersion } from "./update-version.js";

const html_url = "https://github.com/smidge3666/YapExam/releases/tag/v1.0.0";
const asset = (name: string) => ({ name, browser_download_url: html_url.replace("/tag/", "/download/") + "/" + name,
  size: 42, digest: "sha256:" + "A".repeat(64) });
const latest = { tag_name: "v1.0.0", html_url, published_at: "2026-12-30T00:00:00Z",
  assets: ["a-arm64-AGY.apk", "a-android.apk", "a.exe", "a.deb", "a.AppImage"].map(asset) };

it("orders semver by numeric components, then prerelease identifiers", () => {
  const ordered = ["v0.9.99", "0.10.0", "1.0.0-alpha", "1.0.0-alpha.2", "1.0.0-alpha.10",
    "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0", "1.0.1", "2.0.0"];
  ordered.forEach((value, i) => ordered.forEach((other, j) => expect(compareVersions(value, other)).toBe(Math.sign(i - j))));
  expect(compareVersions("v1.2.3+build.7", "1.2.3")).toBe(0);
  for (const bad of ["", "vv2.0.0", "01.0.0", "1.0", "v1.0.0-", "1.0.0-01", "1.0.0-a..b", "1.2.3/4", " 1.2.3"]) {
    expect(() => parseVersion(bad)).toThrow();
  }
});

it("reads the Pages snapshot and matches the installed variant without crossing platforms", () => {
  const snapshot = { latest, builds: {} };
  expect(parseLatestReleaseManifest(snapshot, "android-agy", "android")).toMatchObject({
    assetName: "a-arm64-AGY.apk", version: "1.0.0", sha256: "a".repeat(64), assetSize: 42 });
  expect(parseLatestReleaseManifest(snapshot, "android-standard", "android").assetName).toBe("a-android.apk");
  expect(parseLatestReleaseManifest(snapshot, "desktop", "win32").assetName).toBe("a.exe");
  expect(parseLatestReleaseManifest(snapshot, "desktop", "linux").assetName).toBe("a.AppImage");
  expect(parseLatestReleaseManifest(snapshot, "desktop", "darwin")).toMatchObject({ downloadUrl: null, releaseUrl: html_url });
  const one = { latest: { ...latest, assets: [asset("a.deb"), { ...asset("x.apk"), digest: null }] } };
  expect(parseLatestReleaseManifest(one, "desktop", "linux").assetName).toBe("a.deb");
  expect(parseLatestReleaseManifest(one, "android-agy", "android").downloadUrl).toBeNull();
  expect(parseLatestReleaseManifest(one, "android-standard", "android").sha256).toBeNull();
});

it("rejects malformed snapshots, including untrusted URLs in unselected assets", () => {
  const parse = (value: unknown) => parseLatestReleaseManifest({ latest: value }, "desktop", "linux");
  for (const bad of [null, {}, { tag_name: "nightly" }, { draft: true }, { assets: {} }, { published_at: "invalid" },
    { html_url: "https://github.com/smidge3666/YapExam/releasesFake" }, { html_url: "https://objects.githubusercontent.com/tag" },
    { assets: [{ ...asset("x.apk"), size: -1 }] }, { assets: [{ ...asset("x.apk"), digest: "sha256:abc" }] }]) {
    expect(() => parse(bad && Object.keys(bad).length ? { ...latest, ...bad } : bad)).toThrow();
  }
  for (const url of ["http://github.com", "https://example.com", "https://user:password@github.com",
    "https://@github.com", "https://github.com:9000", "https://github.com.evil.org", "https://github.com/other/repo",
    "https://github.com/smidge3666/YapExam/releases/%2e%2e"]) {
    expect(() => parse({ ...latest, assets: [...latest.assets, { ...asset("x.apk"),
      browser_download_url: url + "/smidge3666/YapExam/releases/x.apk" }] })).toThrow();
  }
  for (const host of ["objects.githubusercontent.com", "release-assets.githubusercontent.com"]) {
    expect(parse({ ...latest, assets: [{ ...asset("x.deb"), browser_download_url: "https://" + host + "/x.deb" }] }).assetName).toBe("x.deb");
  }
});
