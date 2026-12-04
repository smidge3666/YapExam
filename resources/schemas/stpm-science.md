---
schema_id: stpm-science
display_name: "STPM Science"
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
    length_limit: "per_scheme"
    # matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: ["Bahagian B", "Section B"]
    length_limit: none
    # matching: "keyword_exact_or_near"
  - id: C
    heading_pattern: ["Bahagian C", "Section C"]
    length_limit: none
    # matching: "keyword_exact_or_near"

language:
  by_medium:
    BM: { allowed: [ms], normalize_to: ms }
    DLP: { allowed: [en, ms], normalize_to: en }
  code_switch:
    mixed_above: 0.05
    wrong_at_or_above: 0.80
    min_tagged_fraction: 0.8
  exempt_terms:
    - { for_medium: BM, language: en, terms: [osmosis, mitochondria, diffusion] }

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

## Language and length policy

The subject selects a medium. Its entry in `by_medium` lists allowed spoken languages and the target for optional normalization. These are independent of the app's display language. Only listed whole terms or phrases with the matching language tag and medium are exempt. Edit `exempt_terms` to change that vocabulary.

Of the remaining spoken words, at least the `min_tagged_fraction` must have language evidence. Otherwise the answer is unassessed. A foreign-language fraction at or above `wrong_at_or_above` calls for re-recording or explicit override; otherwise a fraction outside the most-used allowed language above `mixed_above` is a nonblocking mixing warning. This describes speech, not subsequent edits or correctness.

Per-section `length_limit` may be omitted, `none`, `per_scheme` (no numeric hint without a printed word limit), or a mapping such as `{max_words: 40}`. A mark allocation is not a word limit. The grader reads the matching and diagram policies; classifier keys remain inactive. A length deduction requires a printed limit and deduction.

Explicit alternatives in the printed scheme are recognised using the words in the `matching_policy.alternative_separators` header. To change those words, use **Edit source**; editing this explanatory paragraph alone does not change the separator policy.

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
