---
schema_id: spm-science
display_name: "SPM Science (Paper 2)"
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
# levels: ["SPM"]
# mediums: ["BM", "DLP"]
---


# SPM Science (Paper 2)

This is the schema for Malaysian SPM Science Paper 2. Edit it freely — it is plain
Markdown. The analyser reads the header; the grader also receives the Markdown body as context.

## What the file is

Two parts, in this order:

1. **The header block** between the `---` lines at the very top. Identity, section and voice policy fields:
   - `schema_id` — the file's id. Leave it alone; subjects refer to the schema by it.
   - `display_name` — the name shown in the app. Change it if you like.
   - `sections` — the section headings a paper of this type can print, each with the
     exact strings that identify it.
2. **This documentation**, which the analyser does not read.

If you delete the header block entirely, the file still loads; the paper is then
simply tagged `unspecified` on every page, because the schema states no headings to
look for. That is a legitimate choice for a paper with no section structure.

## Sections

A session's pages are tagged with the section they print. A page that prints no
heading the schema recognises is tagged `unspecified` — never guessed.

`heading_pattern` is a list of spellings that all mean the same section:

- Matching is **case-insensitive** and ignores extra spaces, so `BAHAGIAN A`,
  `Bahagian  A` and `bahagian a` all match `Bahagian A`.
- Matching is **line by line**. Some papers print `Bahagian A` and `Section A` as two
  lines of one heading, so any single line matching any pattern in the list is enough.
- A pattern must be the **whole line**, not a word inside it. `Bahagian A` does not
  match the line `Bahagian A: Jawab semua soalan`.

The three sections declared above are A, B and C because the Biology Paper 2 papers
in use print `BAHAGIAN A`, `BAHAGIAN B` and `BAHAGIAN C`. Section counts are
paper-specific — if your papers print only two sections, delete the third entry. If a
paper prints different labels (`Bahagian I` / `Bahagian II`, or English-only
`Section A`), add or remove patterns to match what is printed.

## Adding a section

```yaml
  - id: D
    heading_pattern: ["Bahagian D", "Section D"]
```

`id` is what the page gets tagged with; the patterns are how a printed heading is
recognised. Keep ids short — they are the tag.

## Language and length policy

The subject selects a medium. Its entry in `by_medium` lists allowed spoken languages and the target for optional normalization. These are independent of the app's display language. Only listed whole terms or phrases with the matching language tag and medium are exempt. Edit `exempt_terms` to change that vocabulary.

Of the remaining spoken words, at least the `min_tagged_fraction` must have language evidence. Otherwise the answer is unassessed. A foreign-language fraction at or above `wrong_at_or_above` calls for re-recording or explicit override; otherwise a fraction outside the most-used allowed language above `mixed_above` is a nonblocking mixing warning. This describes speech, not subsequent edits or correctness.

Per-section `length_limit` may be omitted, `none`, `per_scheme` (no numeric hint without a printed word limit), or a mapping such as `{max_words: 40}`. A mark allocation is not a word limit. The grader reads the matching and diagram policies; classifier keys remain inactive. A length deduction requires a printed limit and deduction.

Explicit alternatives in the printed scheme are recognised using the words in the `matching_policy.alternative_separators` header. To change those words, use **Edit source**; editing this explanatory paragraph alone does not change the separator policy.

## What this schema does not decide

- **Answer medium.** Whether answers are normalised to Bahasa Melayu or to English is
  determined by the subject-selected entry in this schema.
- **Grading behaviour.** Matching and diagram handling use the active header rules; role instructions live in `resources/agents/grader.md`.
- **Question numbering.** Blocks are numbered as printed; the schema says nothing
  about how many questions a section has.

## A note on editing

Changing this file takes effect on the **next** page analysed: each page reads the
schema when it is processed. Pages already analysed keep the tag they were given until
they are retagged.

If you edit this bundled file it is read-only; saving writes *your* copy into
`schemas/spm-science.md` in your data folder, which then shadows this one. To go back
to the shipped version, delete your copy.
