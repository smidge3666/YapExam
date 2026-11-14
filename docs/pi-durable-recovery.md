# Pi Durable — pinned version & recovery rehearsal

**Status:** Phase 1 spike passed. This file is the record required by spec §6, §7 and §23 Phase 8.
Update it before **any** Pi Durable upgrade.

---

## 1. Pinned version

| Package | Version | Why pinned |
|---|---|---|
| `@earendil-works/pi-durable` | **1.5.2** (exact, no `^`) | Experimental. Upstream says "the API changes without notice between releases". |
| `@earendil-works/chord` | **1.5.2** (exact) | Must match pi-durable's internal copy; the host needs its `Context` type. |
| `@earendil-works/pi-ai` | **1.5.2** (exact) | Must match; the host builds the `Models` catalog. |

`package.json` uses exact versions and `package-lock.json` is committed. `npm ls @earendil-works/chord`
must show a single deduped 1.5.2 — a nested second copy means the host and the Harness disagree on
`Context` identity.

**Transitive constraint discovered during setup:** `@earendil-works/chord@1.5.2` declares an *optional
peer* on `react@19.3.0` exactly. The app therefore pins `react`/`react-dom` to `19.3.0`. Bumping React
alone produces `ERESOLVE` and, worse, can nest a second `chord` copy under `pi-durable`.

---

## 2. What the spike proved (gate 1)

Run: `node scripts/spike-gate.mjs` (writes findings to stdout, exit code 1 on failure).

| Step | Result |
|---|---|
| Dynamic `import("@earendil-works/pi-durable")` from ESM | ✅ loads |
| `openNodeSqliteStorage(file)` creates a real SQLite file | ✅ |
| `Harness.open(storage, { models, registry }, context)` | ✅ |
| `harness.root(context)` returns the root conversation | ✅ |
| Commit one application Document via `root.commit(tx => tx.doc(...))` | ✅ |
| Process killed with `SIGKILL` (no `close()`, no flush) | ✅ |
| Fresh process reopens the same file and reads the Document back | ✅ marker matched byte-for-byte |

Observed output:

```
write: {"ok":true,"mode":"write","marker":"spike-1794632941908","readBack":{...}}
read:  {"ok":true,"mode":"read","readBack":{"marker":"spike-1794632941908",...}}
assertion: { markerWritten: "spike-1794632941908", markerReadBack: "spike-1794632941908", matches: true }
```

The same write→SIGKILL→reopen cycle was also run **inside Electron 45.3.2 main** (not just Node) and
passed, so the recovery guarantee holds under the shell we ship.

### Why this matters for the design

- A `commit()` that resolved is durable *before* the renderer is told anything. Any UI state derived
  from a Document can therefore be treated as "already on disk" — no separate save path is needed.
- The kill was a real `SIGKILL`, not a graceful quit. A graceful `close()` would prove nothing.
- SQLite is opened in WAL mode with `synchronous = NORMAL` (package default): commits survive process
  crashes; the newest commit may be lost on power loss / host failure. Documented, accepted.

---

## 3. Load pattern in Electron main

**Spec §8/§22.6 says a static import of Pi Durable fails during Electron startup.** Measured on
Electron 45.3.2 / Node 24.22.2, that is only partly true:

| Main entry | Import style | Result |
|---|---|---|
| `.mjs` (ESM) | static `import` | **works** |
| `.mjs` (ESM) | dynamic `import()` | works |
| `.cjs` (CommonJS) | `require("@earendil-works/pi-durable")` | root export resolves |
| `.cjs` (CommonJS) | `require("@earendil-works/chord/context")` | **fails** — `ERR_PACKAGE_PATH_NOT_EXPORTED`; `chord`'s `./context` subpath has no `require` condition |

So the real constraint is *CommonJS cannot reach `chord`'s subpath exports*, not that Pi Durable is
broken in Electron. We keep the spec's prescription anyway, for three independent reasons:

1. It is what the spec mandates (§22.6), and the constraint may reappear on a future Electron.
2. `node:sqlite` is still flagged experimental and prints `ExperimentalWarning` on first load; a
   dynamic import keeps that off the startup path and lets us surface it as a startup diagnostic.
3. It gives one obvious seam for the pinned-version check and for the Phase-8 upgrade rehearsal.

**Implementation:** `src/app/main/durable/load.ts` is the only module that imports Pi Durable. It is
the single dynamic-import boundary; nothing else in main statically references the package.

---

## 4. Spec vs. package discrepancies

Recorded per the brief: where the spec's description disagrees with the package, the package wins.

| # | Spec says | Package actually does | Decision |
|---|---|---|---|
| 1 | §4: "SQLite via Pi Durable's storage backend". | SQLite is a *subpath adapter*: `openNodeSqliteStorage(path)` from `@earendil-works/pi-durable/storage/sqlite/node`, built on Node's `node:sqlite` (`DatabaseSync`). Requires Node ≥ 22.19. Emits an experimental warning. | Use the adapter. Record Node floor in `engines`. |
| 2 | §4/§13: "Pi native Judge API", `Judge::evaluate`, `JudgmentRequest`. | **No such export exists** in `pi-durable@1.5.2` or `pi-ai@1.5.2`. Neither package exports anything named Judge, JudgmentRequest, or evaluate-with-probabilities. | Out of scope for Phase 1. Flagged for Phase 5 (§7 below). Do not stub. |
| 3 | §5/§13: the Harness supplies durable execution; the host supplies models. | Accurate, but the host also needs a **`Context`** from `@earendil-works/chord/context` — a package the spec never names. | `chord` added as a direct, exactly-pinned dependency. |
| 4 | §13: "Documents are typed JSON records with revision history." | `defineDoc` requires an explicit `scope` (`session` / `conversation` / `task`), `history` (`latest` / `rewindable`), `fork` policy, and a mandatory `checkpointWhen()` policy. There is no default. | Every app Document declares all four explicitly. |
| 5 | §7: "Session is a Pi Durable Session." | Correct: `Harness extends Session`; `Session` is the commit stream. `Harness` adds scheduling, `resume()`, `root()`. | Session = one SQLite file. `Harness.open` per open session. |
| 6 | §8: static import "fails during Electron startup". | Only the CommonJS path fails, and only for `chord` subpaths. ESM static import works. | Keep dynamic import (see §3), note the real cause. |
| 7 | §20: "encrypted at rest with the OS keychain". | Electron `safeStorage` on Linux can silently fall back to `basic_text`, which encrypts with a **hardcoded** password — obfuscation, not protection. | Detected at runtime and surfaced in the UI. See §5. |

---

## 5. `safeStorage` behaviour (provider keys)

Measured on this machine (Linux, GNOME): `getSelectedStorageBackend() === "gnome_libsecret"`,
`isEncryptionAvailable() === true`, encrypt/decrypt round-trips.

Two caveats now baked into the provider layer:

1. **`basic_text` is not encryption.** If the backend is `basic_text` (no keyring, headless, some
   distros), keys are recoverable by anyone who can read the file. The provider screen displays a
   warning in that case rather than claiming the key is protected.
2. **The sync API is deprecated in Electron 45.** `encryptString` / `decryptString` /
   `isEncryptionAvailable` all warn. We use the async pair (`encryptStringAsync`,
   `decryptStringAsync`, `isAsyncEncryptionAvailable`) exclusively. `decryptStringAsync` also returns
   `shouldReEncrypt`, which we honour so a rotated keyring key re-encrypts on next save.

---

## 6. Recovery rehearsal procedure (mandatory before any upgrade)

```
1. npm ls @earendil-works/chord        # exactly one 1.5.2, deduped
2. node scripts/spike-gate.mjs         # write → SIGKILL → reopen → read
3. Launch the app, create a subject + session, add a provider, quit with SIGKILL
4. Relaunch: subject, session, PDFs, provider entry and discovered model list must all be present
5. Only then bump the version, and repeat 1–4
```

**Roll-forward only.** Per spec §21, a storage-format change makes older builds unable to read newer
files. Never downgrade a user's `userData` directory.

---

## 7. Open items handed to later phases

- **Judge API (Phase 5):** the primitive the spec describes does not exist in the pinned packages.
  Phase 5 must either find the real package/version that ships it, or the spec must be amended to
  describe the actual grading primitive. Do not build a stub that pretends it exists.
- **`pi-listen` (Phase 4):** not installed, not verified. Same treatment — confirm the package exists
  and its API before Phase 4 starts.
- **PDF.js (Phase 2):** not installed. Deliberately absent from Phase 1 dependencies.
- **Multi-process storage safety:** the package documents "one process writes a storage at a time; no
  cross-process locking" (SQLite file locks make a read-only second opener safe, JSONL does not). One
  Electron main process per `userData` directory is therefore an invariant, not an accident.
