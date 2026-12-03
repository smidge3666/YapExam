# Phase 4 — Answer a question by voice

**Completed plan — owner approved 2026-12-03.** 4a (`5429d7e`), 4c and 4c.5 are approved. The original agent authorization was 4d offline only; the owner subsequently performed live testing and approved closure. See the closeout in the progress record. This plan replaces the remaining work breakdown in the [original plan](handoff/phase4-original-plan.md). No real microphone testing or live calls without separate authorization. See [progress](phase4-progress.md) and [the master spec](../master-spec.md) for status and binding rules.

## What the student will do

1. **Type or speak.** Click a box on the question paper and type into the composer, or hold **Hold to talk** (button or configurable shortcut). During a take the live preview is separate from editable wording. Release to stop.
2. **Review.** Fix the text by hand, or click **Normalize** to tidy it without adding ideas. An allowed spoken language needs no warning. A noticeable mix gets an orange message; a mostly wrong-language recording gets a red message with **Record again** and **Proceed anyway**. If the app cannot tell, it says so. The warning describes the recording, not what the student types afterward.
3. **Save.** Click **Send** or press Ctrl+Enter / Cmd+Enter in the composer. Only after saving succeeds does the question say **Answered**. Typed-only answers carry no spoken evidence or warning. Close the paper, open it again, and the reviewed wording is still there. No score, grading colours or automatic grading. Normalize is optional: a student can send an answer even if Normalize is unavailable.

## What stays, what goes

| Reuse or keep | Don't build |
|---|---|
| The existing question boxes and session storage. Two fragments of the same question open the same answer. Derive **Answered** from the saved answer for this paper and analysis run. | A new overlay, second database or separately stored answered list. |
| Assess the final recording once using its language tags and the selected schema. If the rules or medium changed before Send, reassess the same recording and ask the student to review before saving. A new take needs its own assessment. | A review request on every keystroke or after Normalize. Neither changes the original speech. A section's word-count hint, if applicable, concerns edited text; it does not need another speech assessment. |
| The existing top-right messages, in English and Malay. Say what failed and what to do next. Group identical messages within five seconds. Use the current notification and safe logging paths; never log audio, answer text, credentials or paths. | A second notification system or a separate error-inspection screen. Use the existing message for the safe explanation and retry action. |

**Safeguards worth keeping:** leaving a paper stops the mic, closes the speech connection, settles any formatting or save already in progress, then releases session storage before switching or deleting. Late words cannot land on another question. Sending twice cannot save twice. A failed retake or interrupted save cannot erase the last saved answer. Reopening a paper starts no recording, formatting, analysis or paid retry. Save the original transcript, optional normalized version, final wording and spoken-language status together; do not store audio.

## Build in the existing gates

| Gate | Work and offline proof |
|---|---|
| **4a — setup** | Already built. Keep the write-only credential field, weak-storage warning, explicit speech profile and schema policies unchanged. [Results](phase4-progress.md). |
| **4b — hear and save** | Add the speech connection (prefer ~100 ms audio chunks), optional Formatter and answer saving. Use the existing configured Formatter role, fresh Markdown instructions and the one session database. Fix the existing single-import boundary before adding the Formatter; keep Pi Durable pinned. Test with a simulated speech service and Formatter, real local saves, duplicate Send, interruptions and session changes. |
| **4c — put it on the paper** | Connect the existing box selection to the mic button, editable answer and warnings. Reuse the pop-ups. Test release/cancel, late results, red override, missing tags, both display languages and the saved indicator. Don't change how either PDF viewer scrolls or opens. |
| **4c.5 — mic-optional UX** | Typed-only Send and optional Normalize on the existing SQLite path, a local hold-to-talk shortcut with a text-focus guard, and default-off Debug mode showing the selected unit's linked scheme projection using safe React markup. Extend the existing smoke and stop for review. |
| **4d — prove the loop** | Run the full offline checks, including forced close and reopen, safe logging and viewer cleanup. Record results in the progress file. Run the real-mic checks below only with separate approval for the paper, service and spending limit. |

**File budget:** 4a added **7 files**, including tests and documentation. The former plan proposed **27 more** for 4b–4d. Aim instead for **6 working files plus 2–3 test files** for those gates:

- Main process: `src/app/main/voice/deepgram-stream.ts` for speech, `src/app/main/voice/answer-service.ts` for answer records, saving and the Formatter Task. Keep the Formatter's instructions separate in `resources/agents/formatter.md`.
- Student interface: `src/app/renderer/voice/capture.ts` for mic controls, `src/app/renderer/voice/pcm-worklet.ts` for the microphone's separately loaded sound processor, and `src/app/renderer/ui/AnswerPanel.tsx` for review and Send.
- Put speech settings beside the speech connection, shared messages in `src/shared/ipc.ts`, and notification changes in existing handlers and hooks. Group new tests by **speech**, **saving/recovery**, and, if needed, **student interaction**. Extend the existing Electron smoke checks. The count is a target for implementation, not a reason to mix private credentials with screen code or put instructions in TypeScript.

4d uses `scripts/phase4-offline.mjs` for built-app proof, with recovery, privacy and voice-loop cases grouped alongside it. Focused suites are `src/app/main/voice/{voice-recovery.test.ts,voice-privacy.test.ts}` and `src/app/renderer/voice/voice-loop.test.ts`. Reuse the existing Electron harness, smoke answer fixtures, and Phase 2 session-opening helper. Verify the built app with fake input, two sessions and loopback speech/Formatter; cover SIGKILL mid-capture, in-flight Formatter, before SQLite COMMIT and after COMMIT/before IPC ACK, no automatic service replay, disk-full/config/HTTP failures, untagged speech, late completions across Switch/Delete, privacy and repeated dual-viewer release before deletion. Write `handoff/phase4-verification.md` with the host OS, measured checks and gaps. Run the existing smoke and Phase 2 scripts as regressions; no package changes.

After each build gate: run tests, typecheck and build; record what actually passed and stop for review. The schema thresholds, privacy boundary and data recovery rules are not reduced by using fewer files.

## Three checks that mean Phase 4 is done

1. **Answer five real subparts.** Edit one answer manually, Normalize another, and send all five. Reopen the paper: each question must show the exact wording the student sent. A continuation box must open the same answer. No score appears.
2. **Hear the warnings on real speech.** Across those five takes, try BM, BM with a listed English science term, a noticeable nonexempt mix, mostly English on a BM subject, and an allowed language on a DLP subject. Expect no warning for the allowed answers or exempt term, orange for the mix, and red with a genuine choice for the mostly wrong-language take. If the service supplies too little language evidence, show “couldn't assess”; simulated warnings alone do not pass this check.
3. **Interrupt without losing work.** Save one answer. During another take, switch papers: the mic must stop and no words should follow. Repeat with a forced close during recording or Normalize, then reopen. The previously saved answer must be intact, the interrupted take must not be marked answered, and nothing should restart on its own.
