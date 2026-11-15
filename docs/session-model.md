# Session model

Phase 1 defines the on-disk shape of a subject and a session. It does **not**
create the Pi Durable storage — that is Phase 3. Nothing here is a stub for it.

## Folder tree

```
subjects/
  <subjectId>/
    subject.json
    sessions/
      <sessionId>/
        session.json
        question.pdf
        scheme.pdf
```

## `subject.json`

```jsonc
{
  "version": 1,
  "id": "3f2a...",              // 32 hex chars, path-safe
  "name": "Biology (SPM)",
  "createdAt": "2026-11-14T05:00:00.000Z",
  "settings": {
    "medium": "BM",             // "BM" | "DLP"
    "schemaId": "spm-science",  // file stem, or null
    "customModels": [            // subject-curated provider model selections
      { "providerId": "…", "modelId": "…", "thinkingLevel": "medium" }
    ]
  }
}
```

Universal role routing is stored in `<userData>/settings.json`, not repeated in
`subject.json`. There is no default model, so an unassigned role must remain
representable. Subject `customModels` contain only a provider/model selection and
its thinking level; they do not invoke a model in Phase 1.

## `session.json`

```jsonc
{
  "version": 1,
  "id": "9c1b...",
  "subjectId": "3f2a...",
  "name": "2023 Trial Paper 2",
  "createdAt": "2026-11-14T05:00:00.000Z",
  "questionPdf": { "fileName": "question.pdf", "bytes": 1843200, "sha256": "…" },
  "schemePdf":   { "fileName": "scheme.pdf",   "bytes": 921600,  "sha256": "…" },
  "pairing": "paired",          // "paired" | "suspicious" | "unknown"
  "pairingNote": null
}
```

The manifest records **filesystem truth** — which files, how big, what hash, and
whether they look like a pair. It never records grading state. That belongs to
the Pi Durable Session (Phase 3), so adding it later needs no migration here.

## The pairing heuristic

Spec §7 requires a non-blocking notification when the two PDFs cannot be paired,
and requires the session to proceed anyway. Phase 1 has no vision model, so
pairing is judged from filenames and PDF structure only.

**The user assigns the slots; the heuristic only verifies.** Each PDF is imported
into an explicit slot — `question` or `scheme` — chosen by the user. The app
never guesses which file is which, because a wrong guess is invisible to the
user and poisons every downstream phase. The heuristic compares the *content*
of the two slots against the user's labels.

| Signal | Reading |
|---|---|
| Filename mentions scheme/answer/markah/skema/jawapan | likely a scheme |
| Filename mentions question/paper/soalan/kertas | likely a question |
| Slot contents agree with the user's labels | `paired` |
| Slot contents contradict the user's labels | `suspicious` — warning toast |
| Neither file identifies | `unknown` — yellow note, session opens |

`suspicious` is the only outcome that raises a warning, because it is the only
one where the user's explicit choice looks wrong. `unknown` is a first-class
outcome, not a failure: the session opens normally with a note that pairing
could not be verified.

**This heuristic is a placeholder for Phase 3**, where the Vision Task reads
both documents and can compare actual content. It is deliberately conservative
because a wrong `paired` verdict is worse than an honest `unknown`.

## Validation

Both PDFs are checked before any copy:

1. Exactly two imports, one per slot, no duplicates and no missing slot.
2. Extension is `.pdf` (case-insensitive).
3. Size is > 0 and < 200 MB.
4. The first 5 bytes are `%PDF-`.
5. The two paths are different files (same inode → rejected).

A failure returns a specific error code (`E_NOT_A_PDF`, `E_PDF_TOO_LARGE`,
`E_SAME_FILE`, `E_SLOT_MISSING`, `E_SLOT_DUPLICATE`) rather than a generic
message, so the toast can say what to fix.

## Copy semantics

- Files are **copied**, never moved or edited in place.
- Copied to `<sessionId>/question.pdf` and `<sessionId>/scheme.pdf` — fixed
  names, so later phases never have to parse a user-supplied filename.
- The original path is not stored anywhere. After creation the session is
  self-contained; the user can delete the source file.
- The copy is atomic per file (`writeFile` to `.tmp`, then `rename`), and the
  manifest is written **last**. A crash mid-copy leaves an orphan session folder
  with no manifest, which the loader ignores and a later sweep can delete.

## Phase 2 viewer lifecycle

Selecting a session opens only its copied `question.pdf` through the main-process `question://` Range protocol. The renderer receives no filesystem path. Switching sessions unmounts the instance; its render tasks, loading task, document proxy, canvases, observer, and worker are torn down before the next document is opened. Deletion remains immediate; Windows file-handle behavior is not tested in this environment.

## Deletion

Deletion is immediate and unconfirmed (spec §7):

- `session:delete` removes the session folder recursively.
- `subject:delete` removes the subject folder and every session in it.
- No confirmation dialog, no refusal while sessions exist. The session folder is
  self-contained, so nothing outside it is affected.
- The UI makes the consequence legible *before* the click (the delete control
  names what will be removed, e.g. "Delete Biology (SPM) — 3 sessions"), but does
  not interrupt with a modal afterwards.
