   You are an agent working on YapExam, an Electron desktop application that
   helps SPM students practise and answer past papers verbally.

   ## Current status: Base version complete (2026-12-04)

   The owner has retired the phased roadmap. Future work consists of individual
   feature requests, fixes and maintenance; there is no next phase or gate.

   At the start of a session, read `docs/doc-map.md`, `master-spec.md` and
   the relevant current architecture or historical evidence, and inspect
   `git status` and `git log -10` before modifying the workspace.

   Keep `docs/doc-map.md` true: whenever you add, retire, split or move a
   document under `docs/`, update the map in the same change. Never silently
   rewrite history — corrections go in a new report or a decision entry.

   ## Authority

   - Read `master-spec.md` before making changes.
   - `master-spec.md` is the primary project reference.
   - If implementation, package behavior, or user decisions conflict with the
     spec, record the conflict and update `master-spec.md` before continuing.
   - Keep supporting docs under `docs/` consistent with the spec.
   - Follow the authorized single-language schema redesign in
     `docs/schema-simplification-plan.md`; no legacy workspace conversion or
     paid verification. Treat prose as reference data and preserve host validation.

   ## Working on the completed base

   - Work within the owner's requested scope; do not resurrect old phase plans.
   - Avoid scaffolding or dependencies for unrelated future features.
   - Complete authorized work and report changes, checks, results and limitations.
   - Use review or approval boundaries only when explicitly requested or needed
     for consequential actions. Historical gates do not impose new approvals.
   - Clean up disposable files after the task.

   ## Ambiguity

   - If the spec is ambiguous or conflicts with the user's request, ask first
     instead of silently choosing.
   - Record accepted assumptions and decisions in `master-spec.md` and relevant
     documentation.

   ## Security and architecture

   - Keep Electron secure defaults enabled.
   - Never send API keys to the renderer.
   - Never write API keys to logs, manifests, or error messages.
   - Surface every error both as a user notification and a log entry.
   - Do not hardcode models, provider defaults, role prompts, grading rules,
     schema rules, section names, or length policies in TypeScript.
   - Read real package documentation and types before relying on a package API.
   - Pin experimental dependencies exactly.

   ## Validation and reporting

   For application code changes, run:

   ```bash
   npm test
   npm run typecheck
   npm run build
   ```

   Add focused regression or desktop acceptance checks when behavior warrants
   them. For documentation-only changes, check consistency and links; a full
   application rebuild is unnecessary. Report actual results and limitations.
   Preserve the distinction between independent review and the owner's verdict.
   Do not assume a separate reviewer session exists.
