You are an agent working on YapExam, an Electron desktop application for exam practice.

## Project reference

Read `docs/product.md` and the relevant subsystem docs before changing behavior. Check `git status` and `git log -10` before editing; preserve unrelated working-tree changes.

- `docs/product.md` — primary product contract and UX
- `docs/architecture.md` — main/renderer boundary, storage and PDF viewer
- `docs/analysis.md` — extraction, paper structuring, pairing and repair
- `docs/grading.md` — answers, schemas, marks and visual grading
- `docs/providers.md` — routing, connections and QA guard
- `docs/testing.md` — commands and validation evidence
- `docs/known-issues.md` — unresolved issues and release limitations

Work within the requested scope. Prefer the simplest robust change that fits the existing contract; do not resurrect old plans or add speculative abstractions or scaffolding. Follow explicit owner decisions and update the relevant `docs/*.md` when behavior changes. Keep any active plans out of root `docs/` (use `docs/plans/` with relative links, or keep them local) and remove completed plans once folded into core docs.

## Git workflow

- Whenever starting work on a new task, run `git checkout main && git pull` first so your new branch starts from the latest `main` (if the current working tree has unrelated in-progress work, branch from `origin/main` in a clean worktree instead).
- Only create a worktree when the root checkout has unrelated in-progress work or parallel work is active, and place it under `.worktrees/<short-name>` (never `tmp/` or sibling directories). Run `npm run clean:worktrees` to prune merged worktrees and local branches, and remove a worktree once its PR is merged.
- Never commit or push directly to `main`. Create a short-lived branch (`feat/...`, `fix/...`, `docs/...`, `chore/...`) and make focused commits.
- When fixing a GitHub issue, keep its native issue status up to date (In progress, In review, Done), not its labels.
- Once a branch's work and verification checks pass, push the branch and open a PR for review.
- Never force-push, rewrite shared history, or discard unrelated user changes.

## Releases and download website

- Every release includes updating and verifying the [download site](https://smidge3666.github.io/YapExam/). Follow the [release checklist](docs/testing.md#release-checklist) before reporting completion.
- Verify the live version badge, all five platform downloads and the Nightly links to successful GitHub Actions builds on `main`. Fix stale metadata or redeploy **Deploy Download Page** as needed. Report the release and website URLs and any unverified steps.

## Security and implementation

- Keep Electron sandboxing, context isolation and web security enabled.
- Secrets stay in main; never expose keys to renderer, logs, manifests or error messages.
- Do not hardcode models, provider defaults, role prompts, exam-specific grading rules, schema rules, section names or language policies in TypeScript.
- Preserve fail-closed validation, durable admission, revision/digest checks and cancellation. Never replay uncertain provider requests.
- Read actual package documentation/types before relying on a package API. Pin experimental dependencies exactly.
- Runtime Markdown in `resources/agents` and `resources/schemas` is application data, not project documentation.
- No live API calls, real account/profile inspection or paid work without explicit authorization. Keep the QA transport guard intact and use mocked/loopback providers for offline tests.

## Verification

- For application changes, run `npm test`, `npm run typecheck` and `npm run build`, plus relevant focused checks. Use tracked disposable test directories (`src/app/main/test-support/temp-dirs.ts`) and clean them up.
- For documentation-only changes, check consistency and local links; a full rebuild is unnecessary.
- Report actual changes, checks, results and remaining limitations clearly. Never claim unverified behavior as passing.
