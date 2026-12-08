# Documentation map

Authority: [master spec](../master-spec.md) → applicable owner decisions →
[Phase 3 shipped contract](phase3.md#phase-3-runtime-contract) → supporting documents.
The v5.x Unified Vision directive supersedes the v4.x hybrid architecture and campaign instructions.
Amend the spec before dependent code (rule 19).

## 1. Current base version

**Status: complete, as declared by the owner on 2026-12-04.** No active phase
or gate sequence remains. Future work is scoped by individual requests.
Completion is not a claim that every historical acceptance target passed.

| Document | Purpose |
|---|---|
| [AGENTS.MD](../AGENTS.MD) | Working agreement, security and validation rules |
| [Master spec](../master-spec.md) | Primary product and architecture contract; §23 records base completion and limits |
| [Session heatmap plan](session-heatmap-plan.md) | Home wordmark and local session calendar, lifecycle and settings contract |
| [Architecture](architecture.md) | Guide to the current desktop application |
| [ChatGPT plan provider](chatgpt-plan-provider.md) | Local OAuth, provider compatibility and Steps 2–3 role dispatch; offline verification and a one-page live Vision check |
| [Pi upgrade, model picker and ChatGPT Vision plan](pi-upgrade-chatgpt-vision-plan.md) | v5.65 implementation and verification record: 1.8.0 runtime, SQLite rehearsal, Vision stream repair and Pi catalog alongside custom providers; release gates recorded separately |
| [Pi provider authentication plan](pi-provider-auth-plan.md) | Approved; first slice implemented: 43-factory inventory, protected native store, explicit OpenRouter key and Formatter only. Remaining OAuth, key/cloud and image/grade routes blocked pending validation. |
| [Manual answer-scheme repair plan](manual-scheme-repair-plan.md) | First-release implementation and acceptance: question menu, continuous selection, editable preview and reversible correction |
| [Handwritten answers plan](handwritten-answer-plan.md) | Selected-question-box-only handwriting, composer-side Write Mode, cancellable literal Vision transcription and revision-checked single-unit grading. All three milestones implemented; see plan for offline validation and manual acceptance limits. |
| [Practice saved questions plan](practice-plan.md) | Independent question cards, review, grading and deletion lifecycle; core implementation and offline baseline verified; see remaining acceptance gaps |
| [Question-paper mark fallback plan](question-mark-fallback-plan.md) | Approved implementation and acceptance: recover missing maxima and enforce printed Roman-part allocations within one answer box |
| [Schema editor](schema-editor-plan.md) | Implemented settings and source-preserving notebook editor; acceptance record |
| [Schema simplification](schema-simplification-plan.md) | Authorized breaking single-language Markdown schema redesign; A–F implemented; release acceptance open; see [verification record](schema-simplification-implementation.md) |
| [Model selection and visual grading v3](model-selection-and-visual-grading-plan_3.md) | Owner-authorized isolated implementation; offline validation required; no live calls |
| [Marking-scheme redesign plan](marking-scheme-redesign-plan.md) | Approved and implemented minimal Vision envelope, verbatim Markdown stitching and semantic Grader; [offline validation](marking-scheme-redesign-validation.md) ready for owner review; live gate not authorized |
| [Two-lane analysis plan](../two-lane-analysis-plan.md) | Owner-approved two-slot Vision scheduling, bounded rasterization and recovery verification |
| [Two-lane verification](two-lane-analysis-verification.md) | Offline timing, recovery and departure results for spec v5.46 |
| [Rasterizer upload plan](../rasterizer-upload-plan.md) | Exact-white local analysis and isolated WebP trial; paid gate separate |
| [Rasterizer upload verification](rasterizer-upload-verification.md) | Offline local blank, WebP benchmark and departure evidence for v5.47 |
| [Minimized-window bitmap verification](bitmap-stall-verification.md) | Terengganu two-slot timeout reproduction, offline render timings and departure checks for v5.51 |
| [YapExam rebrand plan](yapexam-rebrand-plan.md) | Implemented app rename, fresh profile and offline verification; checkout reassociation outstanding |
| [Five-paper offline failure audit](benchmark-offline-audit.md) | v5.50 predecessor classification, scheme evidence, diagram grading and offline verification limits |
| [Live corpus acceptance](live-corpus-acceptance.md) | Live Vision/Formatter/Grader results, source audits, retry fixes and coverage boundaries (no speech) |
| [Live testing bug log](bug-log.md) | Owner-reported bugs and UI issues awaiting investigation and fixes |
| [Settings → Debug consolidation](cos-debug-integration-plan.md) | Owner-approved renderer-local Debug tab and four independent preferences; implementation authorized in v5.87; verification recorded in the plan. CoS integration excluded. |

## 2. Historical evidence and decisions

| Document | Purpose / status at closeout |
|---|---|
| [Phase 1](phase1.md) | Electron foundation, provider/session setup and durable recovery |
| [Phase 2](phase2.md) | PDF viewer and validation baseline; owner-approved 2026-12-03 |
| [Phase 3](phase3.md) | Vision contract, verification, decisions §§0–46 and archive index |
| [Phase 4 plan](phase4-plan.md) | Completed simplified plan |
| [Phase 4 progress](phase4-progress.md) | Final regressions and owner-reported live pass; approved 2026-12-03 |
| [Phase 4 decisions](handoff/decisions.md) | Owner decisions §§47–54 |
| [Phase 4 verification](handoff/phase4-verification.md) | Historical offline evidence at `27fc8a0`; Linux only |
| [Original Phase 4 plan](handoff/phase4-original-plan.md) | Superseded plan retained for provenance |
| [Phase 5 plan](phase5-plan.md) | Owner-approved 2026-12-03; offline PASS; live grading unverified |
| [Phase 6 plan](phase6-plan.md) | Owner-approved 2026-12-03; offline review and appearance checks PASS |
| [Phase 8 plan](phase8-plan.md) | Historical hardening checks: offline PASS with software frame-time miss; phased roadmap retired by base completion |

Non-SPM acceptance (former Phase 7) was deferred, not implemented or verified
as a complete workflow. The historical documents are reference records; their
old instructions to stop or proceed between gates no longer govern future work.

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

- **Never silently rewrite history.** A historical report stays as written; corrections go in a new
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
  snapshot like `/tmp/spm-3c-final.*`. `AGENTS.MD` requires disposable files to be removed when a task
  finishes, so the path is gone while the measurement it records stands. Do not re-check such a
  path or treat its absence as a discrepancy.
