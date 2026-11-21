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

The manifest records **filesystem truth** — which files, how big, what hash — plus
the **pairing verdict**, which is derived from committed analysis rather than from
filenames (see "Pairing: content-based verification" below). It never records
grading state. That belongs to the Pi Durable Session (Phase 3), so adding it later
needs no migration here.

## Pairing: content-based verification (Phase 3)

Spec §7 requires a non-blocking notification when the two PDFs cannot be paired,
and requires the session to proceed anyway. Phase 1 had no vision model and no
analysis output to compare, so it left `pairing` at `unknown`. Phase 3 resolves it
**from committed analysis**, which is content-based and costs **no model call**
(contract §16c).

**The user still assigns the slots; nothing is guessed from filenames.** Each PDF
is imported into an explicit slot — `question` or `scheme` — chosen by the user.
Filename inference was removed in v3.5 because the two slots are authoritative and
filename guessing only produced false alarms; it is **not** reintroduced here.

### The rule (contract §16c)

Run after **both** slots have committed pages, over the **owner's selected page
range only** (§15b.3 — comparing unselected pages would invent a mismatch the user
cannot act on):

```
qNumbers = question ids found in question-slot committed pages
sNumbers = question ids found in scheme-slot committed pages
qMarks   = per-question question_allocation totals
sMarks   = per-question scheme maximum totals

paired     ⟺ qNumbers == sNumbers (set equality)
           AND every shared question's question_allocation == scheme maximum
suspicious ⟺ symmetric difference non-empty,
           OR a shared question's question_allocation and scheme maximum disagree
unknown    ⟺ either slot has zero committed pages
```

**Consequences.**

- The verdict is stored in the **manifest** and mirrored to
  `SessionSummary.pairing`; `pairingNote` names the differing question ids.
- A `suspicious` verdict raises a **non-blocking notification**; the session stays
  usable and grading is not blocked.
- Pairing requires analysis. Before any page is committed the field stays `unknown`
  with a null note — that is a correct state, not a failure.
- Pairing is **not** staleness: see contract §16d for question-to-scheme *drift*,
  which asks "did the two analyses disagree about **this** question?"

| Signal | Reading |
|---|---|
| Explicit user slot choice | authoritative for *which file is which* |
| Filename content | **ignored** (removed in v3.5, still ignored) |
| Committed question and scheme page content | **the pairing verdict** (Phase 3, contract §16c) |

Status: **specified, not built.** Phase 3 Step 3. Coupling to the analysis pipeline
is in [`phase3-contract.md`](phase3-contract.md) §16c.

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

Selecting a session opens its copied `question.pdf` through the main-process `question://` Range protocol. The marking scheme is opened only on explicit user action and uses a second independent `scheme.pdf` instance. The renderer receives no filesystem path. Switching sessions unmounts both instances; render tasks, loading tasks, document proxies, canvases, observers, and workers are torn down before the next document is opened. The scheme width is persisted as a UI preference; scrolling remains independent. Deletion remains immediate; Windows file-handle behavior is not tested in this environment.

## Deletion

Deletion is immediate and unconfirmed (spec §7):

- `session:delete` removes the session folder recursively.
- `subject:delete` removes the subject folder and every session in it.
- No confirmation dialog, no refusal while sessions exist. The session folder is
  self-contained, so nothing outside it is affected.
- The UI makes the consequence legible *before* the click (the delete control
  names what will be removed, e.g. "Delete Biology (SPM) — 3 sessions"), but does
  not interrupt with a modal afterwards.

## Phase 2 amendment (v3.5): authoritative slots and pairing

- `questionPdf` and `schemePdf` remain the persisted slot refs (file metadata). The **slot chosen by the user** in the create/edit dialog is authoritative: question-slot file is saved as `question.pdf`, scheme-slot file as `scheme.pdf` (or cleared). There is no filename-based pairing inference, no pairing warnings/toasts, and no "detected question / detected scheme" UI copy.
- `pairing` is stored as `"unknown"` and `pairingNote` as `null` for new/edited sessions. Existing fields are preserved for forward compatibility but are not derived from filenames.
- **Superseded for the verdict only (Phase 3):** `pairing` is now filled from committed question and scheme page content, not from filenames — see "Pairing: content-based verification" above and contract §16c. The v3.5 rule that filenames never determine pairing still stands.
- `question://` now serves `?slot=question|scheme` with a main-owned filename map (`question.pdf`/`scheme.pdf`); renderer never passes filenames or paths.
