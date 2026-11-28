---
schema_id: stpm-science
display_name: "STPM Science"
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
    # length_limit: "per_scheme"
    # matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: ["Bahagian B", "Section B"]
    # length_limit: none
    # matching: "keyword_exact_or_near"
  - id: C
    heading_pattern: ["Bahagian C", "Section C"]
    # length_limit: none
    # matching: "keyword_exact_or_near"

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
# regions: ["MY"]
# levels: ["STPM"]
# mediums: ["BM", "DLP"]
---


# STPM Science

A starting point for an STPM science paper. STPM papers are bilingual in practice, so
each section lists both the Malay and the English spelling of its heading.

## Sections

The usual shape is three sections, but STPM papers vary by subject and by year. Check
your own papers and adjust:

- Add a section when a paper prints one this file does not declare.
- Remove a section when this subject never prints it.
- Extend the pattern list when a paper prints a spelling that is not listed, for
  example `BAHAGIAN A (STRUKTUR)`.

## How headings are matched

- Case-insensitive, whitespace-collapsed: `BAHAGIAN A` and `Bahagian  A` both match
  `Bahagian A`.
- Line by line: if a headline is printed over two lines (`Bahagian A` / `Section A`),
  any single matching line is enough.
- The pattern must be the whole line, so a running head such as `Bahagian A: soalan 1`
  does not match the pattern `Bahagian A`.
- A page with no recognised heading is tagged `unspecified`. The analyser never guesses
  a section.

## Grading rules parked in the header

The header above carries this schema's grading rules with a `#` in front of them:
per-section `length_limit` and `matching`, plus `language`, `matching_policy`,
`diagram_policy` and `judge`. **A commented key is authored, not active** — only
`schema_id`, `display_name` and `sections[].id` / `sections[].heading_pattern` are read
today. Each parked key switches on in the commit that adds the code reading it (the
grader and checker roles). Correct the values for your own papers while you are here;
they take effect when their reader lands.

## Editing

The header block between the two `---` lines is what the analyser reads. Everything
below it is documentation for you.

- `schema_id` — how subjects refer to this schema. Change it and update the subjects
  that use it.
- `display_name` — the name shown in the app.
- `sections` — the recognised headings, with their `id` and `heading_pattern` list.

A change applies to the next page analysed; pages already analysed keep their tag
until retagged. Saving this bundled file writes your own copy to
`schemas/stpm-science.md` in your data folder, which shadows it — delete your copy to
get the shipped version back.
