export const GITHUB_OWNER = "smidge3666";
export const GITHUB_REPO = "YapExam";
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=15`;

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

/**
 * Only allow download URLs that belong to this repository on GitHub.
 */
export function isTrustedDownloadUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (!TRUSTED_DOWNLOAD_HOSTS.has(parsed.hostname)) return false;
  if (parsed.hostname === "github.com") {
    const prefix = `/${GITHUB_OWNER}/${GITHUB_REPO}/releases/`;
    return parsed.pathname.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return true;
}

/**
 * Only allow release notes URLs pointing to this repository's releases.
 */
export function isTrustedReleasePageUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") return false;
  const prefix = `/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
  return parsed.pathname.toLowerCase().startsWith(prefix.toLowerCase());
}

/**
 * Return true if a release object or tag name represents a nightly build.
 */
export function isNightlyRelease(rawOrTag) {
  const tag = typeof rawOrTag === "string"
    ? rawOrTag
    : typeof rawOrTag?.tagName === "string"
      ? rawOrTag.tagName
      : typeof rawOrTag?.tag_name === "string"
        ? rawOrTag.tag_name
        : "";
  const lower = tag.trim().toLowerCase();
  return lower === "nightly" || lower.startsWith("nightly-");
}

function normalizeAsset(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const url = typeof raw.browser_download_url === "string" ? raw.browser_download_url.trim() : "";
  if (!name || !isTrustedDownloadUrl(url)) return null;
  const size = typeof raw.size === "number" && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : null;
  const digest = typeof raw.digest === "string" && /^sha256:[0-9a-f]{64}$/i.test(raw.digest.trim())
    ? raw.digest.trim()
    : null;
  return { name, url, size, digest };
}

/**
 * Classify release assets into Windows, Linux, and Android download slots.
 */
export function classifyAssets(rawAssets) {
  const assets = Array.isArray(rawAssets) ? rawAssets.map(normalizeAsset).filter(Boolean) : [];

  const exeAssets = assets.filter(asset => /\.exe$/i.test(asset.name) && !/\.blockmap$/i.test(asset.name));
  const windowsSetup =
    exeAssets.find(asset => /setup/i.test(asset.name)) ??
    exeAssets.find(asset => /win/i.test(asset.name)) ??
    exeAssets[0] ??
    null;

  const linuxDeb = assets.find(asset => /\.deb$/i.test(asset.name)) ?? null;
  const linuxAppImage = assets.find(asset => /\.appimage$/i.test(asset.name)) ?? null;

  const apkAssets = assets.filter(asset => /\.apk$/i.test(asset.name));
  const androidStandard = apkAssets.find(asset => !/agy/i.test(asset.name)) ?? null;
  const androidAgy = apkAssets.find(asset => /agy/i.test(asset.name)) ?? null;

  return {
    windows: { setup: windowsSetup },
    linux: { deb: linuxDeb, appImage: linuxAppImage },
    android: { standard: androidStandard, agy: androidAgy },
    all: [windowsSetup, linuxDeb, linuxAppImage, androidStandard, androidAgy].filter(Boolean),
  };
}

/**
 * Normalize a raw GitHub release object into the subset needed by the download page.
 */
export function normalizeRelease(raw) {
  if (!raw || typeof raw !== "object" || raw.draft === true) return null;
  const tagName = typeof raw.tag_name === "string" ? raw.tag_name.trim() : "";
  if (!tagName) return null;
  const htmlUrl = isTrustedReleasePageUrl(raw.html_url) ? raw.html_url.trim() : RELEASES_PAGE_URL;
  const publishedAt = typeof raw.published_at === "string" && raw.published_at ? raw.published_at : null;
  const classified = classifyAssets(raw.assets);
  return {
    tagName,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `YapExam ${tagName}`,
    prerelease: raw.prerelease === true,
    nightly: isNightlyRelease(tagName),
    publishedAt,
    htmlUrl,
    assets: classified,
  };
}

// Keep prereleases available until the first stable version is published.
export function selectRelease(releases) {
  if (!Array.isArray(releases)) return null;
  const published = releases.map(normalizeRelease).filter(release => release && !release.nightly);
  const withAssets = published.filter(release => release.assets.all.length);
  return withAssets.find(release => !release.prerelease) ?? withAssets[0] ?? published[0] ?? null;
}

export const BUILD_WORKFLOWS = {
  desktop: "build-packages.yml",
  android: "build-android.yml",
  agy: "build-android-agy.yml",
};

export function latestBuildId(runs) {
  // GitHub lists newest first. Never recommend binaries from PRs or other branches.
  return runs.find(run =>
    run.head_branch === "main" && run.conclusion === "success" &&
    ["push", "schedule", "workflow_dispatch"].includes(run.event) &&
    Number.isSafeInteger(run.id) && run.id > 0
  )?.id ?? null;
}

export function buildUrl(workflow, id) {
  const actions = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/actions`;
  return Number.isSafeInteger(id) && id > 0
    ? `${actions}/runs/${id}#artifacts`
    : `${actions}/workflows/${BUILD_WORKFLOWS[workflow]}?query=branch%3Amain+is%3Asuccess`;
}

/**
 * Serialize a normalized release back to the minimal JSON snapshot stored at build time.
 */
export function serializeReleaseSnapshot(release) {
  if (!release) return null;
  return {
    tag_name: release.tagName,
    name: release.name,
    prerelease: release.prerelease,
    published_at: release.publishedAt,
    html_url: release.htmlUrl,
    assets: release.assets.all.map(asset => ({
      name: asset.name,
      browser_download_url: asset.url,
      size: asset.size,
      digest: asset.digest,
    })),
  };
}

/**
 * Detect visitor platform from navigator-like metadata.
 * Android is checked before Linux because Android user agents include "Linux".
 */
export function detectPlatform(nav = globalThis.navigator) {
  if (!nav) return null;
  const ua = typeof nav.userAgent === "string" ? nav.userAgent : "";
  const platform = typeof nav.userAgentData?.platform === "string"
    ? nav.userAgentData.platform
    : typeof nav.platform === "string"
      ? nav.platform
      : "";
  const combined = `${platform} ${ua}`.toLowerCase();

  if (combined.includes("android")) return "android";
  if (combined.includes("win")) return "windows";
  if (combined.includes("linux") || combined.includes("x11") || combined.includes("cros")) return "linux";
  return null;
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatReleaseDate(iso) {
  if (typeof iso !== "string" || !iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
