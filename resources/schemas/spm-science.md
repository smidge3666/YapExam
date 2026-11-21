---
schema_id: spm-science
display_name: "SPM Science (Paper 2)"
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
  - id: C
    heading_pattern: ["Bahagian C", "Section C"]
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
# SPM Science Grading Rules

Prose body. Phase 3 reads only the frontmatter fields above; this text is reserved
for quoting into Phase 5 prompts.

## Section headings

The supplied Biologi set prints `BAHAGIAN A`, `BAHAGIAN B` and `BAHAGIAN C` as
one-line headings. `heading_pattern` lists BM and English forms of each because
some papers print `Bahagian A` and `Section A` as two lines of one heading; the
interpreter matches **line-wise**, so any single line matching any pattern in the
list is enough.

## Verified against

`paper-pdfs/2026 Selangor Biologi K2 Skema.pdf` (digital, 29 pages) prints
`BAHAGIAN A`, `BAHAGIAN B`, `BAHAGIAN C` — extracted with `pdftotext` at Step 0.
Nothing in this file is hardcoded in TypeScript; a paper without these headings is
tagged `unspecified`.
