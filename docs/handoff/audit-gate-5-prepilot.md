# Gate 5 pre-pilot checkpoint — independent read-only audit

## Review

**Disposition: BLOCKED checkpoint supported. This is not a final Gate 5 verdict.** The pilot authorization remains valid: four physical page-2 inputs, medium/high, `asai/gpt-6.1-sol` at `https://serveras.click/v1`, **24 attempts maximum**. No renewed pilot authorization is needed. The reviewed record supports **0/24 used**; product correction remains unauthorized.

### Correct — evidence supports the report

- **Three-case recovery failure is real and correctly distinguished from replay success.** Each case’s `before-resume.json` and `stop-observation.json` records persisted `running`, an enabled **Stop** action, no Continue action, unchanged committed keys, and unchanged endpoint count after the two-second reopening interval and another two seconds after Stop.

  | Case | Committed before/reopened | First unfinished | Sends before / diagnostic resume / total |
  |---|---|---|---|
  | Mid-vision | `q:02` | `q:03` | 2 / 4 / 6 |
  | Between pages | `q:02` | `q:03` | 1 / 4 / 5 |
  | Mid-native | `q:02,q:03,q:04` | `s:02` | 4 / 2 / 6 |

  All three `recovery.json` files record the **same run ID**, eventual 5/5 completion, and no committed-key resend after diagnostic `analysis:start`. The mid-call cases replay only the interrupted request. `recovery-final.log:1–3` reports `UI-FAIL / REPLAY-PASS`; `recovery-final.exit:1` records **exit 1**, deliberately—not PASS.

- **Physical-page attribution is substantially stronger than request-count inference.** `scripts/gate-5-recovery.mjs:35–55,95–100` checks committed page records and maps vision image hashes to renderer submissions; native requests retain physical slot/page metadata. The between-pages trace ends at the withheld `q:03` inspection barrier, before its raster/model admission (`recovery-final/between-pages/before/main-trace.jsonl:15–19`). The after-reopen trace shows only estimate inspections before explicit diagnostic Start, then analysis beginning at the unfinished page. **The diagnostic bypass is not UI acceptance.**

- **Native GTK import/no-provider and malformed-schema checks are supported.** `scripts/gate-5-safeguards.mjs:27–55` drives the actual chooser with `xdotool`, asserts source/copy SHA-256 equality, checks painting and disabled Analyze, and asserts zero sends. The final log reports success. Malformed YAML is exercised through the production Start IPC, with a toast assertion and preserved session (`:61–72`); `safeguards7/offline-main.log:27–28` corroborates `analysis.blocked.invalid_schema`. This establishes IPC rejection plus notification, not a fully mouse-driven invalid-schema Start workflow.

- **Fallback numbers and send counts match retained evidence.** `safeguards7/fallback-summary.json` and `main-trace.jsonl:17–40` support:
  - 3,083,512 B → 2,668,224 B: one fallback, two local sends overall.
  - 3,582,216 B → 3,158,962 B: one fallback, question fails `image_too_large`, only the scheme sends.

  The endpoint ledger contains three sends total. The report correctly separates this from the failed run’s `modelCalls: 2` projection and identifies the inputs as **synthetic raster fixtures**, not real-paper/provider-cap evidence.

- **Viewer/control and heap figures are accurately bounded.** `controls/controls.json:5–95` records matching request digests, response delays of approximately 1500/1200 ms, two commits per arm, and frame p95 **17.6/22.7 ms** from **336/259** samples. The script uses one continuing CDP attachment/app process. Its lifecycle assertions require mounted boxes, both viewers, and zero settled-close resource counts (`scripts/gate-5-controls.mjs:94–126`); `controls.log` records both 20-cycle series completing.

  Heap endpoints match the report: controlled renderer **4,367,288 → 4,411,568 B**, **+44,280 B**, versus unchanged post-GC idle endpoints (`controls.json:4802–4815,7118–7185,9448–9461`). **Heap acceptance remains OPEN.** Neither zero handles nor these endpoints justify a leak diagnosis or heap pass.

- **Offline/security boundaries are appropriately limited.** The launch wrapper imports the disposable build; instrumentation permits only the configured loopback origin for these runs and refuses other Node-fetch egress. The production model caller uses that boundary (`src/app/main/analysis/page-model-caller.ts:259–260`). Reviewed scripts use synthetic credentials and disposable profiles, and retained summaries contain metadata/hashes rather than raw paper payloads or secrets. The meter’s **8/8** result is corroborated by `meter-tests.log`; it remains component evidence, **not integrated live-egress certification**.

### Findings

1. **P1 — Recovered idle work is stranded behind the live-running UI.**
   `src/app/renderer/ui/SessionAnalysisPanel.tsx:99,236–245` treats persisted `running` as live and offers only Stop. `SessionAnalysisService.stop()` merely delegates to the current runner (`src/app/main/analysis/session-analysis.ts:1396–1399`), whose `#active` initializes to null and whose Stop only changes an existing active claim (`analysis-runner.ts:94–100,184–187`). Thus Stop cannot transition the recovered durable run. The three retained cases corroborate this explanation.
   **Smallest correction, only after authorization:** distinguish recoverable idle work from active execution, expose explicit continuation of the same run, preserve no-send-on-open behavior and committed-page skipping. Revalidate all three through the UI without IPC bypass.

2. **P2 — Premature Start remains a demonstrated UX defect.**
   `SessionAnalysisPanel.tsx:102–111` does not require an available estimate before enabling Start; `:188–189` substitutes zero page counts. `safeguards5/offline-main.log:39–40` records rejection with `questionPageCount must be 1..10000`. The updated driver’s readiness wait avoids, but does not fix, the product issue. The report correctly retains it.
   **Smallest future correction:** gate confirmation/Start on the applicable ready estimate. No correction was authorized or applied here.

3. **P2 — Active documentation retains stale authorization wording.**
   `master-spec.md:1678` still says “live authorization pending,” without distinguishing the already-authorized pilot from the unapproved full run. `docs/handoff/gate-5-plan.md:3` names the current spec as v4.24 rather than v4.25. These disagree with decisions §39 and the spec/report headers.
   **Smallest fix:** qualify pending authorization as **full-run** authorization and update the version reference; do not request pilot permission again.

### Fixed

None. This audit made no edits or executions.

### Audit limits

I read the startup authority documents, decisions §§38–39, plan/report, supplied Git artifacts, measurement tooling, candidate recovery source seams, and cited evidence. I ran **no tests, app/resource workloads, provider requests, or credential/profile reads**.

`git-log-main.txt` and `git-candidate.txt` supply history/commit metadata, not a committed-range diff or tree-hash comparison. `watchdog_diff` exposes the aggregate main working-tree delta, not continuation-specific history. Consequently, candidate source equivalence to `924c341`, historical preservation of the original dirty tree/lockfile, and universal absence of earlier credential access are **not independently certified by this audit**. Final regression results remain pending parent execution.

### Merge verdict: BLOCK

**Block progression to the pilot on the recovered-run UI defect.** The report is suitable as an explicitly **BLOCKED checkpoint**, subject to the documentation clarification above. Preserve existing pilot permission, the 24-attempt ceiling, open heap status, unfinished live prerequisites, and the prohibition on unauthorized product fixes.