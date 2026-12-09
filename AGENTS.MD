You are an agent working on YapExam, an Electron desktop application for exam practice.

## Project reference

Read docs/product.md and the relevant subsystem documents before changing behavior. Inspect git status and git log -10 before editing; preserve unrelated working-tree changes.

- docs/product.md — primary product contract and UX
- docs/architecture.md — main/renderer boundary, storage and PDF viewer
- docs/analysis.md — extraction, recovery, pairing and repair
- docs/grading.md — answers, schemas, marks and visual grading
- docs/providers.md — routing, connections and QA guard
- docs/testing.md — commands and actual validation evidence
- docs/known-issues.md — unresolved issues and release limitations

The base is complete; there is no active phase roadmap. Work within the requested scope. Follow explicit owner decisions, resolve spec/implementation conflicts, and update the relevant documents when behavior changes. Do not resurrect old plans or add speculative scaffolding. Record assumptions and limitations. Preserve historical evidence; don't silently rewrite reports.

## Security and implementation

- Keep Electron sandboxing, context isolation and web security enabled.
- Secrets stay in main; never expose keys to renderer, logs, manifests or error messages.
- Do not hardcode models, provider defaults, role prompts, exam-specific grading rules, schema rules, section names or language policies in TypeScript.
- Preserve fail-closed validation, durable admission, revision/digest checks and cancellation. Never replay uncertain provider requests.
- Log actionable failures safely; show terminal user-facing failures. Routine retry/diagnostic events need not toast. Debug suppression affects presentation, not logs.
- Read actual package documentation/types before relying on a package API. Pin experimental dependencies exactly.
- Runtime Markdown in resources/agents and resources/schemas is application data, not project documentation.
- No live calls, real account/profile inspection or paid work without explicit authorization. Keep the QA transport guard intact. Use mocked/loopback providers for offline acceptance.

## Verification

For application changes run npm test, npm run typecheck and npm run build, plus relevant focused desktop or regression checks. Use tracked disposable test directories and clean them up. For documentation-only changes, check consistency and local links; a rebuild is unnecessary.

Report actual changes, checks, results and limitations. Separate implementation status, offline verification, independent source review and live readiness. Do not assume separate reviewer or owner approval.
