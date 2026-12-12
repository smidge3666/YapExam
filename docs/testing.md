# Development and testing

Use [package.json](../package.json) and the lockfile as the dependency authority. The declared Node minimum is 22.19.0; recent integrated QA used Node 26.13.0. Electron/Pi/SQLite compatibility and native platform behavior require explicit verification rather than assumptions.

## Local development

```bash
npm ci
npm run dev
```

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

## Focused offline acceptance

Use disposable profiles, mocked provider responses and an isolated loopback-only environment when scripts might dispatch. Headless Electron can be enabled with YAPEXAM_TEST_HEADLESS=1 on supported scripts. Headless CDP input is not native keyboard/display acceptance. Do not disable Electron sandboxing or use an active account for test convenience.

| Area | Script (under scripts/) |
| --- | --- |
| Viewer and raster recovery | pdf-viewer-offline.mjs, rasterizer-offline.mjs (confirmed deletion teardown; `--close-only` uses synthetic PDFs) |
| UI and composer | ui-bugs-offline.mjs, smoke.mjs |
| Analysis retry | retry-first-offline.mjs |
| Background paper analysis | background-analysis-offline.mjs (synthetic loopback; concurrent grading, re-entry, sidebar settlement and subject deletion) |
| Manual scheme repair | manual-scheme-repair.mjs (also --departure) |
| Handwriting | handwriting-offline.mjs (including immediate cross-question strokes during an outgoing draft save and the virtual Answer sheet) |
| Cover drawings and sidebar previews | cover-preview-offline.mjs (generate fixtures with `npm run fixtures`; pre-analysis rendering, live vector overlay, autosave and clean source integrity) |
| Draft autosave and native shutdown | draft-close-offline.mjs |
| Question navigation and shortcuts | question-navigation-offline.mjs (W/S, toolbar controls, remapping/conflicts, arrow boundaries and side panes, composer and Write Mode reveal clearance, unsent drafts, delayed saves, latest target and failed-save retry, Space on a focused control during pending navigation); speech-navigation-offline.mjs (delayed loopback FIFO Finalize, continuous active navigation in both directions and via toolbar/remapped shortcuts, warm reuse and idle PCM gate, append and automatic submission, Escape/empty cuts, Formatter failure retaining raw speech evidence, durable reopen and no implicit grading); smoke.mjs voice settings (mic binding precedence, key release and focus behavior) |
| Detached answer spaces | maths-answer-spaces-offline.mjs (synthetic loopback; selected-page structure, ownership, ink, grading and Practice) |
| Practice | practice-offline.mjs, practice-grade-offline.mjs |
| Providers | Focused Vitest suites: pi-native-service, pi-native-openai-e2e, pi-native-interaction, pi-native-role, pi-native-settings, pi-catalog, provider-store-compat and qa-budget |
| Grade/review interaction | phase5-offline.mjs |
| PDF regression | test-phase2.mjs |

Historical script names are retained because they are executable entry points, not an active roadmap. See [scripts](../scripts). Focused Vitest suites live next to their source. Use src/app/main/test-support/temp-dirs.ts tracked helpers (trackTempDir, trackTempDirForSuite or trackTempDirSync) rather than bare mkdtemp for test fixtures; clean up disposable profiles after runs. The desktop harness is [test-electron.mjs](../scripts/test-electron.mjs).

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

For the Phase 3 PDF runtime regression (#52), generate fixtures with `npm run fixtures` and run `node scripts/mobile-pdf-count-offline.mjs` (requires Chromium on PATH or `CHROMIUM_BIN`; the script builds its own temporary Vite bundle). Separately, run `npm run build:mobile` and `npm run check:mobile-bundle` for production bundle verification. The browser smoke uses the production Vite aliases, actual page counter, mobile filesystem shim and emitted PDF worker without initializing the viewer. It checks correct counts, claimed-count disagreement, corrupt/missing inputs and recovery. Picker regression tests cover separate sanitized display names and private UUID paths, including session creation and blank display-name fallback. `PickersDisplayNameTest` runs as a plain JVM JUnit test via `./gradlew :app:testDebugUnitTest` from `android/`. Android instrumentation tests require an SDK and device/emulator.

For #53, `src/platform/mobile/mobile-openai-oauth.test.ts` runs `PiNativeService.connect` and `PiNativeInteractionBroker` with the pinned OpenAI login and actual mobile HTTP, loopback and credential-store adapters using synthetic responses. It checks the installation UUID preload, PKCE/form serialization, connected service state, a protected commit and reopen, one token dispatch per attempt, and redacted `PiNativeFault` translation with unchanged credentials on HTTP 400. `OAuthLoopbackBridgeTest` uses local sockets and an injected grace scheduler to exercise paused queuing, matching-state foreground requests, preservation of the callback across unrelated browser opens, once-only resume or grace-window delivery, response status and close/destroy cleanup. The loopback instrumentation tests still require an Android runtime (Capacitor/Android framework objects); actual Custom Tabs foregrounding and the original post-callback provider failure remain device-verification gates.
