# Phase 1 — Electron foundation

**Status: complete.** The recovery gate was satisfied before Phase 2 (spec v3.1).
The [master spec](../master-spec.md) and [current architecture](architecture.md) govern ongoing changes.

## Delivered

Electron main/renderer/preload shell, local subject/session explorer, fixed-slot PDF import and copying,
provider configuration with connection testing and model discovery, main-owned credential storage,
and the pinned, dynamically loaded Pi Durable foundation. Local CRUD does not depend on a provider.
See the shared architecture for current process, storage and provider boundaries.

## Pi Durable recovery

`@earendil-works/pi-durable`, `@earendil-works/chord` and `@earendil-works/pi-ai` are exact-pinned at **1.5.2**. Chord must resolve once; two copies can disagree on `Context` identity. The pinned Chord peer constraint also requires React 19.3.0. See spec §§4A.1–7 for verified package findings; future voice/grading work should use §§4A.3–3b rather than assuming an installed voice extension or a `Judge::evaluate` API.

```sh
npm ls @earendil-works/chord
node scripts/spike-gate.mjs
```

The Phase 1 spike committed a marker, killed the writer with `SIGKILL` (no graceful close), and matched the marker after reopening SQLite in a fresh process. The exercise passed both in Node and inside Electron 45.3.2 main. This is **process-crash** evidence, not a power-loss guarantee (WAL, `synchronous=NORMAL`) or an exactly-once guarantee for external calls.

Before upgrading, run the spike and rehearse app reopen on disposable data with a subject, session PDF copies and provider configuration. Verify they survive, then repeat with the candidate pins and check the dependency tree again. Rehearse recovery of actual in-flight tasks and committed documents for the deployed feature; Phase 3's analysis kill/resume evidence is in the [Gate 3c report](phase3.md#archive-gate-3c-report). Keep a backup and migrate forward only: do not run an older build on upgraded `userData`. Update this record and spec §4A when upgrading.

**Required desktop grading check (Phase 8):** On both the current pins and any proposed candidate, build the app and run `node scripts/phase5-offline.mjs --gate-8a` on an isolated Linux display with loopback networking. It uses its own disposable profile. Require both witnessed kills: after dispatch without a reply, and after the grade commit before acknowledgement. On reopen verify saved wording, marks and evidence, zero automatic requests, Continue for untouched answers only and explicit Retry for an uncertain request. The marker spike alone is not sufficient. For the separate upgrade-in-place check, back up a closed profile and use separate copies for the two builds; restore the untouched backup to roll back. Record the tested pins and platform before approving an upgrade.

## Original evidence in Git

The complete pre-consolidation documentation is preserved at commit `1031994903c5073b8502234bffcc65a1556c7fe6`.
Recover the previous combined validation document with
`git show 1031994903c5073b8502234bffcc65a1556c7fe6:docs/foundation-validation.md`.
Earlier pre-consolidation foundation documents remain at `af1e8b6`.

Original Phase 1 guides at `af1e8b6`: `docs/pi-durable-recovery.md`, `docs/architecture.md`,
`docs/session-model.md`, `docs/model-providers.md` and `docs/rubric-schema.md`.
Use `git show af1e8b6:<path>` to retrieve an original.
