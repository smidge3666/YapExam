# Development and testing

Use [package.json](../package.json) and the lockfile as the dependency authority. The declared Node minimum is 22.19.0; recent integrated QA used Node 26.13.0. Electron/Pi/SQLite compatibility and native platform behavior require explicit verification rather than assumptions.

## Local development

```bash
npm ci
npm run dev
```

Electron 45 omits a package `postinstall` script; `npm run dev`, `npm start`, and `scripts/test-electron.mjs` run `scripts/ensure-electron.mjs` automatically to populate `node_modules/electron` on demand without downloading Electron during mobile-only or headless `npm ci` installs.

For a production bundle and local preview:

```bash
npm run build
npm start
```

For application changes:

```bash
npm test
npm run typecheck
npm run build
```

Do not run a dependency installation or live provider tests as part of a documentation-only change. Use the existing pinned installation where available. Full application rebuilds are not required for documentation-only edits.

### Offline regression suites

`npm test` generates either missing synthetic 40-page PDF before Vitest starts.
`npm run fixtures` regenerates both. A normal run needs no campaign archives,
provider keys or system Chromium. It uses loopback sockets, Node SQLite and
jsdom for component interactions. Run the explicit Electron checks below for real
layout, PDF workers, reloads and desktop permissions.

- [Analysis fixtures](../src/app/main/test-support/analysis.ts) provide the Durable harness, page records and fake model dependencies. Tests control registration, resume and shutdown. [Loopback helpers](../src/app/main/test-support/loopback.ts) own sockets and request gates. Use [tracked directories](../src/app/main/test-support/temp-dirs.ts) for per-test or suite fixtures.
- Analysis tests group runner scheduling, retries, IPC admission, session handles, raster work, logs and broker validation by behavior. Use `npx vitest run src/app/main/analysis/` for the subsystem. The Durable architecture, dependency and migration suites cover separate contracts.
- Use `npx vitest run src/app/main/grading/ practice-store session-store pi-native answer-revisions answer-normalization answer-submission` for grading, storage, providers and answers. The merged `legacy-vision`, `voice-safety`, `pi-models` and `workspace` suites retain compatibility and recovery checks.
- Renderer suites combine grade review, heatmap, question review, PDF zoom, appearance and session cards. The analysis bridge and Capacitor tests separate transport, lifecycle and platform operations. Android instrumentation shares WebView and PDF helpers in [nativebridge](../android/app/src/androidTest/java/com/yapexam/app/nativebridge/). Run the lifecycle, paper gesture and Settings gesture classes together for navigation coverage.

The [Electron launcher](../scripts/test-electron.mjs) manages disposable profiles,
child processes and CDP. The [smoke harness](../scripts/smoke/harness.mjs) adds
fixture seeding, UI actions and loopback providers. After a desktop build and
fixture generation, set `YAPEXAM_TEST_HEADLESS=1` on headless Linux. Run each script
with `node scripts/<name>.mjs`.

| Checks | Entry points and arguments |
| --- | --- |
| App and PDF handling | `smoke`, `test-phase2`, `gate-4-app` |
| Restart at a known point | `gate-3b-i-kill-driver` with `mid-call --pages 1-2`, `between-pages --pages 1-2` or `two-lane --pages 1-2` |
| Populated overlays, Stop and teardown | `gate-3b-i-kill-driver --offline-lifecycle` and `gate-3b-i-kill-driver --two-lane-departure` |
| Removal and measurement | `gate-5-remove-order question`, `gate-5-remove-order scheme`, `measure-viewer --passes 1 --scheme-fixture fixtures/40-text.pdf` |
| Handwriting and batch grading | `handwriting-offline`, [`drawn-batch-offline`](../scripts/drawn-batch-offline.mjs) |
| Anki browser | [`anki-browser-offline`](../scripts/anki-browser-offline.mjs): 60 fixture notes, selected rich text and attached figure, edit/save color, confirmed multi-delete and narrow layout. No live deck or provider needed. |
| Mobile UI and actions | `mobile-settings-offline`, `backup-folder-offline`, `custom-provider-layout-offline`, `mobile-orb-offline`, `subject-session-cards-offline` |
| Synthetic raster limits and teardown | `rasterizer-offline --cap-only` and `rasterizer-offline --close-only`. The full comparison additionally needs local scan PDFs. |

The corpus viewer supports offline viewing and `--sample`. Historical live,
probe and retry options fail before launch. The real deadline check remains
available in [gate-5-deadline.mjs](../scripts/gate-5-deadline.mjs).

### Historical fixtures

The synthetic Durable migration test reconstructs SQLite v2 indexed strings and checks
reopen, backup integrity and atomic refusal. The process-kill driver covers hard exits.
The obsolete spike entry points and unhandled overlay measurement events are retired.
The former round-three runner's budget, receipt, evidence and no-replay tests live in
`scripts/qa-campaign-contracts.test.mjs` without a live campaign entry point.
The default Vitest run excludes performance measurements and historical rehearsals.
The benchmark flags above run only the performance file. Omit `YAPEXAM_CORPUS` to
measure with generated fixtures only. To run just the three archival checks, use
`YAPEXAM_HISTORY=1 npm test` with `tmp/pi-legacy-rehearsal/{legacy,candidate}.sqlite`,
`tmp/p0-p1-evidence` and `tmp/schema-qa/v3-campaign/continuation/ground-truth/`
present. Missing archives fail an explicit historical run.

### Linux package runtime and launcher icons

Run these commands on Linux with one freshly built package of each type in `dist/`.

```bash
npm run dist:linux
node scripts/check-linux-icons.mjs dist/*.deb dist/*.AppImage
```

The [package check](../scripts/check-linux-icons.mjs) extracts both archives into a disposable directory. It uses each packaged executable to import the ACP SDK from its own `app.asar`, without a display, provider or access to user profiles. The SDK requires Zod at runtime, so keep it as an explicit production dependency; a peer-only entry can be absent from packaged artifacts even if the source preview works. It also checks `yapexam.desktop`, the window class, eight PNG sizes from 16 to 512 pixels and the AppImage’s two top-level icon links. The [builder configuration](../electron-builder.yml) points to the directory containing `icon.png` so the packager generates those sizes. Passing the PNG directly installs only a 1024×1024 icon, which Mint’s `hicolor` theme does not index.

On Cinnamon, search for YapExam in the menu and check the running window in the panel. Also run the AppImage in a session without the DEB launcher to check the 64-pixel Linux window icon independently.

### Windows package runtime and GitHub Pages download site

On Windows, build and verify the NSIS x64 installer and packaged ACP module graph:

```bash
npm run dist:win
node scripts/check-windows-package.mjs dist
```

The [Windows package check](../scripts/check-windows-package.mjs) checks that a single non-empty `YapExam-*-win-*-setup.exe` with a PE header was produced and runs `dist/win-unpacked/YapExam.exe` with `ELECTRON_RUN_AS_NODE=1` to import `@agentclientprotocol/sdk` from `app.asar`.

To assemble the static GitHub Pages download site locally into `dist-pages/`:

```bash
npm run build:pages
```

Set `GITHUB_PAGES_FETCH_RELEASE=1` to bundle `latest-release.json` with the published release and successful Actions run IDs. [Deploy Download Page](../.github/workflows/deploy-pages.yml) refreshes this snapshot on release changes and successful builds. The site and browser app build from the latest `main` at checkout, even when a release or an older build triggered the workflow. The site also checks GitHub Releases on load. Run `npm test -- scripts/pages-releases.test.mjs` to check release selection, asset classification, URL validation and Nightly links.

Nightly opens the latest successful `main` run of [Build Desktop Packages](../.github/workflows/build-packages.yml), [YapExam Android](../.github/workflows/build-android.yml) or [YapExam Android AGY](../.github/workflows/build-android-agy.yml). These packaging workflows run on matching pushes to `main`, manual dispatch and daily at 02:00 UTC. Every pull request and push to `main` runs the fast [CI](../.github/workflows/ci.yml) workflow (`Verify`: typecheck, unit tests, desktop build, mobile bundle check and web build). Artifacts expire after 14 days. A visitor must sign in to GitHub to download the named ZIP under Artifacts.

### Release checklist

1. Sync the version in `package.json` and both root entries in `package-lock.json`. Check [Android signing and upgrades](#android-signing-and-upgrades) and confirm the derived version code increases. Run the application checks and `npm run build:pages`, then merge the release PR after checks pass.
2. Tag the verified merge commit with `v<version>` and push only that tag. Watch [Release Binaries](../.github/workflows/release.yml). Verify the intended stable release is marked Latest on GitHub and all five assets are present. Keep prereleases separate.
3. Wait for **Deploy Download Page**. Open the [live site](https://smidge3666.github.io/YapExam/) and check its [snapshot](https://smidge3666.github.io/YapExam/latest-release.json), version badge and release notes link. Match Windows setup, Linux DEB and AppImage, Android standard and Google ARM64 URLs to the published assets. Check each Nightly option against the latest successful platform run and its artifact name.
4. If the site is stale, check the deployment logs, fix any build or link errors, dispatch **Deploy Download Page** on `main` and verify again.

### Browser event listener tests on Node

The focused Escape, touch-ink and pinch suites use a browser-style event target for teardown tests. It normalizes the capture option on Node 22/24 without changing which listeners are removed. Real browser interaction checks still use native events.

## Offline Anki background capture

After a desktop build, run `YAPEXAM_TEST_HEADLESS=1 node scripts/mcq-offline.mjs --anki`. The [Electron fixture](../scripts/mcq-offline.mjs) uses a disposable profile and a guarded loopback provider to prepare two wrong MCQs. It clicks **Flag all wrong** and a different paper in the same renderer turn. It holds the first grading bitmap until the other paper is visible, checks that both items remain pending, releases the bitmap and verifies two saved questions, their answers, separate verified keys and nonempty front crops. It returns to the first paper and flags one question again.

A Linux headless run measured 3 ms from bulk click to durable queue confirmation and 777 ms from click to final acknowledgement, including the artificial hold. The single repeat flag took 3 ms to queue and 266 ms to confirm the existing copy. Flagging made zero provider calls. These are fixture measurements, not latency guarantees.

Coverage includes delayed capture, departure and re-entry, cold background reopen, clear and regrade, changed answers, repaired keys, replaced PDFs, interruption, image reuse, Practice, receipt recovery, quota rollback and upgrade from IndexedDB v1. The regression tests hold a bitmap while reading and saving answers and drafts, starting instant grading, or dismissing an earlier failure. They also check storage recovery separately from failed question counts.

The full suite passed 2,401 tests across 209 files. Typecheck, both builds and the mobile bundle check passed. Vite warned about large mobile chunks. The UI check used automation. Physical Android, OS suspension and live providers were not tested.

## Offline session usability

After generating fixtures and building, run the [session usability smoke](../scripts/session-usability-offline.mjs):

```bash
npm run fixtures
npm run build
YAPEXAM_TEST_HEADLESS=1 node scripts/session-usability-offline.mjs
```

It uses a disposable Electron profile, synthetic PDFs and no external providers. It checks the visible error, remounted question canvas and saved notes after a damaged question or locked scheme replacement. It covers desktop renderer sizes down to 800×600 (the native minimum width is 940), phone orientations and wide tablets. Valid question replacements still require confirmation when cover notes exist. It checks create/import keyboard focus and dismissal, cover-note protection during PDF changes, grading guidance, and touch-emulated page-map controls at 320px and 360px. It does not replace native Android QA.

## Offline paper performance

Run [the performance suite](../scripts/performance.test.mjs) separately from other tests. Use Node 26.13.0, Poppler `pdftoppm` and the same locked dependencies for comparisons. Copy the suite into a clean snapshot of the baseline to repeat the original measurement. The optional corpus path must contain the files in [test-manifest.json](../test-manifest.json). Omit it for a synthetic-only run with different numbers.

```bash
npm run fixtures
YAPEXAM_SCAN_ONLY=1 node --expose-gc node_modules/vitest/vitest.mjs run scripts/performance.test.mjs
YAPEXAM_BENCH=1 YAPEXAM_CORPUS="$PWD/paper-pdfs" node --expose-gc node_modules/vitest/vitest.mjs run scripts/performance.test.mjs
```

Linux offline comparison against `d0a90e3`. The benchmark checks hashes and parser counts for 13 inventory entries, including a duplicate. It imports the Pahang chemistry pair and uses a separate 77,460,110-byte synthetic scan. Practice uses synthetic questions with real PNGs rasterized from pages 2–4 of the pair at 1,800 pixels on the long edge. Four cards share each page pair. This models repeated subparts and excludes extraction and rasterization time.

Each column reports the median of three process runs. Each run discards one warmup and takes five samples per operation, three for the simulated mobile copy and one fresh database for the 12 saves. CPU is process user plus system time. Times are milliseconds.

| Operation | Wall before | Wall after | CPU before | CPU after |
| --- | ---: | ---: | ---: | ---: |
| Validate a selected scan | 196.10 | 0.29 | 266.45 | 0.37 |
| Validate all 13 selections | 165.83 | 2.30 | 206.16 | 2.13 |
| Count scan pages | 318.70 | 14.88 | 505.93 | 44.40 |
| Count all 13 papers | 52.03 | 40.07 | 117.50 | 77.54 |
| Select and import one pair | 80.27 | 94.48 | 115.64 | 101.90 |
| Encode one PNG for transport | 61.45 | 0.92 | 61.54 | 0.93 |
| Save 12 Practice cards | 859.42 | 480.85 | — | — |
| Review 12 cards | 59.43 | 18.13 | 67.09 | 21.26 |
| Load all 12 cards for grading | 59.54 | 65.24 | 67.75 | 88.96 |

The review measurement covers 12 display-only store reads. It excludes comparison previews, IPC and rendering.

Separate-process timings were noisy. Import ranged from 68–196 ms before and 39–96 ms after. To investigate the two apparent regressions, a follow-up ran both stores in one worker with separate Practice databases, alternating order, two warmups and 21 measured pairs without forced garbage collection. Median import fell from 103.4 to 45.9 ms, and review from 57.5 to 3.3 ms. Full grading reads took 57.9 and 56.5 ms, with CPU time of 70.6 and 70.9 ms. Treat import speed as workload-dependent and grading reads as roughly unchanged.

| Resource | Before | After |
| --- | ---: | ---: |
| Peak worker RSS in isolated scan test, including Vitest and PDF.js | 318,738,432 B | 168,857,600 B |
| Closed Practice SQLite file | 22,601,728 B | 5,746,688 B |
| Hidden image bytes returned for 12 reviews | 22,463,368 B | 0 B |
| Base64 PDF payload in simulated Android copy | 17,417,208 B | 0 B |

The Android measurement exercises the real JavaScript shim and codec with Node file operations standing in for Kotlin. It excludes metadata, picker staging, device latency and provider network traffic. New Practice storage savings depend on exact page reuse. Existing cards retain their inline bytes. Full grading still validates every attachment.

Regression tests check bounded scan reads, range failure and recovery, full-digest failure in either slot before admission, picker hash counts, source swaps, truncation, short copies, cleanup, exact digests, database upgrades, rollback, last-reference deletion, corruption, and native copy dispatch. Practice tests check both comparison responses for hidden image bytes and verify the full evidence after confirmation. The mobile browser count test also rejects unexpected whole-file reads. Keep wall time out of CI assertions.

## Focused offline acceptance

After a desktop build, run `YAPEXAM_TEST_HEADLESS=1 node scripts/paper-motion-offline.mjs` to check panel transitions with synthetic PDFs. The script checks the default Fill zoom and full-width question PDF at 940 × 600, after dragging the panel divider, toggling the panel and reopening Calculator while keeping the toolbar and bottom controls clear of the overlay. It verifies Marking scheme restoration after reader release on phone and tablet widths, and solves `1/12 = 1/x` from zero through the keypad.

After a desktop build, run `YAPEXAM_TEST_HEADLESS=1 node scripts/mcq-offline.mjs`. The default run leaves the subject schema unset. Repeat with `--with-schema` to check a pinned schema. Both modes also scan a two-page Objective question pair against a scheme cover alone, then against the key on page 2. Check for range guidance on the first run and Ready, highlighted diagram options and instant local grading on the second. Option-focused navigation is covered by the question-navigation, overlay and framing unit tests (including coarse and multi-page evidence, tall grids, indented options and column wraps), plus desktop W/S and mobile PDF swipes to separated option fragments near the final-page bottom. The emulated mobile test checks the arc, left-handed placement, X and Y adjustments, curvature, default and inverted swipe directions, reset, cancellation, free scrolling, manual selection, a short viewport and the transition to written controls. It also starts a swipe on an option while a save response is delayed by 150 ms, checks feedback and hit targets at 320 px, and verifies a pen stroke that selects a mixed-paper MCQ persists through release without answering. The synthetic loopback paper checks the Auto picker, shared compact answer table, Fill, desktop number keys, opt-in instant MCQ scoring with green and red feedback without a configured Grader, one through five choices across both runs, unavailable letters blocked on desktop, mobile and host, immediate save, clear, stale writes, conflict recovery against a newer saved answer, touch selection and clearing without a speech account. It also verifies local marks, clear grade, reopen, forced paper types, a missing key and Objective correctness without a numeric allocation. With `--with-schema` it verifies a one-mark MCQ default in the disposable profile and preserves higher printed values. The loopback server checks the exact Vision instructions for both PDF slots in all three modes. Editing the MCQ instructions in the disposable profile must flag a prompt change only in Objective mode. Set `YAPEXAM_MCQ_PREVIEW` to a writable PNG path to capture the selected letter in the emulated layout.

Run `YAPEXAM_TEST_HEADLESS=1 node scripts/grading-notice-layout-offline.mjs` after building to check a long printed label, dismissal and review copy in the Grading panel and composer across phone, tablet and desktop sizes. The fixture supplies the review state locally.

Run `scripts/mobile-orb-offline.mjs` and `scripts/speech-navigation-offline.mjs` with the same Node command for held arrows, continuous dictation and question boundaries. These checks use emulated touch and synthetic speech. Test real PDF extraction, thumb reach, gesture cancellation and microphone behaviour on a physical Android device separately.

Use disposable profiles, mocked provider responses and an isolated loopback-only environment when scripts might dispatch. Headless Electron can be enabled with YAPEXAM_TEST_HEADLESS=1 on supported scripts. Headless CDP input is not native keyboard/display acceptance. Do not disable Electron sandboxing or use an active account for test convenience.

| Area | Script (under scripts/) |
| --- | --- |
| Viewer and raster recovery | pdf-viewer-offline.mjs, rasterizer-offline.mjs (confirmed deletion teardown; `--close-only` uses synthetic PDFs) |
| UI and composer | ui-bugs-offline.mjs, smoke.mjs |
| Schema and agent management | smoke.mjs --schema-editor, smoke.mjs --agents-editor; schema-service, schema-draft, app-router and mobile bootstrap/filesystem tests |
| Analysis retry | retry-first-offline.mjs |
| Background paper analysis | background-analysis-offline.mjs (synthetic loopback; held Formatter, safe timing fields, concurrent grading, re-entry, sidebar settlement and subject deletion) |
| Manual scheme repair | manual-scheme-repair.mjs (also --departure) |
| Handwriting | handwriting-offline.mjs (including immediate cross-question strokes during an outgoing draft save and the virtual Answer sheet), drawn-batch-offline.mjs (real PDF analysis, shared figures, noise and erasure, a stationary pen tap switching from an MCQ to a written question at the final scroll limit with unchanged page geometry and one persisted point, saved-only grading during a cover write failure, Stop and resume, attributed PNG pixels, and EN/MS layouts at 280 px desktop panel width and 360 px emulated mobile viewport width) |
| Subject and session cards | subject-session-cards-offline.mjs (synthetic PDF pair import, responsive desktop/mobile card layout, rename and confirmed deletion) |
| Cover drawings and sidebar previews | cover-preview-offline.mjs (generate fixtures with `npm run fixtures`; pre-analysis rendering, filtered preview pixels, ink isolation across two pages, ink autosave, clean source integrity, desktop wheel scrolling, opt-in cover touch and pinch across phone and tablet sizes, including both tablet panel states and stable touch targets during Fill repaints) |
| Draft autosave and native shutdown | draft-close-offline.mjs |
| Question navigation and shortcuts | question-navigation-offline.mjs (W/S, toolbar controls, remapping/conflicts, arrow boundaries and side panes, composer and Write Mode reveal clearance, unsent drafts, delayed saves, latest target and failed-save retry, Space on a focused control during pending navigation); speech-navigation-offline.mjs (delayed loopback FIFO Finalize, continuous active navigation in both directions and via toolbar/remapped shortcuts, warm reuse and idle PCM gate, append and automatic submission, Escape/empty cuts, Formatter failure retaining raw speech evidence, durable reopen and no implicit grading); smoke.mjs voice settings (mic binding precedence, key release and focus behavior) |
| Detached answer spaces | maths-answer-spaces-offline.mjs (synthetic loopback; selected-page structure, ownership, ink, grading and Practice) |
| Practice | practice-offline.mjs, practice-grade-offline.mjs |
| Providers | Focused Vitest suites: pi-native-credentials, pi-native-dispatch, pi-native-oauth, pi-native-openai-e2e, pi-native-interaction, pi-native-settings, pi-models, provider-store-compat and qa-budget |
| Grade/review interaction | phase5-offline.mjs |
| PDF regression | test-phase2.mjs |

Analysis timing uses the existing redacted session log. Page task events record bitmap acquisition (queue, PDF rendering, encoding and transfer to main), encoded image bytes, the first Vision request offset and individual request durations and scheduled retry delays. The scan-settled event is wall time, not the sum of concurrent pages. Formatter rows record time from scan settlement to initial dispatch, input byte estimate, each dispatch-to-result duration, and host verification/assembly and commit times. These include local overhead and do not measure provider inference separately.

### Responsive session activity

After the desktop build, run `YAPEXAM_TEST_HEADLESS=1 node scripts/smoke.mjs --ux-only`. The disposable Home fixture checks Automatic at 718, 719 and 720 CSS pixels, fixed ranges, preference stability, sidebar changes, phone rotation and tablet sizing. At 719 pixels it measures the keyboard focus outline and rendered label text, including Vietnamese and Hungarian month names near the right edge of the annual grid.

### Android signing and upgrades

Before the first signed release, the owner generates one keystore offline outside the repository. Run `keytool -genkeypair -v -keystore yapexam-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias yapexam`. Back up the keystore, alias and passwords securely offline. Losing the key breaks in-place upgrades. Set these repository secrets under **Settings → Secrets and variables → Actions**.

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Single-line output of `base64 -w0 yapexam-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Store password |
| `ANDROID_KEY_ALIAS` | `yapexam` |
| `ANDROID_KEY_PASSWORD` | Key password |

Both Android workflows decode the key under the runner’s temporary directory with mode 0600 and remove it even on failure. For local signing use `ANDROID_KEYSTORE_PATH` (absolute path) in place of the Base64 secret and export the other three variables. Gradle and the AGY recompression script use the same key. Without credentials, local and fork builds use debug signing. The standard output is `YapExam-<version>-android.apk` when signed for release and `YapExam-<version>-android-debug.apk` on fallback. Release Binaries requires all four secrets for both APKs, including manual dispatch.

Gradle reads `versionName` from `package.json`. The code is `((major * 1000 + minor) * 1000 + patch) * 100 + rank`. Stable ranks 99, a numeric final prerelease identifier ranks up to 98, and other prereleases rank 0. Examples include `0.2.1` → 200199, `0.3.0-beta.1` → 300001 and `0.3.0` → 300099. Use increasing numeric suffixes within a patch. Changing only the prerelease label or going above 98 can repeat a code. Check the APK metadata before publishing.

Run `npm test -- update-version app-update scripts/pages-releases.test.mjs`, then build and check mobile, run `npx cap sync android` and run `./gradlew :app:testDebugUnitTest` from `android/` with JDK 21. The offline tests use mocked HTTP and native calls. For physical verification after signing setup, repeat for standard and ARM64 AGY on a disposable device.

1. Install a release-signed version N with the updater, create a subject and session, and record a saved answer. Make a folder backup.
2. Publish N+1 with the same signer and a higher version code. Check that the Pages snapshot has the correct tag and both APK SHA-256 digests.
3. Confirm the Home banner, dismissal by tag and manual Settings check. Verify no banner during study. Tap **Update**, check the edition and progress, cancel, retry and wait for verification.
4. With unknown-apps permission denied, confirm **Open settings** is primary and **Install now** is disabled. Dismiss the banner and check again in **Settings → General → App updates**. Grant permission and return. **Install now** must become primary and enabled without another download.
5. Cancel Android’s installer, check again and retry **Install now** from Settings. Confirm Android offers **Update**, reopen and verify version N+1 and the original subject, session and answer.
6. Separately verify that a corrupt download never opens the installer and that a debug-signed installation gets backup and manual reinstall guidance on signer mismatch.

### Android Antigravity ACP

GitHub Actions runs [YapExam Android](../.github/workflows/build-android.yml) and [YapExam Android AGY](../.github/workflows/build-android-agy.yml) independently on matching pushes to `main`, daily at 02:00 UTC and on manual dispatch. The standard workflow rejects an APK containing `libagy.so` and uploads `yapexam-android-apk`. [Release Binaries](../.github/workflows/release.yml) publishes both the standard Android APK and the AGY ARM64 APK alongside desktop packages. The AGY workflow runs Compact and the extra compression pass, compares the packaged CLI against the extracted executable and uploads `yapexam-android-agy-apk`. Both workflows use the [same signing setup](#android-signing-and-upgrades).

Use JDK 21, the Android SDK and the repository's Node dependencies. For a personal ARM64 build, run the following commands from the repository root.

```sh
npm run build:mobile
npm run check:mobile-bundle
npx cap sync android
cd android
./gradlew -Pagy :app:testCompactUnitTest :app:assembleCompact
```

Gradle verifies the SHA-512 of Google's pinned Android ARM64 CLI archive before atomically caching a new download and again when extracting a cached archive. Failed downloads leave no staging file. The cache lives at `.cache/agy/cli_android_arm64.tar.gz` in the repository. The resulting `android/app/build/outputs/apk/compact/app-compact.apk` includes the CLI as `lib/arm64-v8a/libagy.so` for installation by Android's package manager. Verify that its SHA-256 matches [the runtime pin](../android/app/src/main/java/com/yapexam/app/nativebridge/AgyProfile.kt). The CLI archive and APK stay out of Git.

Compact uses the configured release key or local debug fallback, disables debugging, compresses the CLI and shrinks Android code and resources with R8. AGY builds omit the desktop favicon and unused QuickJS scripting files. PDF rendering codecs, fonts and character maps remain local. Use `./gradlew -Pagy :app:assembleDebug` for debugging or `./gradlew :app:assembleDebug` for the universal APK without AGY.

For a smaller local APK, run `bash scripts/compact-agy-apk.sh` from the repository root after assembling Compact. Put Android SDK Build Tools (`zipalign` and `apksigner`), Info-ZIP (`zip` and `unzip`) and `7z` on PATH. The [script](../scripts/compact-agy-apk.sh) uses a slower Deflate pass on the CLI, aligns the APK and signs it with the same key as Compact. It checks the signatures, matching certificates, alignment, CLI bytes and size reduction before writing `dist/yapexam-android-agy-compact.apk`. It leaves the Gradle output intact.

With CLI 1.6.4 the original debug APK measured 106.82 MB and Compact measured 94.61 MB. Further compression brought the APK to about 92 MB. Even with five Deflate passes and a 258-byte match limit (`-mpass=5 -mfb=258`), the CLI alone occupied 86.01 MB. These are download sizes in decimal MB. Android still extracts the 288.10 MB executable on installation.

Run `npx vitest run src/platform/mobile/antigravity.test.ts src/platform/mobile/bootstrap.test.ts src/app/renderer/ui/antigravity-settings.test.tsx src/app/main/antigravity/acp.test.ts` for offline sign-in, cancellation, catalog, settings, routing and transport checks. The JVM tests use synthetic session files and a fake storage adapter. They verify file selection, owner-only permissions, unchanged and stale updates, login and refresh failures, cancelled service startup, clean and faulted ACP teardown, login URL validation, executable rejection and cleanup.

For the [device check](../android/app/src/androidTest/java/com/yapexam/app/nativebridge/AgyDeviceTest.kt), use a fresh ARM64 test device on API 29+ in airplane mode with Wi-Fi off. From `android/` run `./gradlew -Pagy -PoauthFixture -Pandroid.testInstrumentationRunnerArguments.agyOffline=true -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.AgyDeviceTest :app:connectedDebugAndroidTest`. It uses a separate installation, runs discovery without an account, expects authentication to be required, and checks cleanup. It never starts a login or sends a prompt. Browser success, actual Keystore persistence, account catalog and real model turns require separate authorized checks.

### Antigravity ACP Settings, routing and login (desktop)

Run `npx vitest run src/app/main/antigravity/acp.test.ts` from the repo root. A disposable executable named `agy` speaks real newline-delimited ACP across a subprocess boundary and simulates `agy login`. The fixture verifies catalog-only discovery, server image-capability gating, mid-session binary digest checks, chunked Google OAuth URL extraction and automatic post-login discovery, login cancellation, keyring error classification, explicit non-default selection, one admitted prompt, ordered inputs, bounded answer-only output, existing grading validation, cancellation/cleanup, QA blocking, and no replay after a drop. It uses no provider account, credential or network.

The [renderer Settings test](../src/app/renderer/ui/antigravity-settings.test.tsx) opens **＋ Add provider → Native Providers → Google Antigravity**, exercises Sign in / Open browser / Cancel, discovery, Disconnect, and the actual core, subject and plugin pickers. The [headless router](../src/app/main/app-router.test.ts) discovers fixtures through real Settings IPC, saves the assignments, and sends a synthetic Anki turn through the chosen CLI model. The built-Electron provider smoke (`YAPEXAM_TEST_HEADLESS=1 node scripts/smoke.mjs providers`) checks that a clean profile has no Antigravity row and that **＋ Add provider → Native Providers → Google Antigravity** presents Sign in with Google and Discover models without a model request.

On Linux with `bwrap`, a merged-/usr filesystem and a locally installed standalone `agy`, run `sh scripts/antigravity-acp-offline.sh`. The script runs only the binary and system libraries in a network-isolated namespace with a synthetic home and no keyring. Installed Antigravity CLI **1.6.2** returned ACP v1 on initialize and `-32000` on account-free session creation. The script never sends a prompt. It intentionally fails rather than running unisolated when namespaces are unavailable.

The first **live** acceptance action is separate and opt-in: use a disposable OS account/keyring already signed in to Antigravity, not a real student profile. With explicit authorization, do one discovery, choose one returned model and send **one synthetic text prompt** with a unique rubric marker using the isolated candidate launcher. Verify the no-tools agent and instructions were actually loaded, no independent tools/hooks/MCP actions occurred, only the selected route answered, cancellation/exit cleanup and session-file isolation hold, and the expected bounded text passes the app's validation. Do not infer tool isolation solely from a plausible answer. Stop and report if the CLI does not expose enough evidence. No retry, real paper or image is included in this authorization; a separately scoped image check is necessary before enabling a model for Vision. One ACP prompt is not a promise of one billable backend inference.

## Paper opening, departure and raster progress (2026-12-13)

Run these checks after the desktop build and fixture generation with `YAPEXAM_TEST_HEADLESS=1` on headless Linux.

- `node scripts/pdf-viewer-offline.mjs --synthetic` logs layout, first paint and jump timings with ink and backing dimensions. Check both slots, retained pages and fresh renders.
- `node scripts/rasterizer-offline.mjs --close-only` interrupts initial, blank, fallback and mixed work. The next independent session must finish both pages even with display frame callbacks withheld. The rasteriser unit tests also require timeout, cancellation and recovery for a genuinely silent task.
- `node scripts/background-analysis-offline.mjs` covers two papers, continued analysis, re-entry, failed teardown and deletion. `node scripts/draft-close-offline.mjs` holds review pending and injects a draft write failure, then checks persistence across restart.
- `node scripts/question-navigation-offline.mjs` injects one failed saved-answer read on first selection. Before the fix, the composer stayed in Loading and the test timed out waiting for Retry. Verify Send and the microphone stay disabled, then retry and continue typing and navigating. A brief placeholder during a successful saved-answer or draft read is expected.

**Android timings.** Two paired runs on an API 37 emulator compared debug builds from `4f132ba` and `a5c25ff` with the fixes on each base, before integrating the subsequent analysis UI changes. Each build alternated four visits each to two unanalysed sessions, one with `fixtures/40-text.pdf` (136,285 bytes) and one padded with a 5,000,002-byte PDF comment before `startxref`. Each pair started with cleared disposable data. The second patched app needed a relaunch before WebView attachment. Via WebView debugging, poll the first attached page canvas every 8 ms after sidebar selection, jump to page 34 after 30 ms, close immediately after its canvas appears and wait 1.2 seconds before the next visit. Closure ends when the paper screen unmounts. This measures canvas availability, excluding app startup and physical screen presentation.

| Median elapsed time, ms | Before | After |
| --- | ---: | ---: |
| Open to page 1, small PDF (8 visits per side) | 817 | 612 |
| Open to page 1, padded PDF (8 visits per side) | 1853 | 1654 |
| Layout ready to page 1 (16 visits per side) | 218 | 20 |
| Jump to page 34 (16 visits per side) | 285 | 104 |
| Close (16 visits per side) | 453 | 134 |

Results include cold and repeat visits. The first pair's pooled open median regressed from 1382 to 1546 ms and the second improved from 1853 to 1436 ms. Initial layout remains variable. Bitmap decode was already fast (8 ms median before, 10.5 ms after). Serialized metadata calls took up to 1891 ms before and 1755 ms after, so visible work now bounds how long it waits on them. Closing no longer reread both hidden status rows. A cold close still took 1503 ms, including 1253 ms waiting for the host while its initial state read finished. A separate demand-only range experiment slowed the padded document and was dropped. These timings are diagnostics, not thresholds for hardware or large scanned papers.

On Electron a single synthetic 40-page scan sample against `4f132ba` measured 1746 → 1683 ms to page 1, 143 → 154 ms to page 2 and 429 → 143 ms to page 40. Ink counts and backing dimensions matched. The original script failed a later panel selector check, subsequently updated upstream.

**Android Home reproduction.** In a disposable API 37 debug app in airplane mode, a test-only probe opened `fixtures/40-text.pdf` in the analysis rasteriser, rendered page 1 at a 1600 px long edge, armed page 2 for 2.5 seconds later, then went Home for 26 seconds. Before the change PDF.js requested an animation frame at +2595 ms, received no callback and hit the silence watchdog at +23593 ms. With the detached scheduler, page 2 completed through PNG hashing while hidden at +2686 ms. The foreground page 1 digest was identical across builds. This isolates a cause of the watchdog error. Screen lock, process suspension and a complete background provider run remain outside this reproduction. The [original background gate](#android-phase-five-background-execution-gate) records the earlier results.

### PR #79 integration with current main

Merged `origin/main` at `9547d8b` without rewriting the published PR history. The integration retains the compact mobile composer placeholder, orb hold/toggle gestures and deferred voice-status reads, plus the saved-answer read error and Retry state. A populated-cache regression now proves that late encode completion does not start a new memory or disk lookup after the 32 ms visible-page deadline. The Electron raster transform matches POSIX and Windows paths, including query suffixes.

Fixture generation, full Vitest (1,742 passed, four skipped; 151 files passed, one skipped), typecheck, desktop and mobile builds, mobile bundle purity (110 text assets, 545 literal imports, zero forbidden references), Capacitor sync, all nine Android JVM tests and debug APK assembly passed. The mobile build retains its chunk-size warning.

Headless Electron draft-close, question-navigation, background-analysis and synthetic PDF viewer smokes passed. The viewer reported independent question/scheme metrics events of 16/27, 4/13 and 12/13 in OFF/ON/OFF again, a peak of eight canvases and 8,780,625 pixels, zero stale paints and zero network attempts. The rasterizer close-only smoke passed all four interruption cases and the subsequent independent session with display frames withheld; cap-only passed PNG and WebP fallback. The unrestricted rasterizer invocation exited with ENOENT because the named Selangor Biology and Johor History scan fixtures are absent locally; the real-scan comparison remains unverified. No native Android device or live provider testing was performed for this integration.

## Schema management (PR #70 review follow-up)

Offline host verification: `npm test -- --maxWorkers=2` passed 1,676 tests with four skipped (145 test files passed, one skipped). Focused schema-service, schema-draft, app-router, mobile bootstrap and mobile filesystem tests passed 42/42. The new regressions simulate case-insensitive lookup of a user override under alternate casing (including bundled fallback), exercise genuinely separate case-sensitive entries and bundled-only assignments on Linux, and preserve the original stale-assignment and mutation-serialization checks. The existing canonical language policy accepts custom tags without changing unrelated header/body bytes and rejects invalid tags.

Built headless Electron schema smoke passed 30/30, including structured custom-tag entry for existing and new schemas, invalid-tag rejection, cancellation, canonical save, reopening and subject language resolution after restart. The agent smoke passed 6/6, including its unchanged notebook/source toggle and restoring the bundled prompt; the old agent-count wait was corrected to match the three existing editable roles. Typecheck, desktop build, mobile build, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), and diff check passed. Native Windows/macOS case-insensitive filesystem and Android UI behavior were not exercised; case-insensitive coverage is simulated. No live provider calls were made. The additional Practice smoke startup limitation reported on the original PR remains unverified by this follow-up.

## Mathematics answer-space feature verification

On the feature branch, the built headless Electron loopback tests verified detached shared-region ownership, page jumps, grouped 5-mark submission, no blank clean grading/Practice crop, persistence without model calls on reopen, and the virtual Answer sheet save/grade workflow. The detached test also caught a v4 transaction-proxy cloning failure, now covered by a projection regression test. These synthetic fixtures do not establish authentic model extraction or marking accuracy; native manual repair interaction remains unverified.

## Retained validation results

These are historical measurements of specific builds, not a claim that the current codebase has passed all gates.

| Evidence | Measured outcome |
| --- | --- |
| Issue #9 Pi-native integration | 1,310 tests passed, 1 skipped; typecheck and build passed; 43 factories (37 enabled), seven mocked wire APIs, OpenAI key and mocked OAuth login/refresh; no live calls |
| Integrated v3 scheme redesign | 1,022 tests passed, 1 skipped; typecheck and build passed |
| Scheme repair desktop | 29/29, departure 10/10 |
| Practice desktop | 21/21; Practice grade 9/9 |
| Handwriting desktop (pre-adaptive contract) | 26/26 |
| Grade/review desktop | 40/40 |
| Retry-first desktop | 5/5 |
| Latest Round 9 v2 focused offline verification | 77/77 marks and grading tests; no fresh live extraction or grading |

Round 8 historical live corpus: 237 physical pages across five paired papers, all settled after eligible retry; 179 assembled units, 14 maximum conflicts, 4 incomplete rubrics. 49 admitted grades attempted, 48 exact numeric scores and one uncertain receipt: 48/49 attempted, 48/48 scored. Putrajaya and Selangor had no attempted grades. The corpus includes 468 reference cases; neither page settlement nor admitted-subset exact scores establish full extraction or grading accuracy.

The retained P0 offline reassembly left 177/179 units unchanged and corrected the two targeted chain/maximum outcomes. The split grading diagnostic is verified synthetically, not by a new live receipt. Round 9 v2 verified the 237-page/468-case inventory and ran the focused tests; live extraction, source review, admission and grading did not execute. No new live release verdict can be inferred.

Full immutable report snapshots are in [validation-reports](validation-reports/README.md). Original source evidence under `tmp/schema-qa` is outside this repository. Historical relative links inside archived reports are retained as recorded, even when their original scratch files are unavailable.

## Release evidence rules

Report actual build/prompt identities, coverage denominators and what was independently reviewed. Keep page settlement, source fidelity, scope admission, exact/attempted, exact/scored, uncertain and untested separate. Do not promote historical digests across changed evidence or retry uncertain receipts. Live QA must follow [provider guard rules](providers.md). See [known issues](known-issues.md) for the outstanding validation limits.

## Isolated fixture diagnostic

The CoS diagnostic seam is a synthetic-text-only, process-local fixture utility, not a supported inference provider. It admits one immutable request, requires explicit matching approval before accepting a bounded fixture reply, and invalidates the request on cancellation, timeout or completion. It has no production IPC, account access, network, PDF image or real-answer input. Consumers still apply ordinary role validation. Run `node --test scripts/cos-fixture-diagnostic.node-check.mjs` for its focused contract checks. Never integrate browser chat automation as a production provider.

## Android Phase 3 verification

In a fresh worktree, generate the offline PDF fixtures with `npm run fixtures` before running the full suite. The Phase 3 host checks passed: 68 mobile tests (21 new adapter tests), mobile build and bundle purity (106 text assets, 532 literal imports, zero forbidden references), 1,529 full-suite tests passed with four skipped, typecheck, desktop build, and `npx cap sync android`. These exercise mocked native RPC contracts, not the Kotlin implementation on Android. JDK 21 was available, but the Android SDK was absent; Gradle assembly and device checks remain unverified.

The Android scaffold declares minSdk 26 and targetSdk 35. The unchanged Practice schema requires SQLite STRICT tables (SQLite 3.37 or later); stock Android API 26–33 system SQLite does not meet that requirement. Practice initialization is expected to fail on those versions rather than weaken the schema. A larger CursorWindow for BLOBs is available from API 28; native BLOB capacity and actual Android behavior still require device verification.

Phase 3 PR #50 review follow-up: 72 mobile tests (25 adapter tests), 1,533 full-suite tests passed with four skipped, typecheck, mobile build and bundle purity (106 text assets, 532 literal imports, zero forbidden references), desktop build, and Capacitor sync passed. The new Android instrumentation test for staged-file cleanup has not run: the Android SDK remains unavailable.

The HTTP bridge prevents repeated dispatch and strips a zero-delay `Retry-After` on HTTP 503 before OkHttp's follow-up logic. The speech bridge now has the requested matching guard, but inspection of the pinned OkHttp 4.12.0 source shows that `RealCall` bypasses network interceptors for WebSocket calls and `RealWebSocket` replaces the event listener. Therefore a 503 WebSocket upgrade follow-up remains a known no-replay limitation; do not claim the interceptor prevents it or treat the native speech transport as validated.

## Android Phase 4 verification

Phase 4 host verification used offline fixtures and mocked voice/native bridges. The three requested focused suites passed 32/32 (orb 8, handwriting 19, lifecycle 5); the full suite passed 1,552 tests with four skipped (133 test files passed, one skipped), including pinch and panel-snap regressions. Typecheck, desktop build, mobile build, bundle purity (109 text assets, 540 literal imports, zero forbidden references), and Capacitor sync passed. Only the three official v7 plugins were added. The mobile build emits a chunk-size warning. The checks do not establish native device behavior: verify phone/tablet layout, real multitouch/pen/palm rejection, microphone warm switching, native haptics, hardware Back, keyboard and pause/resume on Android hardware. The reset reuses the existing draft IPC; undo restores editable text, not the invalidated spoken evidence lease, and durable saved answers/ink are preserved. No live provider calls were made.

PR #57 review follow-up: 37/37 focused tests passed (orb 10, handwriting 21, lifecycle 6), and the full suite passed 1,557 tests with four skipped (133 test files passed, one skipped). Coverage includes reset-aware warm scrubbing, shared selection wiring, drawer/Settings precedence over paper panels, phone Practice Back and missed touch-release recovery on blur/pause. Typecheck, desktop build, mobile build, mobile bundle purity (109 text assets, 540 literal imports, zero forbidden references), and git diff --check passed. Device acceptance remains outstanding; no live provider calls were made.

Issues #54/#55 follow-up: the offline full suite passed 1,579 tests with four skipped (137 files passed, one skipped). Focused regressions cover drawer edge thresholds, conflicting gestures, cancellation and compatibility clicks, provider action placement and bounded model lists, and Deepgram explicit mobile radio selection with a null initial profile and unchanged desktop select. Typecheck, desktop and mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), and Capacitor sync passed. The launcher PNG dimensions and alpha bounds were checked across all five densities; the adaptive glyph fits inside the safe zone. The mobile build retains its chunk-size warning. Android resource compilation and a physical-device walkthrough remain unverified: check system edge gestures, drawer feel, launcher masks/themed icons, bottom scroll, provider lists and keyboard-safe footer, and Settings controls. No live provider calls were made.

PR #59 review follow-up: 18/18 focused tests passed (drawer swipe 13, Deepgram settings 5); the full suite passed 1,583 tests with four skipped (137 test files passed, one skipped). New coverage checks incremental horizontal gesture admission before native scroll slop, vertical/diagonal yielding, the landscape safe-area opening zone, and the stacked mobile credential form. Typecheck, desktop and mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, and git diff --check passed. Native WebView gesture arbitration and credential layout on a physical Android device remain unverified. The mobile build retains its chunk-size warning; no live provider calls were made.

## Android OAuth issue #53 verification (2026-12-12)

Offline host verification on the issue branch: `npm test -- --maxWorkers=2` passed 1,591 tests, four skipped (138 test files passed, one skipped). The first full run had one unrelated grading timeout while Gradle was active; the bounded-worker rerun passed. Typecheck, desktop build, mobile build, bundle purity (110 assets, 543 literal imports, zero forbidden references), Capacitor sync, Gradle unit tests and debug assembly passed. The host OAuth test bundles the actual mobile adapter and pinned Pi flows against mocked native RPCs, checks the direct OpenAI authorization-code POST and protected commit/reopen, verifies a rejected token response leaves the existing credential unchanged, and exercises the distinct Codex base64url decoder with both URL-safe characters and invalid input.

Device evidence: `emulator-5554`, Medium_Phone_API_37.0 (API 37), with airplane mode enabled and Wi-Fi/mobile data disabled, using the opt-in `-PoauthFixture` debug application ID suffix to avoid overwriting a differently signed installation. The root `connectedDebugAndroidTest` initially failed installation due to a signature mismatch; the isolated root task also encountered a generated Capacitor library duplicate-Kotlin-class test dependency. The app-specific `:app:connectedDebugAndroidTest` passed 6/6 non-browser tests and then 7/7 including the browser fixture. The native tests cover matching callback admission, pause/resume/grace and one-shot delivery, non-secret return-link construction, actual loopback TLS form POST/HTTP pull ordering, redirect rejection, HTTP 503 no-replay, real Android WebView rejection of raw base64url and successful normalized decoding, AndroidKeyStore encryption/decryption across bridge instances, private file mode and WebView synchronous rename, corrupt ciphertext and out-of-root rename rejection.

Real Chrome Custom Tabs opened an offline loopback landing page. A tap on Continue fixture (the synthetic authorization completion, not an app-return button) returned to the same MainActivity for `127.0.0.1`. That first run recorded automaticReturn=true and before/after screenshots, but its ActivityScenario teardown failed; the harness now launches and finishes the activity directly. Two subsequent `localhost` runs deliberately suppressed native foregrounding to simulate a blocked BAL launch: both recorded the 1,250 ms grace dispatch, HTTP 200, and automaticReturn=true; the repeated run was part of the 7/7 Gradle suite. `dumpsys` showed Chrome CustomTabActivity before and the isolated YapExam MainActivity after; `android screen capture` screenshots were inspected at both stages. Chrome reached the IPv4 listener for both host spellings; no IPv6 listener was opened. The device browser was configured without signing into an account. The first browser attempts encountered Chrome first-run and UI automation/accessibility issues; the successful run uses an external fixture tap with actual focus/lifecycle assertions. No provider/account or live OpenAI requests were used.

Reproduce on an isolated, offline emulator with Chrome first-run completed without an account: `./gradlew -PoauthFixture :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.OAuthCustomTabsDeviceTest -Pandroid.testInstrumentationRunnerArguments.customTabsOAuth=true -Pandroid.testInstrumentationRunnerArguments.externalClick=true -Pandroid.testInstrumentationRunnerArguments.host=localhost -Pandroid.testInstrumentationRunnerArguments.suppressForeground=true`, then tap Continue fixture when the local page appears. The fixture fails if automatic return is not observed; do not manually switch apps. Omit `suppressForeground` to exercise the native foreground attempt, and use `host=127.0.0.1` for the direct OpenAI callback host. The app-specific command avoids unrelated generated library instrumentation tasks. The original run verified the native transport and encrypted persistence as separate device-tested components. The integrated retry below closes that offline device coverage gap; live OpenAI acceptance and the original direct OpenAI post-callback failure's root cause remain unestablished.

### Issue #53 integrated emulator retry

On the same API 37 emulator with airplane mode enabled and Wi-Fi/mobile data disabled, `OAuthDeviceIntegrationTest` passed twice: first with direct instrumentation (1/1, 48.398 s), then with `:app:connectedDebugAndroidTest` (1/1, Gradle build successful in 48 s). This test uses the actual bundled mobile WebView, router/harness, pinned direct OpenAI Pi login, real Capacitor RPC and event delivery, native callback bridge, HTTPS pull stream, and production protected credential store/atomic rename. Instrumentation alone replaces the browser destination with an in-device IPv4 landing server and rewrites only the exact OAuth token POST to a local TLS fixture using fixture-only trust. All other native HTTP requests are denied. The normal native foreground attempt is suppressed; each of the four browser callbacks automatically returned to MainActivity. Screenshots of the fixture landing, successful return and rejected reconnect were captured and inspected; no real sign-in or external provider request occurred.

Each run validated the callback and form fields (including PKCE challenge/verifier correspondence), one HTTP 200 token response, connected state, private 0600 encrypted record, successful decrypt with a fresh Keystore bridge, one deliberate HTTP 400 reconnect response and byte-for-byte preservation of the prior credential. The second run additionally reloaded the actual WebView and verified connected state, identical record and exactly two local token requests total (no replay or reload network dispatch). The HTTP 400 case reproduced the generic authentication-failed notification, but this does not identify the original live failure's cause. This is offline acceptance, not live OpenAI or physical-device acceptance.

Run on a fresh disposable `.oauthfixture` install, with Chrome initialized without an account and external networking disabled:

```sh
cd android
./gradlew -PoauthFixture :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.OAuthDeviceIntegrationTest \
  -Pandroid.testInstrumentationRunnerArguments.integratedOAuth=true
```

Tap **Continue fixture** once on each of the two local pages when it appears. Do not manually switch apps. The test verifies foreground focus, protected commit, failed reconnect preservation and WebView reopen, and refuses to run the integrated flow on the normal app ID.

### PR #63 review verification

The offline host suite passed 1,592 tests with four skipped (138 files passed, one skipped) using `npm test -- --maxWorkers=2`; the two focused mobile OAuth tests passed, including the pinned Codex OAuth and Responses account-ID extraction paths with unpadded base64url, both URL-safe characters, non-ASCII UTF-8 and malformed payload rejection. Exact-snippet guards reject missing or duplicate SDK snippets. Typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, Gradle unit tests and debug/androidTest APK assembly passed. The mobile build retains its chunk-size warning.

On the offline API 37 emulator, the isolated app-specific default instrumentation run passed 9 tests with 2 intentional skips (11 total in the XML report). It verified cold and warm browser intent sanitization and null handling, invalid/ambiguous callback and redirect targets, one-shot matching, fallback anchor before guarded script, response insertion before closing tags and suppression for ambiguous or ineligible HTTP responses. The first run failed only because an instrumentation-only plugin was registered after Activity resume; the test now directly exercises the activity lifecycle and checks the stored intent and Capacitor launch URI. The corrected run passed. Both opt-in browser tests then passed in a single Gradle run (2/2, 42.238 s test time, 52 s Gradle time), including suppressed native foregrounding, actual WebView OAuth, local HTTPS 200/400, credential preservation and WebView reopen. The TLS server used an in-memory runtime-generated certificate with IPv4 loopback SAN and fixture-only client trust (`okhttp-tls:4.12.0`); no static certificate or key is packaged. No real provider calls or sign-ins occurred.

Default `:app:connectedDebugAndroidTest` skips both browser fixtures unless the isolated application ID and explicit test flag are present. To reproduce the combined opt-in run on a fresh disposable offline emulator profile (Chrome first-run completed without an account):

```sh
cd android
./gradlew -PoauthFixture :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.OAuthCustomTabsDeviceTest,com.yapexam.app.nativebridge.OAuthDeviceIntegrationTest \
  -Pandroid.testInstrumentationRunnerArguments.customTabsOAuth=true \
  -Pandroid.testInstrumentationRunnerArguments.integratedOAuth=true \
  -Pandroid.testInstrumentationRunnerArguments.externalClick=true \
  -Pandroid.testInstrumentationRunnerArguments.host=localhost \
  -Pandroid.testInstrumentationRunnerArguments.suppressForeground=true
```

Tap Continue fixture on each of the three local pages; do not switch apps manually. `retainScreenshots=true` is optional and enables screenshot retention and host capture pauses; default execution avoids those pauses and removes fixture screenshots. The normal signed app/profile was not modified. Live OpenAI acceptance remains unverified.

## Android Phase Five background execution gate

**NO-GO — all four device experiments failed.** Tested independently from diagnostic-log sharing, on merged baseline `a76836e` (includes #59, #60, #62, #63, #64 and #65). The spike and its permissions, notification, wiring, fixture and diagnostic traces have been removed from the shipped tree. This branch records evidence only, not a production background feature.

Device: disposable read-only `Medium_Phone_API_37.0`, `emulator-5554`, Android API 37, WebView 145.0.7632.218; airplane mode on, Wi-Fi and cellular data off. The `.oauthfixture` app/profile was cleared between trials; no production profile, live account, provider, or external recipient was used. The fixture used two two-page PDFs, real analysis IPC/router, the actual AnalysisBridge and PDF.js canvas path, native HTTPS loopback transport with synthetic fixture trust, Vision concurrency one, and delayed first provider response. The fixture verified no second page request before hiding, waited for Activity pause/stop, and (lock cases) a noninteractive screen. No JS evaluation or app resume was used to produce the hidden evidence. The spike started a debug-only `dataSync` service from the visible Activity and asserted successful promotion before leaving; an independent `dumpsys activity services` capture during spike-lock reported `isForeground=true`, `types=0x00000001`. The service had no wake lock, restart policy, or production wiring.

Times below are milliseconds relative to releasing the first held provider response **after** hiding. Each first committed-page readback used a fresh readonly IndexedDB transaction and matched manifest, run and page identity. Each next render was a fresh scheme page 1, not a prefetched image.

| Mode | Hidden question 1 commit | Hidden scheme 1 render start | Render timeout | Fresh render finished / next provider request | Result |
| --- | ---: | ---: | ---: | --- | --- |
| Baseline Home | +63 | +228 | +21,083 | No / no | Fail |
| Baseline lock | +53 | +180 | +20,863 | No / no | Fail |
| Spike Home | +166 | +315 | +20,409 | No / no | Fail |
| Spike lock | +37 | +154 | +20,391 | No / no | Fail |

In each trial the first provider response and durable successful question-page commit occurred with `hidden=true`, then shell.request, bridge.request, bridge.handle, getPage.start/finish and render.start were observed for the next page. Approximately one-second JS timer ticks continued through the timeout. There was no successful render.finish or subsequent encoding/bitmap submission/provider request for that scheme page; bridge.failure followed the timeout. Durable readback then showed `pagesDone=2` but `pageCommitted=false` for scheme page 1 (a terminal failure, **not** a second successful extraction). The next question page 2 render also started hidden without a successful provider dispatch before the 40-second gate deadline. No Activity resume appears between hiding and gate failure. Each of the four instrumentation invocations reported one failed test, `No fresh hidden request`, with `providerError=null`.

The installed Capacitor Activity/Bridge sources call lifecycle/plugin hooks; the Cordova keepRunning path defaults to true. Android WebView `onPause` is distinct from global `pauseTimers`. The mobile shell's blur/visibility reset only affects opted-in blur leases; pagehide performs the full reset. The active analysis peer remains live during ordinary hidden visibility. `mobile-lifecycle.ts` and the existing `yapexam:mobile-pause` paper hook release the microphone and flush drafts; they do not intentionally stop analysis. No production change to those hooks was made. Installed PDF.js schedules display-intent internal render continuations via `requestAnimationFrame` (`useRequestAnimationFrame: !intentPrint`), unlike its print-intent path. The measured stall is inside the `page.render()` task, after `getPage` and before image encoding. Suppressed animation-frame delivery is a plausible explanation, not a proven internal root cause; worker/operator-list or other render scheduling was not separately instrumented. A hidden encoder was never reached, so its independent behavior remains unknown. Service promotion did not remove the render bottleneck. Existing explicit recovery and no-replay rules remain unchanged; service-specific permission, notification, lifecycle, concurrent-paper and recovery implementation/testing is intentionally inapplicable after this gate failure.

Two preliminary Home attempts failed before the gate: the synthetic workspace lacked its version marker, then provider setup returned `E_INTERNAL` during `provider:save`. Source inspection suggests the mobile filesystem shim lacks the `chmod` path called by `writeFileMode600`; the original exception was not captured, so this is a separate suspected setup defect, not a verified root cause. The corrected fixture seeded only an encrypted synthetic key and provider metadata through the real native KeystoreBridge, then ran real loopback discovery and route setup. All four measured trials subsequently reached the actual analysis pipeline. No production credential/storage change was made. A boot, discovery, route, foreground render, first-request, service-promotion or hide failure is a setup/admission failure, not evidence of the measured hidden render stall. A skipped test, process loss, missing trace or premature resume leaves the gate unproven. Neither setup failure nor missing proof permits shipping a service.

### Reproduce the disposable device experiment

The local, untracked handoff directory `tmp/phase-five-handoff/gate1-evidence/` retains the redacted per-process event traces, test failure outputs, spike-lock service capture, SHA256SUMS, and the exact temporary patch (`gate1-disposable.patch`). It is **not** part of the production branch. A fresh clone contains this description and the baseline sources, but not the patch or the recorded raw evidence. The exact commands below require the retained archive; otherwise reconstruct the temporary fixture from the following recipe and record it as a new experiment, not an exact replay.

#### Reconstruct from a fresh checkout

1. Create a separate detached worktree at `a76836e`. Use Node 26.13.0 with the pinned lockfile, JDK 21, Android SDK and a disposable API 37 emulator as above (no accounts, airplane mode, Wi-Fi and cellular data off). Prepare the pinned dependencies and cached Gradle dependencies before running the offline experiment. Build with `-PoauthFixture` so the target is `com.yapexam.app.oauthfixture`; require that exact package and an explicit `backgroundGate=true` instrumentation argument. Keep the QA guard and never use a production profile or live provider.
2. Add a temporary Android instrumentation test `BackgroundAnalysisGateTest#hiddenFreshPage` under `android/app/src/androidTest/java/com/yapexam/app/nativebridge/`. In the freshly cleared fixture app's private `files/yapexam-v3` directory, write `workspace-version` as `3` followed by a newline. Create a v1 subject and session in `subjects/<subjectId>/sessions/<sessionId>/`, with fixed synthetic 32-character IDs, `subject.json`, `session.json`, schema `spm-science-en`, and question/scheme ranges `1-2`. Generate two valid two-page PDFs (simple nonblank black rectangles on white pages suffice), store them as `question.pdf` and `scheme.pdf`, and set the session fingerprints to their actual byte counts and SHA-256 digests. Use the existing v3 storage contracts in the baseline for metadata fields.
3. Start an instrumentation-owned HTTPS server on an ephemeral IPv4 loopback port with a runtime-generated certificate trusted only by the test transport. In the disposable workspace, seed `keys/<providerId>.bin` through the actual native `KeystoreBridge` (file mode 0600) and v1 `providers.json` with a synthetic API-compatible provider, `hasKey=true`, empty model/config lists, and base URL `https://127.0.0.1:<port>/v1`. Use the normal `HttpStreamBridge` with fixture-only TLS trust, no proxy and a destination allowlist for that exact host, port and `/v1/models` or `/v1/chat/completions` paths. Do not change production TLS or credential handling. Return a single synthetic text/image model from GET `/v1/models`; POST `/v1/chat/completions` must read the real page request metadata (v4, slot and page number) and return a valid streaming v4 observation with one text fragment, one mark, a normalized box and no figures. Hold the first response on a native latch until the Activity is hidden; allow the second response and hold any later response until cleanup.
4. Launch the real `MainActivity`, verify the seeded session is listed, then call `provider:list`, `provider:test` for the saved provider and `settings:updateRoleRouting` through the real mobile harness. Set Vision, Formatter and Grader to the discovered fixture model, thinking preset off, and `settings:updateAnalysisPreferences` to Vision concurrency one. Reload while visible, select the seeded paper, open its Analysis tab and use Start analysis and its confirmation. Require a focused visible WebView and the first real provider page request held with no second page already dispatched.
5. Add temporary redacted tracing in `MainActivity.kt`, [mobile-lifecycle.ts](../src/app/renderer/mobile-lifecycle.ts), [shell-host-mobile.ts](../src/platform/mobile/shell-host-mobile.ts), [analysis-bridge.ts](../src/app/renderer/analysis-bridge.ts), [analysis-rasteriser.ts](../src/app/renderer/analysis-rasteriser.ts), [analysis-runner.ts](../src/app/main/analysis/analysis-runner.ts) and [durable-mobile.ts](../src/platform/mobile/durable-mobile.ts), with a shared trace helper. Capture native pause/stop/resume, blur/focus/visibility, one-second JS timer ticks, shell and bridge request/handling, getPage, render start/finish/idle timeout, encode, bitmap submit/accept/failure, and page settlement. On settlement use a fresh readonly IndexedDB transaction to read the manifest, page and run documents; record matching identities, successful page commitment, pagesDone, hidden state and timestamps. Emit only redacted events under `YapGate1` with slot/page and timing/boolean fields, never PDF content, provider bodies or credentials.
6. For the temporary spike only, add a debug manifest and non-exported `dataSync` foreground service with its required foreground-service permissions and a quiet notification. Start it explicitly while the fixture Activity is resumed and focused, check promotion before hiding, use no wake lock or restart, and stop it in test cleanup. Baseline trials never start the service. Run baseline Home, baseline lock, spike Home and spike lock separately. In each, press Home or Sleep from instrumentation, wait for native pause and stop and loss of focus (also a noninteractive screen for lock), and assert that the next page was not prefetched or requested. Release the first response from native code and do not evaluate JS, wake, refocus or resume the app until the proof window ends.
7. Require a new provider request for a different page within 40 seconds of release, with matching hidden bridge request, actual fresh PDF.js render and encode completion, accepted bitmap, and subsequent fresh durable readback of both successful page commits (up to 40 more seconds). Reject a terminal failed-page count as progress, pre-rendered work and catch-up on resume. Correlate timestamps and page/run identity, verify the Activity remained hidden, and verify no provider failure. Capture the instrumentation result and invocation-scoped redacted log; for spike trials capture service state while hidden. The expected observed failure is a successful first hidden commit followed by hidden render start and idle timeout, without encoding or a new provider request. Rebuild and test without any spike, fixture, permission or trace changes after the experiment; do not ship a service on this evidence.

#### Exact replay (retained archive required)

From a disposable worktree of `a76836e`, with the above prerequisites installed (including a populated npm cache for `npm ci --offline`), set `EVIDENCE` to the absolute retained directory and export `ANDROID_SERIAL` with the dedicated offline emulator serial. Do not run these commands against any other device or installed profile. Verify the archive before applying its patch:

```sh
 (cd "$EVIDENCE" && sha256sum -c SHA256SUMS)
 git apply --check "$EVIDENCE/gate1-disposable.patch"
 git apply "$EVIDENCE/gate1-disposable.patch"
 npm ci --offline
 npm run fixtures
 npm run build:mobile
 npm run check:mobile-bundle
 npx cap sync android
 (cd android && ./gradlew -PoauthFixture assembleDebug :app:assembleDebugAndroidTest --offline --max-workers=2)
 adb install -r android/app/build/outputs/apk/debug/app-debug.apk
 adb install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
 for mode in baseline spike; do
   for scenario in home lock; do
     adb shell input keyevent KEYCODE_WAKEUP
     adb shell wm dismiss-keyguard
     adb shell pm clear com.yapexam.app.oauthfixture
     # Separate this invocation from any previous process's final log messages.
     sleep 1
     gate_start=$(adb shell date +%s | tr -d '\r')
     adb shell am instrument -w -r \
       -e class com.yapexam.app.nativebridge.BackgroundAnalysisGateTest#hiddenFreshPage \
       -e backgroundGate true -e gateCase "$scenario" -e gateMode "$mode" \
       com.yapexam.app.oauthfixture.test/androidx.test.runner.AndroidJUnitRunner \
       > "gate-$mode-$scenario-result.log" 2>&1
     adb logcat -d -v epoch -s YapGate1:I |
       awk -v start="$gate_start" '$1 ~ /^[0-9]+[.][0-9]+$/ && $1 >= start' \
       > "gate-$mode-$scenario.log"
   done
 done
```

During a spike trial, independently check `adb shell dumpsys activity services com.yapexam.app.oauthfixture` for foreground status from another terminal while hidden. Capture logs before the next invocation wakes the device; the device epoch cutoff survives process exit and excludes previous trials without relying on a later `pidof`. Confirm the seed/hide/release/cleanup markers and matching process in each captured trace, and inspect each instrumentation result for the actual assertion (the command's exit status alone is not sufficient). These four gate tests are **expected to fail at the hidden-request assertion** on the measured setup; an unrelated setup failure does not reproduce the result. Delete the disposable worktree and fixture installation after reproducing, not the production app. Physical hardware and other OS/WebView versions remain unverified.

### Verification after removing the spike

The unchanged baseline passed `npm run fixtures`, focused Vitest (825 passed, one skipped; 57 files passed, one skipped) and `npm test -- --maxWorkers=2` (1,651 passed, four skipped; 143 files passed, one skipped). After the rollback, typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, and JDK 21 `./gradlew -PoauthFixture testDebugUnitTest assembleDebug :app:connectedDebugAndroidTest --offline --max-workers=2` passed. The app JVM XML reports one passing test; the connected XML reports 15 tests, zero failures/errors and two intentional skips (13 passed). The existing mobile chunk-size warning remains. The scoped connected task avoids the generated library dependency conflict documented in the PDF recovery section. Both rebuilt merged manifests contain zero foreground-service permissions or spike declarations. `git diff --check` passed. No final production service build or service-specific checks are claimed because the gate prohibits that implementation. The full combined native PDF/drawer/Settings/Back/draft/microphone/OAuth scenario and physical hardware were not independently rerun; default native tests and host regressions are narrower evidence.

## Android PDF fetch recovery (#58)

On the feature branch based on `79c4682`, 35 focused tests passed (28 PDF recovery, two asset configuration, five bootstrap); the full suite passed 1,621 tests with four skipped (140 files passed, one skipped). Typecheck, desktop build, mobile build, bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, Gradle `testDebugUnitTest assembleDebug` and app instrumentation APK assembly passed. The root `connectedDebugAndroidTest` command hit a duplicate Kotlin stdlib dependency in the generated Capacitor Cordova plugin module; the scoped `:app:connectedDebugAndroidTest` passed all eight tests, including four new PDF native tests (both slots, full/range responses, cancellation, malformed routes, traversal, missing files and symlink rejection). No live provider calls were made.

Empirical check on `emulator-5554` / Medium_Phone_API_37.0, API 37, WebView 145.0.7632.218: before edits, the installed APK already rendered the 136,285-byte 40-page fixture and 551,280-byte 19-page scheme imported through the real Android picker. Direct window and dedicated-worker fetches both returned a valid 206 (128 bytes), plus HTTP 200 for packaged CMap, font and WASM assets. Thus the reported intermittent/device-specific failure was not reproduced and worker fetch is not established as its cause. A fresh baseline APK initially could not update the installed APK due to a signing mismatch; a temporary side-by-side baseline install and concurrent emulator activity prevented completing that second baseline import.

After the fix, the exact freshly built debug APK installed successfully with `adb install -r`. Through the real picker, imported a 6,531,452-byte Pahang question PDF (24 pages) and 3,287,518-byte scheme (15 pages); verified both fixed-slot file sizes on disk, visually inspected question and scheme rendering, and force-stopped/relaunched and reopened the same session. The first reopen screenshot showed transient Loading page, and a later screenshot showed the complete visible page. The cover thumbnail was generated (90,240 bytes). Direct range requests for both slots returned 206 with the expected Content-Range, 128 bytes, PDF magic and localhost origin. App-PID logcat contained no PDF fetch/range failures during normal viewing/reopen; the reopened WebView logged an unrelated variations seed missing signature warning. DevTools fault injection did not intercept the local requests, so recovery under an actual WebView rejection is proven by the offline mocked-transport tests, not this emulator run. Practice context and live analysis were not independently exercised on-device; they share the tested rasterizer configuration. A physical device reproducing #58 still needs confirmation before declaring the original defect resolved.

PR #64 review follow-up: 51/51 focused tests passed (PDF recovery 39, globals 5, bootstrap 5, PDF viewer configuration 2); the full suite passed 1,632 tests with four skipped (140 test files passed, one skipped). Added regressions cover untouched non-GET Request bodies and method overrides, prompt aborts during pending WebView fetch/native stat/native range reads, disposal of late responses, empty/directory metadata and unexpected native errors, mixed WebView 200/native 206 origin parity, exact ArrayBuffer chunk bounds, and bootstrap recovery/restoration of global fetch. Typecheck, desktop build, mobile build, bundle purity (110 text assets, 543 literal imports, zero forbidden references), and git diff --check passed. The mobile build retains its chunk-size warning. These follow-up checks are offline; no new Android emulator run or live provider calls were made.

## Android mobile Settings polish (#54, #55, #61)

The offline full suite passed 1,607 tests with four skipped (141 test files passed, one skipped). New regressions cover recent-first mobile heatmap scrolling, Settings tab reveal and reduced motion, adjacent-tab swipe admission and cancellation, guarded Settings dismissal, and mobile-only CSS constraints. Existing provider, Deepgram, and Android Back regressions remain passing. Typecheck, desktop and mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, and JDK 21/Android SDK `./gradlew testDebugUnitTest assembleDebug` passed. The mobile build retains its chunk-size warning. The existing adaptive launcher resources were retained after checking all five densities and foreground safe-zone bounds.

A disposable offline Electron renderer with the mobile CSS and mobile flag applied was visually inspected at narrow viewport sizes. All seven Settings sections at 360 and 412 CSS px had document and content scroll widths equal to their viewport widths, with the tab strip independently overflowing horizontally as intended. The Appearance overlay, page-map and shortcut controls fit at 360 px. A custom-provider form with 20 unsaved synthetic manual model IDs had a 256 px scrollable list (1,452 px content height) and a visible 65 px action footer. Native-provider inventory, Deepgram controls, and the empty Home, Subjects and Practice screens were inspected without live provider calls or account inspection. The desktop Settings close label and vertical navigation were also checked. These host-renderer measurements do not establish Android WebView layout or native gesture arbitration; the mobile flag was applied after startup, so the recent-first initial heatmap position was tested by the focused regression rather than this screenshot run.

Native retry on `emulator-5554`: installed the branch APK and reproduced a real drawer conflict. Android reserved 78 physical pixels (approximately 30 CSS px at device pixel ratio 2.625) for system Back, exceeding the original 28 CSS px opening zone. Expanded the opening zone to 64 CSS px without excluding native system gestures; all 14 focused drawer tests passed, and an actual rightward swipe starting 45 CSS px inward opened the drawer, followed by a successful leftward close.

The rebuilt APK was installed and checked in the native WebView. At 411 and 360 CSS px, all seven Settings categories were reachable by touch, with document and Settings content widths equal to the viewport; only the tab strip scrolled horizontally as intended. Native content swipes selected adjacent tabs in both directions; vertical scrolling and opacity-slider drags did not switch tabs. Visible and hardware Back dismissed Settings; hardware Back hid the native provider search keyboard before dismissing its dialog. The Custom Provider dialog bounded a list of 20 unsaved synthetic IDs, kept its action footer visible, and passed an actual soft-keyboard check (visual viewport 577.9 CSS px; footer bottom 565.4 CSS px). The Home heatmap started at its most recent end. Home, populated Subjects, empty Practice, Appearance overlays, page-status controls, Deepgram controls, provider inventory, and the standard adaptive launcher icon were visually inspected. Paper chrome and analysis sheet fit at 411 CSS px; actual PDF rendering still reproduced the separately tracked #58 fetch error (PR #64), so PDF-content gestures could not be verified on this branch. Physical-device behavior, themed launcher variants and populated Practice remain unverified. Emulator density was restored to its original value. No live provider calls, real account inspection or provider saves were performed.

PR #62 review follow-up: merged `origin/main` at `a490777` (PR #64), preserving both Android verification sections. Mobile session cover entries now use card rounding, the main content clips horizontal overflow without disabling nested scrollers, and pill inputs/selects have 14 px inline padding. All six focused layout tests passed; the full suite passed 1,650 tests with four skipped (143 files passed, one skipped). Typecheck, desktop build, mobile build, bundle purity (110 text assets, 543 literal imports, zero forbidden references) and git diff --check passed. The existing mobile chunk-size warning remains. This follow-up was offline; the earlier emulator retry remains the native UI evidence, with no new emulator run or live provider calls.

## Mobile Home, paper controls and shared Settings refinement (2026-12-12)

Offline validation on the feature branch: 1,671 tests passed, four skipped (145 files passed, one skipped). The initial fresh-worktree run lacked the generated PDF fixtures; the rerun with both existing synthetic fixtures passed. Final typecheck, desktop and mobile production builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), and `git diff --check` passed. The mobile build retains its existing chunk-size warning.

A disposable offline Electron renderer with mobile CSS and the mobile flag applied rendered a real synthetic question-paper cover. At 320, 360, 393 and 430 CSS px, equal portrait previews sat side by side, the long title truncated, the subject overlay and plus-only action were visible, and all 90 calendar cells fit with grid/scroller widths matching their scroll widths. Appearance's two-column color controls measured 44 px high after transitions settled, with no horizontal overflow. Screenshots of desktop/mobile Home, mobile Appearance, General and open cache help were inspected. The cache help opened and dismissed before Settings closed; cache usage remained visible. Desktop Home retained its metadata and labels. The smoke profile made no external requests. These are host-renderer checks, not Android WebView or physical-device acceptance; native picker interaction, voice-orb thumb placement and gestures, short landscape/keyboard states, large fonts and native Back remain to be checked on-device. No live providers or real accounts were used.

## Android rendering and interaction defect verification (2026-12-12)

Based on `a813009`, this patch is restricted to existing mobile Settings rendering, provider menu/modal and paper session overflow controls; the desktop modal layout and motion, gesture navigation and session cards are unchanged.

On the offline API 37 `emulator-5554`, with the isolated debug `.oauthfixture` app and no provider account, the prior APK's first Settings frame had backdrop and window opacity 0 and a translated/scaled window. At 411 CSS px viewport width the provider menu measured 44 CSS px wide, and its first option only 34.48 px wide and 128 px tall. The prior close control was hittable at this size in the geometry probe; the reported intermittent inability to dismiss it was not independently reproduced. The shared dropdown minimum-width reset also applied to the session menu; the attempted pre-fix session interaction was interrupted by a renderer/navigation change before the menu could be measured.

The rebuilt APK was exercised with native `adb shell input tap` and Back events, WebView hit testing and first-frame computed-style sampling. At both 411 × 914 and 320 × 640 CSS px (emulator physical size temporarily reduced to 840 × 1680 and then restored), all sampled Settings entry frames were opaque with no window translation or scaling. Provider menu width was 224 px, its first option approximately 214 × 44 px, and native and custom provider Close controls were hittable (44 × 44 px). Both dialogs closed by touch; Android Back dismissed the native dialog without leaving Settings. The paper session dropdown measured 200 px with a 190 × 44 px deletion option; Android Back closed just the overflow, Cancel retained the same synthetic paper, and confirmed deletion at the smaller viewport returned to the session list. Tests used a disposable generated question PDF and subject/session only; no provider authentication, requests or real profiles were used. Physical hardware, OEM-specific keyboard behavior and other viewport configurations remain unverified.

Host verification: `npm run fixtures`, full Vitest rerun (1,673 passed, four skipped; 145 files passed, one skipped), typecheck, desktop build, mobile build, bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, and offline Gradle `-PoauthFixture :app:assembleDebug` passed. The initial full run exposed an outdated literal-text assertion for the Back button; it was updated for the centered SVG and label, and the full rerun passed. The existing mobile chunk-size warning remains.

### PR #69 review follow-up — Settings keyboard avoidance

Reproduced on the installed original PR build (`8672d0f`), offline API 37 WebView: at 411 × 914 CSS px with a simulated 260 px overlay inset, the Settings scroll area ended at 890.29 px and the last Appearance control ended at 853.67 px despite full scroll, beyond the visible boundary of 654 px. Removed only the overriding phone Settings `bottom: 0` declaration so the existing shared keyboard inset applies; opaque first-frame styling, desktop animation, navigation, provider and deletion logic are unchanged.

The existing opt-in `MobileNavigationLifecycleTest` now samples the first six Settings frames, verifies the last control is fully visible and hit-testable at maximum scroll in both keyboard layouts, checks Back alignment and dismissal, and measures provider menu option and native dialog close-control reachability. Overlay is simulated by supplying a 260 px residual CSS inset without resizing the WebView; resize is simulated by reducing the native WebView's layout height by the corresponding physical pixels with zero residual inset. These are actual Android WebView layout checks, not physical IME/OEM keyboard acceptance. The existing lifecycle unit test also checks inset calculation and adjustResize deduplication. The extended `DiagnosticLogWebViewTest` checks the actual session deletion option's reachability, confirmation, and Android Back cancellation with the paper, selected question and exact draft preserved. These checks replace the PR-specific literal JSX and CSS layout assertions; unrelated host assertions are retained.

| Viewport before keyboard (CSS px) | Mode | Visible bottom | Last control bottom | Scroll area bottom |
| --- | --- | ---: | ---: | ---: |
| 411 × 914 | Overlay | 654 | 593.48 | 630.29 |
| 411 × 914 | Resize | 654 | 593.86 | 630.48 |
| 360 × 800 | Overlay | 540 | 479.10 | 516.00 |
| 360 × 800 | Resize | 540 | 479.48 | 516.19 |

All four cases reached maximum scroll, with the last control hit-testable, Back arrow centered (0 px vertical offset) and Settings opacity 1. The combined offline Gradle run passed both device tests (2/2, zero failures/skips); the navigation test passed again at 360 × 800 (1/1) after temporarily changing emulator size to 945 × 2100 physical px at density 420 and restoring it afterward. No live providers, credentials or external recipients were used.

Reproduction: after mobile build and Capacitor sync, run from `android/` with the isolated offline emulator:

```sh
./gradlew -PoauthFixture :app:assembleDebug :app:connectedDebugAndroidTest --offline --max-workers=2 \
  -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.MobileNavigationLifecycleTest,com.yapexam.app.nativebridge.DiagnosticLogWebViewTest \
  -Pandroid.testInstrumentationRunnerArguments.mobileNavigationFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.logShareWebViewFixture=true
```

Full offline Vitest: 1,671 passed, four skipped (145 files passed, one skipped; two CSS-only tests replaced by device assertions). Typecheck, desktop and mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, isolated Gradle assembly, and `git diff --check` passed. Existing mobile chunk-size warning and physical-device limitations remain.

### PR #69 second review follow-up — nested Settings dialogs

On the original reviewed APK (`dcccbfb`), the Android WebView geometry probe opened Settings → Schemas → New schema, focused the unsaved ID field, supplied a 260 CSS px residual inset and requested departure. At 360 × 800 the visible boundary was 540 px, but the nested backdrop and dialog ended at 800 px, with both confirmation buttons at y=721.24–765.24 px. Removing the nested mobile backdrop's obsolete `bottom: 0` override restores the shared residual-inset rule. The fixed backdrop is viewport-relative now that the phone Settings transform and backdrop filter are absent; no desktop CSS, navigation or provider behavior changed.

The extended `MobileNavigationLifecycleTest` opens the real unsaved schema form, focuses its ID input (fixture-only inputmode disables the competing native IME), requests departure and verifies both Keep editing and Discard actions' bounds and center hit tests. It checks the backdrop and dialog bottom against the visible boundary within two CSS px, checks the residual inset (260 px overlay, zero on native WebView resize), exercises Keep editing followed by Discard, and verifies return to Appearance without creating a schema. It retains the existing first-frame, Settings scroll, Back and provider assertions.

| Viewport before keyboard (CSS px) | Mode | Visible bottom | Dialog bottom | Both buttons' vertical bounds |
| --- | --- | ---: | ---: | --- |
| 360 × 800 | Overlay | 540 | 540.00 | 461.24–505.24 |
| 360 × 800 | Resize | 540 | 540.19 | 461.43–505.43 |
| 411 × 914 | Overlay | 654 | 654.29 | 575.52–619.52 |
| 411 × 914 | Resize | 654 | 654.48 | 575.71–619.71 |

All four fixed cases passed with both buttons hit-testable; the equivalent boundaries in both keyboard modes rule out double-counting the keyboard. The API 37 emulator was launched read-only, with airplane mode enabled and Wi-Fi/mobile data disabled, and only the isolated `.oauthfixture` app was installed. The initial baseline instrumentation attempt and first fixed combined run failed before the nested-dialog check at shell boot/focus, with a System UI ANR dialog observed; the initial fixed combined run also failed the diagnostic fixture's typed-draft assertion. The baseline reproduction above used the actual old APK through WebView inspection. After clearing the emulator interruption, direct instrumentation against the rebuilt APK passed navigation at 360 × 800 (1/1, 16.138 s) and navigation plus DiagnosticLogWebViewTest at 411 × 914 (2/2, 45.391 s). The latter covers the existing session-delete confirmation/cancellation and draft preservation. The emulator size was restored. These are real WebView layout and interaction tests with simulated keyboard geometry, not physical IME/OEM or hardware acceptance.

Offline checks: fixtures, full Vitest (1,671 passed, four skipped; 145 files passed, one skipped), typecheck, desktop/mobile builds, bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, offline debug and instrumentation APK assembly and diff checks passed. The existing mobile chunk-size warning remains.

Integration with the still-open PR #72 at `78aa116`: aligned the existing `isMobile` import's location in PiNativeSettings.tsx with #72 and moved this PR's complete historical verification section next to the mobile UI evidence, leaving the other historical records unchanged. A disposable three-way merge had no conflicts, exactly one `isMobile` import, and all nonblank lines of both prior verification documents. Typecheck and five focused host suites passed (32/32: mobile lifecycle, Settings navigation/layout, Pi-native interaction and mocked mobile OpenAI OAuth). Neither PR was merged into the other; no real profiles, credentials or live provider requests were used in this follow-up.

## Android Phase Five A — diagnostic log sharing

Baseline `a76836e` includes #59, #60, #62, #63 and #64. The old Android staging path under `userData/.exports` was rejected by the existing desktop export destination guard; a regression test preserves that guard. Offline host results: `npm run fixtures`, focused mobile/analysis/AgentLogPanel Vitest (825 passed, one skipped), `npm test -- --maxWorkers=2` (1,651 passed, four skipped; 143 files passed, one skipped), typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync and `git diff --check` passed. The mobile build retains its chunk-size warning. JDK 21 Gradle unit tests (six passed, five new) and debug APK assembly passed. The merged manifest retains one non-exported FileProvider at the existing authority with temporary URI grants and only the dedicated cache mapping.

On `emulator-5554`, Medium_Phone_API_37.0 (API 37), WebView 145.0.7632.218, airplane mode enabled with Wi-Fi and mobile data disabled, the isolated `.oauthfixture` app-specific default instrumentation suite succeeded. Three opt-in sharing tests then passed (3/3, 20.412 s, Gradle successful in 32 s): provider rejects out-of-directory paths; actual ACTION_SEND payload grants a distinct-UID local receiver read access but denies writes and sibling reads, including delayed access to the first export after a second publication; real native chooser and Back return to the same activity. The actual WebView paper export fixture seeds only synthetic rows, uses the real UI/router/bridge, verifies selected-paper-only redacted JSON, opens the real chooser, and returns to the same selected paper and open Agent log with honest status. Fixture development exposed and corrected a test-APK Kotlin-runtime dependency, cross-process ResultReceiver subclass parceling, and a detached test bridge without lifecycle callbacks. An initial default device run failed because the emulator disconnected; it succeeded after restarting the AVD read-only. No real account data, external recipient, or live provider was used.

Reproduce using a disposable offline emulator and the freshly built/synced mobile bundle:

```sh
cd android
./gradlew -PoauthFixture testDebugUnitTest assembleDebug :app:connectedDebugAndroidTest --offline --max-workers=2
./gradlew -PoauthFixture :app:connectedDebugAndroidTest --offline --max-workers=2 \
  -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.DiagnosticLogShareTest,com.yapexam.app.nativebridge.DiagnosticLogWebViewTest \
  -Pandroid.testInstrumentationRunnerArguments.logShareFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.logShareWebViewFixture=true
```

Manual acceptance: on a disposable paper with an unsent draft, open Agent log → Export, press Back without selecting an external destination and verify the same draft and paper remain; feedback must indicate only that the share menu opened. The initial WebView fixture verified selection/disclosure only; the review follow-up below supersedes that limitation with actual draft, Back, PDF and offline OAuth evidence. The root connected task is avoided in favor of the app-specific task to isolate the normal app and avoid the generated library test dependency conflict recorded above.


### PR #66 review follow-up — abandoned native writer and draft retention

Tested application/test revision `7ee7748`, on the same independent `a76836e` baseline. The review reproduction leaves an active temporary or published-but-unclaimed file excluded from the old expiry sweep, so a subsequent begin remains busy. Three new deterministic JVM tests cover both abandonment points after 48 hours, replacement-writer stale write/publish/claim/abort, live overlap, elapsed inactivity independent of wall-clock changes, actual progress refresh, document reset and claimed-file delayed reads/retention. The existing byte caps, atomic publication, failure cleanup, narrow FileProvider and desktop path guard remain unchanged. Capacitor's installed BridgeWebViewClient calls reset on page start, but the plugin survives; registering a WebView listener during plugin load was overwritten by Bridge.Builder and failed the first device reload regression. The corrected installed MainActivity client observes main-frame page start and clears unclaimed staging immediately and after previously queued plugin work; a five-minute elapsed inactivity check is a fallback, including before busy admission. The same-Activity WebView test abandons a partial and a published file on separate reloads, confirms the original plugin remains alive, and immediately exports a replacement after each. Claimed exports survive unrelated document reset/blur under the existing retention policy.

Offline host verification: fixtures, focused mobile/analysis/AgentLogPanel Vitest (825 passed, one skipped), full `npm test -- --maxWorkers=2` (1,651 passed, four skipped), typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync and `git diff --check` passed at the pre-merge review revision. Host sources were unchanged by that follow-up. The existing chunk-size warning remains. Gradle JVM tests passed (nine total, eight staging and one picker); debug and instrumentation APK assembly passed.

Device: `emulator-5554`, Medium_Phone_API_37.0, API 37, WebView 145.0.7632.218; airplane mode on, Wi-Fi/mobile data off, isolated `.oauthfixture` installation. No real accounts, live providers or external recipient. After correcting the document reset hook, all three DiagnosticLogShareTest cases passed (including both reload abandonment points and distinct-UID read-only receiver/delayed access); the extended real WebView fixture passed after replacing a synthetic DOM input event with Android key input. It seeds only a synthetic finalized two-question paper via the pinned mobile IndexedDB format, selects 1(a), enters a distinctive unsent draft, opens the actual system chooser and presses Android Back without sending. It asserts exact draft and question/paper selection, honest chooser-opened feedback, no submission, absence of draft content from the JSON (including a deliberately forbidden log answer field), drawer and Settings Back, durable draft readback, and restoration after leaving and reopening the paper. The standalone native navigation test verifies Android Back closes the drawer and Settings without leaving Subjects, and native Home/stop/resume delivers exactly one renderer pause event. Native PDF full/range fetch, cancellation and invalid-route checks and one-shot paused OAuth callback tests passed.

Reproduce the same build and device suite (only on a fresh offline isolated emulator; the browser fixtures use synthetic local HTTPS and loopback URLs):

```sh
npm run fixtures
npx vitest run src/platform/mobile/ src/app/main/analysis/ src/app/renderer/ui/agent-log-panel.test.tsx --maxWorkers=2
npm test -- --maxWorkers=2
npm run typecheck
npm run build
npm run build:mobile
npm run check:mobile-bundle
npx cap sync android
cd android
./gradlew -PoauthFixture testDebugUnitTest assembleDebug :app:connectedDebugAndroidTest --offline --max-workers=2 \
  -Pandroid.testInstrumentationRunnerArguments.logShareFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.logShareWebViewFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.mobileNavigationFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.customTabsOAuth=true \
  -Pandroid.testInstrumentationRunnerArguments.integratedOAuth=true \
  -Pandroid.testInstrumentationRunnerArguments.externalClick=true \
  -Pandroid.testInstrumentationRunnerArguments.host=localhost \
  -Pandroid.testInstrumentationRunnerArguments.suppressForeground=true
```

Tap only Continue fixture once on each of the three local browser pages, promptly. On the combined run, 19/20 tests passed; the Custom Tabs test timed out waiting for the local link while the host accessibility dump failed to capture it. The integrated OpenAI fixture passed: synthetic PKCE/token exchange, automatic return, rejected reconnect retaining protected credentials and reopened WebView with exactly two exchanges. The standalone retry of `OAuthCustomTabsDeviceTest` with the same flags and timely tap passed (1/1, Gradle successful in 27 s; `automaticReturn=true`). Thus every test passed across the corrected combined run and targeted retry, not all in one invocation. The original combined run before the reset/input corrections had two failures and two intentional browser skips; both corrected tests passed individually and in the later combined run. `git diff --check` passed. The scoped app connected task avoids the known generated-library dependency conflict.

Limitations: active native microphone release while streaming remains unverified because no isolated trusted-input/speech loopback fixture exists; the real native pause event, host lifecycle stopStreaming/flushDrafts tests and orb regressions are narrower evidence. Draft retention and durable readback after chooser pause are verified, but the fixture does not independently prove the draft was still pending at the exact instant of pause (ordinary debounce may already have saved it). Physical hardware, real external receiver apps, and 24-hour wall-clock expiry remain unverified. Retention/expiry is deterministic JVM coverage. Do not interpret this as proof of native background analysis; PR #67 remains docs-only.

### PR #66 integration with PR #68

Merged `origin/main` at `fc641ac` (PR #68) into the diagnostic-sharing branch; tested merge revision `9c7ddc5`. Both historical verification records above are retained. The only merge conflict was `docs/testing.md`; no additional application or fixture changes were required. On the integrated revision, `npm run fixtures`, focused mobile/analysis/AgentLogPanel Vitest (825 passed, one skipped), `npm test -- --maxWorkers=2` (1,671 passed, four skipped; 145 files passed, one skipped), typecheck, desktop and mobile builds, bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync and `git diff --check` passed. The mobile chunk-size warning remains.

Using the same offline API 37 emulator and WebView version recorded above, the rebuilt isolated `.oauthfixture` APK passed the following scoped instrumentation run (JUnit XML: 20 tests, 18 passed, two skipped, zero failures/errors; 58.253 s). All three `DiagnosticLogShareTest` cases, `DiagnosticLogWebViewTest`, and `MobileNavigationLifecycleTest` passed, as did native PDF range/cancellation, loopback OAuth, protected commit and other default checks. The browser Custom Tabs and integrated OAuth opt-in tests were intentionally not enabled for this merge rerun; their pre-merge evidence remains above. A forced JVM test-task rerun passed all nine tests.

```sh
cd android
./gradlew -PoauthFixture testDebugUnitTest assembleDebug :app:connectedDebugAndroidTest --offline --max-workers=2 \
  -Pandroid.testInstrumentationRunnerArguments.logShareFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.logShareWebViewFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.mobileNavigationFixture=true
./gradlew -PoauthFixture :app:testDebugUnitTest --rerun --offline --max-workers=2
```

The integrated device evidence includes actual native Back for drawer/Settings and chooser return, exact draft retention/reopen, and native pause delivery; it does not establish every PR #68 layout/gesture case. Active native streaming microphone release remains unverified, and a draft pending at the exact instant of pause is not independently established. Physical-device and wall-clock retention limitations are unchanged. No live providers, real accounts or external recipients were used.

## Subject and session presentation verification

On the isolated subject-session-cards branch, the full Vitest suite passed (1,675 tests, four skipped; 146 files passed, one skipped). Typecheck, desktop build, mobile build and mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references) passed. The mobile build retains its existing chunk-size warning.

Run `YAPEXAM_TEST_HEADLESS=1 node scripts/subject-session-cards-offline.mjs` after the desktop build. The disposable Electron profile uses generated synthetic portrait and landscape PDFs and the real import/session router with a mocked OS picker. The smoke verified mobile subject creation, one Sessions add action, two imported covers, card geometry at 320/360/393/430 CSS px, unclipped original pages, title ellipsis, 44 px actions, stable thumbnail cache mtime across resizing, rename, PDF opening, desktop grid, cancellation and confirmed deletion, and unchanged original PDFs. The existing cover-preview smoke also passed, including live vector ink, autosave and unchanged source PDF/thumbnail. These are desktop and mobile-renderer layout checks, not native Android WebView or picker acceptance. No live providers or real profiles were used.

### PR #71 review follow-up

The full Vitest suite passed (1,677 tests, four skipped; 146 files passed, one skipped), along with typecheck, desktop and mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references) and `git diff --check`. The existing mobile chunk-size warning remains.

- `subject-session-cards-offline.mjs`: the actual built Electron confirmation keeps forward/reverse Tab and programmatic external focus inside its native modal; Escape, Cancel and actual backdrop clicks restore the invoking overflow button. Successful deletion focuses the Sessions add button. Import, rename, open, cover rendering, responsive layouts, navigation and cache reuse still pass.
- `background-analysis-offline.mjs`: a held synthetic loopback run remains active after card cancellation. A gated synthetic Harness-close error at the IPC boundary verifies busy focus containment, disabled actions, ignored Escape/backdrop, preserved PDFs, no premature session deletion and recovery of the dialog and paper. A real confirmed retry cancels both outstanding target requests, deletes only that session and restores Add focus; the other paper's grade survives reopening. Existing multi-session background analysis and subject deletion checks pass.
- Slot-reader tests verify both slots remain blocked throughout the mutation and failure of either slot refuses deletion, including retry. Mobile lifecycle tests verify a busy native confirmation consumes Back without dismissing the underlying overlay and a ready confirmation permits cancellation.
- `rasterizer-offline.mjs --close-only`: all four open-paper deletion interruption cases (initial encoding, blank proof, fallback encoding and mixed renderer/provider work) and subsequent independent-session analysis passed. The fixture now opens the existing paper overflow menu and explicitly pins two Vision workers for its two-lane departure assertions; production defaults are unchanged. No unreleased descriptors, workers or canvases, late interrupted submissions, or departure failure notifications were observed.
- `cover-preview-offline.mjs` and `ui-bugs-offline.mjs` passed.

These checks used disposable offline profiles and synthetic data. Android Back was verified at the renderer lifecycle boundary, not on a native device; native WebView/picker acceptance remains unverified.

### PR #71 final UX smoke follow-up

Reproduced the navigation smoke failure on reviewed revision `5535bc7`: `YAPEXAM_TEST_HEADLESS=1 node scripts/smoke.mjs --ux-only` exited 1 at the removed subject-page `.page-actions` element (null `textContent`). The replacement assertion verifies exactly one enabled New session action in the Sessions heading, no redundant creation/import controls, and initially hidden/inert subject configuration. It also opens the existing paper-pair import dialog, checks both PDF selection actions and the disabled initial Create session action, then cancels back to the same subject. The smoke now uses the existing loopback-only main entry. Audited tracked scripts for the retired subject-page selectors and related session/navigation controls; remaining sidebar row selectors and open-paper overflow selectors are valid, and no other changes were needed.

On the freshly rebuilt branch, all required checks passed: `npm run fixtures`, `npm test -- --maxWorkers=2` (1,677 passed, four skipped; 146 files passed, one skipped), typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), and `git diff --check`. The mobile build retains its existing chunk-size warning. With `YAPEXAM_TEST_HEADLESS=1` and disposable profiles, `node scripts/smoke.mjs --ux-only` passed 14/14 checks (including the added import-workflow check), `node scripts/subject-session-cards-offline.mjs`, `node scripts/background-analysis-offline.mjs`, and `node scripts/ui-bugs-offline.mjs` all exited 0; the additional `node scripts/smoke.mjs core` passed 10/10 checks. No application code changed. The prior native Android acceptance limitations remain; no native device run or live provider request was made. Existing verification evidence is retained.

## Android OpenAI browser sign-in

On a fresh API 37 emulator, the owner signed in interactively on OpenAI's page in Chrome. The standard debug APK (SHA-256 `bb18fd4be3071e7f34f46992bb805366b1d7d3c4df71689441e86f2333ac44a0`) automatically launched the browser, accepted the loopback callback, resumed and received HTTP 200 for the token exchange. The owner confirmed Connected and the model list. No manual callback was used. A separate offline run observed the short service in foreground while Chrome covered the app. Android can [suspend cached apps](https://source.android.com/docs/core/perf/cached-apps-freezer), including the listener thread. The original failed session had no process-state trace to establish its exact cause.

After restart, temporary verification builds used the saved connection and production native dispatch. Each check had a fixed route and prompt, exclusive local reservation, deadline, no redirects or retries and no exam data. The initial local check incorrectly required an output limit field that Pi omits for ChatGPT and stopped before network dispatch. Two live model requests followed.

- `gpt-5.4-mini` with “Reply with READY.” returned HTTP 400 (unsupported). No replay. The status alone does not identify the rejected parameter.
- A verification-only OpenAI model-list GET returned HTTP 200. A separate check selected `gpt-6-luna` from the intersection with the app catalog. “Reply with YES.” returned HTTP 200 and exactly `YES`. The test APK SHA-256 was `d4fc677a45ff93024efe5c6a1542ed740ade10a5dc7628710dce0bea8887bf53`.

The one-off checks are excluded from the application. Production catalog behavior and QA guards are unchanged. This verifies a single interactive sign-in and focused inference on an emulator. Physical hardware, other plans, refresh after expiry and full exam workflows were outside this check.

Offline regression checks passed on the final source. Vitest reported 1,672 passed and four skipped with two workers. Type checking, desktop and mobile builds, bundle purity, Capacitor sync, nine JVM tests, debug APK assembly and diff checks passed. The mobile build retained its chunk-size warning. The first integration run was interrupted by a concurrent fixture installation. The isolated API 37 rerun passed all seven scoped Android tests in 93.695 seconds, including Settings dismissal, simulated browser cancellation, stale state, duplicate codes, retry, Chrome return, model-list rendering, rejected reconnect and encrypted credential recovery after WebView reload.

To repeat the offline device checks, generate fixtures and the mobile build, sync Capacitor, and use a fresh isolated API 37 emulator with Chrome initialized, airplane mode enabled and Wi-Fi and mobile data disabled. From `android/` run the following command and tap Continue fixture once on each of the two local Chrome pages. Do not manually switch back.

```sh
./gradlew --offline --max-workers=1 -PoauthFixture :app:testDebugUnitTest :app:assembleDebug :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.OAuthLoopbackBridgeTest,com.yapexam.app.nativebridge.OAuthNativeTransportTest,com.yapexam.app.nativebridge.OAuthProtectedCommitTest,com.yapexam.app.nativebridge.OAuthDeviceIntegrationTest \
  -Pandroid.testInstrumentationRunnerArguments.integratedOAuth=true
```

### PR #72 dismissal race follow-up

After merging `origin/main` at `52048dc`, the built Settings regression failed on `01f5047`. The synthetic backend was connected, but the parent showed no provider after dismissal. Run `YAPEXAM_TEST_HEADLESS=1 node scripts/mobile-oauth-dismiss-offline.mjs` after `npm run build` to repeat the check with a disposable profile. The test holds the next 750 ms poll and commits immediately after a connecting snapshot, so the result is independent of machine speed.

With the fix, dismissing an unfinished attempt left no provider. Retrying and dismissing after completion showed one provider and one model without restarting. Reopening displayed the model, including after a cancelled reconnect with a stale parent snapshot. A separate mobile bootstrap test held a reconnect during cancellation and verified that the router returned the original catalog when cancellation settled.

- `npm test -- --maxWorkers=2` passed 1,684 tests with four skipped. All 94 focused tests passed, including mobile OAuth, Pi, router and QA guard checks.
- Type checking, desktop and mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync and isolated debug APK assembly passed. The mobile build retained the chunk-size warning. Gradle reported the JVM test task up to date.
- All seven scoped Android tests above passed on the offline API 37 emulator in 72.137 seconds. The local Chrome fixture verified callback validation, PKCE, model rendering, protected storage, rejected reconnect and WebView reload. It received exactly two synthetic exchanges across the successful login and rejected reconnect.

This follow-up used disposable profiles and mocked providers only. No live authentication, model requests or paid calls were made.

## Shared PDF controls (PR #76) review follow-up

The synthetic viewer timeout was reproduced with independent event counters: final OFF-again question 0, scheme 14. Question page 2 already had a live canvas (pages 1–4 and 38–40 were retained); its last numeric metrics snapshot remained unchanged. The controller correctly deduplicates unchanged counters via `sameCounters`. The regression now selects an unmounted page in each viewer, centers it, requires nonblank content and a newly advanced render/cache-decode counter, and retains the original per-phase nonzero metrics assertions. No production controller change was needed.

Verification: `npm test -- --maxWorkers=2` (1,686 passed, four skipped), typecheck, desktop and mobile builds, mobile bundle purity (zero forbidden imports), `YAPEXAM_TEST_HEADLESS=1 node scripts/paper-motion-offline.mjs`, and `YAPEXAM_TEST_HEADLESS=1 node scripts/pdf-viewer-offline.mjs --synthetic` passed. The synthetic run emitted independent nonzero event counts (question/scheme) of 19/35, 10/14, and 9/14 for OFF/ON/OFF again, with zero stale paints and zero network attempts. Paper-motion verified one scheme close button in the DOM and its reachability at 360×800 and 1100×800 simulated Android sizes. The existing mobile build chunk-size warning remains; native Android hardware/emulator acceptance was not rerun.

## Analysis page map and targeted recovery

On `fix/analysis-page-recovery` (base `4f132ba`), fixture generation, the 119 focused tests, full Vitest (1,685 passed, four skipped), typecheck, desktop and mobile builds, mobile bundle purity and diff checks passed. The mobile build retained its chunk-size warning. The new four-worker regression injects a malformed response on one page and verifies exactly five total calls, a maximum of four active requests and unchanged successful pages. Client error classification tests cover permanent HTTP errors and transient timeout/rate-limit/server responses.

Headless Electron background-analysis and retry-first smoke tests passed with disposable profiles and loopback providers. Retry-first now uses the current v4 target-only Vision and v5 structuring fixtures; Stop, manual failed-page recovery, preservation of committed evidence and confirmed fresh analysis were verified. The synthetic PDF viewer smoke passed the page-map, filter, navigation and overlay-collapse assertions after updating its obsolete inert selector, but subsequently timed out waiting for nonzero Debug metrics events from both viewers after enabling metrics. That initial full viewer smoke did not pass; see the follow-up below. No live Terra request or native Android device test was performed.

### PR #75 review follow-up

The instrumented pre-fix synthetic viewer run reproduced the metrics timeout in OFF again with `viewerProbe.nonzero = {question: 0, scheme: 18}`. The question page already had a usable canvas (sample returned in 8 ms); scrolling alone did not guarantee a changed counter snapshot. The controller's `#emitMetrics` / `sameCounters` intentionally deduplicate unchanged snapshots. The pre-rebase PR #75 smoke fixture changed the actual zoom selector for each viewer during each Debug phase and required that slot's nonzero event count to increase beyond its pre-zoom value. The integrated version retains PR #76's fresh-page render/cache-decode verification instead. No controller changes or weakened metrics assertions were needed.

The updated synthetic viewer smoke passed completely twice, including the final stricter per-slot assertion, OFF/ON/OFF toolbar metrics, page map and navigation, overlay collapse, filter behavior, floating settings and zero network attempts. The final run recorded a maximum of eight canvases, 11,673,915 pixels and zero stale paints. The test also verifies a single page map and the same expanded filter and agent-log DOM instances across Analysis/Grading switches. Full Vitest passed (1,686 tests, four skipped); typecheck, desktop/mobile builds, mobile bundle purity, background-analysis and retry-first smoke checks passed. The mobile build retained its existing chunk-size warning. HTTP 404 is terminal with model/endpoint guidance for both custom and native providers without changing persisted error codes. Duration formatting remains in use by the Start Analysis confirmation estimate. All runs used disposable offline fixtures; no live provider requests or native Android device checks were performed.

### PR #75 integration with PR #76

Rebased locally onto `origin/main` at `a5c25ff` (PR #76). The integrated viewer smoke retains `visitFresh()` and the independent per-slot render/cache-decode and nonzero event checks, alongside the analysis page-map legend, shared disclosure identity/state, compact page indicator, scheme close and overlay assertions. The redundant zoom-based metrics helper was removed. Product documentation retains both changes.

On the integrated source, `npm test -- --maxWorkers=2` passed (1,688 tests, four skipped); typecheck, desktop/mobile builds, mobile bundle purity and diff checks passed. `YAPEXAM_TEST_HEADLESS=1 node scripts/pdf-viewer-offline.mjs --synthetic` passed end-to-end without timeout, reporting question/scheme events of 18/28 (default OFF), 9/13 (ON) and 6/7 (OFF again). Peak canvas allocation was eight canvases and 8,780,625 pixels, with zero stale paints and zero network attempts. Headless paper-motion, background-analysis and retry-first also passed. Mobile build retained the existing chunk-size warning; native Android device acceptance and live provider calls were not performed.

## Settings organization and pen defaults

Offline verification on the settings-organization branch: generated synthetic PDF fixtures, full Vitest (1,688 passed, four skipped; 146 files passed, one skipped), typecheck, desktop and mobile production builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), and diff checks passed. New regressions check desktop versus Android shortcut settings, default/custom Android hold and previous-question key rejection, continued next-question key handling, preservation of saved pressure and smoothing values, and legacy ink geometry. The mobile build retains the existing chunk-size warning.

With disposable headless Electron profiles, the settings smoke passed 30/30; question-navigation and handwriting offline scripts exited 0, including desktop rebinding, 5% smoothing, pressure sensitivity, and stored preferences. The rebrand/restart smoke passed 38 checks with DISPLAY unset (native X11 title not tested in headless mode). These checks exercise the host renderer and platform-gated shortcut logic, not a native Android keyboard or physical stylus. No live provider calls or real profiles were used.

PR #73 review follow-up: inactive Android microphone and previous-question bindings no longer reserve keys or shadow active shortcuts on dispatch or reload. Focused shortcut/settings/voice tests passed 44/44; full Vitest passed 1,691 tests with four skipped. Typecheck, desktop and mobile builds, mobile bundle purity and diff checks passed. The headless settings smoke passed 30/30 on the final rerun; two initial runs timed out at the synthetic speech-notification check, and an intervening diagnostic run also passed 30/30. No smoke assertions or production speech behavior were changed to obtain the pass. The existing mobile chunk-size warning remains. Native Android keyboard interaction was not independently exercised.

PR #73 integration with `origin/main` at `3114235`: resolved only the testing documentation conflict, retaining both branches’ verification records. Full Vitest passed (1,695 tests, four skipped), typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), and diff checks passed. The headless settings smoke passed 30/30 on an unchanged rerun after an initial synthetic speech-notification timeout. Existing mobile chunk-size warning remains; no native Android device or live provider testing was performed.

## Mobile paper microphone orb

After the desktop build, run `YAPEXAM_TEST_HEADLESS=1 node scripts/mobile-orb-offline.mjs`. This uses the mobile layout in a disposable 360 × 800 Electron renderer with emulated touch input, a fake Chromium microphone and loopback speech. It leaves Formatter unconfigured so finalized transcripts remain available for draft checks. Run `YAPEXAM_TEST_HEADLESS=1 node scripts/speech-navigation-offline.mjs` for desktop speech and automatic formatting.

Both checks passed. The mobile run measured the orb within one CSS pixel of the contact through transcript growth and question switches, verified distinct drafts on one microphone track and connection, and checked release, cancellation, reset, Undo, blur and reduced motion. The zoomed paper retained its scroll offsets during a drag below the navigation threshold and the drawer stayed closed. Android WebView gestures, native microphone permission, haptics and device pause during recording still need device verification.

After rebasing PR #78 onto `200250f`, the mobile check also verified that Enter starts audio on the focused orb, Space stops and restarts it, and window blur ends recording. Focus and the pressed state were checked through the first toggle. Both speech checks passed, along with full Vitest (1,695 passed, four skipped), typecheck, desktop and mobile builds, bundle purity, Capacitor sync and offline Android debug and instrumentation APK assembly. All 311 web assets matched the debug APK. The mobile build retained its chunk-size warning. No native Android input or live provider testing was performed.

### Android interactive gesture navigation

PR #77 review follow-up on the integrated branch: fixtures, 68 focused tests, full Vitest (1,711 passed, four skipped; 150 files passed, one skipped), TypeScript, desktop and mobile builds, bundle purity (110 text assets, 543 literal imports, zero forbidden references), Capacitor sync, Android JVM tests, debug APK assembly and all three offline native instrumentation cases passed. The existing mobile chunk-size warning remains. The built Electron OAuth dismissal smoke also passed, including an in-flight failed connect and same-task disconnect gesture; desktop CSS was checked to exclude the mobile PDF controls stylesheet.

The isolated offline API 37 phone emulator uses actual Android touch injection and checks live DOM displacement before release with synthetic PDFs. Coverage includes a partial and committed Home drawer, single-pane Settings drag and tab-strip progress, cancellation, consecutive guarded tabs, provider-sheet dismissal, scheme reveal and rendering, right session drawer, native Back/Home and drawing exclusions. Earlier runs showed intermittent startup touch admission; the fixture now waits for focus and settled startup, but this does not prove physical-device gesture reliability.

Reproduce after mobile build and Capacitor sync on an airplane-mode emulator using the isolated fixture application:

```sh
cd android
./gradlew -PoauthFixture :app:connectedDebugAndroidTest --offline --max-workers=2 \
  -Pandroid.testInstrumentationRunnerArguments.class=com.yapexam.app.nativebridge.MobileNavigationLifecycleTest \
  -Pandroid.testInstrumentationRunnerArguments.mobileGestureFixture=true \
  -Pandroid.testInstrumentationRunnerArguments.mobileNavigationFixture=true
```

Gesture unit tests cover release velocity, non-cancelable touchend, direction rejection, multi-touch, pen cancellation, audio holds, nested overflow, external drawer dismissal, reduced motion and asynchronous provider dismissal. Release uses spring-like CSS easing rather than a physical simulation. Oversized PDFs retain horizontal panning priority. Live microphone/authentication, physical hardware and loaded-PDF latency/frame-rate benchmarks remain unverified. No new dependency or live provider request is needed.

### PR #77 provider dismissal and shared PDF controls follow-up

Rebased onto main at `3114235`, preserving both PR #76's compact accessible indicators and PR #75's analysis page map. Idle native provider sheets settle directly offscreen; asynchronous cancellation returns the sheet to rest while waiting and animates out only after approval. Locked non-automatic flows remain open. The marking scheme uses one toolbar X at all widths, including repair mode. The 81 focused tests passed before the final main update; the final integrated full suite passed 1,717 tests (four skipped). Typecheck, desktop/mobile builds, mobile bundle purity, paper-motion and offline OAuth dismissal smoke tests passed on the integrated source. The paper-motion smoke verified the close control at 360 and 1100 CSS px and zero network attempts. Native device instrumentation was not rerun for this follow-up; the mobile chunk-size warning remains.

### Android settings, subject and PDF control refinements

The offline fresh-worktree checks passed after generating the required PDF fixtures: 1,691 Vitest tests passed, four skipped (147 files passed, one skipped), typecheck, desktop build, mobile build, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references) and diff checks. Desktop and mobile builds were run sequentially after an initial concurrent asset-copy collision; the standalone mobile build passed with the existing chunk-size warning.

The extended `YAPEXAM_TEST_HEADLESS=1 node scripts/subject-session-cards-offline.mjs` smoke verifies custom theme selection, hidden pen shortcut settings, inline schema editor placement, custom thinking and Debug selectors, square plus-only import cards at 320/360/393/430 CSS px, PDF Draw Mode at the top left, absent toolbar arrows, and unchanged desktop card/import/delete behavior. Focused unit regressions cover settings option groups and disabled values, compact composer labels, PDF review controls, and dismissing the mobile overflow via Back. These are synthetic offline host checks; native Android WebView interaction and physical hardware have not been verified. No live providers or real profiles were used.

PR #74 review follow-up: replaced wrapping settings labels with explicit label/control associations, forwarded picker click handlers while preventing accidental disclosure toggles, reset the PDF overflow on availability/session changes, and extended Android Back dismissal to standalone model pickers. The added regressions exercise label associations, click forwarding, menu resets and Back priority. The extended offline smoke also verifies that menu padding and group headings do not activate the trigger and that committing either thinking policy preserves the model row's open/closed state. Full Vitest: 1,696 passed, four skipped; typecheck, desktop and mobile builds, mobile bundle purity and the requested headless smoke passed. Native Android device interaction remains unverified; the existing mobile chunk-size warning remains.

PR #74 rebase onto `be7a9ef` (including PRs #73, #75, #76, #77, #78 and the PR #80 gesture revert): retained the settings pickers, inline schema editor, square add card, compact composer placeholder and PDF action overflow. Restored only PR #77's mobile writing palette and sidebar toolbar slot, preserving the PR #76 page indicator and scheme close behavior, and PR #78's bottom pencil/orb alignment. The active drawer swipe rejects both picker and PDF menu targets; the reverted scheme swipe recognizer remains absent. General retains the next-question shortcut and its existing collision checks on Android; pen/eraser settings are hidden without changing stored bindings.

The focused paper, picker, General, mobile writing and drawer regressions passed 47/47. After resolving duplicate imports, the final full Vitest run passed 1,711 tests (four skipped; 148 files passed, one skipped), typecheck, desktop/mobile builds, mobile bundle purity (110 text assets, 543 literal imports, zero forbidden references), diff checks and the extended headless subject-session smoke passed. The latter verifies the bottom-dock pencil, single sidebar toggle, compact page count and pen-size selector. The additional mobile-orb and paper-motion smokes passed with synthetic touch, loopback speech, compact indicators and single scheme close controls at narrow/wide sizes. The existing mobile chunk-size warning remains. No native Android device or live provider checks were performed.

### PR #81 gesture restoration merge

Merged main at `d901ac7` into the published gesture-restoration branch without rewriting history. Retained the PR #74 pickers, inline schema editor, subject cards, compact composer and PDF action menu alongside interactive drawer, Settings, scheme and provider-sheet gestures. The menu is excluded from gesture admission; the toolbar has one sidebar toggle and one scheme close control, and the pencil remains in the bottom dock. The combined subject-card smoke loads the mobile-only gesture and PDF styles.

Offline verification: full Vitest 1,738 passed, four skipped (151 files passed, one skipped); 77 focused tests passed; typecheck, desktop and mobile builds, bundle purity (110 text assets, 543 literal imports, zero forbidden references), subject-session cards, paper motion, provider dismissal and mobile orb smokes all passed. The mobile build retains its chunk-size warning. Native Android instrumentation and physical-device gestures were not rerun for this merge; no live providers were used.

### Rapid mobile Settings and drawer gestures

After `npm run build`, run `YAPEXAM_TEST_HEADLESS=1 node scripts/subject-session-cards-offline.mjs`. The disposable Electron profile enables the mobile layout before React mounts. Emulated touches opened the left drawer from the Home tile, Practice filter and subject add card, and the right drawer from the Grading tab on a loaded paper. The touches did not open a dialog, change the Practice filter or switch the paper tab. Twelve consecutive swipes crossed all seven Settings tabs and reversed at each end. The test checked selection on every release without waiting for the animation, then confirmed only one pane remained. A new schema draft blocked the swipe to Debug until discard was confirmed.

The five focused gesture and layout suites passed all 56 tests. Full Vitest passed 1,749 tests with four skipped. Typecheck, desktop and mobile builds, mobile bundle purity, subject-session, mobile orb and paper motion checks passed. Capacitor sync and offline JDK 21 fixture app and instrumentation APK assembly passed. The native gesture test now checks that Back restores Analysis/Grading after opening the drawer from the panel. It was compiled but not run on Android. The existing mobile chunk-size warning remains. These checks do not measure frame rate or establish Android WebView or physical device behavior.

### Android paper viewer side panes

Generate synthetic PDFs with `npm run fixtures`, build the desktop renderer and run `YAPEXAM_TEST_HEADLESS=1 node scripts/paper-motion-offline.mjs`. The shared renderer check covers the three tabs, scheme and question page jumps, unchanged question geometry across panel toggles, resizes and tab switches, backdrop dismissal, focus return, 360 and 411 CSS pixel phone widths, 800 × 360 landscape, the 959/960 breakpoint and wide Android and desktop overlays. It checks the target page's top position because multiple pages can be visible at once.

The paper motion, subject session cards and mobile orb offline scripts passed. A separate disposable renderer check verified selection, typed draft retention and autosave through all three tabs. The four focused suites passed 61 tests. Full Vitest passed 1,749 tests with four skipped. Typecheck, desktop and mobile builds, mobile bundle purity, Capacitor sync, app JVM tests and debug APK assembly passed. Run the desktop and mobile builds sequentially because both stage the same PDF assets.

On a fresh offline API 37 emulator, `MobileNavigationLifecycleTest#paperPanelsFollowTouchWithLoadedPdf` passed in the isolated app fixture with `mobileGestureFixture=true`. This exercises real touchscreen drags, a partial swipe, the toolbar and tab controls, Android Back and drawing isolation. Manual fixture checks at 360 and 411 CSS pixels included a session without a scheme PDF. No physical device or live providers were used.

The paper viewer follow-up adds wide-to-narrow transitions with navigation open, a question-only session, and consecutive cross-drawer swipes at default speed, 10% speed and reduced motion. The offline paper script also checks restoration of 150% scheme zoom and vertical and horizontal position after reader release. A fresh page jump overrides the bookmark and an old jump cannot replay on the next tab switch.

The paper-motion, mobile-orb and subject-session-card scripts passed. A separate disposable renderer check verified selection, typed draft and pen stroke retention and autosave after visiting all three tabs. Full Vitest passed 1,749 tests with four skipped. Typecheck, both builds, bundle purity, Capacitor sync, JVM tests and app-scoped debug and instrumentation builds passed. The isolated `paperPanelsFollowTouchWithLoadedPdf` test passed on a fresh API 37 emulator in airplane mode at 411 and 360 CSS pixels, including Back from Grading, Scheme and navigation. No physical-device or live provider testing was performed.

### Desktop PDF wheel zoom

After `npm run fixtures` and `npm run build`, run `YAPEXAM_TEST_HEADLESS=1 node scripts/pdf-viewer-offline.mjs --synthetic`. The built viewer exercises inward/outward Ctrl+wheel, pointer anchoring within scroll limits, event cancellation at the zoom bound, unmodified wheel events, toolbar exclusion, and manual 50% and Fill. It also checks the inter-page gap in both panes and Android pinch without the desktop preset. Run `scripts/phase5-offline.mjs --popup-redraw` and `scripts/handwriting-offline.mjs` with the same headless Node command for score disclosures, feedback and ink alignment at both zoom limits.

### Offline regression sweep after the Practice and navigation changes

Two user-facing regressions were covered in the built desktop app.

- After dictation, a second microphone request could succeed while the paper kept its existing audio stream ready. The [voice service test](../src/app/main/voice/warm-answer-service.test.ts) now checks permission before, during and between holds. The [Electron UX suite](../scripts/smoke/ux.mjs) checks that a new request is denied after capture. The existing stream continues to support repeated holds and switching questions.
- Opening a Practice card far down a long list could leave its question above the visible area. The [Practice smoke](../scripts/practice-offline.mjs) moves a real saved card below the fold, selects it and checks the question heading. The renderer also reuses subject groups, filtered results and text previews across draft and voice updates.

Run the desktop suites after generating fixtures and building. Use disposable profiles and local providers. The Practice scripts additionally require a network namespace with only loopback enabled.

```bash
export YAPEXAM_TEST_HEADLESS=1
node scripts/smoke.mjs
node scripts/test-phase2.mjs
node scripts/phase4-offline.mjs
node scripts/phase5-offline.mjs --gate-8a
node scripts/phase5-offline.mjs --gate-8b
node scripts/ui-bugs-offline.mjs
env -u DISPLAY node scripts/yapexam-rebrand-offline.mjs
```

The [crash recovery fixture](../scripts/phase4-recovery.mjs) distinguishes a warm paper hold from a durable single-take operation. It also kills the process during formatting and on both sides of a submission commit. Formatter-only test strings go directly through review and normalization IPC so the editor's independent autosave cannot persist them as student drafts.

The sweep exercised five local paper pairs through import and restart. Synthetic PDFs covered viewer zoom, ink, raster size limits and cancellation. The historical biology and history scan pair was unavailable for the original raster benchmark. Mobile layout checks used touch emulation. Android JVM and debug builds do not exercise physical devices. No live model or speech accuracy was measured.

On Linux, 2,294 unit tests passed and six were skipped. The final Electron runs passed 199 smoke checks, 20 PDF lifecycle checks and 48 recovery and privacy checks. The Practice suite passed 28 checks. Android passed 13 JVM tests and built the debug and instrumentation APKs.

The long-paper run (`node scripts/phase5-offline.mjs --gate-8c` with headless mode enabled) completed ten open, scroll and close cycles with two 40-page PDFs. It observed no stale paints or page errors, and released the PDF workers and file handles on each close. Under 4× CPU throttling, the 95th percentile frame interval was 83.3 ms across 1,820 samples. Renderer RSS peaked at 908 MiB and ended at 285 MiB after close, up from 212 MiB before the first cycle. These are single-run observations. They do not establish a speedup or a memory leak.

### Multi-column papers and Focus zoom (#98)

Run from a worktree with its own dependencies and local loopback sockets available. Build the desktop and mobile targets in sequence because they stage the same PDF assets.

```sh
npm run fixtures
npm test -- paper-structure-assembler controller-scroll focus-zoom question-navigation pdf-zoom answer-enter region-framing
npm test
npm run typecheck
npm run build
npm run build:mobile
npm run check:mobile-bundle
export YAPEXAM_TEST_HEADLESS=1
node scripts/focus-zoom-offline.mjs
node scripts/focus-zoom-offline.mjs --mobile
node scripts/question-navigation-offline.mjs
node scripts/mcq-offline.mjs
node scripts/handwriting-offline.mjs
node scripts/mobile-orb-offline.mjs --focus
git diff --check
```

The [assembly fixtures](../src/app/main/analysis/paper-structure-assembler.test.ts) parse and bind synthetic v4 observations with two or three columns, unusual labels, a spanning stimulus and continuations across columns and pages. They verify a supplied v5 proposal against reversed scheme order and check the resulting rubric links and physical indices. The [Focus smoke](../scripts/focus-zoom-offline.mjs) uses mixed 720- and 480-point pages, direct pointer selection, shortcut navigation, pane resizing, full-width return, wheel and emulated pinch overrides. The other smokes cover rapid navigation and last-page clearance, MCQ options, ink alignment at four desktop sizes and held orb navigation across columns.

Issue branch results were 112 focused tests and 2,289 total tests passing in 199 files. Typecheck, both builds, bundle purity (110 text assets, 558 literal imports, zero forbidden references), all six disposable Electron runs and diff checks passed. Mobile renderer checks used 360 and 412 CSS pixels. A follow-up at `3ed583b` used a fresh API 37 emulator (1080 × 2400, 420 dpi, WebView 145.0.7632.218) with airplane mode enabled and both Wi-Fi and mobile data disabled. After `node_modules/.bin/cap sync android`, the isolated `.oauthfixture` debug app and instrumentation APKs were built in `android/` with `./gradlew --offline -PoauthFixture -Pkotlin.compiler.execution.strategy=in-process :app:assembleDebug :app:assembleDebugAndroidTest --max-workers=2`.

- A temporary instrumentation test using the diagnostic WebView fixture’s synthetic IndexedDB seed passed (1/1). It selected Focus through the DOM, tapped the first overlay via Android touch input and advanced with Android S key events. The first two questions stayed at 200%. Horizontal offsets across the three columns were 0, 197 and 394 CSS pixels. The final 720-point page fit its own reading width after an 800-point page, with the last box ending 60 CSS pixels above the composer. Injected two-finger pinch exited Focus to 190%. The test then selected Fill through the DOM. This one-off test is outside the repository.
- The existing `MobilePaperGesturesTest` passed (1/1) with `adb shell am instrument -w -e mobileGestureFixture true -e class com.yapexam.app.nativebridge.MobilePaperGesturesTest com.yapexam.app.oauthfixture.test/androidx.test.runner.AndroidJUnitRunner`. It checks touch gestures, panel switching, Back and writing controls separately from Focus.

Physical Android interaction and live Vision or Formatter accuracy remain unverified.

### Session export & import (.yapexam, #226)

Five Vitest suites and one Android JVM suite cover portable session archives offline without network or provider keys:

- `src/app/main/session-archive-durable.test.ts`: SQLite ↔ `DurableSnapshot` round-trip (including `entries.head` ↔ `headConversationId`, built-in `pi.*` docs, manual repairs, drafts, answers and grades), `stripStudentWorkFromSnapshot()`, and tamper rejection.
- `src/app/main/session-archive-zip.test.ts`: streaming ZIP32 writer/reader round-trip, external destination validation outside `userData`, and rejection of path traversal, case-insensitive duplicates, Unix symlinks, encrypted entries, bad CRCs and > 200× expansion bombs.
- `src/app/main/session-archive.test.ts`: end-to-end export/import for unanalyzed, full analyzed (reopened offline via `SessionAnalysisService`), structure-only and analyzed-as-unanalyzed sessions, plus busy refusal (`E_ANSWER_BUSY`), partial-PDF `pageRanges` normalization, fail-closed rollback and cold-start staging sweep.
- `src/platform/mobile/session-archive-mobile.test.ts`: cross-platform Desktop SQLite → `.yapexam` → Mobile IndexedDB (`fake-indexeddb`) → `.yapexam` → Desktop SQLite round-trip.
- `src/app/renderer/ui/session-archive.test.tsx`: `ExportSessionDialog`, `ImportSessionDialog` (0-subject inline creation and cancel/unmount `importToken` discard) and `SubjectSessionCards` overflow export wiring.
- `android/app/src/test/java/com/yapexam/app/nativebridge/SessionArchiveBridgeTest.kt`: streaming JVM ZIP32 build/extract, entry allowlist/traversal/symlink/bomb rejection, 24-hour retention, 5-minute unclaimed inactivity expiry and `resetDocument()` cleanup.

Branch verification passed `npm test` (233 files, 2,574 tests), `npm run typecheck`, `npm run build`, `npm run build:mobile`, `npm run check:mobile-bundle`, `npm run build:pages`, and Android JVM unit tests (`npx cap sync android` + `./gradlew :app:testDebugUnitTest` on JDK 21: 7 suites, 36 tests). Live desktop save/open dialogs and physical Android Share-sheet/SAF picker UI remain unverified on this runner.

## Browser end-to-end checks

Run `npm run build:pages`, then `npx playwright install chromium` and `npm run test:web`. Set `CHROMIUM_PATH` to use an installed Chromium executable. Set `WEB_PREVIEWS=1` for synthetic screenshots under `tmp/`. To try the built site locally, run `npm run preview:web` and open the printed URL.

The [Playwright suite](../scripts/web-e2e.mjs) serves the built site under the GitHub project path on loopback. It uses fresh desktop and touch contexts and intercepts provider traffic. It checks the three provider choices, single-tab lock alert, core plugin controls, Settings and paper panels across the 959/960 px breakpoint, real PDF imports, mocked OpenAI and Anthropic streams on desktop, custom discovery and streaming, local MCQ grading, Practice, a mocked speech socket, credential loss and workspace recovery across reload, and the no-key sample. It uses the shared app bridge for fixture settings, grading and storage assertions. No real microphone, paid endpoints, subscription login or physical devices are exercised.
