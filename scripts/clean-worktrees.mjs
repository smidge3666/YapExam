#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const skipFetch = args.has("--no-fetch");

function git(gitArgs, cwd) {
  return execFileSync("git", gitArgs, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

function isMergedIntoMain(rev) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", rev, "origin/main"], {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

function parseWorktrees(porcelain) {
  const entries = [];
  let current = {};
  for (const line of porcelain.split(/\r?\n/)) {
    if (!line.trim()) {
      if (current.worktree) entries.push(current);
      current = {};
      continue;
    }
    const space = line.indexOf(" ");
    if (space === -1) {
      current[line] = true;
    } else {
      current[line.slice(0, space)] = line.slice(space + 1);
    }
  }
  if (current.worktree) entries.push(current);
  return entries;
}

if (!skipFetch) {
  if (dryRun) {
    console.log("[dry-run] Would run: git fetch --prune origin");
  } else {
    git(["fetch", "--prune", "origin"]);
  }
}

if (!dryRun) {
  git(["worktree", "prune"]);
}

const currentTopLevel = realpathSync(git(["rev-parse", "--show-toplevel"]));
const entries = parseWorktrees(git(["worktree", "list", "--porcelain"]));

const removedWorktrees = [];
const skippedDirty = [];
const skippedUnmerged = [];

for (const entry of entries.slice(1)) {
  const wt = entry.worktree;
  const branch = entry.branch ? entry.branch.replace(/^refs\/heads\//, "") : "";
  if (entry.prunable || !existsSync(wt)) continue;
  if (realpathSync(resolve(wt)) === currentTopLevel) continue;

  if (!entry.HEAD || !isMergedIntoMain(entry.HEAD)) {
    skippedUnmerged.push({ wt, branch });
    continue;
  }

  const status = git(["status", "--porcelain"], wt);
  if (status) {
    skippedDirty.push({ wt, branch });
    continue;
  }

  if (dryRun) {
    console.log(`[dry-run] Would remove worktree: ${wt}${branch ? ` (${branch})` : ""}`);
  } else {
    git(["worktree", "remove", wt]);
  }
  removedWorktrees.push({ wt, branch });
}

if (!dryRun) {
  git(["worktree", "prune"]);
}

const remainingEntries = dryRun ? entries : parseWorktrees(git(["worktree", "list", "--porcelain"]));
const checkedOutBranches = new Set(
  remainingEntries
    .map((e) => (e.branch ? e.branch.replace(/^refs\/heads\//, "") : ""))
    .filter(Boolean),
);
const currentBranch = git(["branch", "--show-current"]);
if (currentBranch) checkedOutBranches.add(currentBranch);

const mergedBranches = git(["branch", "--merged", "origin/main"])
  .split(/\r?\n/)
  .map((line) => line.replace(/^[*+\s]+/, "").trim())
  .filter((br) => br && br !== "main" && !checkedOutBranches.has(br));

const deletedBranches = [];
for (const branch of mergedBranches) {
  if (dryRun) {
    console.log(`[dry-run] Would delete merged branch: ${branch}`);
    deletedBranches.push(branch);
  } else {
    try {
      git(["branch", "-d", branch]);
      deletedBranches.push(branch);
    } catch {
      // Keep branch if git refuses safe delete
    }
  }
}

const verb = dryRun ? "Would clean" : "Cleaned";
console.log(
  `${verb}: ${removedWorktrees.length} merged worktree(s), ${deletedBranches.length} merged local branch(es).`,
);
if (skippedDirty.length > 0) {
  console.log(`Skipped ${skippedDirty.length} merged worktree(s) with uncommitted changes:`);
  for (const { wt, branch } of skippedDirty) {
    console.log(`  - ${wt}${branch ? ` [${branch}]` : ""}`);
  }
}
if (skippedUnmerged.length > 0) {
  console.log(`Kept ${skippedUnmerged.length} unmerged worktree(s):`);
  for (const { wt, branch } of skippedUnmerged) {
    console.log(`  - ${wt}${branch ? ` [${branch}]` : ""}`);
  }
}
