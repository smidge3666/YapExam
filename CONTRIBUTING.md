# Contributing to YapExam

Thanks for your interest in contributing to YapExam. This guide covers how to set up the project, what checks to run, and the core rules we follow so your pull request merges smoothly.

## Ways to Contribute

- **Bug fixes & core features**: Desktop (Electron), Android (Capacitor), web preview, PDF viewer, paper analysis, grading, and Practice decks.
- **Tests & accessibility**: Offline Vitest coverage, keyboard navigation, and mobile viewport polish.
- **Documentation**: Clarifying guides in `docs/` or fixing stale behavior notes.
- **Third-party plugins**: YapExam exposes a versioned Plugin SDK in [`src/shared/plugin-sdk.ts`](src/shared/plugin-sdk.ts) so extensions (study tools, exporters, timers, custom tutors) can be built and shared independently without changing core code.
- **Custom exam schemas**: Built-in schemas in `resources/schemas/` are intentionally kept minimal (`general.md` and `anki.md`). If you create a custom schema for a specific syllabus or exam board (e.g., SPM, IGCSE, IB, A-Level, AP), please share it in [GitHub Discussions](https://github.com/smidge3666/YapExam/discussions) rather than opening a PR to add it to the core repository.

## Before You Start

1. Read [`docs/product.md`](docs/product.md) and the relevant subsystem doc for the area you plan to change:
   - [`docs/architecture.md`](docs/architecture.md) — Electron main/renderer boundary, storage, PDF viewer
   - [`docs/analysis.md`](docs/analysis.md) — extraction, structuring, pairing, and manual repair
   - [`docs/grading.md`](docs/grading.md) — answers, schemas, marks, and visual grading
   - [`docs/providers.md`](docs/providers.md) — provider routing, auth, and QA transport guard
   - [`docs/testing.md`](docs/testing.md) — test suites, fixtures, and verification harnesses
   - [`docs/known-issues.md`](docs/known-issues.md) — current limitations and backlog
2. For large features or architectural changes, open an issue or discussion first so we can align on the approach before you invest time.

## Local Development

Requires **Node.js `22.19+`**.

```bash
npm ci               # Install locked dependencies
npm run dev          # Start Electron app in development mode
```

All unit tests run **completely offline** using loopback servers and auto-generated synthetic PDF fixtures—no live AI provider keys or real exam papers are required:

```bash
npm run typecheck    # Typecheck main, renderer, and mobile targets
npm test             # Auto-generate missing synthetic PDFs and run Vitest
npm run build        # Build Electron desktop bundle and Plugin SDK declarations
npm run build:mobile && npm run check:mobile-bundle
npm run build:web    # Build browser bundle
```

CI runs this exact set of checks on every pull request (`.github/workflows/ci.yml`). For additional desktop Electron smoke scripts or Android instrumentation tests, see [`docs/testing.md`](docs/testing.md).

## Core Engineering Rules

Please keep these invariants intact—PRs that break them cannot be merged:

- **Security & Electron boundaries**: Keep Electron sandboxing, context isolation, and web security enabled. Secrets (API keys, OAuth tokens) stay in the main/native process and must never leak into renderer state, logs, manifests, exports, or error messages.
- **No hardcoded exam or model policies in TypeScript**: Do not hardcode model IDs, provider defaults, role prompts, exam-specific grading rules, schema rules, section names, or language policies in TypeScript. Runtime Markdown files in `resources/agents/` and `resources/schemas/` are application data, not project documentation.
- **Fail-closed & durable behavior**: Preserve fail-closed validation, durable admission, revision/digest checks, and cancellation. Never replay uncertain provider requests.
- **Offline tests only**: Automated tests must never make live API calls or depend on real user accounts/profiles. Keep the QA transport guard intact, use mocked/loopback providers, and use tracked disposable directories (`src/app/main/test-support/temp-dirs.ts`) when creating test files.
- **Keep docs in sync**: Update the relevant `docs/*.md` file when changing user-facing behavior or subsystem contracts.

## No Copyrighted Exam Papers

Never commit, attach, or paste copyrighted past exam papers or official marking schemes into commits, test fixtures, issues, or pull requests. Reproduce bugs using synthetic PDFs, minimal text examples, or redacted structural descriptions.

## Pull Request Guidelines

- Branch from the latest `main` and keep PRs focused on a single fix or feature.
- Run the verification commands above before pushing.
- **AI-assisted contributions** are welcome without requiring disclosure, provided all checks pass, the diff stays focused, and you understand and can explain the changes during review.
- **License**: By submitting a contribution, you agree that your work is licensed under YapExam's [MIT + No Capture License (MITNC-1.1)](LICENSE).

## Security Vulnerabilities

Please do **not** open a public issue for security bugs. Report them privately via GitHub Security Advisories as described in [`SECURITY.md`](SECURITY.md).
