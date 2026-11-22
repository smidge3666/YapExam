# Desktop foundations

Phase 1 built the Electron shell, local explorer and provider configuration; Phase 2 added the PDF viewer. This is the short guide to those foundations. The [master spec](../master-spec.md) is authoritative. For analysis and pairing, see the [Phase 3 contract](phase3-contract.md); for reproduction and upgrade checks, see [validation](foundation-validation.md).

## Process boundary

- **Main** owns filesystem access, credentials, provider requests, SQLite, the PDF protocol and validated IPC handlers. The React **renderer** is sandboxed, context-isolated and has no Node or filesystem access. **Preload** exposes only the typed allowlist in [`src/shared/ipc.ts`](../src/shared/ipc.ts), not raw `ipcRenderer`. Failed operations return a structured result and surface a safe notification and log entry.
- Keep web security on; no Node integration, insecure content, arbitrary navigation or new windows. The production PDF.js allowances are local `question:` connections, `blob:` workers and `wasm-unsafe-eval` for WebAssembly, **not** general `unsafe-eval`. See spec §4A.9 for the exact boundary.
- Pi Durable loads through [`src/app/main/durable.ts`](../src/app/main/durable.ts), a lazy ESM boundary. ESM static imports worked in the spike, but CommonJS could not load the Chord `context` subpath. The SQLite adapter uses experimental `node:sqlite` (Node ≥ 22.19). The verified versions and recovery procedure are in [validation](foundation-validation.md#pi-durable-recovery).

## Local storage and sessions

```text
userData/
  providers.json                 provider metadata; no plaintext secrets
  settings.json                  global role routing
  keys/<providerId>.bin           safeStorage blobs
  schemas/*.md                    user schemas shadow bundled files by stem
  logs/main.log                   redacted JSONL
  subjects/<subjectId>/
    subject.json                  medium, schema, model selections and overrides
    sessions/<sessionId>/
      session.json                copied file metadata and pairing summary
      question.pdf
      scheme.pdf
      session.sqlite              Phase 3 Durable state, opened on demand
      agent-log.jsonl             Phase 3 task lifecycle log
```

One main process owns a `userData` directory. IDs are validated 32-character lowercase hex before path construction. JSON writes use a temporary file and rename. The OS picker keeps source paths in main and returns slot-bound selection tokens. On creation the store checks both explicit slots, extension, PDF signature, size (non-empty, at most 200 MiB) and that the selections are different files. It copies them to fixed names, then writes the session manifest with file sizes and SHA-256 hashes. Originals are never modified or removed. Session and subject deletion is immediate, with the consequence shown before the click; tear down viewers and the open Harness before removing local copies. Windows file locking is not yet verified.

The slot choice is authoritative. Phase 2 left pairing `unknown`; Phase 3 derives it from committed content in the selected range, never from filenames. The analysis manifest is authoritative, and `session.json` carries a summary mirror. See contract §§10 and 16c–16d for staleness, partial coverage and mismatch rules.

## Providers, schemas and shell

The explorer and PDF imports work with zero providers. The Settings gear opens Appearance, Providers and Models; Recent sessions is a placeholder, not a history store. App language is separate from the subject's BM/DLP medium.

Providers and models have no hardcoded defaults. Main discovers OpenAI-compatible models via `/models` (15 s timeout, no redirects); manual IDs can be configured without discovery. Treat missing metadata as unknown and do not log raw provider bodies. Provider summaries expose `hasKey`, not stored secrets. A blank update (`apiKey: null`) keeps the existing key. Electron's async `safeStorage` is used; Linux `basic_text` is flagged as weak. Model and thinking settings are separate; runtime routing uses the **subject override → global assignment → unassigned** rule. **Use global** clears the override. For Vision, warn if discovery reports no image input; unknown capability is allowed. See spec §20 and contract §14 for current routing and thinking details.

Schemas are Markdown with YAML frontmatter and a prose body. User files under `userData/schemas/` take precedence over bundled `resources/schemas/`. Phase 1 merely listed names; Phase 3 parses the analysis fields and matches heading patterns line by line, without hardcoded sections. Schema errors block Analyze, not local CRUD. For the implemented subset and re-tagging, see contract §§15 and 16k; for the future full rubric format, see spec §16.

## PDF viewer

Main streams `question://id-<subjectId>/<sessionId>?slot=question|scheme` with HTTP Range. The renderer supplies no file path, and whole PDFs do not cross IPC. The viewer uses PDF.js core (`pdfjs-dist@6.5.438`) and a local worker, cMaps, standard fonts and WASM. The question viewer mounts when the paper is open; the scheme viewer mounts lazily, has its own worker and canvases, and scrolls independently. Its width is persisted. Switching or closing a session tears down each document, loading task, render jobs, observers and canvases. Errors use safe logs and toasts.

[`pdf-viewer-config.ts`](../src/app/renderer/pdf-viewer-config.ts) is the source for tunables, including a 700 px prefetch margin, 180 px release hysteresis, eight live canvases, 32 million aggregate canvas pixels, two concurrent renders and 75–200% zoom. A page is **released** only after it leaves prefetch plus hysteresis, not when it exits the viewport. Viewer margin is a separate preference (0–300 px, default 48 px). See the [viewer baseline](foundation-validation.md#pdf-viewer-regression-baseline) for measurements and open limitations.
