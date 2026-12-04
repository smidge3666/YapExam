---
schema_id: generic-keyword
display_name: "Generic (no sections)"
sections: []

language:
  by_medium:
    BM: { allowed: [ms], normalize_to: ms }
    DLP: { allowed: [en, ms], normalize_to: en }
  code_switch:
    mixed_above: 0.05
    wrong_at_or_above: 0.80
    min_tagged_fraction: 0.8
  exempt_terms: []

# Grading policy (Phase 5a).
matching_policy:
  bold_underline: required_near_exact
  synonyms: no_mark
  alternatives: as_listed_in_scheme
  alternative_separators: [or, atau]
diagram_policy:
  placeholder_behaviour: attach_before_call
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

## Language and length policy

The subject selects a medium. Its entry in `by_medium` lists allowed spoken languages and the target for optional normalization. These are independent of the app's display language. Only listed whole terms or phrases with the matching language tag and medium are exempt. Edit `exempt_terms` to change that vocabulary.

Of the remaining spoken words, at least the `min_tagged_fraction` must have language evidence. Otherwise the answer is unassessed. A foreign-language fraction at or above `wrong_at_or_above` calls for re-recording or explicit override; otherwise a fraction outside the most-used allowed language above `mixed_above` is a nonblocking mixing warning. This describes speech, not subsequent edits or correctness.

Per-section `length_limit` may be omitted, `none`, `per_scheme` (no numeric hint without a printed word limit), or a mapping such as `{max_words: 40}`. A mark allocation is not a word limit. The grader reads the matching and diagram policies; classifier keys remain inactive. A length deduction requires a printed limit and deduction.

Explicit alternatives in the printed scheme are recognised using the words in the `matching_policy.alternative_separators` header. To change those words, use **Edit source**; editing this explanatory paragraph alone does not change the separator policy.

## Editing

The header block between the two `---` lines is the contract; the rest is
documentation. A change applies to the next page analysed — pages already analysed
keep their tag until retagged. Saving this bundled file writes your own copy to
`schemas/generic-keyword.md` in your data folder, which shadows it.
