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
    "routing": {                // partial: an absent role is unassigned
      "checker": {
        "model": { "providerId": "…", "modelId": "…" },
        "thinking": { "kind": "preset", "level": "high" },
        "temperature": null,
        "maxOutputTokens": null
      }
    }
  }
}
```

`routing` is `Partial<Record<Role, RoleRouting>>` on purpose. There is no
default model (spec §22.12), so "no checker assigned" must be representable. The
UI shows an unassigned role as a gap, not as a silent fallback.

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
  "pairing": "paired",          // "paired" | "unpaired" | "unknown"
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

| Signal | Reading |
|---|---|
| Filename mentions scheme/answer/markah/skema/jawapan | likely the scheme |
| Filename mentions question/paper/soalan/kertas | likely the question |
| Both files identify the same way | `unpaired` — the two PDFs are probably the same document |
| Neither file identifies | `unknown` |
| Both identify, and differently | `paired` |

`unknown` is a first-class outcome, not a failure. The UI shows a yellow
"couldn't verify" note and the session opens. Only `unpaired` — where the
filenames actively contradict each other — raises a warning toast.

**This heuristic is a placeholder for Phase 3**, where the Vision Task reads
both documents and can compare actual content. It is deliberately conservative
because a wrong `paired` verdict is worse than an honest `unknown`.

## Validation

Both PDFs are checked before any copy:

1. Extension is `.pdf` (case-insensitive).
2. Size is > 0 and < 200 MB.
3. The first 5 bytes are `%PDF-`.
4. The two paths are different files (same inode → rejected).

A failure returns a specific error code (`E_NOT_A_PDF`, `E_PDF_TOO_LARGE`,
`E_SAME_FILE`) rather than a generic message, so the toast can say what to fix.

## Copy semantics

- Files are **copied**, never moved or edited in place.
- Copied to `<sessionId>/question.pdf` and `<sessionId>/scheme.pdf` — fixed
  names, so later phases never have to parse a user-supplied filename.
- The original path is not stored anywhere. After creation the session is
  self-contained; the user can delete the source file.
- The copy is atomic per file (`writeFile` to `.tmp`, then `rename`), and the
  manifest is written **last**. A crash mid-copy leaves an orphan session folder
  with no manifest, which the loader ignores and a later sweep can delete.

## Deletion

- `session:delete` removes the session folder recursively.
- `subject:delete` is **refused** while the subject holds any session. Deleting a
  subject with sessions is a destructive act that deserves an explicit
  two-step UI, and Phase 1 does not have one. The error is
  `E_SUBJECT_NOT_EMPTY` with the session count.
