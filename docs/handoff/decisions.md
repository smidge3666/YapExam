# Owner decisions — Phase 4

**Status:** active Phase 4 decision ledger. The master spec is authoritative.
Earlier decisions §§0–46 are in [Phase 3](../phase3.md#phase-3-owner-decisions).
Phase 2 owner approval is in [Phase 2](../phase2.md).

## 47. Phase 4 plan approval — 4a only

Use a write-only password input cleared immediately on Save, not a native clipboard flow. Allow basic_text with the existing weak-storage warning rather than blocking Linux users. Test saved credentials only by explicit action in main. Select the multilingual STT profile explicitly. Seed mixed_above 0.05, wrong_at_or_above 0.80, min_tagged_fraction 0.8 in each shipped policy; reject 0/1 thresholds that overreact to isolated tags. Prefer ~100 ms frames in 4b to reduce IPC chatter. Preserve spoken provenance, unassessed missing evidence, A-Level medium mapping and commit-only Send. Fix rule 6 in 4b, not 4a. No further gate or paid call authorized.

## 48. Use the simplified plan for the remaining Phase 4 gates

The owner selected the [simplified plan](../phase4-plan.md). Assess the recording, not every edit; derive answered state from the saved record; extend the existing pop-ups instead of adding a second system or separate inspection screen. Aim for six new working files plus two or three tests for 4b–4d. Preserve the 4a decisions, close/recovery safeguards and prior gate boundaries. This is a documentation decision, not authorization to implement 4b or spend.

## 49. 4a sign-off and offline 4b authorization

The owner approved 4a (`5429d7e`) and authorized only the main-process 4b implementation: streaming, one SQLite answer store, Formatter, Rule 6 cleanup, and session teardown. Verify against local loopback or test doubles only. Do not add dependencies or change package files. Live Deepgram/LLM, renderer capture and all 4c work remain out of scope; stop after 4b for review.

## 50. Correct the two 4b preflight findings, then build 4c offline

The owner approved cancellable pending starts and resolving an interim with a covering empty final, with regression tests and the three standard checks before starting 4c. Then implement the active Stage 4c plan with mocked mic and provider boundaries: no live Deepgram/LLM, no real mic, no package changes, and no 4d work. Stop after the 4c report for review. Preserve the trusted-frame boundary and existing SQLite answer semantics.

## 51. Add a bounded offline 4c.5 UX gate before 4d

The owner confirmed 4c passed offline and requested typed Send (and optional Normalize), a local hold-to-talk binding, and an opt-in view of existing marking-scheme criteria. Reject a voice-only composer, a shortcut that steals normal text entry, and a rubric view on by default or using raw HTML. Keep existing SQLite receipts, spoken evidence, discard guard, and trusted mic boundary. No live service, hardware, or dependency changes; 4d and its acceptance artifacts remain unauthorized.

## 52. Approve 4c / 4c.5 and run only the offline 4d gate

The owner approved the existing mic-optional UX and authorized the built-app offline regression, four SIGKILL boundaries, local fault injection, privacy canary scan, viewer teardown and verification handoff. Reject treating simulated recognition or Linux file deletion as evidence for real speech or another OS. Use isolated profiles, fake input and loopback services only; do not change the package files. Stop for review before any live mic, Deepgram or LLM check.


## 53. Remove manual Phase 4 setup blockers

The owner requested subject folders in the workspace sidebar, a right-side subject settings view to select the schema, and themed input controls. Restore one folder/session tree in place of the flat list; keep the global schema editor separate from explicit assignment. Do not bypass speech-policy validation, auto-assign schemas, expose saved keys, or run live services. This is a correction before owner testing, not approval of 4d.


## 54. Approve Phase 4d and close Phase 4

On 2026-12-03 the owner confirmed the notification correction worked, reported that their live-side tests with Deepgram tokens had passed, and approved closure, requesting separate commits and temporary-file cleanup. Accept the measured Linux offline gate plus owner-reported live testing; do not turn that report into an independently measured five-subpart or cross-platform result. Phase 5 planning is next, not an implementation authorization. Preserve the original plan and gate records and reject additional paid or hardware checks by the agent absent separate approval.
