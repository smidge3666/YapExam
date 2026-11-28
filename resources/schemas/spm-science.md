---
schema_id: spm-science
display_name: "SPM Science (Paper 2)"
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
# levels: ["SPM"]
# mediums: ["BM", "DLP"]
---


# SPM Science (Paper 2)

This is the schema for Malaysian SPM Science Paper 2. Edit it freely — it is plain
Markdown. Everything below the `---` line at the top is documentation for a human
reader; the only part the analyser reads is the small block between the `---` markers.

## What the file is

Two parts, in this order:

1. **The header block** between the `---` lines at the very top. Three fields:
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

## Grading rules parked in the header

The header above carries the grading rules for this schema with a `#` in front of
them: per-section `length_limit` and `matching`, plus `language`, `matching_policy`,
`diagram_policy`, `judge`, `regions`, `levels` and `mediums`.

**A commented key is authored, not active.** Only `schema_id`, `display_name` and
`sections[].id` / `sections[].heading_pattern` are read today. The paused keys switch
on one at a time, in the commit that adds the code reading them (the grader and
checker roles). Until then no part of the app applies them, so do not expect a change
here to change grading behaviour:

- **Length limits** — Section A is the only limited section; nothing enforces it yet.
- **Language policy** — BM always allowed, English technical terms not counted as
  mixing in a BM answer, DLP accepting both; not enforced yet.
- **Matching policy** — keyword-exact, bold and underline as anchors; described in the
  role prompts, not applied from this file yet.

Parking a key this way keeps the rule written down where it belongs — in the file —
without claiming the app applies it. Uncommenting one before its reader exists does
nothing either: it is carried and ignored.

## What this schema does not decide

- **Answer medium.** Whether answers are normalised to Bahasa Melayu or to English is
  a subject setting, not a schema field.
- **Grading behaviour.** Matching, diagram handling and mark interpretation are role
  prompts (`resources/agents/`), not this file.
- **Question numbering.** Blocks are numbered as printed; the schema says nothing
  about how many questions a section has.

## A note on editing

Changing this file takes effect on the **next** page analysed: each page reads the
schema when it is processed. Pages already analysed keep the tag they were given until
they are retagged.

If you edit this bundled file it is read-only; saving writes *your* copy into
`schemas/spm-science.md` in your data folder, which then shadows this one. To go back
to the shipped version, delete your copy.
