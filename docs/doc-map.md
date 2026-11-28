# Documentation map

Two kinds of file live in this folder, and confusing them costs a session: some documents
describe **what the code does now**, and some are **frozen evidence** of a past gate. Read the
first column to work; read the second only for provenance.

The authority order is: `master-spec.md` → `docs/handoff/decisions.md` → `docs/phase3-contract.md`
→ everything else. When two documents disagree, the earlier one in that order wins and the later
one is a bug (spec §22 rule 19: amend the spec before the code that depends on it).

## 1. Active — read these to do work

| File | What it is | When it is updated |
|---|---|---|
| [`../AGENTS.MD`](../AGENTS.MD) | Process rules: session start-up, gates, reporting, security, ambiguity. | When the working agreement changes. |
| [`../master-spec.md`](../master-spec.md) | **The authority.** Product, scope, stack (§4/§4A), shell (§6–§7), analysis (§9–§11), schemas (§16), grading (§18–§19), providers (§20), rules (§22), phases (§23). | Every time behaviour or a decision changes; version + changelog at the top. |
| [`phase3-progress.md`](phase3-progress.md) | Where work stopped: current state, step 0–7 checklist with commit hashes, open questions, deferred TODOs (D1–D3). | Before every report. |
| [`handoff/decisions.md`](handoff/decisions.md) | Binding owner decisions, in order, each with what was rejected and why. | When the owner decides something; recorded **before** the code that relies on it. |
| [`phase3-contract.md`](phase3-contract.md) | The implemented Phase 3 interfaces: schema parser (§15), error taxonomy (§16), durability, pairing, staleness, re-tagging. | When an implemented interface changes. |
| [`architecture.md`](architecture.md) | Short tour of the current build: process boundary, storage layout, providers, schema files, PDF viewer. | When the shipped structure changes. |
| [`phase3-prompt.md`](phase3-prompt.md) | The standing Phase 3 brief and its rules block. | When the owner changes the brief. |
| [`handoff/gate-4-handoff.md`](handoff/gate-4-handoff.md) | The brief Gate 4 was built to (solo build, validate, self-review). **Spent** — Gate 4 is done; keep for provenance, not as an instruction. | Once, when a gate is handed over. |
| [`learnharness-reference.md`](learnharness-reference.md) | The approved reference checkout and exactly which parts were taken, which were deliberately not. | When a new part of the reference is consulted. |

Runtime files that *look* like docs but are read by the model, not by a person: [`../resources/agents/vision.md`](../resources/agents/vision.md), [`../resources/agents/structure.md`](../resources/agents/structure.md) and [`../resources/schemas/*.md`](../resources/schemas). Editing them changes behaviour (or, for parked keys, deliberately does not).

## 2. Record — evidence from a finished gate

These describe the code **at their own commit**. They are not maintained, and reading them as a
description of today's behaviour will mislead. Keep them: the measurements, reproductions and
negative controls are the project's proof that a gate actually passed.

| File | Covers |
|---|---|
| [`phase3-gate1-report.md`](phase3-gate1-report.md) | Gate 1 result (PASS) on the probe. |
| [`phase3-probe-report.md`](phase3-probe-report.md) · [`phase3-closure-probe.md`](phase3-closure-probe.md) · [`phase3-closure-prompt.md`](phase3-closure-prompt.md) | Gate 1 probe history, the NO-GO findings and the closure run. |
| [`phase3-deepseek-retest.md`](phase3-deepseek-retest.md) · [`phase3-gpt-high-retest.md`](phase3-gpt-high-retest.md) | Model re-tests during the Gate 1 investigation. Both are annotated where they name the `checker` role as in-force configuration: that role was removed at spec v4.18 (decisions §32), and the annotation is how a frozen record stays honest without being rewritten. |
| [`handoff/gate-2-report.md`](handoff/gate-2-report.md) + [`audit-gate-2.md`](handoff/audit-gate-2.md), [`audit-gate-2-round2.md`](handoff/audit-gate-2-round2.md) | Gate 2 contract, its two audit rounds and the fix. |
| [`handoff/review-phase3-plan.md`](handoff/review-phase3-plan.md) | The independent review of the original gate plan. |
| [`handoff/gate-3a-report.md`](handoff/gate-3a-report.md) + [`review-gate-3a.md`](handoff/review-gate-3a.md) | Foundations: config, schema parser, prompt loader, Harness lifecycle, agent log. |
| [`handoff/gate-3b-i-report.md`](handoff/gate-3b-i-report.md) + [`review-gate-3b-i.md`](handoff/review-gate-3b-i.md) | Vision path, rounds 1–7 (deadline, admission, shutdown latch). |
| [`handoff/gate-3b-ii-report.md`](handoff/gate-3b-ii-report.md) + [`review-gate-3b-ii.md`](handoff/review-gate-3b-ii.md) | Digital/native path, rounds 1–6 (marks, geometry, routing). |
| [`handoff/gate-3c-report.md`](handoff/gate-3c-report.md) + [`review-gate-3c.md`](handoff/review-gate-3c.md) | Cross-page stitching, pairing, totals, unit/progress channels. |
| [`handoff/gate-3-doc-housekeeping-report.md`](handoff/gate-3-doc-housekeeping-report.md) | A documentation-only pass: which stale items were fixed. |
| [`handoff/gate-4-report.md`](handoff/gate-4-report.md) | Gate 4 (PASS, owner-approved): session screen, explorer status, question overlay. The box-frame retraction, the estimate channel, 5 self-found defects, and the full GPU/software × forced-cleanup/real-use overlay measurement matrix. |
| [`foundation-validation.md`](foundation-validation.md) | Phase 1–2 recovery rehearsal and the PDF viewer regression baseline (measurements). |
| [`pdf-initialization.md`](pdf-initialization.md) | The Phase 3 initialization *design* note. Superseded in places by the contract; read it for rationale, not for current rules. |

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
tracking is central and `temp-dirs.test.ts` fails if the sweep is disabled.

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
