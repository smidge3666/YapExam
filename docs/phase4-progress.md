# Phase 4 progress

Baseline: `a82c36f`. 4a implementation: `5429d7e`. [Active simplified plan](phase4-plan.md); decisions [§§47–49](handoff/decisions.md#47-phase-4-plan-approval--4a-only).

| Gate | Status |
|---|---|
| 4a — policy and credentials | Offline gate PASS; owner-approved at `5429d7e` |
| 4b — streaming, answers, Formatter | Offline gate PASS at `d64345a`; awaiting owner review |
| 4c — answer UI and notifications | Not authorized |
| 4d — verification | Not authorized; live spending requires separate approval |

## 4a gate report

- Spec v5.7, plan and decision §47 reflect the write-only input, weak-storage warning, schema thresholds and future ~100 ms PCM frames. Only 4a shipped. No dependency or pin changes.
- All five bundled files declare their own policy. The generic parser validates it, including shadow files, and editor Save rejects invalid YAML/policy before replacement. Pure offline speech assessment uses finalized word evidence, not UI locale or edited text. There is no recording or warning-bar UI yet.
- Settings → Providers supports explicit profile selection and write-only credential Save, Replace, Delete and Test. The built Electron smoke exercised actual input clearing, async safeStorage and removal with a synthetic credential. Main-only authentication was tested with an injected HTTP responder; no request was sent to Deepgram. Rotation and basic_text paths were tested with injected vaults. No real secrets, paid API calls or microphone access.
- During boundary inspection, bootstrap was found to return absolute user-data/schema paths. Removed both and the schema editor's absolute-path display; smoke verifies the unused paths stay out of the bootstrap response.
- Final validation: `npm test` **422/422** (37 files); `npm run typecheck` **PASS**; `npm run build` **PASS**; `node scripts/smoke.mjs` **27/27** in an isolated profile. Initial smoke addition failed to find the capitalized Providers tab; fixed the test selector and reran successfully. These results are not live auth/STT verification.
- Stopped at 4a. Rule 6 import consolidation, PCM frames, live language evidence, durable answers and Formatter remained for later gates.

## 4b gate report — `d64345a`

- **Implemented:** Rule 6 consolidation of runtime imports through typed helpers in `durable.ts`, with existing Vision document/task identities and addressing intact. Main owns the bounded Deepgram socket, typed voice/answer IPC, and the capture/format lease. No renderer source changed and microphone permissions remain denied.
- **Persistence and recovery:** session-scoped answer and operation Documents in `analysis-v5.sqlite`. Send compares revisions and preserves an idempotency receipt; formatting is not submission. Review uses original spoken evidence and a fresh schema/medium check at Send. Reopen reports and clears a stale marker without scheduling work; tests use real pinned SQLite with seeded stale markers and pending tasks. No actual process-kill recovery claim in this gate.
- **Formatter and teardown:** configured role, fresh bundled or shadow Markdown, safe prompt provenance, bounded abortable network call. Pending or active Vision blocks Normalize; Send does not schedule it. Close/Switch/Delete use one departure barrier. The tests exercise socket closure, late events, Formatter abort settlement, a concurrent Send, and stale reads that must not recreate a deleted session. Recovery and teardown use safe session-log metadata, never transcript, audio or credentials.
- **Offline validation (Linux):** `npm test` **448/448** across **41 files**; `npm run typecheck` **PASS**; `npm run build` **PASS**. `node scripts/smoke.mjs` **30/30**: the built Electron main and sandboxed preload sent synthetic PCM and `CloseStream` to loopback with header authentication, received final words, and reloaded the exact committed answer. Loopback Formatter exercised configured routing, shadow prompts, and failure paths. The initial WebSocket denial tests exposed a Node 22 difference (error without a close event on a refused upgrade); the adapter now distinguishes that from an unreleased upgraded socket. Final rerun passed.
- **Limits / open checks:** zero live Deepgram or LLM calls, no real mic access, and no package changes. Live TLS/auth, language-tag availability, and real microphone/browser-media behavior are unverified. 4c renderer capture, answer panel, warning bars and notification deduplication are not started. Stop here for owner review.
