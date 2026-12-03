# Phase 5 — Grade saved answers and show the agent log

**Owner-approved 2026-12-03: Step 0 and 5a complete; offline 5b authorized.** Phase 4 is closed. The owner chose one structured chat call per unit, deterministic host validation and labelled grader-estimated confidence. The native classifier alternative is rejected. The [master spec](../master-spec.md) (§§4A.3, 13–14, 16, 18, 20, 23) records the decision. Stop before 5c for review; no live calls authorized.

## What the student will do

1. Type or speak, edit, and click **Send**, just as today. The question says **Answered**; saving does not start marking.
2. Click **Grade saved answers** to mark the paper one saved subpart at a time. See progress such as “3 of 5 marked.” Open an answer to see its score, e.g. **2/3**. If the printed maximum is unknown, show marks awarded without a denominator. A missing scheme or failed request means **not marked**, never zero.
3. Open **Agent log** next to Answers to see what ran or why it failed. Stop or leave the paper without losing saved scores. Reopening starts nothing; **Continue grading** skips results already saved for unchanged answers and rules.

## 1. Mark one answer correctly

| Pre-flight question | Approved decision |
|---|---|
| Can the existing grader route call `classify()`? | Not as configured. Installed `pi-ai@1.5.2` has `Models.classify()`, not `Judge::evaluate`. It needs a classifier model and adapter. OpenAI-compatible `/models` discovery and the current chat binding do not establish that capability. Native bool, choice and score results provide different probability/confidence fields; none returns answer spans. |
| What is the smallest binding that supplies marks **and** evidence? | One tool-free structured chat response through the configured `grader` role. Reuse the Formatter’s main-only provider setup, subject override/global route, thinking settings, credential access and abortable deadline. Request bounded JSON; validate locally without requiring provider-specific strict JSON support. No new dependency, default model, fallback or automatic repair call. |
| What changes in the spec? | Label validated chat confidence **grader estimate**, not calibrated accuracy. Native Judge probabilities are unavailable, not zero or inferred. Native classifier routing is out of scope. Spec amended before dependent code. |

**Input.** Main reads the current run’s `GradableUnit` and the matching revision of `AnswerDoc.current.finalText`, not the draft, transcript or an earlier normalized version. Continuation boxes identify the same unit. Load `resources/agents/grader.md` fresh (user copy wins) and the active, validated schema. Pass the question, ordered criteria with printed marks and markup, `scoringRule`, verbatim selection instruction, and relevant schema text and section policy. The model proposes an **uncapped** award. It does not choose the maximum.

**Evidence and enforcement.** Activate only the parked Markdown schema rules the grader will read. Keep matching rules and length policies in editable files, not TypeScript. Ask for criterion IDs and points, keyword hits/misses with answer spans, applied section policy and estimated confidence. Main verifies those against the committed answer and scheme: required `<b>`/`<u>` anchors need a schema-permitted near-exact match or a listed alternative; a synonym or invented quote does not count. Check finite nonnegative points, criterion bounds, consistency of the total, and the printed selection rule (no double-counting translations, alternative branches or rubric bands). For every referenced diagram, resolve and attach the linked original bitmap before the sole grader call. If any image is unavailable or the configured route lacks declared image capability, leave the unit ungraded without dispatch. 5a accepts verified linked bitmaps from its main-process caller; 5b integrates the existing bitmap broker and committed page linkage. No second call.

A length deduction requires **both** permission from the resolved section policy **and** verifiable printed scheme evidence for the limit and deduction. `GradableUnit` has no printed word-limit field: cite committed scheme text or do not deduct. For example, SPM Science A’s `per_scheme` is not itself a limit; B/C’s `none` permits no penalty. A `{max_words}` hint or printed mark allocation is not evidence of a scheme penalty. After validation, main applies `schemeMaxMarks === null ? awardedMarks : Math.min(awardedMarks, schemeMaxMarks)`. Preserve both numbers and the nullable printed cap. A bad schema, unsupported rubric, malformed reply or failed call yields a safe notice and log entry, not a partial grade.

## 2. Save each grade once and resume safely

Use the existing session Harness and `analysis-v5.sqlite` through `durable.ts`. Register one versioned Grader Task and one session-scoped grade Document family with explicit `initial` and `checkpointWhen`; no second database or persistent queue.

- **Address and contents:** `(runId, unitId, answerRevision, gradingInputDigest)` within the session. Bind the digest to the rubric, active schema and grader prompt. Save validated criterion/keyword evidence, section policy, uncapped and final marks, nullable cap, confidence source, route and commit time. An edit makes the old result non-current; it does not overwrite the answer or evidence.
- **Admission and commit:** Derive remaining work from saved answers and grades. In a Harness transaction, return the matching committed grade, join its admitted task, or admit one new task. Task inputs carry identity/digests only. Record dispatch intent before the network call. Recheck the current run, answer revision and grading inputs before atomically committing the grade and terminal outcome. A double click or lost acknowledgement cannot create a second committed grade.
- **Restart:** Open paused. Reading a paper, opening the log, or resuming Vision/Formatter cannot authorize a grader call. On Continue, skip committed identities. If a call may have reached the provider but no result committed, say that it may already have been charged and require explicit Retry. Durable storage does not guarantee exactly-once billing.
- **Stop/Close:** Stop admits no next unit; the bounded in-flight unit may settle. Close/Switch/Delete latch departure before waiting. Preserve the Phase 4 order: release mic/close speech socket, abort and settle Formatter, drain answer writes and admissions, stop runners, cancel bitmap waits and grader transport **before** waiting for idle. Drain tasks and commits, close the Harness, drain/detach the log and release readers before switching or deleting. Refuse deletion if release fails; discard late results.

## 3. Show the score and a safe activity log

Use the existing answer panel for the score. Add a collapsible, keyboard-accessible **Agent log** on the right, available before grading and labelled in English and Malay. The only source is the selected session’s append-only `agent-log.jsonl`.

- **One read contract:** `agentLog:read({subjectId, sessionId, cursor?, limit?}) → {rows, nextCursor}`. Main validates sender, active session and bounds, resolves the path itself, and returns only typed rows. Read on expand, refresh while open, and drop stale replies on switch. No renderer filesystem access, full-file reads or subscription service.
- **Allowlist at write and read:** Worker, timestamp, duration, safe model label, thinking preset or `custom`, task status, attempt, numeric counts/usage, labelled grader estimate and fixed error code. Native probabilities are unavailable in Phase 5; never synthesize them. Show unavailable data as unavailable. Localize errors from codes. Keep actual keywords and answer evidence in the grade Document; log counts, not content.
- **Fix the existing boundary rather than exposing it:** `analysis/session-log.ts` currently permits bounded free-text messages/details and custom thinking JSON. Neither belongs in task rows. `voice.format.*` currently goes to `session-log.jsonl`; emit only its safe Formatter task metadata into the agent log. Never copy raw lines, prompts, answers, images, responses, reasoning, paths or secrets. Re-project legacy rows and skip malformed ones.

## Build and verification

| Slice | Work | Offline proof |
|---|---|---|
| **5a — Grader contract** | After binding approval and spec amendment: role Markdown, schema reader, caller and pure validator. | Golden examples for anchors vs synonyms, alternatives, selection rules, missing rubric, limited/unlimited sections, over-cap and null-cap awards; loopback malformed/truncated output. |
| **5b — Durable backend** | Task, Document, sequential admission and teardown. | Real pinned SQLite and counted loopback calls: duplicate Grade, edit during dispatch, kill mid-call and after commit/before acknowledgement, Stop/Switch/Delete with pending work. |
| **5c — Log wiring** | Typed writer projection, safe Formatter events and paged IPC reader. | Put private markers in messages, custom thinking, nested usage and provider errors. Check disk and IPC, cross-session isolation and a torn final line. |
| **5d — UI only** | Grade/Continue/Retry, score in the existing answer panel, collapsible log. No scoring logic in the screen. | Built Electron smoke: grade a fully answered fixture paper, reopen, inspect a failure, switch papers, and verify no extra calls. |

After each slice run `npm test`, `npm run typecheck` and `npm run build`; report and stop for review. Target **five new implementation/test files**: `resources/agents/grader.md`, `src/app/main/grading/{grader.ts,grade-task.ts,grading.test.ts}`, and `src/app/renderer/ui/AgentLogPanel.tsx`. Extend the existing schema, session/lifecycle, IPC, log, UI and smoke files in place.

**Leave out:** checker or classifier fallback, persistent grading queue, grade-history screen, results dashboard, log search/filter/export, and post-grading colours or detailed overlays. Export belongs to Phase 8; overlays belong to Phase 6.

### Three acceptance checks

1. **Mark one fully answered, hand-scored paper.** Check every subpart, including a missing mandatory anchor, a long answer in an unlimited section and valid points above a printed cap. Expected and committed scores agree.
2. **Interrupt and reopen.** Interrupt during the second unit after the first score is saved. Reopen without a network call; Continue never re-marks the first. An uncertain paid attempt needs explicit Retry.
3. **Explain a failure without revealing an answer.** Force a provider failure. A useful notice and matching log row appear. Neither the file nor panel contains a test answer, prompt, path or secret; switching papers removes the old rows.

Run all three offline first. A separate, owner-approved live check may use three pre-analysed, hand-scored subparts, one named model/endpoint, **three outbound attempts total**, no retries, and no fresh Vision or Formatter calls. Agree token and currency ceilings before sending; if spend cannot be bounded, stay offline. The sample tests real marking quality, not full-paper recovery.


## 5a gate report — offline PASS, awaiting owner review (2026-12-03)

- Step 0 committed at `6d7ff10`; master spec v5.17, one structured chat completion, grader-estimated confidence, no native classifier binding. No active Judge invocation remains in the master spec.
- Added the editable grader prompt, validated matching and diagram policy reader, standalone grader caller and deterministic response validator. Reused the Formatter transport with existing role routing, main-only credentials and an abortable deadline. Fresh schema and prompt are hashed into the grading input digest. The grader consumes only committed final wording. No automatic repair or retry.
- Validate criterion IDs, per-criterion bounds, totals, answer spans with whole-word boundaries, marked anchors, explicit alternatives, supported selection rules and verified printed length deductions; retain uncapped and capped marks. Reject ambiguous rubric structure before dispatch. Near-exact matching currently permits Unicode normalization, case and whitespace variation, not arbitrary fuzzy or semantic matches. Selection/branch/band and deduction recognition is intentionally conservative; unsupported or ambiguous printed formats remain ungraded. For non-anchor semantic correctness, a genuine quotation alone cannot establish correctness; live marking quality remains unverified.
- Diagram input requires a main-owned bitmap list matching the figure references and question fragments, and a configured model with declared image input capability. Loopback proves a single request with an attached bitmap, zero requests for missing bitmap or image capability. Resolving and verifying original bitmaps from committed pages through the broker belongs to 5b; the 5a caller trusts the main host for original-image provenance. No production grading IPC, scheduling, database registration, or UI yet.
- Offline tests: **484/484** (46 files; 11 new grader tests), typecheck PASS, build PASS. Initial focused test exposed a substring boundary bug; fixed and reran all three required checks. The build exercises the existing app and shared transport; the standalone grader is covered by tests/typecheck and not yet reached from the built app. Node v26.13.0 via existing NVM. No dependency changes, live model calls or real marking accuracy claims. No 5b implementation. Stop for owner review.
