---
schema_id: a-level-science
display_name: "A-Level Science"
sections:
  - id: A
    heading_pattern: ["Section A"]
    length_limit: "per_scheme"
    # matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: ["Section B"]
    length_limit: none
    # matching: "keyword_exact_or_near"
  - id: C
    heading_pattern: ["Section C"]
    length_limit: none
    # matching: "keyword_exact_or_near"

language:
  by_medium:
    BM: { allowed: [ms], normalize_to: ms }
    DLP: { allowed: [en], normalize_to: en }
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

## Language and length policy

The subject selects a medium. Its entry in `by_medium` lists allowed spoken languages and the target for optional normalization. These are independent of the app's display language. Only listed whole terms or phrases with the matching language tag and medium are exempt. Edit `exempt_terms` to change that vocabulary.

Of the remaining spoken words, at least the `min_tagged_fraction` must have language evidence. Otherwise the answer is unassessed. A foreign-language fraction at or above `wrong_at_or_above` calls for re-recording or explicit override; otherwise a fraction outside the most-used allowed language above `mixed_above` is a nonblocking mixing warning. This describes speech, not subsequent edits or correctness.

Per-section `length_limit` may be omitted, `none`, `per_scheme` (no numeric hint without a printed word limit), or a mapping such as `{max_words: 40}`. A mark allocation is not a word limit. The grader reads the matching and diagram policies; classifier keys remain inactive. A length deduction requires a printed limit and deduction.

Explicit alternatives in the printed scheme are recognised using the words in the `matching_policy.alternative_separators` header. To change those words, use **Edit source**; editing this explanatory paragraph alone does not change the separator policy.

## Editing

The header block between the two `---` lines is the contract; everything after it is documentation:

- `schema_id` — the id subjects refer to. Leave it alone unless you also update the
  subjects that use it.
- `display_name` — the name shown in the app.
- `sections` — the recognised headings.

An edit takes effect on the next page analysed. Saving this bundled file writes your
own copy to `schemas/a-level-science.md` in your data folder, which then shadows it.
