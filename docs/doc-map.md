# Documentation map

Authority: [master spec](../master-spec.md) → applicable owner decisions →
[Phase 3 shipped contract](phase3.md#phase-3-runtime-contract) → supporting documents.
The v5.x Unified Vision directive supersedes the v4.x hybrid architecture and campaign instructions.
Amend the spec before dependent code (rule 19).

## 1. Active and completed records

| Document | Purpose / status |
|---|---|
| [AGENTS.MD](../AGENTS.MD) | Working agreement, security, approval and reporting rules |
| [Master spec](../master-spec.md) | Primary product and architecture reference |
| [Phase 1](phase1.md) | Complete: Electron foundation, provider/session setup and durable recovery |
| [Phase 2](phase2.md) | Complete and owner-approved 2026-12-03: PDF viewer and validation baseline |
| [Phase 3](phase3.md) | Closed: current Vision contract, verification, decisions §§0–46, deferred work and historical evidence index |
| [Architecture](architecture.md) | Cross-phase guide to the current shipped desktop application |
| [Phase 4 plan](phase4-plan.md) | Completed simplified plan; Phase 4 owner-approved |
| [Phase 4 progress](phase4-progress.md) | Closed: final regressions and owner-reported live pass, approved 2026-12-03 |
| [Phase 4 decisions](handoff/decisions.md) | Owner decisions §§47–54; closure, no agent live authorization |
| [Phase 4 verification](handoff/phase4-verification.md) | Historical offline 4d evidence at `27fc8a0`; Linux only |
| [Original Phase 4 plan](handoff/phase4-original-plan.md) | Retained for provenance; superseded where the simplified plan differs |
| [Phase 5 plan](phase5-plan.md) | Closed and owner-approved 2026-12-03; all offline gates PASS; live grading verification not established |
| [Phase 6 plan](phase6-plan.md) | Closed and owner-approved 2026-12-03; both gates and appearance extension offline PASS |

## 2. Record — evidence from a finished gate

Phase 1–3 records are consolidated above. The full original reports, audits, prompts,
and detailed progress history are recoverable from Git at `1031994903c5073b8502234bffcc65a1556c7fe6`.
The [Phase 3 archive index](phase3.md#archive-index) records the exact original paths.
No historic failure or limitation is waived by consolidation. Phase 4 verification is separate; its final owner approval and remaining measurement limits are recorded in the Phase 4 progress file.

Runtime Markdown under [resources/agents](../resources/agents) and
[resources/schemas](../resources/schemas) is not historical documentation. Keep it intact.

## 3. Where things live in the code

Not documentation, listed here so a new session does not have to search:

- `src/shared/` — the IPC contract, shared types, error codes. The one place both processes agree.
- `src/app/main/` — filesystem, providers, subjects/sessions, `schema-service.ts`, IPC handlers.
- `src/app/main/analysis/` — the pipeline: page task, parsers, runners, prompts, pairing.
- `src/app/renderer/` — React shell (`ui/`), PDF viewer (`pdf/`, `ui/PdfViewer.tsx`), `i18n.ts`, `storage.ts`.
- `resources/` — the bundled Markdown the app reads at runtime: role prompts and schemas.

## 4. Conventions worth knowing before editing a doc

### Test temp directories: use the tracked helper, never bare `mkdtemp`

Every suite that needs a disposable `userData` or fixture directory must use
`src/app/main/test-support/temp-dirs.ts`:

| Need | Use | Cleaned by |
|---|---|---|
| A directory for one test | `trackTempDir(prefix)` | global `afterEach` |
| A fixture shared by a whole file | `trackTempDirForSuite(prefix)` or `trackTempDirSync(prefix)` | global `afterAll` |

A bare `mkdtemp` leaks. Twenty-six suites did it, one `npm test` run left ~200
directories and 40+ MB behind, and 413 had accumulated before it was noticed.
`AGENTS.MD`'s "remove temp files" rule is unenforceable while a suite can forget, so
tracking is central and `temp-dirs.test.ts` fails if the sweep is disabled. Standalone smoke
and Phase 2 scripts use [`scripts/test-electron.mjs`](../scripts/test-electron.mjs) to contain the
Electron profile and Chromium process temp files in one root and remove it after child shutdown.

### Documentation conventions

- **Never silently rewrite history.** A gate report stays as written; corrections go in a new
  report or a decision entry.
- **Status lines say what is true now.** If a document's header claims a status that has moved on,
  fix the header in the same commit that changed the truth.
- **Spec first.** If behaviour must change in a way the spec does not describe, amend the spec (and
  bump the version) before writing the code.
- **Record the rejection.** A decision entry that lists only what was chosen loses the argument
  that was had; record the alternative that was rejected and why.
- **Keep this map true.** It is the first thing a new session reads, so a document added, split,
  retired or moved must be reflected here **in the same change** — including a new file in
  `docs/handoff/`, and including a file that moves between the active and record sections.
- **Temp-directory snapshots in reports are history.** A gate report may cite a disposable
  snapshot like `/tmp/spm-3c-final.*`. `AGENTS.MD` requires temp files to be removed when a phase
  finishes, so the path is gone while the measurement it records stands. Do not re-check such a
  path or treat its absence as a discrepancy.
