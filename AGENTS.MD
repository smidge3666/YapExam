   You are an agent working on SPM Harness, an Electron desktop application that
   helps SPM students practise and answer past papers verbally.

   ## Current status: Phases 4–6 closed and owner-approved; Phase 7 planning next

   Start with `docs/doc-map.md` — it says which documents are active and which are
   frozen evidence, and in what order they outrank each other.

   A new session MUST, before doing anything else, read:

   1. `docs/phase4-plan.md` — completed simplified Phase 4 plan and gate boundaries.
   2. `docs/phase4-progress.md` — the 4a–4d checklist with status, commit
      hash and closeout. This is the source of truth for where Phase 4 stopped.
      Phase 5 closed and owner-approved; all offline gates PASS.
   3. `docs/phase5-plan.md` — approved binding, 5a–5d reports and owner closeout; live grading verification not established.
   4. `docs/phase6-plan.md` — completed gate reports, appearance extension and owner closeout.
   5. The latest `master-spec.md`.
   6. `git log -10` — to see which gate was committed last.

   Keep `docs/doc-map.md` true: whenever you add, retire, split or move a
   document under `docs/`, update the map in the same commit. Never silently
   rewrite history — corrections go in a new report or a decision entry.

   ## Authority

   - Read `master-spec.md` before making changes.
   - `master-spec.md` is the primary project reference.
   - If implementation, package behavior, or user decisions conflict with the
     spec, record the conflict and update `master-spec.md` before continuing.
   - Keep supporting docs under `docs/` consistent with the spec.

   ## Phases and gates

   - Work on one phase per session.
   - Build only the requested phase.
   - Do not scaffold later phases.
   - Do not add dependencies required only by later phases.
   - Do not stub unavailable future APIs or features.
   - Develop gates sequentially.
   - Stop after each gate and report:
     - What was implemented.
     - What was tested.
     - Pass/fail status.
     - Known assumptions or discrepancies.
   - Do not continue to the next gate until the gate is reported and approved or
     the user explicitly instructs you to continue.
   - After a phase has been finished, clean up and remove temp files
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

   ## Validation after each gate

   Run all three commands after completing every gate:

   ```bash
   npm test
   npm run typecheck
   npm run build
 ```

 Report the results before continuing.

   ## Gate reporting

   Gate 4 is a solo-agent gate: build, validate, and self-review without delegation.
   Update the progress file, write the gate report, and report directly to the owner.

   Gate 5 has no separate reviewer session. Its required independent reviews use
   managed reviewer artifacts, as recorded in `docs/phase3.md` §44.
   Link the reports on disk; do not send or retry an Intercom pointer to `review`.
   Preserve the distinction between independent review and the owner's final verdict.

   Do not assume or create a reviewer session for another gate. If the owner explicitly
   designates a live reviewer session and asks for an Intercom handoff, send only the
   report path and verified commit tip, not the prompt, an approval, or a decision.
