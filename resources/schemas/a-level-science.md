---
schema_id: a-level-science
display_name: "A-Level Science"
sections:
  - id: A
    heading_pattern: ["Section A"]
    # length_limit: "per_scheme"
    # matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: ["Section B"]
    # length_limit: none
    # matching: "keyword_exact_or_near"
  - id: C
    heading_pattern: ["Section C"]
    # length_limit: none
    # matching: "keyword_exact_or_near"

# Grading rules are authored here and switch on with the code that reads them.
# Commented keys are NOT read yet: phase 4/5 builds the grader and checker
# roles, and each key is uncommented in the commit that adds its reader.
# (spec §16 "Implemented today vs specified", docs/phase3-contract.md §15)
# language:
#   bm_always_allowed: true
#   technical_terms_exempt: true
#   dlp_accepts_bm_and_en: false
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
# levels: ["A-Level"]
# mediums: ["EN"]
---


# A-Level Science

A starting point for an A-Level science paper. Nothing here is fixed: the sections and
their spellings are a guess at the usual A-Level shape, and you should correct them
against the papers you actually load.

## Sections

A-Level papers usually print English-only headings — `Section A`, `Section B` — so no
Malay spellings are listed. Mark counts, question counts and section length limits are
properties of a particular paper, not of the schema, so they are not declared.

To match a paper that prints numbered sections instead, change the patterns:

```yaml
  - id: I
    heading_pattern: ["Section I", "Bahagian I"]
  - id: II
    heading_pattern: ["Section II", "Bahagian II"]
```

The `id` is the tag a page receives; the patterns are how the printed heading is
recognised.

## How headings are matched

- Case-insensitive and whitespace-collapsed.
- Line by line: a two-line heading matches if any one line matches any pattern.
- The pattern must be the whole line, not a word inside a longer line.
- No match means the page is tagged `unspecified`, never guessed.

## Grading rules parked in the header

The header above carries this schema's grading rules with a `#` in front of them:
per-section `length_limit` and `matching`, plus `language`, `matching_policy`,
`diagram_policy` and `judge`. **A commented key is authored, not active** — only
`schema_id`, `display_name` and `sections[].id` / `sections[].heading_pattern` are read
today. Each parked key switches on in the commit that adds the code reading it (the
grader and checker roles). Correct the values for your own papers while you are here;
they take effect when their reader lands.

## Editing

The header block between the two `---` lines is the contract; everything after it is documentation:

- `schema_id` — the id subjects refer to. Leave it alone unless you also update the
  subjects that use it.
- `display_name` — the name shown in the app.
- `sections` — the recognised headings.

An edit takes effect on the next page analysed. Saving this bundled file writes your
own copy to `schemas/a-level-science.md` in your data folder, which then shadows it.
