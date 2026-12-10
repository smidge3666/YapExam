# Cross-page Roman-numeral subquestions cannot be selected

- Status: Open (user-reported; reproduction pending)
- Priority: High (suggested)
- Reported: 2026-12-09
- Affected example: Pahang paper, Question 5(c), Roman-numeral subquestions.

## Problem

When a Roman-numeral subquestion falls outside its parent question's detected region or continues onto the next page, YapExam may fail to provide a selectable question region. The student cannot select the affected subquestion to answer or grade it normally.

## Reproduction

1. Open the Pahang paper and analyze it.
2. Navigate to Question 5(c), including its continuation page.
3. Try to select each Roman-numeral subquestion independently.

## Expected behavior

Every detected Roman-numeral subquestion remains individually selectable, including those outside the parent region or on a subsequent page. Preserve parent association, question identity, marking-scheme pairing and saved answers.

## Investigation and acceptance

Check whether extraction omits the units, cross-page association drops them, or the viewer fails to expose their selection anchors. The root cause has not yet been verified. Fix the general mechanism rather than hardcoding Pahang or 5(c).

- Verify Pahang 5(c) against the original paper.
- Add regression coverage for Roman-numeral continuations across pages and outside parent regions.
- Confirm independently selecting, answering and grading each affected unit works without disrupting adjacent questions.
- Confirm normal same-page selection still works.

No implementation or verification has been performed for this report.
