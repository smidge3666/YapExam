# Schema editor: settings above, marking instructions below

**Implemented independent improvement (2026-12-04).** The base version remains complete. This change does not alter the grading rules.

## What the student does

Open **Settings → Schemas** and click a test by name. At the top, see its name and settings. Underneath, read its marking instructions like a page in a notebook, with headings, lists and examples. Click the pencil labelled **Edit schema** beside the instructions. Type directly into the paragraph you want to change; the rest of the page stays formatted. For example: “This paper uses underlining for key terms in definitions. The longer questions have no underlining.”

Change a setting if needed, then click **Save** once. If the file came with the app, the button says **Save as your copy**; the original stays available. **Cancel** leaves both the old settings and the old wording in place.

## The only three things to build

1. **Settings for the selected file.** Reuse the existing list. Show the display name, paper sections and their word-limit choices, language settings, and supported marking choices. Use lists for choices and switches only for real on/off settings. For example, bold/underlined terms currently support exact or near-exact matching, not an “ignore underlining” switch. Don't invent choices for fixed rules.
2. **A pencil that edits the page itself.** Show the whole human-readable part of the file, not the settings text. Make headings, lists, emphasis and examples readable while the student edits in place. Use a local, source-preserving Markdown editor; verify its package docs and behaviour on an actual bundled schema before adoption. Keep ordinary keyboard editing and undo. Display unfamiliar syntax without deleting it; don't execute embedded content or load remote media.
3. **One save for the whole file.** Keep one draft of the original `.md`. Change only the affected settings or wording; do not rebuild untouched text from the controls. Reuse the existing file reader, validation, notifications/logging and save-to-user-copy behaviour. Keep the draft on failure; don't discard edits on navigation without asking. If a header cannot be edited safely with controls, reuse today's plain-text editor rather than guessing at its contents.

**Cut from the build:** no new advanced repair screen, separate reading/preview tab, settings wizard, custom editor toolbar, or bespoke controls for rules with only one legal value. Leave New and Delete as they are. Keeping existing text intact and protecting the shipped original are requirements, not extras.

## Fit and file budget

The one deliberate conflict is with [master spec](../master-spec.md) §§6 and 16: today the primary editor shows the whole file as text rather than as a form. On approval, amend that wording **before code**. Keep global Settings as the editing location and subject settings as the selector. Keep the same filename/ID, one-file format, storage rules and grading inputs. The instructions give the grader context; they do not override printed marks or mandatory matching rules. Saving must not launch grading or rewrite past results.

**Target: two new project source files** — `src/app/renderer/ui/SchemaEditor.tsx` (the detail view) and `src/app/renderer/ui/schema-draft.ts` (lossless edits to the file). Extend the existing schema tests, Electron smoke script, `App.tsx`, styles and translations in place. No new service, storage format or test runner. This plan is one new documentation file; the documentation map is an existing file.

## Three checks for done

1. **Write like a student.** Open a schema, click the pencil, add a heading and a bullet about underlining. The student can read the formatted page and edit the bullet where it appears, without seeing the file header or switching to a preview.
2. **Save and use a real change.** In a subject already using a shipped schema, change its matching choice and a sentence, then **Save as your copy**. Reopen: both edits are there, the subject still points to the same schema, and the shipped original is untouched. In an offline grading check, confirm both the selected choice and the new sentence reach the grader; no live call needed.
3. **Back out without damage.** Open that copy, change a setting and delete a paragraph, then **Cancel** and reopen. Both previously saved values are still there. Compare the file before and after: even comments and settings the student did not touch survive.

If the owner requests implementation, use the checks above and run `npm test`, `npm run typecheck` and `npm run build`. Report the actual results and limitations.


## Implementation and verification — 2026-12-04

- Added the two planned renderer files: `SchemaEditor.tsx` and `schema-draft.ts`.
  Settings edit known YAML values by source range, with semantic reparse
  verification. All five bundled files have structured controls. Comments,
  unmodified values, body text and delimiters remain intact. Existing records
  are editable through controls; adding/removing section, medium or exemption
  records and unsupported YAML use the inline full-source editor.
- The local CodeMirror 6 notebook preserves the Markdown source, formats
  headings, bullets, emphasis, inline and fenced code, and reveals markup on
  the active line. Links, images and embedded HTML remain inert source. Keyboard
  editing and undo work without a preview tab or custom toolbar. The five
  CodeMirror packages are pinned exactly.
- One draft and one Save/Cancel pair cover both settings and body. Navigation
  and the in-app close control use a non-blocking discard confirmation. Invalid
  saves retain the draft and previous on-disk copy. The existing schema IPC and
  atomic main-side write remain in place; title extraction now uses the YAML
  parser so quoted display names appear correctly.
- Updated spec to 5.37 before code. New/Delete and subject schema selection
  retain their original contracts. No live calls or grading logic changes.

**Evidence:** `npm test` 535/535 (48 files), `npm run typecheck` PASS,
`npm run build` PASS. The existing built Electron smoke passed 73/73 on the
integrated editor before the final source-toggle/confirmation refinements.
The final focused built Electron command
`node scripts/smoke.mjs --schema-editor` passed 14/14 in isolated Linux
Xephyr/Metacity with only loopback networking. It exercised a subject pointing
to the bundled Science schema, real keyboard editing, a multiline clipboard
event, undo, save-as-copy, exact disk byte comparisons, reopen, discard
confirmation, Cancel, invalid write and full-source access. A separate
loopback grader test verified the saved exact matching policy and edited body
both reach the next explicit grading request. No bundled resource changed.

**Limits:** Native OS clipboard delivery, IME and cross-platform interaction
were not independently tested. Synthetic multiline CDP `Input.insertText`
was observed to drop blank lines at a CodeMirror viewport boundary; ordinary
per-line typing/Enter and the multiline clipboard-event handler preserved
bytes. The smoke exercises those normal editor paths; it does not claim that
the synthetic injection primitive is safe. Unfamiliar Markdown syntax stays
visible as source rather than being rendered by an HTML interpreter. No
manual visual sign-off or live model verification is claimed.


## Owner layout refinement — 2026-12-04

The settings page has one title and the divider below its tabs. Schema field
groups use plain headings and spacing without cards. Medium IDs are shown
directly beneath Languages; allowed languages use a checkbox dropdown and
normalization uses a single-select dropdown with readable language names.
The dropdown choices come from the selected schema, including its saved
choices during draft editing; use Edit source for a new language tag. Save
and Cancel remain below the notebook in normal document flow.

Alternative separators no longer have a dedicated control. The bundled
Markdown bodies document the existing policy and how to edit it through
Edit source. All five bundled YAML headers are byte-identical to HEAD;
there are no grading runtime changes or writes to user schemas.

Verification: 535/535 unit/integration tests (48 files), typecheck PASS,
production build PASS, and focused built Electron smoke 18/18 PASS in the
isolated loopback-only Linux environment. The additional checks exercise
header spacing, non-floating actions, unboxed settings, language dropdowns,
dependent normalization choices and cancellation. Manual visual review is
left to the owner.

## Section settings refinement — 2026-12-05 (spec v5.58)

New schemas start with an empty section list. The structured settings editor
can add and remove sections, including the final section. Each section has an
ID and its own optional word-limit hint. For newly defined sections, enter
the full printed heading as the ID; matching remains case-insensitive,
whitespace-collapsed and whole-line. Existing explicit `heading_pattern`
values, including aliases and empty patterns, retain their previous meaning.
These remain accessible in Edit source; the redundant separate heading-pattern
control is removed. Field-level explanations are available in English and Malay.

Section edits preserve unrelated source and the Markdown body. Newly added
sections initially have an empty ID, which must be filled in before saving.
Unfamiliar YAML that cannot be safely edited still uses the existing source
editor. Section changes remain part of the same Save/Cancel draft.
