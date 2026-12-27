// Assemble the static GitHub Pages download site into dist-pages/.
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILD_WORKFLOWS, GITHUB_OWNER, GITHUB_REPO, RELEASES_API_URL, latestBuildId, selectRelease, serializeReleaseSnapshot } from "../site/releases.js";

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
  async function getJson(url) {
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for ${url}`);
    return response.json();
  }

  const latest = serializeReleaseSnapshot(selectRelease(await getJson(RELEASES_API_URL)));
  if (!latest) throw new Error("No published release found");
  const builds = {};
  for (const [key, workflow] of Object.entries(BUILD_WORKFLOWS)) {
    const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${workflow}/runs`;
    const { workflow_runs } = await getJson(`${url}?branch=main&status=success&per_page=20`);
    builds[key] = latestBuildId(workflow_runs);
  }
  const snapshot = JSON.stringify({ latest, builds }, null, 2);
  await writeFile(join(outDir, "latest-release.json"), `${snapshot}\n`, "utf8");
  console.log("Bundled release", latest.tag_name, "and Actions runs", builds);
}

console.log(`Built GitHub Pages download site in ${outDir}`);
