---
schema_id: generic-keyword
display_name: "Generic (no sections)"
sections: []

# Grading rules are authored here and switch on with the code that reads them.
# Commented keys are NOT read yet: phase 4/5 builds the grader and checker
# roles, and each key is uncommented in the commit that adds its reader.
# (spec §16 "Implemented today vs specified", docs/phase3-contract.md §15)
# language:
#   bm_always_allowed: true
#   technical_terms_exempt: true
#   dlp_accepts_bm_and_en: true
# matching_policy:
#   bold_underline: required_near_exact
#   synonyms: no_mark
#   alternatives: as_listed_in_scheme
# diagram_policy:
#   placeholder_behaviour: grader_requests_image
# judge:
#   state_is_formatted_answer: true
#   question_type_per_criterion: "score"
---


# Generic — no sections

A schema for any paper that has no section headings at all, or for when you have not
looked yet what a paper prints. It declares no headings, so nothing is ever matched
and every page is tagged `unspecified`.

That is not a failure: `unspecified` is the honest tag for a page whose section the
schema cannot identify, and the analyser never guesses one.

## When to use it

- A question paper without printed section headings (many single-section papers).
- A quick first pass over an unfamiliar paper before writing a schema for it.
- A starting point: copy this file, give it your own `schema_id` and `display_name`,
  then add the sections the paper actually prints.

## Adding sections

Replace `sections: []` with a list:

```yaml
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
  - id: B
    heading_pattern: ["Bahagian B", "Section B"]
```

`id` becomes the page's tag; `heading_pattern` is the list of exact spellings that
identify the heading. Matching is case-insensitive, whitespace-collapsed, line by
line, and must match the whole line — `Bahagian A` matches the line `BAHAGIAN A` but
not the line `Bahagian A: Jawab semua soalan`.

## Grading rules parked in the header

The header above carries the general grading rules with a `#` in front of them:
`language`, `matching_policy`, `diagram_policy`, `judge`, `regions`, `levels`,
`mediums`. **A commented key is authored, not active** — only `schema_id`,
`display_name` and `sections[].id` / `sections[].heading_pattern` are read today, and
the parked keys switch on in the commit that adds the code reading them (the grader
and checker roles). This file declares `sections: []`, so every page is tagged
`unspecified` — the honest answer when a schema states no headings, not a failure.

## Editing

The header block between the two `---` lines is the contract; the rest is
documentation. A change applies to the next page analysed — pages already analysed
keep their tag until retagged. Saving this bundled file writes your own copy to
`schemas/generic-keyword.md` in your data folder, which shadows it.
