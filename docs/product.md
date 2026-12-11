# YapExam — product specification

YapExam is a local-first Electron desktop application for practising examination papers with their original marking schemes. Students can type, speak or write answers, get AI-assisted marking and revisit questions independently. The application is not an exam-taking or official marking service.

This file is the primary product reference. The subsystem documents define the implementation contracts. Describe what exists, not a roadmap; explicit owner decisions take precedence. The base application is complete, but [release validation](known-issues.md) is not complete.

## Student workflow

1. Create a subject and choose a schema. The schema defines the answer language and provides examination guidance.
2. Create a session with separate question and marking-scheme PDFs. The editable session name defaults to the question filename without the extension.
3. Open the session, review the page selection and models, and explicitly start Analysis. Page-range edits are validated only when saved (including Enter); page selection and analysis confirmation open in viewport-level dialogs that scroll on short windows. The session status reports Needs review when structuring is unresolved or produces no units. Once page extraction and whole-paper structuring are verified, detected question boxes become selectable and answerable (unresolved regions are marked for review).
4. Select a question and type an answer, dictate with the microphone or draw in Write Mode. Unsent wording and editable ink are automatically saved per answer unit and restored when returning to that unit or reopening the session. Normalize is optional and does not submit or grade. Save/Send stores an answer; explicit Grade grades the applicable saved revision.
5. Review the mark and feedback next to the question. Open the original marking scheme beside the Analysis/Grading tabs when desired. Clear grade removes the current assessment without deleting the answer.
6. Save an interesting question to Practice. Review it independently, reveal the saved scheme, mark Known/Try again locally, or explicitly request AI grading.

No provider is necessary to create subjects, import or read PDFs. AI operations require appropriate configured roles, usable evidence and explicit user action. Never silently widen the selected page range, substitute a different provider or infer missing marks.

## Interface

- Home: recent sessions, subject navigation and a configurable session-creation heatmap. Counts reflect existing session timestamps, not completed papers.
- Subjects: searchable sessions, automatic subject schema persistence, editable session names and confirmed deletion (from the open paper’s three-dot session menu). Original imported files are never changed. Deleting a subject with saved Practice cards requires a keep/delete/cancel decision.
- The left navigation displays a miniature first page of each visible session's question paper, including its cover drawings. Missing or unreadable question PDFs show a quiet placeholder. Subject folders, search, selection and analysis-status actions remain available.
- Paper: default 75% PDF zoom; question and marking-scheme panes; resizable Analysis/Grading and marking-scheme overlays share the side-panel space rather than resizing the paper; the question toolbar remains accessible above the exposed paper area. The left navigation sidebar pushes the paper area aside when opened. The pencil icon beside the page and zoom controls toggles Draw Mode. The question page map distinguishes Vision success from pages with fully paired grading evidence; scheme pages show Vision status only. Question boxes select an answer unit. Linked stimuli and detached answer spaces are visually distinguished from question boxes. Selecting a detached region selects its owning unit; toolbar page jumps connect prompts and answer areas. In Write Mode, a resizable side-by-side Answer sheet supplies a blank canvas for the selected unit without changing its identity or save/grade workflow.
- Composer: microphone, conditional Normalize and Send; loading uses the composer rather than changing its height. Voice is optional. While an answer composer is active, its printable hold-to-talk shortcut takes precedence over focused paper controls (including Space); editable fields, selects, dialogs and inactive paper surfaces retain normal key behavior. Pointer use releases focus from ordinary paper controls; open menus and keyboard activation retain focus. Enter and Tab remain available for keyboard navigation and activation. Preserve drafts and require confirmation when replacing an existing saved answer with handwriting.
- Cover drawing: Draw Mode is available once the question PDF is loaded, even before Analysis. On Page 1, draw outside question boxes to annotate the cover; pen, eraser, undo and clear act on the active writing target. Cover strokes autosave separately from answers and appear in the sidebar preview. They survive re-analysis, but replacing or removing the question PDF resets them. They never change the original PDF or enter grading or Practice evidence.
- Question navigation: previous/next toolbar buttons and W/S shortcuts select and smoothly reveal answerable questions in PDF order, using the same autosaved draft path as selecting a box. Navigation waits for released speech to finish and saves the outgoing typed, spoken or ink draft before switching. Drawing directly in another question switches immediately when the composer is idle and starts saving the outgoing draft in the background, preserving the first stroke; blocked drawing does not queue a later selection. Rapid navigation during a pending save uses the latest target. A failed capture stays on the current question; a failed draft save offers Retry, Cancel or Leave without saving. Navigation never submits an answer or changes its grade. An actively held recording still requires confirmation before discarding; a confirmed discard can proceed even if the cancellation acknowledgement fails. Escape cancels both pending speech navigation and capture. Reveal positions the top of the question at the vertical middle of the PDF viewer (keeping preceding stimulus visible), runs after composer layout, accounts for the floating writing toolbar, and respects reduced motion. The shortcuts are customizable in Settings → Appearance alongside the microphone hold-to-talk shortcut; duplicate bindings with writing tools are disallowed. Shortcuts do not intercept typing or dialogs; bound arrows are consumed at question boundaries but retain native behavior inside open marking-scheme and Analysis/Grading panes.
- Settings: floating modal; General, Appearance, Models, Providers, Agents, Schemas and Debug. Theme presets, custom themes, PDF display filters, overlay appearance, writing preferences, reduced motion and independent animation speed are local preferences. App language is separate from the schema answer language.
- Activity: show meaningful failures to the student and retain redacted diagnostic logs. Routine non-terminal events and retries belong in logs; debug toast suppression does not suppress logging.

## Practice

Saved questions are snapshots, not screenshots of the UI or links that require an existing session. They retain question text, rubric, marks, source context, required clean visual evidence (matched full pages for structured grading, legacy crops otherwise) and schema identity. Duplicate captures do not silently replace a card. Explicit update is revision-checked. Archived cards can outlive the subject; a missing applicable route or incompatible schema blocks provider work rather than inventing a configuration.

Practice has independent drafts, attempts and assessments. Local review/reveal makes no model request; a Practice grade never overwrites the exam-session answer or grade. See [architecture](architecture.md) and [grading](grading.md).

## Scope and boundaries

The app is exam-agnostic in presentation. SPM is the main tested corpus; other bundled schema guides are not evidence of full examination coverage. PDF analysis is model-assisted and may miss questions, misread text or encounter unresolved source evidence. Manual repair is a focused correction, not a general PDF editor. AI marks are advisory and must not be described as official, guaranteed or universally accurate.

## Where to read next

- [Architecture](architecture.md): process boundaries, storage, PDF rendering and Practice persistence.
- [Analysis](analysis.md): extraction, continuation, pairing, repair and recovery.
- [Grading](grading.md): saved answers, schemas, marks and visual evidence.
- [Providers](providers.md): models, authentication, role routing and speech.
- [Testing](testing.md): development commands and measured validation.
- [Known issues](known-issues.md): unresolved limitations and release status.
