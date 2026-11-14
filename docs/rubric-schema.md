# Rubric schema format

Phase 1 **lists** schema files and lets a subject reference one. It does not
parse, validate, or apply them. This document records the format the files will
have so Phase 3 has a target, and so the Phase 1 UI can label them sensibly.

**Nothing in Phase 1 reads the YAML.** `schema:list` returns file names only.

## Location

```
<userData>/schemas/*.md          user-authored, editable
<app>/resources/schemas/*.md     bundled defaults, read-only
<app>/resources/schemas/custom/  reserved for user-created schemas
```

A user file shadows a bundled file of the same stem. Editing a file takes effect
on the next Task invocation (spec §21) — no rebuild, no restart.

## Format

YAML frontmatter plus a prose body (spec §16):

```markdown
---
schema_id: spm-science
display_name: "SPM Science (Paper 2)"
regions: ["MY"]
levels: ["SPM"]
mediums: ["BM", "DLP"]
sections:
  - id: A
    heading_pattern: "Bahagian A"
    length_limit: "per_scheme"
    matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: "Bahagian B"
    length_limit: none
    matching: "keyword_exact_or_near"
language:
  bm_always_allowed: true
  technical_terms_exempt: true
  dlp_accepts_bm_and_en: true
matching_policy:
  bold_underline: required_near_exact
  synonyms: no_mark
  alternatives: as_listed_in_scheme
diagram_policy:
  placeholder_behaviour: grader_requests_image
judge:
  state_is_formatted_answer: true
  question_type_per_criterion: "score"
---
# SPM Science Grading Rules

Prose describing nuance, examples, edge cases — quoted into the grader and
checker prompts.
```

## What code may and may not do

| Allowed | Forbidden |
|---|---|
| Read `schema_id`, `display_name`, `sections[]` | Knowing that `A` means "Bahagian A" |
| Look up a section's `length_limit` for a given section id | Hardcoding any length policy |
| Quote the prose body into a prompt | Hardcoding "SPM" behaviour |
| Report a parse error and block the session | Silently defaulting a missing section |

The interpreter knows only that a schema *may* define sections with policies. If
a schema has no `sections` key, no section policies apply — it does not fall back
to SPM's.

## Phase 1 behaviour

- `schema:list` enumerates `*.md` in both locations, user files shadowing
  bundled ones by stem.
- `displayName` is derived from the filename (`spm-science` → `Spm Science`)
  because Phase 1 does not parse frontmatter. Phase 3 replaces this with the
  real `display_name`.
- A subject may reference a `schemaId` that does not exist on disk (the user
  deleted the file). This is **not** an error in Phase 1: the reference is
  stored, and the UI marks it missing. Blocking a subject on a missing schema
  would be Phase 3's call, not Phase 1's.
- Five schema files exist as **empty skeletons** in `resources/schemas/`
  (`spm-science`, `spm-sejarah`, `stpm-science`, `a-level-science`,
  `generic-keyword`), plus `resources/schemas/custom/`. They are created so the
  Phase 1 explorer has something to list and so Phase 7 only has to fill them in.
  **They contain no content and are not valid schemas.** Phase 1 must not parse
  them, and `schema:list` must not imply they are usable — an empty file is
  listed with a "not yet written" marker in the UI.
- An empty or unparseable schema is **not** an error in Phase 1, because nothing
  parses it. Phase 3 introduces the parse error path (`E_SCHEMA_PARSE`, spec §19).
