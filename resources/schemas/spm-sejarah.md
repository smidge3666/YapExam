---
schema_id: spm-sejarah
display_name: "SPM Sejarah (Paper 2)"
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
    length_limit: "per_scheme"
    # matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: ["Bahagian B", "Section B"]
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
# regions: ["MY"]
# levels: ["SPM"]
# mediums: ["BM", "DLP"]
---


# SPM Sejarah (Paper 2)

The schema for Malaysian SPM Sejarah Paper 2. Plain Markdown: everything below the
`---` line at the top is documentation, and the only part the analyser reads is the
header block between the `---` markers.

## Sections

**This schema declares A and B only, on purpose.** Sejarah Paper 2 papers print
`BAHAGIAN A` and `BAHAGIAN B` and no `C`. Section counts belong to a paper, not to a
subject family: Science Paper 2's A/B/C is not a universal shape and is deliberately
not copied here.

If some of your Sejarah papers do print a third section, add it:

```yaml
  - id: C
    heading_pattern: ["Bahagian C", "Section C"]
```

## How headings are matched

- **Case-insensitive**, whitespace-collapsed: `BAHAGIAN A`, `Bahagian  A` and
  `bahagian a` all match `Bahagian A`.
- **Line by line**: a heading printed as `Bahagian A` / `Section A` on two lines
  matches if any single line matches any pattern.
- The pattern must be the **whole line**. `Bahagian A: Jawab semua soalan` does not
  match the pattern `Bahagian A`.

A page that prints no recognisable heading is tagged `unspecified`. Nothing is ever
guessed into a section.

## Language and length policy

The subject selects a medium. Its entry in `by_medium` lists allowed spoken languages and the target for optional normalization. These are independent of the app's display language. Only listed whole terms or phrases with the matching language tag and medium are exempt. Edit `exempt_terms` to change that vocabulary.

Of the remaining spoken words, at least the `min_tagged_fraction` must have language evidence. Otherwise the answer is unassessed. A foreign-language fraction at or above `wrong_at_or_above` calls for re-recording or explicit override; otherwise a fraction outside the most-used allowed language above `mixed_above` is a nonblocking mixing warning. This describes speech, not subsequent edits or correctness.

Per-section `length_limit` may be omitted, `none`, `per_scheme` (no numeric hint without a printed word limit), or a mapping such as `{max_words: 40}`. A mark allocation is not a word limit. The grader reads the matching and diagram policies; classifier keys remain inactive. A length deduction requires a printed limit and deduction.

Explicit alternatives in the printed scheme are recognised using the words in the `matching_policy.alternative_separators` header. To change those words, use **Edit source**; editing this explanatory paragraph alone does not change the separator policy.

## What this file does not decide

- Answer medium (Bahasa Melayu or DLP English) — that is a subject setting.
- Grading and marking policy — that lives in the role prompts in
  `resources/agents/`, not here.
- Question numbering or counts — read from the paper as printed.

## Editing

The header block is the contract:

- `schema_id` identifies the file to subjects — leave it alone.
- `display_name` is the name shown in the app.
- `sections` is the list of recognised headings.

Editing is picked up by the next page analysed. Pages already analysed keep their
tag until retagged. Saving an edit to this bundled file writes your own copy to
`schemas/spm-sejarah.md` in your data folder, which shadows it; delete your copy to
return to the shipped version.
