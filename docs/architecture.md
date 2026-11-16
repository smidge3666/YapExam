# Architecture

Phase 1 and Phase 2 architecture. Later phases add to this file; no future worker or grading API is stubbed here.

## Process split

Phase 2 adds an instance-scoped PDF.js core viewer in the renderer. Main registers the privileged `question://` protocol, restricted to validated subject/session IDs and the fixed `question.pdf`/`scheme.pdf` slots; it serves byte ranges so large PDFs do not cross IPC as a whole-file ArrayBuffer. The worker, cMaps, standard fonts, and wasm are bundled locally. The question viewer is always mounted; the marking-scheme viewer mounts lazily as an independent instance and is destroyed when closed. The two viewers scroll independently.

```
Electron main (Node 24, ESM)                    Renderer (Chromium, sandboxed)
├── durable/load.ts   ← ONLY module that        ├── React 19
│     imports pi-durable (dynamic import)       ├── no Node access
├── durable/workspace.ts                        ├── no filesystem access
├── providers/  (keys via safeStorage)          ├── window.harness (preload)
├── subjects/   (folder CRUD)                   └── talks only through IPC
├── sessions/   (PDF copy in two explicit slots; no inference)
├── schemas/    (list files, never parse)
└── ipc/        (validate, dispatch, notify)
```

**Security defaults (non-negotiable):**

| Setting | Value | Why |
|---|---|---|
| `nodeIntegration` | `false` | Renderer must not reach `node:*` or `fs`. |
| `contextIsolation` | `true` | Preload and page share no object graph. |
| `sandbox` | `true` | Renderer runs in the OS sandbox. |
| `webSecurity` | `true` | No cross-origin relaxation. |
| `allowRunningInsecureContent` | `false` | — |
| `nodeIntegrationInWorker` / `InSubFrames` | `false` | — |
| Navigation | blocked | `will-navigate` + `will-attach-webview` denied; new windows denied. |
| CSP | set in main via `onHeadersReceived` | `default-src 'self'`; no `unsafe-eval`; `worker-src 'self' blob:`; `connect-src question:`; `wasm-unsafe-eval` only for PDF.js WebAssembly. |
| Remote module | not used | Removed from Electron; never reintroduced. |

Preload exposes **only** the channels in `src/shared/ipc.ts`. It does not expose
`ipcRenderer`, and it validates that the channel is in `INVOKABLE_CHANNELS`
before forwarding, so a compromised renderer cannot invent a channel.

## userData layout

```
<userData>/                              e.g. ~/.config/spm-harness (Linux)
├── providers.json                       provider metadata — NO keys
├── settings.json                        universal role routing
├── keys/
│   └── <providerId>.bin                 safeStorage-encrypted key blob
├── subjects/
│   └── <subjectId>/
│       ├── subject.json                 name, medium, schema, subject model selections
│       └── sessions/
│           └── <sessionId>/
│               ├── session.json         manifest: name, both PDFs, hashes
│               ├── question.pdf         copied, never referenced in place
│               └── scheme.pdf           copied, never referenced in place
├── schemas/                             user-authored schema .md files
└── logs/
    └── main.log                         structured JSONL, redacted
```

### Why the split

| Data | Home | Reason |
|---|---|---|
| Provider metadata | `providers.json` | Needed before any Harness opens (to build the model catalog). Host config, not conversation state — spec §20 makes routing the host's job. |
| Provider keys | `keys/*.bin` | Separate file per provider so deleting a provider deletes its secret in one unlink, and so a corrupted key never takes the metadata with it. Encrypted with `safeStorage`. |
| Subject settings | `subject.json` | Read on every session open; stores medium, schema, and subject-curated model selections. Universal role routing lives in `settings.json`. |
| Session manifest | `session.json` | Describes **files on disk** (which PDFs, their hashes, the pairing verdict). That is filesystem truth, not conversation state. |
| Conversation / task / grading state | `sessions/<id>/session.sqlite` | **Phase 3.** The Pi Durable Session, one per session, opened on demand. Not created in Phase 1. |

The manifest/harness split is deliberate and avoids a migration: the manifest
answers "which files are these", the harness answers "what work was done". A
PDF's hash belongs in the former; a grader's judgment belongs in the latter.

### Invariants

1. **One main process per `userData` directory.** Pi Durable documents "no
   cross-process locking" (§4A.7). Enforced with a lock file at startup; a second
   instance focuses the first and exits.
2. **Nothing outside `userData` is written.** PDFs are copied in, never moved or
   edited in place. The user's original file is untouched.
3. **IDs are opaque and path-safe.** Generated as UUIDv4 hex with no dashes;
   validated against `/^[0-9a-f]{32}$/` before any path join. This is the only
   thing standing between a crafted ID and path traversal.
4. **No key ever leaves main.** Not in `providers.json`, not over IPC, not in a
   log line, not in an error message.
5. **Every write is atomic.** `writeFile` to `<name>.tmp` then `rename`. A killed
   process leaves either the old file or the new one.

## IPC contract

Defined once in `src/shared/ipc.ts`; both sides import it.

**Every call resolves with `Result<T>` — nothing rejects across the bridge.** A
rejected promise loses the error shape (message, code, retryability) and forces
the renderer to guess. Errors are values here.

```
renderer ──invoke(channel, request)──► main
                                        ├─ validate request shape
                                        ├─ run handler
                                        ├─ on failure: log + push notification
                                        └─ return { ok, value | error }
```

Failure handling is centralised: a handler that throws is caught once, logged
once, and surfaced as a toast **and** a log line (spec §22.14) — no handler
writes its own error UI.

### Channel list (Phase 1)

| Channel | Request | Response |
|---|---|---|
| `app:bootstrap` | — | `Bootstrap` |
| `provider:list` | — | `ProviderSummary[]` |
| `provider:save` | `ProviderInput` | `ProviderSummary` |
| `provider:delete` | `{ providerId }` | — |
| `provider:test` | `ProviderProbe` | `ProviderTestResult` |
| `provider:models` | `{ providerId }` | `DiscoveredModel[]` |
| `subject:list` | — | `Subject[]` |
| `subject:create` | `{ name, settings }` | `Subject` |
| `subject:updateSettings` | `{ subjectId, settings }` | `Subject` |
| `subject:rename` | `{ subjectId, name }` | `Subject` |
| `subject:delete` | `{ subjectId }` | — |
| `session:list` | `{ subjectId }` | `SessionSummary[]` |
| `session:pickPdf` | `{ slot }` | `{ path, fileName, bytes } \| null` |
| `session:create` | `CreateSessionInput` | `SessionSummary` |
| `session:delete` | `{ subjectId, sessionId }` | — |
| `schema:list` | — | `SchemaRef[]` |
| `notify:dismiss` | `{ id }` | — |
| `renderer:log` | `PdfRendererLog` | — |
| `notify:push` | *(main → renderer)* | `AppNotification` |

**Channels that must never exist:** anything returning a key, anything accepting
an arbitrary writable path, anything accepting a shell command, anything
executing model output.

## File explorer and settings

The primary shell is a file explorer. The sidebar contains only the Subjects tree:
subjects are folders and Sessions are child folders. There is no Providers item in
the explorer navigation, and there is no "Workspace" navigation label.

The gear icon at the bottom of the sidebar opens Settings. Settings contains
Appearance, Providers, and future administrative sections such as Team.

Subjects and sessions are local filesystem objects. They remain writable with zero
providers. Provider configuration is required only for model-backed work, not for
creating folders or importing PDFs.

## Window chrome (v3.7)

The window is frameless (`frame: false`). The renderer draws the title bar, which
is also the drag region (`-webkit-app-region: drag`); interactive children opt out
with `no-drag`. Controls are macOS-style traffic lights on the right
(owner preference over the native macOS left placement), ordered left to right as
**minimise · full-screen · close**, so the red close control is the outermost
element. The bar holds only the product name and placeholder logo mark at top
left — which doubles as the link back to the welcome screen — and those three
glyphs at the right; the space between them is empty by design. The sidebar no
longer repeats the brand. Each is a dedicated IPC channel handled in main:

| Channel | Request | Response |
|---|---|---|
| `window:close` | — | — |
| `window:minimize` | — | — |
| `window:toggleFullScreen` | — | `{ fullScreen }` |

The channels are window-scoped: no window id, bounds, URL, or path is accepted,
and the renderer never receives a `BrowserWindow`. Escape leaves full-screen so a
frameless window cannot trap the user. Phase 2 uses macOS ordering and glyphs on
every platform; per-platform chrome is a later refinement.

Viewer controls live in the question-paper view itself, not in the window chrome.
The question viewer's toolbar holds the page indicator, zoom, and marking-scheme
toggle; the session **Close** button sits at the right end of that same toolbar.
A footer strip across the bottom-left of the question pane holds the session's
**Delete session** action. The window chrome never carries viewer controls.

> Superseded in part by v3.7: the standalone viewer toolbar was removed and the
> page indicator and zoom moved into the window chrome. See §8 of the spec.
> The footer **Delete session** strip is current.

## Welcome screen (v3.8)

The launch view is `welcome`, not `explorer`. It shows an eyebrow, a one-line
purpose statement, a **Recent sessions** section, and a Subjects list that jumps
to the explorer for the chosen subject. The recent-sessions section is a
documented placeholder: Phase 2 records no recent-session data, so it renders
three dimmed slots (`aria-hidden`) plus the note "Sessions you open will be listed
here." Adding real data means a new main-process query and IPC channel — not
renderer-side scraping.

## Explorer interaction (v3.9)

Each subject folder row has three separate affordances: the chevron on the left
expands/collapses the folder, the **folder name selects that subject** and shows
it in the main view, and the trailing `＋` opens the new-session dialog for that
folder. Session rows select a session. The v3.7 "inert folder name" rule was
reversed at the owner's direction because selecting a subject by clicking its name
is the expected file-explorer behaviour.

## Appearance

The default shell uses a flat neutral theme, not a decorative gradient. Appearance
settings expose accent, background, panel, text, and muted colors. They are local
UI preferences and do not affect the durable state, schemas, or grading behavior.

## Removed Phase-1 read-only workspace gate

The earlier contract made the whole workspace read-only with zero providers. That
was incorrect for the file-explorer model and is superseded by the decisions in
`master-spec.md` §7, §20, and §22: providers live in Settings and are not required
for local subject/session CRUD. Model-backed operations may still require a
configured provider when those operations are implemented.
