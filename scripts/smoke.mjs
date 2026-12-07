// Built Electron smoke suites. Importing this file does not run the CLI.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createSuite } from "./smoke/harness.mjs";

// Compatibility for existing offline acceptance scripts.
export { seedVoicePaper } from "./smoke/harness.mjs";

const names = ["core", "providers", "voice", "settings", "editors", "ux"];
const aliases = {
  "--schema-editor": ["editors", "schema"],
  "--agents-editor": ["editors", "agents"],
  "--composer-only": ["ux", "composer"],
  "--recent-voice-only": ["ux", "recent-voice"],
  "--ux-only": ["ux", "ux"],
};

async function main(args) {
  if (args.some(arg => !names.includes(arg) && !Object.hasOwn(aliases, arg))) {
    console.error("Usage: node scripts/smoke.mjs [" + names.join(" | ") + "] ...");
    process.exitCode = 1;
    return;
  }
  const selected = args.length ? args : names;
  let passed = 0, failed = 0;
  for (const name of names) {
    const choices = selected.filter(arg => arg === name || aliases[arg]?.[0] === name);
    if (!choices.length) continue;
    const suite = createSuite(name);
    console.log("\n=== " + name + " ===");
    try {
      const { run } = await import(`./smoke/${name}.mjs`);
      if (choices.includes(name)) await run(suite);
      else for (const only of new Set(choices.map(arg => aliases[arg][1]))) await run(suite, only);
    } catch (error) {
      // Import/dispatch failures must not prevent the remaining suites.
      suite.reportError("suite dispatch", error);
    }
    const total = suite.summarize();
    passed += total.passed;
    failed += total.failed;
  }
  console.log(`\n${passed}/${passed + failed} checks passed across selected suites`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
