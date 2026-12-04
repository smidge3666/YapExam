# YapExam rebrand — implementation plan

Status: application rebrand implemented and verified offline on Linux, 2026-12-04.
GitHub repository already renamed; local origin updated. Local checkout/root
reassociation remains an owner-side workspace operation.
Baseline: master spec v5.47; naming decision recorded in v5.48.

## Goal and decisions

Rename the desktop application from SPM Harness to **YapExam**. Use `yapexam`
for the npm package, default profile directory, repository slug and local checkout
directory; use `YapExam` for human-facing branding. Preserve the current layout,
SPM curriculum features, runtime contracts, dependency versions and Git history.
The name does not itself extend support to other examinations.

The owner states there is no project data that needs migration. Start with a
fresh YapExam profile: no automatic copy, merge, credential migration, legacy
preference migration or deletion of the old profile. Existing provider settings,
keys and customizations may still be in the old directory; they will not appear
automatically in YapExam. Reconfigure providers if needed. Retain the old
directory unless the owner separately chooses to remove it.

## 1. Record the product identity

- Before dependent code, bump `master-spec.md` to v5.48 (or the next available
  version at implementation time), record the owner's decision and fresh-profile
  policy, and update the active product title, overview, shell rule and renderer
  storage namespace. Preserve earlier changelog entries and historical evidence.
- Update `AGENTS.MD`, current architecture and other active documentation.
  Keep the documentation map accurate. Leave references to Pi Durable Harness,
  `harness-manager`, actual SPM examination schemas and historical names intact.
- Review tracked references with a case-insensitive search for `spm-harness`,
  `SPM Harness`, `SPM Practice Paper Grader` and `SPM Grader`. Classify each
  match as current branding, historical evidence or a technical/domain term.

## 2. Rename application metadata and shell

- Set `package.json` name to `yapexam`, display/product name to `YapExam` and
  replace the outdated Phase 2 description with a short current description.
  Keep the package private and leave dependencies, application version, scripts
  and runtime entrypoint unchanged unless independently requested. Synchronize
  both root package-name entries in `package-lock.json` without dependency churn.
- Update the heading in `src/app/renderer/ui/App.tsx`, brand in
  `WindowChrome.tsx`, renderer `index.html` title, and relevant comments in
  `styles.css` and `ui/palette.ts`. Verify the native window title and Electron
  application name use the intended display name in actual launch modes.
- Do not introduce an icon redesign, tagline in the shell, installer tooling,
  package publishing or additional branding features. There is no existing
  tracked installer configuration or standalone app icon to rename.

## 3. Establish a fresh, stable application profile

Current main startup obtains `app.getPath("userData")` in
`src/app/main/index.ts` and passes it to `appPaths()` in `paths.ts`. Electron
can derive its default profile path from the application name. Avoid relying on
the casing of that derived path: explicitly select `join(app.getPath("appData"),
"yapexam")` for normal launches before requesting the single-instance lock or
initializing stores or Chromium sessions. Verify the installed Electron API's
startup/path requirements first. Preserve an explicit `--user-data-dir` override
as the highest priority, including test launches and the isolated WebP trial.
Ensure Chromium session storage follows the chosen profile and confirm this
with the built application. No data format or directory-layout changes inside
the profile.

Expected default paths:

| Platform | Profile |
| --- | --- |
| Linux | `${XDG_CONFIG_HOME:-$HOME/.config}/yapexam` |
| Windows | `%APPDATA%/yapexam` |
| macOS | `~/Library/Application Support/yapexam` |

The existing Linux profile is under `~/.config/spm-harness`. Leave it untouched;
do not open it as the new profile or read/copy its encrypted credentials.

- Change all seven renderer preference keys in `src/app/renderer/storage.ts`
  to `yapexam-…`: theme, overlay palette, viewer margin, scheme pane width,
  language, hold shortcut and debug mode. Remove the obsolete
  `spm.schemePaneWidth` lookup as part of the explicitly fresh-profile policy.
  Keep the guarded storage helpers and the same preference formats/defaults.
- Update direct key references in `scripts/phase5-offline.mjs` and any other
  tests, spec or active docs found by the audit.
- Keep runtime data outside the checkout and preserve existing ignore rules for
  test PDFs, generated fixtures, `.env` files and build output. Do not commit
  profiles, credentials, imported PDFs, SQLite databases, user overrides or logs.

## 4. Validate locally

- Run `npm test`, `npm run typecheck`, `npm run build` and `git diff --check`.
- Launch a built Electron smoke test in an isolated disposable profile; check
  the YapExam heading/window title, settings tabs, subject/session creation,
  and that changed language/appearance preferences survive restart under the
  new keys. Use synthetic PDFs and dummy credentials; no real provider requests.
- Verify normal profile selection with a disposable platform-appropriate appData
  root and explicit override selection with the existing test helper. Confirm
  both app data and Chromium preferences use the selected root, test the
  single-instance behavior, and confirm a fake old profile remains untouched.
  Use existing offline scripts or focused tests rather than real user data.
- Recheck all old-name matches and report intentional historical/technical
  remnants. Confirm no generated/private files were added. Record actual
  results and any cross-platform checks not performed; Linux is the available
  desktop target unless further environments are provided.

## 5. Commit and rename the repository/checkout

- Commit the reviewed app rebrand as a dedicated commit, e.g.
  `Rename SPM Harness to YapExam`. Keep existing commits and branches.
- The observed origin was `https://github.com/smidge3666/my-repo.git`. Once
  the owner authorizes the external rename, rename that GitHub repository to
  `yapexam` in its settings, then update origin to the actual confirmed new URL
  (expected `https://github.com/smidge3666/yapexam.git`). Check `git remote -v`,
  fetch and tracking status; no force push or history rewrite. Pushing is a
  separate action from a local commit.
- Close the app and any workers/terminals tied to the old checkout before
  renaming the local folder. Rename the existing checkout in place so `.git`,
  ignored files and local work remain intact. Reassociate Chat On Steroids with
  the new checkout/approved root, reopen it and verify Git status and build/run
  commands. If the workspace manager cannot rename its active root, do the
  filesystem rename/reassociation outside the active session; do not create a
  second checkout or delete the old directory to work around it.
- The ChatGPT project display name can be changed separately by its owner;
  this is not a code or application data change.

## Acceptance

The application displays YapExam; metadata and active docs match; normal
launches use a fresh `yapexam` profile, explicit test paths still work, and
legacy profile contents remain untouched. No change to analysis, grading,
voice, PDF or provider functionality. Required local checks pass, intentional
old-name references are documented, and Git history is preserved. Repository
and checkout rename status is reported separately if external/workspace
authorization or access is unavailable.

## Implementation and verification — 2026-12-04

- Package and product identity, shell title, seven preference keys, spec v5.48,
  agent instructions and architecture updated. The main entry selects both
  Electron profile paths before the singleton lock; explicit overrides win.
- `npm test`: 659/659 tests passed (52 files). `npm run typecheck` and
  `npm run build` passed. No dependency changes.
- `node scripts/smoke.mjs`: 73/73 offline checks passed after correcting a
  reload synchronization race in the test driver. The initial attempt passed
  61 checks before a transient missing settings element. No application fix
  was required for that test timing issue.
- `node scripts/yapexam-rebrand-offline.mjs`: 25/25 Linux built-app checks
  passed. Verified the native and renderer title, default lower-case profile,
  app files and Chromium storage, all settings tabs, subject and appearance
  persistence, language and debug settings, singleton lock, independent
  explicit override and unchanged synthetic legacy profile. The language key
  was set in the renderer because there is no current language selector; the
  localized UI was verified after restart. This focused test did not exercise
  the native PDF picker or directly introspect `app.getName()`. Windows/macOS
  and the development launch mode were not tested. No live provider calls.
- The old-name audit found only historical or intentional legacy-profile
  references in documentation and verification fixtures; active branding is
  YapExam. No real application profile or credentials were read or copied by
  the implementation or tests.
- GitHub already resolved the former repository URL to the private repository
  `smidge3666/YapExam`. The local origin was updated to its confirmed canonical
  HTTPS URL and the main ref was fetched successfully. No push performed.
- The active CoS root still points at the old checkout. Rename/reassociate it
  outside this active session; there is no workspace-root rename/reassociation
  operation available in the connected tools.
