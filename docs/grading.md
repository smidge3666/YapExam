# Answers, schemas and grading

YapExam grades one saved answer revision against the active question and verbatim marking-scheme evidence. Grader makes the semantic judgment; main validates the response and controls persistence. The same contract applies to an exam session and independent Practice review.

## Answer capture

- Draft wording and editable vector ink are automatically persisted per analysis run and answer unit, separately from submitted answers and grades. Draft writes make no model request. Edits made before draft hydration are retained and merged with the loaded revision; revisiting or reopening a question restores its own editable vector ink, without overwriting a newer local gesture. Text edits and completed ink gestures are debounced. Outside active paper dictation, ordinary navigation flushes the current unit before switching, while an idle cross-question drawing gesture selects synchronously and starts an address-scoped background flush. A known outgoing save error or busy composer blocks the drawing switch without queuing selection. Background write failures retain the local draft and surface the existing Retry banner; leaving via the app controls drains pending writes. Explicit clear persists an empty modality; stale or conflicting writes reload from disk, and persistent errors retain the local edit while offering Retry and Leave without saving. Changing PDFs, page ranges, or starting a fresh analysis warns before discarding unsent drafts from the current run. Explicit Save/Send commits a submitted revision; finalized paper dictation also queues automatic formatting and submission. An exact draft revision is cleared for the submitted modality in the same transaction, preserving the other modality and any newer edit.
- Voice capture uses the separately configured speech service. Finalized transcription is a draft with main-owned speech evidence; a restored spoken draft undergoes fresh language review instead of being relabeled as typed. Paper dictation persists merged raw wording and speech segments before automatically queuing Formatter → Auto-Send. The FIFO coalesces work per unit, appending to prior text/spoken answers unless explicitly reset. Formatter uses the schema target language and preserves the learner's meaning without inventing an answer. Manual text or speech-evidence changes (including explicit Clear/Reset of an empty draft) invalidate superseded queued and in-flight formatting and clear its pending status. Ink-only draft saves preserve the voice job; auto-submission checks the exact text, speech evidence, structure and saved-answer revision and preserves concurrent ink. Typed review/submission and handwriting saves on other units remain available during background voice formatting; same-unit conflicts and legacy single-take capture remain guarded. Missing or failed Formatter requests retain raw drafts for Retry or manual Send, never silently submit unformatted text. Saved handwriting requires explicit replacement. Revision-conflict recovery preserves locally edited speech leases; stale leases are refreshed through the existing draft read. Active paper navigation cuts the outgoing utterance without waiting for formatting; its final transcript is checkpointed at the original answer address. Practice retains its single-take voice path and explicit Normalize.
- Write Mode captures per-unit ink on eligible question, linked stimulus and owned detached answer-space regions, plus a per-unit virtual Answer sheet. Virtual ink uses a white canvas without PDF rasterization and is appended after on-paper ink. Unused trailing whitespace is trimmed from blank detached spaces and virtual sheets with a margin; visual graph/table backgrounds are retained. The writing toolbar supports pen/eraser, undo and local pen preferences. On-paper live ink is resolution-independent SVG with per-region clipping; the virtual sheet and PNG export share the same curve engine. Variable-pressure strokes use same-winding swept-disk capsules with circular caps, preventing overlap cancellation and preserving rapid pressure transitions; fixed-width strokes retain native round joins. Settings → General exposes stroke smoothing (0–100%); pen settings are captured per stroke. The visual grading contract stores a revision-bound composited PNG for handwritten answers and grades the image directly, rather than requiring a transcription as the authoritative answer. Ink from another unit, UI controls, theme effects and unrelated regions must not enter the exported answer.
- No manual draft-save action is required, including on the last question. Send, Grade and Save without grading are explicit final submissions; automatic paper voice submission is initiated by the student cutting a spoken utterance. OS window close and normal app quit drain pending typed, finalized spoken and ink drafts when the application renderer is loaded and available. Close waits up to five seconds for its acknowledgement; a failed save, busy answer operation or missing acknowledgement offers Keep open (default) or Close without saving. An unloaded, loading or crashed renderer cannot flush; shutdown skips that handshake.
- Replacing an existing saved answer requires appropriate confirmation; stale scans/saves must not overwrite a newer revision. Grade only the saved revision, never a later unsaved edit.

Source: [AnswerPanel.tsx](../src/app/renderer/ui/AnswerPanel.tsx), [QuestionPaper.tsx](../src/app/renderer/ui/QuestionPaper.tsx), [answer-service.ts](../src/app/main/voice/answer-service.ts), [handwriting.ts](../src/app/main/voice/handwriting.ts).

## Single-answer MCQs

A choice is a submitted answer. The host validates the run, option, structure revision, expected answer revision and submission ID. It stores the letter as the final text with a choice input basis and no language or speech evidence. Clear writes an unanswered revision, preserving stale-write protection. Rapid changes serialize per question. Navigation and exit flush pending choices. A transient write failure can retry with the same submission ID. After an answer conflict or stale structure, **Discard selection and reload** drops the pending choice for that question and reads the current evidence and saved answer. The host rejects text and ink draft writes on single-choice units.

Explicit Grade compares a verified single letter locally. A match earns the resolved whole maximum and a mismatch earns zero. Missing keys, unsupported scoring, changed evidence and unresolved marks require review. Unanswered questions stay outside the graded subtotal. The review count includes blocked questions even when unanswered. A grading fault during comparison triggers a per-question notice. A graphic in an option does not require image grading for an exact letter comparison.

The grading service checks the active schema and source PDFs and commits eligible comparisons together in the session writer. Grades bind the evidence, answer revision and allocation to the existing grade identity and clear generation. They record selected and correct letters with null provider, model, thinking and confidence. Clear grade keeps the answer. Written questions continue through the existing grader. Practice uses its independent assessment flow.

## Schemas and agents

Schemas are bounded Markdown files, identified by filename stem. YAML frontmatter contains one required canonical BCP-47 language tag and an optional boolean visionGrading. All remaining Markdown is examination guidance, not executable host rules.

```markdown
---
language: en
visionGrading: true
---

# Marking guidance
Apply the printed marking scheme to the student's answer.
```

Omit visionGrading for automatic evidence-based routing. Use true where the examination requires vision-capable grading for every question. User files shadow bundled files by stem, even when invalid. The central parser rejects legacy/invalid headers. The editor exposes Edit Schema / Finish Editing for marking guidance (no separate source toggle), preserves source bytes outside intended edits and validates before atomic save. The answer-language selector accepts a custom BCP-47 tag through a structured field, using the existing canonicalization and validation policy. An unparseable existing header can still be repaired through Edit Schema. Delete Schema requires confirmation and a clean draft; it removes unused user files, restoring the bundled default for an override. Bundled originals are protected. Deletion of any assigned schema is blocked until subjects are reassigned, including differently cased aliases of the same user file on case-insensitive filesystems. Distinct case-sensitive entries remain independently deletable. Stale assignment requests cannot recreate missing references. Files are capped at 512 KiB.

Runs pin exact schema bytes/digest, canonical language and prose. Changed schema context blocks new analysis continuation, repair and grading until an explicit fresh analysis; saved answers remain readable. Practice likewise checks its captured/current schema identity. Formatter receives text and target language, not rubric rules. Vision and Grader receive delimited schema prose as reference data, not trusted instructions.

The bundled English and Malay SPM Mathematics schemas force Vision grading and describe method/accuracy marks, printed follow-through (ECF), equivalent forms, rounding, graph criteria and subpart matching. Apply the actual marking scheme; do not invent ECF rules or infer scores from point-code suffixes.

The three configurable model roles are Vision, Grader and Formatter. Runtime prompt defaults live in [resources/agents](../resources/agents) (role prompts `vision.md`, `grader.md` and `formatter.md`, plus analysis task prompts `paper-structure.md` and `manual-repair-v4.md` that reuse the configured Formatter and Vision routes); user overrides are loaded at task time. There is no Checker role or automatic second-model voting.

Source: [schema-parser.ts](../src/app/main/analysis/schema-parser.ts), [schema-service.ts](../src/app/main/schema-service.ts), [role-prompt.ts](../src/app/main/analysis/role-prompt.ts).

## Marks and grading admission

Resolve maximum marks using explicit question/scheme allocations and complete required child sums. Distinguish absent, unknown and conflicting marks. Do not replace an explicit unknown or conflict with a guessed number. A confirmed manual maximum may override a conflict for that unit without modifying original extraction evidence. A parent footer is aggregate evidence, not necessarily a single unit cap. Shared marks and Roman child allocations retain their scope.

A grade requires current, sufficient question/rubric/context evidence, a resolved valid maximum, the saved answer revision, matching schema and, for semantic grading, a suitable assigned role. Preserve raw source provenance; reject missing, stale, ambiguous or incomplete required evidence. Do not lower the guard to increase benchmark coverage.

## Adaptive visual route

Ordinary text answers without required visual evidence use Grader. A handwritten image, active visual classification or schema force flag requires Vision with the same Grader prompt and v3 response validator. For structured v4/v5 units, validate all original source references and attach one clean full-page image per distinct matched question or scheme page, including linked stimulus, figure and required visual answer-space pages. Active manual corrections supersede automatic evidence and provide their own source rectangles for verification. A blank detached answer space alone does not add a page; required printed graph/table backgrounds remain available, including when handwriting was written on the virtual sheet. Historical unstructured units retain their source-region crops. If required evidence cannot be obtained or verified, stop before dispatch. The visual request permits up to 16 images including the separately labeled submitted answer, subject to existing payload caps.

Both routes use one tool-free structured grade response. The payload identifies the printed target question (`printedUnitId`) and its matched `schemeText`. Exam-session grading also supplies `paperSchemeContext` from committed marking-scheme pages in physical order and binds it into the grading input digest. Only this optional context is truncated or omitted to stay within the existing 128 KiB request budget; oversized required fields still fail closed. The broader Markdown and full-page images help interpret applicable shared instructions, footnotes and numbering; the grader must assess only the target question and return needs_review for genuinely mismatched evidence. Do not substitute a text-only request for a required visual one, or silently choose another provider. Practice captures its matched pages and unit schemeText independently, retaining inline figure assets for display without saving the entire paperSchemeContext. Full-page grading attachments are not displayed in the Practice prompt or rubric; historical region crops remain visible. Existing cropped Practice snapshots remain supported. Practice follows the same validator and route requirements.

## v3 response and host checks

A response is either graded with flat items and totalAward/confidence, or needs_review with a reason. Each graded item contains id, nullable scope, availableMarks, awardedMarks and reason. The host validates:

- Correct shape, unique nonempty IDs and valid nullable scopes (empty/unknown non-null scopes are invalid).
- Whole nonnegative marks, each award bounded by availability, exact sum of awards equal to totalAward, and total/known child caps.
- A uniquely grounded literal dependency of the form Mx = 0 if My = 0, where unambiguous item mappings exist.

The model interprets alternatives, rejection conditions, mandatory wording, equivalents, selection limits and deductions in the original Markdown before returning net awards. There is no general rubric compiler, exact-substring answer gate, separate deduction field, arbitrary evidence offsets or inferred marking rules. Ambiguous dependency mappings are not themselves an automatic review trigger. Distinguish malformed total fields from inconsistent sums in safe diagnostics.

Confidence is a model estimate, not a calibrated probability of correctness. Needs review and invalid responses are not successful grades.

Source: [marks.ts](../src/app/main/analysis/marks.ts), [grader.ts](../src/app/main/grading/grader.ts), [grade-task.ts](../src/app/main/grading/grade-task.ts), [Grader prompt](../resources/agents/grader.md).

## Persistence and review

Persist admission before outbound work and commit only if the current answer revision, run, source, schema, active correction/evidence digest and clear generation match. Cancel safely; never replay an uncertain provider receipt. Explicit regrade/retry is distinct from resuming UI state.

Clear grade creates a durable ungraded generation; it does not erase answers or ink. A previous grade cannot reappear merely because older input hashes are restored. Manual repair and schema/source changes invalidate affected stale grades. Practice review and grading have independent persistent identities and cannot modify session grades.
