# Schema simplification — implementation and verification

2026-12-08. Baseline 8d373ba, branch schema-simplification, dedicated worktree. The original dirty worktree is preserved. A–F have been implemented; the release gate remains open. No paid or live provider access occurred.

## Verification

- npm test: 1021 passed, 3 skipped (two benchmark fixture tests and one opt-in legacy migration rehearsal), zero failures.
- npm run typecheck and npm run build: passed.
- Core, settings, editors desktop: 64/64; providers and UX: 54/54; voice: 27/27; handwriting: 25/25.
- Fresh-profile / legacy rejection desktop: 39/39. Explicit old workspace refused before startup; both old profile trees preserved.
- Practice desktop: 21/21; Practice grade and Normalize with loopback mocks: 9/9. Stale identity/response rejected without mutation.
- Mocked connected ChatGPT desktop acceptance: passed including ordinary Vision, retry, normalization, text and diagram grading, cancellation, quota and disconnect.
- Phase4 extended desktop: initial run 43/44 (obsolete saved-answer UI location assertion); after fixture correction, 39/40 before intermittent navigation timeout after Delete. No single fully green run.
- Manual scheme repair desktop: initial timeout at held-edge scroll to page 2 before model dispatch; grading Phase5 desktop: initial nine passing checks then Appearance navigation timeout. Fixture corrections and bounded rerun are separate from runtime changes.
- All desktop acceptance used disposable Linux profiles and loopback-only network namespaces with sandbox intact.

## Main working tree integration

- Integrated 131 changed source and documentation paths, resolving overlaps with existing work.
- Combined application: npm test 1027 passed, 1 skipped; typecheck and production build passed.
- The obsolete bundled schema files were removed from the main checkout.

## Scope and limits

The new default workspace is yapexam-v2. Old or unversioned nonempty workspace overrides refuse startup. There is no migration or deletion. The eight schema files are spm-science-en, spm-science-ms, spm-sejarah, stpm-science-en, stpm-science-ms, a-level-science, generic-keyword-en and generic-keyword-ms. STPM and A-Level guides are conservative starters, not independently corpus-verified. No real-paper paid corpus or cross-platform acceptance is claimed. The dedicated worktree has local dependency and synthetic-fixture symlinks; those are not application changes and must not be committed. The implementation was subsequently integrated into the main working tree at the owner’s request; no commit was created. The existing logo, wordmark and session heatmap edits were retained.

## Changed paths

- `AGENTS.MD`
- `docs/architecture.md`
- `docs/doc-map.md`
- `docs/schema-simplification-plan.md`
- `master-spec.md`
- `resources/agents/grader.md`
- `resources/agents/vision.md`
- `resources/schemas/a-level-science.md`
- `resources/schemas/generic-keyword-en.md`
- `resources/schemas/generic-keyword-ms.md`
- `resources/schemas/generic-keyword.md`
- `resources/schemas/spm-science-en.md`
- `resources/schemas/spm-science-ms.md`
- `resources/schemas/spm-science.md`
- `resources/schemas/spm-sejarah.md`
- `resources/schemas/stpm-science-en.md`
- `resources/schemas/stpm-science-ms.md`
- `resources/schemas/stpm-science.md`
- `scripts/chatgpt-connected-offline.mjs`
- `scripts/gate-3b-i-kill-driver.mjs`
- `scripts/gate-4-app.mjs`
- `scripts/gate-5-remove-order.mjs`
- `scripts/handwriting-offline.mjs`
- `scripts/manual-scheme-repair.mjs`
- `scripts/measure-overlay.mjs`
- `scripts/measure-viewer.mjs`
- `scripts/paper-corpus-e2e.mjs`
- `scripts/paper-corpus-import-offline.mjs`
- `scripts/paper-motion-offline.mjs`
- `scripts/pdf-viewer-offline.mjs`
- `scripts/phase4-offline.mjs`
- `scripts/phase4-privacy.mjs`
- `scripts/phase4-voice-loop.mjs`
- `scripts/phase5-offline.mjs`
- `scripts/practice-grade-offline.mjs`
- `scripts/practice-offline.mjs`
- `scripts/rasterizer-offline.mjs`
- `scripts/retry-first-offline.mjs`
- `scripts/smoke/core.mjs`
- `scripts/smoke/editors.mjs`
- `scripts/smoke/harness.mjs`
- `scripts/smoke/settings.mjs`
- `scripts/smoke/ux.mjs`
- `scripts/smoke/voice.mjs`
- `scripts/test-electron.mjs`
- `scripts/test-phase2.mjs`
- `scripts/ui-bugs-offline.mjs`
- `scripts/yapexam-rebrand-offline.mjs`
- `src/app/main/analysis/analysis-docs.ts`
- `src/app/main/analysis/analysis-ipc.ts`
- `src/app/main/analysis/analysis-runner.test.ts`
- `src/app/main/analysis/analysis-runner.ts`
- `src/app/main/analysis/benchmark-p1.test.ts`
- `src/app/main/analysis/gate-4-integration.test.ts`
- `src/app/main/analysis/manual-scheme.test.ts`
- `src/app/main/analysis/manual-scheme.ts`
- `src/app/main/analysis/page-model-caller.ts`
- `src/app/main/analysis/page-model-seam.test.ts`
- `src/app/main/analysis/page-path-rules.test.ts`
- `src/app/main/analysis/page-path.test.ts`
- `src/app/main/analysis/page-plan-caller.test.ts`
- `src/app/main/analysis/page-task.test.ts`
- `src/app/main/analysis/page-task.ts`
- `src/app/main/analysis/page-validation.ts`
- `src/app/main/analysis/pairing.ts`
- `src/app/main/analysis/pi-migration.test.ts`
- `src/app/main/analysis/practice-capture.ts`
- `src/app/main/analysis/prompt-validator-contract.test.ts`
- `src/app/main/analysis/retag.test.ts`
- `src/app/main/analysis/retag.ts`
- `src/app/main/analysis/retry-progress.test.ts`
- `src/app/main/analysis/retry-reopen.test.ts`
- `src/app/main/analysis/rubric-capacity.ts`
- `src/app/main/analysis/rubric-options.test.ts`
- `src/app/main/analysis/rubric-options.ts`
- `src/app/main/analysis/rubric-selection.ts`
- `src/app/main/analysis/schema-context.ts`
- `src/app/main/analysis/schema-parser.test.ts`
- `src/app/main/analysis/schema-parser.ts`
- `src/app/main/analysis/section-context.ts`
- `src/app/main/analysis/session-analysis.ts`
- `src/app/main/analysis/session-lifecycle.test.ts`
- `src/app/main/analysis/session-staleness.test.ts`
- `src/app/main/analysis/unified-vision.test.ts`
- `src/app/main/grading/grade-task.ts`
- `src/app/main/grading/grader.ts`
- `src/app/main/grading/grading.test.ts`
- `src/app/main/index.ts`
- `src/app/main/ipc-handlers.ts`
- `src/app/main/paths.ts`
- `src/app/main/practice-store.test.ts`
- `src/app/main/practice-store.ts`
- `src/app/main/provider-store-compat.test.ts`
- `src/app/main/role-vocabulary.test.ts`
- `src/app/main/schema-files.test.ts`
- `src/app/main/schema-service.test.ts`
- `src/app/main/schema-service.ts`
- `src/app/main/subject-store.ts`
- `src/app/main/test-support/vision-page.ts`
- `src/app/main/test-support/voice-fixture.ts`
- `src/app/main/voice/answer-service.test.ts`
- `src/app/main/voice/answer-service.ts`
- `src/app/main/voice/formatter-caller.ts`
- `src/app/main/voice/formatter-task.test.ts`
- `src/app/main/voice/language-policy.test.ts`
- `src/app/main/voice/language-policy.ts`
- `src/app/main/workspace-version.test.ts`
- `src/app/main/workspace-version.ts`
- `src/app/renderer/i18n.ts`
- `src/app/renderer/pdf/overlay.test.ts`
- `src/app/renderer/styles.css`
- `src/app/renderer/ui/AnswerPanel.tsx`
- `src/app/renderer/ui/App.tsx`
- `src/app/renderer/ui/Practice.tsx`
- `src/app/renderer/ui/SessionAnalysisPanel.tsx`
- `src/app/renderer/ui/answer-loading.test.tsx`
- `src/app/renderer/ui/chatgpt-plan-settings.test.tsx`
- `src/app/renderer/ui/grade-review.test.tsx`
- `src/app/renderer/ui/pi-native-settings.test.tsx`
- `src/app/renderer/ui/practice.test.tsx`
- `src/app/renderer/ui/schema-draft.test.ts`
- `src/app/renderer/ui/schema-draft.ts`
- `src/app/renderer/ui/scheme-selection.tsx`
- `src/app/renderer/ui/use-session-analysis.ts`
- `src/app/renderer/voice/voice.test.ts`
- `src/shared/analysis.ts`
- `src/shared/ipc.ts`
- `src/shared/practice.ts`
- `src/shared/types.ts`
- `src/shared/voice.ts`
- `docs/schema-simplification-implementation.md`
