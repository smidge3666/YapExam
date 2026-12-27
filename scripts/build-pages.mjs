// Assemble the static GitHub Pages download site into dist-pages/.
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASES_API_URL, selectReleases, serializeReleasesSnapshot } from "../site/releases.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const siteDir = join(root, "site");
const outDir = join(root, "dist-pages");
const outAssetsDir = join(outDir, "assets");

await rm(outDir, { recursive: true, force: true });
await mkdir(outAssetsDir, { recursive: true });

await cp(siteDir, outDir, { recursive: true });
await cp(join(root, "src", "app", "renderer", "public", "icon.png"), join(outAssetsDir, "icon.png"));
await cp(join(root, "docs", "assets", "wordmark-dark.png"), join(outAssetsDir, "wordmark-dark.png"));
await cp(join(root, "docs", "assets", "wordmark-light.png"), join(outAssetsDir, "wordmark-light.png"));
await writeFile(join(outDir, ".nojekyll"), "", "utf8");

if (process.env.GITHUB_PAGES_FETCH_RELEASE === "1") {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "YapExam-Pages-Builder",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  try {
    const response = await fetch(RELEASES_API_URL, { headers });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const releases = await response.json();
    const selected = selectReleases(releases);
    if (selected.latest || selected.nightly) {
      const snapshot = serializeReleasesSnapshot(selected);
      await writeFile(join(outDir, "latest-release.json"), `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
      console.log(
        `Bundled release snapshot: latest=${snapshot.latest?.tag_name ?? "none"}, nightly=${snapshot.nightly?.tag_name ?? "none"}.`,
      );
    }
  } catch (error) {
    console.warn(`Skipping static release snapshot (${error instanceof Error ? error.message : String(error)}).`);
  }
}

console.log(`Built GitHub Pages download site in ${outDir}`);
