---
schema_id: spm-sejarah
display_name: "SPM Sejarah (Paper 2)"
regions: ["MY"]
levels: ["SPM"]
mediums: ["BM", "DLP"]
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
    length_limit: "per_scheme"
    matching: "keyword_exact_or_near"
  - id: B
    heading_pattern: ["Bahagian B", "Section B"]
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
# SPM Sejarah Grading Rules

Prose body. Phase 3 reads only the frontmatter fields above.

## Section headings — A and B only

**This schema deliberately declares no `C` section.** The supplied Sejarah K2
paper has `Bahagian A` and `Bahagian B` and no `C` (owner decision, decisions.md
§13). Section names and counts are paper-specific: Biologi's A/B/C is not a
universal contract and is not copied here.

A page whose heading matches neither declared pattern is tagged `unspecified` —
including a `BAHAGIAN C` if such a paper were ever supplied, because this schema
declares no pattern for it. That is the correct behaviour: the schema states what
this subject's paper contains, and the interpreter never invents a section.

## K1 is out of scope

The combined scheme file (`K1 & K2`) contains Paper 1 multiple-choice answers.
K1 is unsupported (decisions §15b.3) and is skipped through the owner's per-slot
page range, not by guessing at labels in code.

## Verified against

`paper-pdfs/2026 Johor Muar Sejarah K2.pdf` and the PG-labelled combined scheme.
Both are scanned, so the headings were confirmed by the owner (decisions §13)
rather than by text extraction.
