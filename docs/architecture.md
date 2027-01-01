# Architecture

YapExam uses Electron, React, TypeScript, PDF.js, Pi AI, Pi Durable and SQLite. Exact dependency pins and scripts are in [package.json](../package.json). The shipped workspace contract is v3. See [product](product.md) for the product contract.

## Processes and security

Main owns the filesystem, local persistence, secrets, provider traffic, PDF protocol and all admission/validation decisions. The React renderer owns presentation, local interaction state, PDF.js readers, rasterization and ink capture. Preload exposes only the typed IPC allowlist.

Keep the renderer sandboxed, context-isolated and without Node integration. Do not expose raw ipcRenderer, credentials, arbitrary file paths or network capability through preload. PDF.js uses the local question protocol, blob workers and the narrowly scoped WebAssembly CSP allowance; do not add general unsafe-eval, unrestricted navigation or new windows.

| Area | Source |
| --- | --- |
| Main startup and IPC | [index.ts](../src/app/main/index.ts), [ipc-handlers.ts](../src/app/main/ipc-handlers.ts) |
| IPC types and preload | [ipc.ts](../src/shared/ipc.ts), [preload](../src/app/preload/index.ts) |
| Files and PDF protocol | [paths.ts](../src/app/main/paths.ts), [question-protocol.ts](../src/app/main/question-protocol.ts) |
| Durable runtime | [durable.ts](../src/app/main/durable.ts), [harness-manager.ts](../src/app/main/analysis/harness-manager.ts) |
| React shell | [App.tsx](../src/app/renderer/ui/App.tsx) |

Pi Durable is loaded at one lazy ESM boundary in main, with its SQLite adapter. Keep one writer per storage instance and use the existing document/task abstractions, not a second parallel database layer.

## Workspace and persistence

Main selects the fresh yapexam-v3 profile under Electron appData before the single-instance lock and ready. Explicit --user-data-dir overrides the default. A workspace-version marker is checked before writes; older or unversioned nonempty profiles are rejected. Do not migrate, read or delete previous workspaces as part of normal startup.

```text
userData/
  anki-captures.json           local pending requests and capture outcomes
  plugins.json                 trust, Safe Mode, enabled IDs, crash flags and shortcut overrides
  plugins/<id>/                local ESM bundle and optional assets
    data.json                  per-plugin JSON, including bundled plugins
  providers.json
  settings.json
  deepgram-settings.json
  keys/                         encrypted credential blobs
  schemas/                      user overrides by filename stem
  agents/                       user role prompt overrides
  logs/main.log                 redacted diagnostics
  practice/practice.sqlite      independent saved cards and reviews
  subjects/<subjectId>/
    subject.json
    sessions/<sessionId>/
      session.json
      question.pdf
      scheme.pdf
      cover-ink.json            session-level ink on all question pages
      cover-thumb.png           disposable last-viewed page preview or Page-1 fallback
      cover-thumb.json          thumbnail source hash and composition flag
      analysis-v5.sqlite        run, question, answer and grade documents
      agent-log.jsonl
      session-log.jsonl
```

Subject/session IDs are validated path-safe 32-character lowercase hexadecimal identifiers. JSON writes use temporary files and atomic replacement. Main owns source selection tokens. Selection reads file metadata and the five-byte PDF signature. Creation and replacement inspect regular files again at import time, allowing edits completed since selection. Creation rejects two references to the same file but accepts distinct files with identical bytes. Before atomic rename, each copy must match the inspected length and PDF signature, and the source device, inode, size and timestamps must remain stable across the copy. Before installing a PDF into an existing slot, the same PDF.js parser used for analysis must open the private copy, find a positive page count, and load its first page. Failure leaves the original slot, metadata and saved cover ink intact. Each private copy is hashed once. Desktop hashes use one reusable 512 KiB buffer per active file. Originals are untouched. Session deletion releases readers and the Harness before removing copies. Subject deletion with Practice cards journals the user's explicit decision so an interrupted deletion can be reconciled.

On Android, the document picker copies content URIs into a private UUID-named staging file. The provider's sanitized display filename travels separately from that path and supplies the selection label and default session name; it is never used as a filesystem component. Session copies retain the fixed slot names `question.pdf` and `scheme.pdf`. Android staging is released after a successful commit, when a pick is explicitly discarded or superseded, or when an expired token is pruned. An active copy keeps its token. Failed pair creation keeps picks available for retry. A rejected single-slot replacement discards its pick immediately, as do cancelled confirmations and late picker results after leaving the screen. Cold start still clears leftovers from interrupted work. Desktop selections never own or remove the original document.

Relevant source: [workspace-version.ts](../src/app/main/workspace-version.ts), [subject-store.ts](../src/app/main/subject-store.ts), [session-store.ts](../src/app/main/session-store.ts).

The session manifest pins the paper type alongside the analysis inputs. The shared desktop and mobile hosts accept `answer:choice` through the existing answer IPC boundary. It uses the same per-unit answer records and the same writer as other submissions. On mobile, the answer panel renders MCQ buttons in an arc. The question pane uses the shared single-touch swipe recognizer to navigate through the normal selection and save path. Free scroll restores native panning. The zoom value 1 is displayed as Fill and continues to use the PDF controller's width measurement.

## Study feedback

The renderer [sound module](../src/app/renderer/ui/sound-effects.ts) owns a lazy Web Audio context separate from microphone capture. It decodes and caches bundled [WAV samples](../src/app/renderer/public/sound-credits.txt) on demand, limits each cue to once per 25 ms and drops stale playback after decoding or resuming. Settings stores enabled and volume together under `STORAGE_KEYS.soundEffects`. The native Android adapter supplies optional impact and notification feedback independently of the sound preference.

Only accepted interactions, active streaming changes, same-run analysis completion events and successful writes trigger feedback. Grading compares the explicit action’s final rows with the starting snapshot, including the requested unit and revision for instant grading. Passive reads never produce a verdict or completion cue.

## Renderer plugins

The [public SDK](../src/shared/plugin-sdk.ts) is versioned independently of the app. Run `npm run build:plugin-sdk` to generate `dist/plugin-sdk/plugin-sdk.d.ts`. The desktop build also emits it. Plugins use standard browser ES modules. A bundle contains a UTF-8 `manifest.json`, pre-built `main.js`, optional `styles.css` and local assets. A manifest can point to another relative JS entry or stylesheet. There is no in-app TypeScript or JSX compiler.

A minimal manifest and module follow.

```json
{
  "id": "paper-notes",
  "name": "Paper notes",
  "version": "1.0.0",
  "apiVersion": 1,
  "minAppVersion": "0.1.0",
  "description": "Shows the current page in a paper tab.",
  "capabilities": ["ui", "paper.read"]
}
```

```js
export default {
  onload(ctx) {
    ctx.ui.registerPaperTab({
      id: "page",
      label: "Page",
      mount(el, ctx) {
        const update = () => {
          el.textContent = String(ctx.paper.getSnapshot()?.page ?? "")
        }
        update()
        return ctx.paper.subscribe(update)
      }
    })
  }
}
```

A named `plugin` export is also supported. The [host](../src/app/renderer/plugins/host.ts) imports enabled modules lazily. Bundled [core plugins](../src/app/renderer/plugins/core-plugins.ts) have reserved `core-` IDs, a separate enable flag and the same SDK. The [Scientific Calculator (570EX Layout)](../src/plugins/core/calculator-570ex/index.ts) starts off. Its original TypeScript parser, rational arithmetic and expression editor run locally. Exact forms cover bounded rational operations, simple surds and multiples of π. Integer-coefficient quadratics use the same exact forms for roots and vertices within the supported bounds. Other calculations use floating point. The [mode controller](../src/plugins/core/calculator-570ex/modes.ts) keeps transient editors and results separate from persisted Calculate history, registers and preferences. The same LCD and keypad drive all twelve modes. Numerical integration, differentiation, summation and equation solving use bounded work. If Newton iteration fails with a math error, SOLVE searches for a sign change and bisects the interval. It checks the residual in the original equation to guard against mistaking a pole for a root. Spreadsheet references use a cycle-checked cache and the calculator parser. The lazy calculator bundle includes complex.js for complex arithmetic, ml-matrix for linear algebra and jStat for probability functions. All computation stays in the renderer without dynamic code evaluation or network access.

### Trust and isolation

**A third-party plugin has the authority of the renderer.** The trust gate and Safe Mode control loading and serving. Declared capabilities guide the user and gate SDK methods. They cannot isolate code running in the same JavaScript realm. Plugins can inspect and modify the DOM and application state. Access to `window.harness` is internal and unsupported. The SDK exposes role-based agent calls without direct network, provider configuration, credential, submission or grading hooks. The desktop renderer keeps sandboxing, context isolation and web security, with Node integration off. Main retains credentials and file access. The plugin scheme is local. Production CSP allows no external connections or general dynamic evaluation.

**On Android the single Capacitor WebView also runs the application router and mobile drivers.** A malicious plugin can bypass SDK conventions, access the native bridge, read or alter workspace data, observe credentials in use and initiate network or provider operations. Private storage and the Keystore do not isolate plugins from app authority. Agent calls can send plugin-supplied content to a provider. Only enable fully trusted code. Disabling a plugin removes host-managed registrations and styles. Arbitrary global side effects, synchronous infinite loops and data already disclosed cannot be contained by this model.

### Storage and loading

- [PluginStore](../src/app/main/plugin-store.ts) owns the typed [plugin channels](../src/shared/plugin-ipc.ts) through the shared app router. IDs match `^[a-z0-9][a-z0-9-]{1,62}$`. Both platforms reject unsafe segments and symlinks. Installation is local. The [ZIP reader](../src/app/main/plugin-zip.ts) accepts a flat bundle or one wrapper directory. It limits input to 10 MiB, output to 25 MiB and archives to 200 entries. Files larger than 64 KiB after expansion have a 200-fold expansion limit. The reader checks directory and header bounds, Unix and macOS file types, names, lengths and CRCs and uses bounded fflate inflation. The root `data.json` is reserved regardless of case, including after wrapper removal. Nested assets such as `assets/data.json` are allowed.
- Extraction stages beside the destination. The store serializes writes, copies retained data, disables updated code, swaps complete directories by rename and restores the previous directory on failed publication. Startup recovers a previous directory if publication stopped between renames. Plugin storage uses atomic JSON replacement with a 2 MiB UTF-8 limit. Optional object properties set to `undefined` are omitted. Core plugins have only a data directory.
- [Electron](../src/app/main/plugin-protocol.ts) serves `yapexam-plugin://<id>/<asset>`. The [Android interceptor](../android/app/src/main/java/com/yapexam/app/nativebridge/PluginAssetBridge.kt) serves `https://localhost/_yapexam_plugin/<id>/<asset>`. GET requests accept only an optional integer `rev` query. Both require enabled third-party code outside Safe Mode, use no-store responses and restrict types to JS, MJS, CSS, JSON, SVG, PNG, WebP, WOFF2 and WASM. Storage files remain private to the storage interface. Reload changes the entry URL. Bundle dependencies into the entry when live-reloading code.

### Lifecycle and paper access

The [registry](../src/app/renderer/plugins/registry.ts) tracks paper tabs, floating tools, sidebar views, settings panes, modals, commands and plugin status. Mounts receive an ordinary DOM container with `.plugin-mount.plugin-<id>`. Scope styles to that class and use `--surface`, `--panel`, `--raised`, `--line`, `--text`, `--muted` and `--accent`. Use `ctx.ui.assetUrl` for bundled assets. Return a cleanup function from each mount. Register other resources with `ctx.onCleanup`. On unload the host blocks new registrations and gives optional `onunload()` up to 1.5 seconds to finish, including any final `ctx.storage` writes. It then revokes the context and removes subscriptions, UI, commands and tracked style tags even if the hook fails or times out. A mount error is contained by a React boundary. Failed imports, rejected startup hooks and asynchronous startup timeouts disable the plugin and persist a generic diagnostic.

The SDK exposes app and paper snapshots, subscriptions and bounded page navigation. Scheme navigation requires an available marking scheme. Commands skip editable controls and dialogs, and honor active YapExam bindings. The calculator opens its own registered tab via `ctx.paper.toggleTab` and declares only UI, storage and command capabilities. For plugins with `paper.draft`, the [answer composer](../src/app/renderer/ui/AnswerPanel.tsx) owns `insertDraftText`. Selection insertion or append uses the current unsent wording and the existing debounced text edit. Active voice, pending submissions, read failures, MCQ and structure-review states fail closed. There is no path from this action to Normalize, Send, Grade or ink replacement.

### Plugin agent roles and question content

API version 1 adds two independent capabilities. Set `minAppVersion` to an app version supporting them. With `paper.content`, `ctx.paper.getContent()` returns a frozen snapshot of the selected unit, or null without a selection or during departure. It includes question and scheme text, saved answer, draft, and the committed grade matching the saved revision. Feedback joins mark-item reasons and choice verdicts use the app language. Missing fields are null. Paper subscriptions still require `paper.read`.

With `agents`, a bundle can declare up to eight `agentRoles`. Each has a unique `id` matching `^[a-z0-9][a-z0-9-]{0,39}$`, a nonblank name up to 60 characters, optional description up to 160 characters, relative Markdown prompt path and optional boolean `requiresVision` (default false). Names and descriptions exclude control characters. For example, a role entry can be `{"id":"tutor","name":"Tutor","prompt":"agents/tutor.md"}`. ZIP validation and directory scans require nonempty UTF-8 prompts up to 512 KiB. Main resolves the safe path, rereads and hashes the prompt on every call.

The shared [agent runner](../src/app/main/plugin-agent-caller.ts) checks enablement, capability and declaration in main. `ctx.agents.run(roleId, { content }, { subjectId, signal, timeoutMs })` accepts a string or up to 32 parts with 256 KiB of total UTF-8 text and up to four PNG, JPEG or WebP images (4 MiB of base64 each). Options are optional. Two requests may run per plugin, with a default 60-second transport timeout bounded to 5–180 seconds. Main returns text, model and provider IDs and available usage. Failures expose a typed reason. Local abort or unload rejects with `AbortError`. Disabling, startup failure and uninstall revoke access and cancel active calls. Safe Mode revokes access and cancels calls for third-party plugins only.

Keys use `plugin:<pluginId>:<roleId>` in settings.json's `pluginRoleRouting` and the optional subject `pluginRoleOverrides`. Uninstall leaves these maps intact. Subject controls send only the settings fields they edit. The router merges them with current settings inside the schema mutation queue before validation and storage. See [provider routing](providers.md) for model requirements.

## PDF viewer

PDF.js uses range reads via the local protocol. Visible pages take precedence over offscreen warm rendering. Keep a bounded nearby-page window, reuse rendered pages, and cache compressed bitmaps for later visits rather than re-rendering unnecessarily. Source-image rejection must not silently blank large scanned pages. Display inversion, saturation, zoom and themes are presentation only: analysis and grading require original-theme source evidence.

When multiple pages fit on a phone, the viewer starts with the top visible page. A visible page waits up to 32 ms for a pending encode or cache metadata before starting a full-resolution source render. A late lookup cannot publish pixels or authorize a disk write for that render. Clear still drains outstanding operations. Source verification retains the digest and file fingerprint checks. Android streams the hash in the confined native file bridge so only the digest crosses back to JavaScript.

The trusted page count parses the actual file with PDF.js. Small desktop papers (up to 8 MiB) use one owned buffer. Larger papers and mobile files over 8 KiB use 8 KiB PDF.js ranges with prefetching disabled and at most 256 KiB per filesystem read. Parser recovery can still request the whole document. The file fingerprint must remain stable and failed range reads invalidate the result. This check does not replace the separate full-file digests for analysis. Electron lazily imports the legacy Node-compatible parser; the mobile build resolves that import to the browser PDF.js build and its local worker asset, including when page counting runs before the viewer is initialized. A missing, unreadable or unparseable file still blocks analysis.

The viewer has separate analysis readers and presentation readers. The analysis bitmap bridge serializes raster submission and releases each raster after acknowledgement. Navigation releases the visible viewer readers; active background analysis retains its independent readers until settlement. Idle departure, deletion and app shutdown cancel or drain work before closing the corresponding readers. Stale asynchronous renders must not paint into a new document.

For detached analysis canvases only, the [build transform](../scripts/pdf-raster-scheduling.ts) selects the pinned PDF.js microtask scheduler while keeping display intent. The rasteriser yields to the event loop during long operator lists. Its existing silence watchdog still cancels and joins stalled tasks. Verify the transform and the no-frame Electron check when upgrading PDF.js.

The question PDF has one bounded, revision-checked vector record keyed by its hash outside the Analysis database. The header retains Page 1 geometry even when drawing starts on a later page. Each stroke records its own page and dimensions. A single SVG per marked page displays this ink without question clipping. Debounced writes flush on departure and close. Re-analysis and manual repairs change the regions used for capture without changing strokes. Replacing or removing the question PDF invalidates the drawings and thumbnails.

The viewer derives the selected written unit’s ink from current evidence for explicit submission. Only the virtual Answer sheet (page 0) uses editable per-unit ink drafts. Legacy per-unit PDF strokes are not rendered or migrated. Submitted PNGs remain independent of subsequent paper edits.

Home, the sidebar and subject session cards share a disposable PNG (360 px maximum long edge). The question viewer copies the current full page into a separate canvas, applies the display filter to the PDF and paints only that page’s paper ink on top. It coalesces changes for 250 ms and flushes pending captures with drafts. The composition flag identifies previews with ink already in the PNG. Legacy and fallback Page 1 images use a separate overlay of Page 1 paper ink. Visible previews request the same hash-keyed thumbnail without opening a Harness; cache misses are rendered serially with a transient PDF.js reader registered with the same question-slot reader barrier as the viewer. Local thumbnail blob URLs are bounded and revoked; the CSP permits blob images without widening script or network access. Clearing the PDF cache removes derived thumbnails and preserves paper ink.

Source: [PDF controller](../src/app/renderer/pdf/controller.ts), [preload window](../src/app/renderer/pdf/preload-window.ts), [renderer cache](../src/app/renderer/pdf/render-cache.ts), [main cache](../src/app/main/pdf-render-cache.ts), [viewer configuration](../src/app/renderer/pdf-viewer-config.ts).

## Session lifecycle

A session opens its durable analysis store on demand. The run manifest is authoritative for analysis and pairing; session.json carries a summary. Passive reads never start work. An interrupted run is presented as resumable without silently rewriting the recorded status. Continue is explicit. Leaving an actively analyzing paper detaches its foreground visit without interrupting analysis. Other papers can be opened, answered and graded independently. Live progress is session-scoped, and the sidebar keeps a settling indicator until the settled row’s authoritative state read completes. An unselected run releases its idle Harness and renderer rasterisers when it settles; returning to it restores the live state or reopens the settled store. Explicit Stop, deletion and application shutdown retain cancellation/drain guarantees; subject deletion warns when any child is active, stops all children concurrently and waits for every close before releasing their readers. Analysis does not continue after app exit.

After the foreground flush and host close, the renderer invalidates queued work for the departing visit and waits through any active submission for that session. It blocks registration for both PDF slots before releasing their readers concurrently. A failed release still prevents removal. Closing refreshes only the affected sidebar status, and hidden mobile rows defer passive reads. Mobile voice status and composer schema reads wait until the paper has a run.

Answers, unsent drafts, manual corrections, grades and clear generations are separate persisted records. The draft document family uses the same run/unit key as the submitted answer family; bounded typed IPC validates draft revisions, source/structure identity and vector ownership in main. The renderer owns an in-memory per-run cache, preloads unit draft summaries and serializes writes per address. Historical run drafts are not automatically migrated; structure changes retain recoverable wording but do not restore obsolete ink geometry. Draft saves do not mutate grade inputs. Paper voice capture is session-scoped, not composer-scoped; main durably merges finalized utterances into the unit draft before a revision-checked background Formatter and answer commit. The renderer reconciles draft and saved-answer indexes from scoped pipeline events. Grade inputs are bound to current source, schema, answer and evidence identities. A stale result can be retained for audit but must never overwrite the current state. See [analysis](analysis.md) and [grading](grading.md).

## Bundled Anki plugin

The [Anki manifest](../src/plugins/core/anki/manifest.ts), [Cardmaker rules](../resources/agents/cardmaker.md) and [Anki batch schema](../resources/schemas/anki.md) ship in the build. Each batch combines both files once into the system prompt and uses the global `plugin:core-anki:cards` routing key. Settings stores the output contract override under `schemas/plugins/anki.md` separately from grading guides. Main checks the reserved core ID, explicit enablement and pending revocation before capture, dispatch and export. Safe Mode and third-party trust switches apply to community code. The core role never serves a third-party asset. Generation sends saved text and checked crops. Main requires verified image support for requests with images. When the selection exceeds four images or a crop exceeds 3 MiB, the renderer prepares numbered sheets locally for one request. The originals stay separate for export. Only a missing override selects the bundled prompt. Empty, oversized or invalid UTF-8 instructions stop generation before the provider call.

The private [capture queue](../src/app/main/anki-queue.ts) admits a paper selection in one serialized atomic JSON update. Main authenticates the foreground visit at IPC arrival and pins the run, PDF and structure identity, selected unit and repair content, and submitted revision or absence. Grading selections retain the expected revision, input digest and committed time even for one row. Equivalent pending requests coalesce. The queue stores no image data and stays outside backups, plugin preferences and the public SDK.

The app-level [Anki worker](../src/app/renderer/plugins/anki.ts) wakes on startup, enablement and admission. Main resolves each opaque ID and reserves one item at a time. Navigation releases foreground access while the analysis bridge can serve that item's scoped bitmap requests. A background read can reopen existing storage without activating voice or grading. Shared evidence and up to four page rasters stay in memory for a stable batch. Main rechecks source identity and permissions before handoff. Only Grading selections reconstruct a grade candidate and check its committed result and clear generation. Anki waits for busy papers. Foreground answer reads and saves remain available during capture. Starting or clearing a grade interrupts the local capture and leaves the request queued for revalidation. Changed sources require fresh flags. Deletion cancels requests before unlink. Shutdown and disable interrupt local work without resuming provider calls.

A paper capture shares Practice snapshot construction without writing a Practice card. It rasterizes verified question and written scheme regions locally before grading would expand them to full pages. The [projection](../src/shared/anki.ts) takes the question, scheme, submitted answer, captured `schemaLanguage` (when present) and display figures. MCQ scheme text comes only from the verified key for that question. The projection excludes drafts, settings and grading-only full pages. Main checks saved handwriting with the [shared PNG decoder](../src/app/main/voice/handwriting.ts) before attaching it as a student answer. Generated cards exclude that image. Practice uses its own latest review answer and stored images. When a snapshot contains grading pages, main crops the linked boxes locally and keeps full pages out of Anki.

The [library](../src/plugins/core/anki/library.ts) stores independent records and image blobs in local IndexedDB, keyed by subject, paper hash, locator and snapshot digest. Writes are serialized. IndexedDB version 2 preserves the questions store and adds item receipts. A single transaction checks the final key, inserts only if absent and records the result. The worker acknowledges the durable result in main before removing the receipt. On restart it reconciles receipts first, so removal and export cannot resurrect an interrupted capture. Pending requests are excluded from library operations. Before dispatching, the renderer resolves each queued question’s BCP-47 `targetLanguage` from its live subject’s schema (`subject:list` and `schema:list`), failing closed if an assigned schema is missing or unreadable, falling back to the captured `schemaLanguage` only when the subject no longer exists, and omitting `targetLanguage` when no schema applies. The renderer sends only question text, schemes, resolved target languages and selected non-student crops. It numbers sources and figures across the request, then validates the entire in-memory `anki.json` response file before committing the resulting notes in one transaction. It waits for that commit before dispatching the next batch. Failed writes leave returned drafts in the editor for a local save retry. The plugin retains its queue when disabled and when original material is removed. Generation requires an explicit action and never retries automatically.

The [package writer](../src/plugins/core/anki/apkg.ts) loads bundled SQLite WebAssembly on export and writes a schema-11 collection and numbered media into a ZIP. Note GUIDs survive edits. Basic and Cloze use separate note models. Each distinct Cloze deletion number maps to one zero-based card ordinal. Previews and export share escaped text and a restricted set of editor formatting tags. Electron restricts the native save destination to an external `.apkg` file, with atomic publication and a 64 MiB cap. Android reuses the private, chunked sharing bridge with a fixed package name, a 16 MiB cap and the same expiry as log shares. A chooser launch does not confirm delivery.

## Practice storage

[practice-store.ts](../src/app/main/practice-store.ts) owns independent SQLite storage; [practice-capture.ts](../src/app/main/analysis/practice-capture.ts) builds snapshots from committed evidence. Source paper hash and printed occurrence identify duplicate captures independently of the run. Content and image digests support explicit replacement; bounded assets and review state are committed transactionally. Cards retain subject identity with a nullable live subject link. Closing or deleting the source session does not invalidate a complete snapshot.

The Practice SQLite schema upgrades from version 4 to 5 in one transaction. This is separate from the workspace version and card snapshot version. Existing inline assets remain readable in place. Newly saved full-page PNGs share a row by SHA-256 with per-card references. Removing the last reference deletes the image in the same transaction. SQLite can reuse free pages without shrinking the file. Older builds that require database version 4 cannot open the upgraded database.

Review and the saved side of a comparison check page references and sizes, retain evidence metadata and transfer only display images. For both update and ambiguous matches, the proposed version crosses IPC with the unit, stimuli, schema digest and language, grading block, inline illustrations and historical crops. Revision-checked confirmation uses a complete validated capture. A full read, including every grade, loads the original evidence and validates every checksum. The renderer reuses a diagram’s data URL while its immutable asset is live.

For v4 manual questions, Practice keys capture to the durable source unit, not its printed number or first page. Historical manual cards are found by their exact source address; a conflicting older locator must be resolved by comparing cards or explicitly saving a separate card. Bookmarks never collapse two current units solely because they share a printed label.

Each Practice assessment has its own persisted attempt identity; uncertain/interrupted dispatches are not automatically replayed. Source session answers and grades are never modified. Committed Practice reviews and grades update the card's FSRS-5 scheduling state (`fsrs`) transactionally inside `PracticeStore` using validated preferences (stored locally under `STORAGE_KEYS.practiceFsrs` and included in Android UI preference backups); material content replacements reset `fsrs` alongside `latest` and `status`.

## Runtime resources

[resources/agents](../resources/agents) and [resources/schemas](../resources/schemas) contain executable prompt and schema data, not documentation. Main validates user overrides and loads them through shared loaders; editing does not dispatch tasks. Do not hardcode provider/model choices, prompts or exam-specific semantic rules in TypeScript. See [providers](providers.md) and [grading](grading.md).

## App updates

The [update service](../src/app/main/app-update-service.ts) runs in Electron main or the Android bootstrap. The renderer invokes typed update channels and subscribes to `update:stateChanged`. It cannot supply a URL or installer path. Browser preview omits the host and returns unsupported. The QA budget guard blocks network checks and downloads. The 24-hour schedule and dismissed tag are device-local preferences excluded from SAF.

The only manifest request is a credential-free, no-store GET of [latest-release.json](https://smidge3666.github.io/YapExam/latest-release.json), with a ten-second timeout, no redirects and a streamed 64 KiB limit. The [parser](../src/shared/update-version.ts) validates the Pages snapshot, compares semantic versions and selects the platform asset. Electron passes a validated HTTPS URL to the system browser. Desktop renderer network permissions are unchanged.

[AppUpdateBridge](../android/app/src/main/java/com/yapexam/app/nativebridge/AppUpdateBridge.kt) uses an independent OkHttp client. Each GET, including up to five redirects, requires HTTPS without credentials on this repository’s GitHub releases path or the GitHub objects or release-assets hosts. Redirect URLs and signed queries stay out of logs and IPC. The [staging helper](../android/app/src/main/java/com/yapexam/app/nativebridge/AppUpdateStaging.kt) limits APKs to 256 MiB, checks the required SHA-256 before atomic promotion, removes partial files and sweeps expired or obsolete APKs at startup. Pause or document reset cancels an active download.

PackageManager checks package identity, current signing certificates and increasing version code. Only the native verified file can be rehashed and shared from `cache/apk-updates/` through the non-exported FileProvider. `REQUEST_INSTALL_PACKAGES` enables the per-app Android settings prompt. The foreground user must request installation and approve the full APK in the system installer. No JavaScript is patched in place.

## Android native bridge (Phase 3)

The Capacitor entrypoint selects the native drivers when running on Android unless a driver is injected. The single native plugin delegates filesystem, SQLite, credential storage, pull HTTP, loopback OAuth, speech, PDF ranges and staging to separate native bridges. The filesystem is confined to the app's private workspace, including the synchronous credential rename. The native picker streams into a private staged file (0600); the staging directory uses 0700. Plugin initialization removes abandoned regular staged PDF copies without following symlinks or creating the workspace. Native copy and hashing stream in 64 KiB blocks within the private filesystem. The WebView receives header bytes and digests, and never needs a base64 copy of a PDF to import it. Cloud backup and device transfer exclude private workspace and credential data.

The [Android AGY adapter](../src/platform/mobile/antigravity.ts) uses the shared [ACP client](../src/app/main/antigravity/acp.ts) after mobile globals are installed. Only builds with the packaged CLI expose the provider. The [native bridge](../android/app/src/main/java/com/yapexam/app/nativebridge/AgyBridge.kt) verifies the executable digest on every start, opens an allowlisted HTTPS login link in a Custom Tab only while the activity is resumed and uses a separate short foreground service during browser sign-in. Service startup and teardown share the operation lock so cancellation cannot leave a late service running. The CLI owns the callback. The WebView receives a login outcome without OAuth URLs or tokens. Native code constructs only initialization, private session creation, optional model selection and one prompt per process. Model replies are pulled in bounded chunks. Cancellation, timeouts and document replacement terminate the process.

The [session store](../android/app/src/main/java/com/yapexam/app/nativebridge/AgyProfile.kt) seals only CLI credential files and session markers and rejects stale updates. Sealed and restored files use mode `0600` on POSIX filesystems. Login requires a successful Keystore write. Only successful discovery or a completed ACP turn can persist a token refresh, and only if the native operation is still active. The bridge closes stdin and allows 200 ms for termination before forcing exit. A digest skips unchanged writes without decrypting the profile again. If a refresh cannot be saved, the previous profile, completed result and catalog remain available.

Android browser OAuth for Pi-native providers retains the IPv4-only listener. Direct OpenAI uses a short, non-restarting foreground service during sign-in so that covering the activity with Chrome does not suspend the callback process. Native code answers Chrome without waiting for the WebView and sends the validated request once through the existing Capacitor event to Pi. Other providers keep the one-shot lifecycle queue. The existing `singleTask` activity may be foregrounded by the native bridge or the package-bound, secret-free browser return deep link. The latter is a navigation signal only, never an authentication transport; callback and token exchange remain in Pi and the native HTTPS/Keystore paths. The return navigation is restricted to matching HTML callbacks, uses no-store/no-referrer, and retains a manual return link for browsers that block automatic launches.

Android PDF reads normally use the same-origin `https://localhost/_yapexam_pdf/<subject>/<session>?slot=question|scheme` WebView interceptor, which returns streamed 200/206 responses from fixed private slot files. If the document-thread WebView fetch rejects with a transport TypeError or unexpectedly serves a non-PDF 200/206 response, mobile bootstrap recovers only canonical GET requests for those exact slots through the existing native filesystem stat and bounded range reads (256 KiB per pull). HTTP error statuses remain authoritative; malformed routes, traversal, symlinks, non-GET requests and external origins cannot access the recovery path. The fallback preserves range headers and response origin, stops requesting bytes on cancellation/abort, and never uses provider HTTP or a whole-file buffer. The native interceptor remains unchanged. Both the viewer and shared AnalysisRasteriser (cover thumbnails, Practice and analysis) use document-thread PDF.js CMap/font/WASM fetching on mobile; PDF parsing/rendering still uses the worker. Desktop retains its original protocol and worker asset configuration.

The mobile SQLite driver queues whole transactions and transports BLOBs as tagged base64. Because browser JavaScript lacks Node async-local context, mobile bootstrap serializes public PracticeStore invocations (including standalone reads) at the store boundary; calls inside those invocations use the original store receiver. The raw adapter is not a general async-context-aware database for independent concurrent callers, and transaction calls during an active callback reject immediately rather than deadlock. Android OS SQLite compatibility and device validation limits are recorded in [testing](testing.md).

## Android renderer (Phase 4)

The Capacitor entrypoint sets `data-mobile` and `data-platform` before mounting the shared renderer and installs the App, Keyboard and Haptics adapters only on native platforms. The mobile stylesheet is isolated to that entrypoint. The existing session voice controller and draft store remain the authority for the audio orb, navigation, reset and pause; there are no new voice IPC channels. Mobile PDF viewers cap adjacent preloading (one page on phones, two on tablets), use tighter canvas and compressed bitmap budgets, and commit a pinch zoom only after the preview gesture ends. Analysis readers and evidence are unchanged. The mobile lifecycle adapter consumes Back through the renderer's existing dismiss and departure paths, and flushes local draft state on pause.

## Android diagnostic log sharing (Phase Five A)

The shared session-log writer streams the same bounded, paginated, redacted JSON snapshot to an async sink. Desktop still validates the selected destination outside userData and atomically renames its private temporary file. Android does not use the desktop file picker or accept a renderer destination path. A single native cache writer admits at most one pending export, with a 16 MiB total UTF-8 byte cap and 256 KiB decoded chunk cap. It publishes a uniquely named JSON file atomically in `cache/diagnostic-log-shares`; partial writes are discarded, abandoned temporary files are swept on initialization, and completed files expire after 24 hours rather than being deleted immediately after opening the chooser. The native cache is outside the mobile workspace filesystem bridge. Main-frame WebView document replacement discards the active partial or published-but-unclaimed export, including already-queued native plugin work. A five-minute elapsed-time inactivity limit (refreshed by nonempty writes and publication) also releases an abandoned writer when checked by the existing hourly sweep, a new begin, write, publish or claim. Ordinary blur/pause does not discard the writer or invalidate a claimed URI. Claimed files retain the existing 24-hour expiry.

The existing non-exported `${applicationId}.fileprovider` grants temporary read-only access to the selected JSON URI via `ACTION_SEND`, `application/json`, `EXTRA_STREAM` and `ClipData`. Diagnostic shares use only the dedicated log directory. A separate cache mapping serves verified APKs. The installed Capacitor Android image-capture path uses the same authority for external Pictures files, but YapExam has no HTML file/capture inputs; its PDF picker uses `ACTION_OPEN_DOCUMENT`. The installed App, Keyboard and Haptics plugins do not require those broad mappings. The chooser is launched outside session lifecycle locks; peer/visit staleness is checked before publication and launch. `agentLog:export` returns `shared` only when Android starts the chooser; neither the IPC nor the UI implies that a recipient received the file.

## Android SAF backup and recovery

The [native backup bridge](../android/app/src/main/java/com/yapexam/app/nativebridge/BackupFolderBridge.kt) uses persisted Storage Access Framework tree grants and a serial I/O executor. The picker exposes a one-use token, a display label and an inspection summary. The URI and backup UUID binding live in private preferences. Sync checks the remote identity and rejects empty-over-populated backups. Android cloud backup and device transfer remain disabled. Desktop exposes an unsupported backup status.

The [SAF tree writer](../android/app/src/main/java/com/yapexam/app/nativebridge/BackupTree.kt) streams 64 KiB blocks. Each manifest maps logical workspace paths to immutable, randomly named `.bin` objects with exact sizes and SHA-256 digests. The writer publishes a manifest after uploading changed objects. It keeps the current generation readable while publishing its successor, using `yapexam-backup.json` and generation-specific companion manifests. Restore inspects valid generations and selects the newest. Pruning considers only objects named by superseded manifests and keeps every object referenced by the current and fallback generations. An interrupted upload can leave an unreferenced object. Sync verifies newly written objects by reading them back. Choosing to overwrite an existing backup also rechecks its existing objects before reusing them. A private fingerprint cache skips hashing unchanged PDFs. Practice SQLite is copied after a successful truncating WAL checkpoint on its owner thread or under closed-connection admission control.

The [mobile backup service](../src/platform/mobile/backup-service.ts) stages preference projections and [IndexedDB snapshots](../src/platform/mobile/durable-backup.ts) outside the live workspace. Each marked session exports all eight pi-durable stores in one read transaction. The metadata allocation counters avoid repeat exports during the same process. While sessions are deferred, a local activity check schedules a new sync on settlement. Editing and Stop controls remain available during uploads. The writer stages mutable files, retries concurrent changes and skips publication when the inventory matches the prior generation. The mobile router schedules sync after successful mutations, terminal progress, UI preference changes and the completed paper pause flush.

Restore downloads to private staging, enforces the [path policy and limits](../android/app/src/main/java/com/yapexam/app/nativebridge/BackupPathPolicy.kt), checks sizes, digests, PDF headers, database integrity, metadata identities, preference types and IndexedDB snapshot structure. The router refuses concurrent work and quiesces the session and Practice stores. A private filesystem journal, `yapexam-restore-journal.json`, protects the directory swap. A separate WebView undo database holds the prior session snapshots and allowlisted localStorage values. Both recovery paths use the same committed restore ID. Startup resolves the journal before opening the workspace and the WebView undo record before mounting the renderer. Successful restore reopens every store through a WebView reload.

Restore merges only analysis preferences into local settings. Android removes `pluginRoleOverrides` from staged subject files before hashing and uploading them. After verifying incoming files, restore discards incoming plugin assignments and carries over local assignments only for matching subject IDs. The backup allowlist excludes credentials, native authorization data, provider configuration and routing, executable plugins and plugin configuration, logs, locks, thumbnails, render caches and picker staging. The live workspace remains `filesDir/yapexam-v3`. Native backup staging, restore staging and rollback copies are siblings of that directory. Schema backup accepts a lowercase alphanumeric initial character and up to 63 additional lowercase alphanumerics, underscores or hyphens. A local Markdown schema outside that format stops sync and reports the naming requirement.

## Browser target

The [web entry](../src/platform/web/main.ts) shares the Android build's shims, application router, renderer and IndexedDB analysis runtime. Vite web mode emits relative URLs under `dist-pages/app/`. PDF range requests resolve from [browser storage](../src/platform/web/workspace.ts) before network dispatch. Same-origin application assets use static GETs. HTTPS provider traffic omits browser credentials, refuses redirects and retains the shared request admission and cancellation checks.

A Web Lock limits access to one tab. The workspace uses transactional IndexedDB records with Blob contents. Staged file picks, provider records and credential files stay in memory. Practice uses [sql.js](../src/platform/web/practice.ts) with serialized store access, saving a full SQLite snapshot on mutation or transaction commit and reopening the previous snapshot if persistence fails. Large libraries can be expensive on phones. The [bundled sample](../src/platform/web/sample.json) contains two synthetic PDFs and their completed analysis snapshot. Installation is restricted to an empty library and publishes the staged subject after the snapshot imports.

Browser storage is scoped to the origin. All projects hosted at the same GitHub Pages hostname share that boundary. Deploy on a dedicated origin for separation from other projects. Changing hostnames also changes which local data is visible.
