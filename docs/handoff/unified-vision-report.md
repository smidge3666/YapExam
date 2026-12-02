# Unified Vision implementation checkpoint

**Disposition:** requested refactor and offline checks pass in the working tree. This is not a Gate 5 acceptance verdict.

Main admits one selected physical page at a time, question slot first. Renderer IPC carries the displayed page PNG, not PDF text or points. The Vision task loads the role prompt and only the immediately adjacent committed same-slot context. Page success/failure and terminal task state commit together. A session-scoped unit projection retains question fragments in page order, both printed mark sources and scheme criteria. Family totals stay separate; the overlay uses only the first question box. Complete coverage plus any of the four drift flags yields suspicious; incomplete coverage stays unknown.

New analysis storage is `analysis-v5.sqlite`, so a v4.x `session.sqlite` is never resumed, migrated or overwritten. Historical reports remain evidence for their original builds.

| Offline check | Result |
|---|---|
| `npm test` | 399 passed, 35 files. Includes parser/cap and stitching tests, partial coverage, schema re-tag, real SQLite reopen/context checks and local HTTP provider seam. |
| `npm run typecheck` | Both TypeScript projects passed. |
| `npm run build` | Main, preload and renderer built. |
| `node scripts/gate-3b-i-kill-driver.mjs mid-call --pages 1-4` | Built Electron app, loopback provider. SIGKILL after one commit with one request in flight. Reopened stopped; same run ID, seven new calls, 8/8 committed, zero committed-page resends. |
| `node scripts/gate-3b-i-kill-driver.mjs --offline-lifecycle` | Actual UI Stop/Continue, same-run completion; schema re-tag with zero new calls. 20/20 dual-viewer Close cycles released workers, SQLite handles and overlay DOM. Slot removal preserved evidence and hid stale overlay. Analysed-session Delete succeeded. Active Close waited for the held call without sending the next page. |

Limitations: synthetic PDFs and a loopback model, not a printed-source comparison. SIGKILL was resumed via the start IPC; the separate Stop/Continue check used the UI. Lifecycle results are for the tested host, not a Windows file-locking claim. No external provider was called. Real Biologi/Sejarah accuracy and owner acceptance are outstanding.
