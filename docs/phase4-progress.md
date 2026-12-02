# Phase 4 progress

Baseline: `a82c36f`. 4a implementation: `5429d7e`. [Active simplified plan](phase4-plan.md); decisions §§47–48. Simplification updates the remaining work breakdown only; it does not start 4b.

| Gate | Status |
|---|---|
| 4a — policy and credentials | Implemented, offline gate PASS; awaiting owner review |
| 4b — streaming, answers, Formatter | Not authorized |
| 4c — answer UI and notifications | Not authorized |
| 4d — verification | Not authorized; live spending requires separate approval |

## 4a gate report

- Spec v5.7, plan and decision §47 reflect the write-only input, weak-storage warning, schema thresholds and future ~100 ms PCM frames. Only 4a shipped. No dependency or pin changes.
- All five bundled files declare their own policy. The generic parser validates it, including shadow files, and editor Save rejects invalid YAML/policy before replacement. Pure offline speech assessment uses finalized word evidence, not UI locale or edited text. There is no recording or warning-bar UI yet.
- Settings → Providers supports explicit profile selection and write-only credential Save, Replace, Delete and Test. The built Electron smoke exercised actual input clearing, async safeStorage and removal with a synthetic credential. Main-only authentication was tested with an injected HTTP responder; no request was sent to Deepgram. Rotation and basic_text paths were tested with injected vaults. No real secrets, paid API calls or microphone access.
- During boundary inspection, bootstrap was found to return absolute user-data/schema paths. Removed both and the schema editor's absolute-path display; smoke verifies the unused paths stay out of the bootstrap response.
- Final validation: `npm test` **422/422** (37 files); `npm run typecheck` **PASS**; `npm run build` **PASS**; `node scripts/smoke.mjs` **27/27** in an isolated profile. Initial smoke addition failed to find the capitalized Providers tab; fixed the test selector and reran successfully. These results are not live auth/STT verification.
- Stop here. Rule 6 import consolidation, PCM frames, live language evidence, durable answers and Formatter remain for later gates.
