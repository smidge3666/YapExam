import { z } from "zod";
import type { UpdateReleaseInfo, UpdateVariant } from "./update-ipc.js";

const versionPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;
export function parseVersion(input: string) {
  const match = versionPattern.exec(input);
  if (!match) throw new Error("Invalid version");
  const prerelease = match[4]?.split(".") ?? [];
  if (prerelease.some(id => /^0\d+$/.test(id))) throw new Error("Invalid prerelease");
  return { core: match.slice(1, 4), prerelease };
}

// Compare decimal strings without rounding large numeric identifiers.
function compareIdentifier(a: string, b: string) {
  const numeric = /^\d+$/.test(a), otherNumeric = /^\d+$/.test(b);
  if (numeric !== otherNumeric) return numeric ? -1 : 1;
  if (numeric && a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left), b = parseVersion(right);
  for (let i = 0; i < 3; i++) {
    const order = compareIdentifier(a.core[i]!, b.core[i]!);
    if (order) return order;
  }
  if (!a.prerelease.length && b.prerelease.length) return 1;
  if (a.prerelease.length && !b.prerelease.length) return -1;
  for (let i = 0; i < a.prerelease.length; i++) {
    if (b.prerelease[i] === undefined) return 1;
    const order = compareIdentifier(a.prerelease[i]!, b.prerelease[i]!);
    if (order) return order;
  }
  return a.prerelease.length === b.prerelease.length ? 0 : -1;
}

const releases = "/smidge3666/yapexam/releases";
export function isTrustedUpdateUrl(raw: string, page = false): boolean {
  // The snapshot contains public asset URLs. Signed redirect queries stay in native code.
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(raw) || /[\s\\?#\x00-\x1f]|%(?:2e|2f|5c|25)|\/\.{1,2}(?:\/|$)/i.test(raw)) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
    const path = url.pathname.toLowerCase();
    if (url.hostname === "github.com") return path.startsWith(releases + "/") || (page && path === releases);
    return !page && (url.hostname === "objects.githubusercontent.com" || url.hostname === "release-assets.githubusercontent.com");
  } catch { return false; }
}

const snapshot = z.object({
  latest: z.object({
    tag_name: z.string().max(128),
    html_url: z.string().refine(url => isTrustedUpdateUrl(url, true)),
    published_at: z.iso.datetime().nullish(),
    draft: z.literal(false).optional(),
    prerelease: z.boolean().optional(),
    assets: z.array(z.object({
      name: z.string().min(1).regex(/^[^/\\\x00-\x1f]+$/),
      browser_download_url: z.string().refine(url => isTrustedUpdateUrl(url)),
      size: z.int().nonnegative().nullish(),
      digest: z.string().regex(/^sha256:[a-f0-9]{64}$/i).nullish(),
    })),
  }),
});

export function parseLatestReleaseManifest(raw: unknown, variant: UpdateVariant, platform: string): UpdateReleaseInfo {
  const result = snapshot.safeParse(raw);
  if (!result.success || variant === "web") throw new Error("Invalid release snapshot");
  const { tag_name, html_url, published_at, assets } = result.data.latest;
  parseVersion(tag_name);
  const find = (extension: RegExp) => assets.find(asset => extension.test(asset.name));
  const asset = variant !== "desktop"
    ? assets.find(({ name }) => /\.apk$/i.test(name) && /agy/i.test(name) === (variant === "android-agy"))
    : platform === "win32" ? find(/\.exe$/i)
    : platform === "linux" ? find(/\.appimage$/i) ?? find(/\.deb$/i) : undefined;
  return {
    tagName: tag_name, version: tag_name.replace(/^v/, ""), publishedAt: published_at ?? null, releaseUrl: html_url,
    assetName: asset?.name ?? null, assetSize: asset?.size ?? null, downloadUrl: asset?.browser_download_url ?? null,
    sha256: asset?.digest?.slice(7).toLowerCase() ?? null,
  };
}
