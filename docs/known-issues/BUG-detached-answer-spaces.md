# Detached answer spaces in Mathematics papers

- Status: Implementation and synthetic desktop verification complete; authentic paired-paper/manual acceptance pending
- Reported: 2026-12-10
- Affected subjects: Mathematics and Additional Mathematics.

## Problem

Some papers print all subquestions, such as (a), (b) and (c), together without adjacent answer spaces. A large dedicated answer space may instead appear at the end of the page or on a subsequent page.

This layout may leave the drawing area disconnected from the selected question, or make it ambiguous which subquestion owns a shared answer space. Question text regions and actual writing regions need not coincide.

## Implementation and remaining acceptance

Verified ownership links detached answer regions to their task unit without changing the question text or canonical task anchors. Shared required subparts can use one gradable unit; compact papers retain separate units and can use the per-unit Answer sheet. Manual repair can attach or clear answer-space geometry without sending a blank crop to Vision.

Offline desktop tests pass grouped detached-space selection, writing, saving, visual grading, Practice capture and reopening, as well as virtual-sheet drawing, export and grading. Focused host tests cover validation, marks, manual repair and visual evidence. Authentic paired Mathematics and Additional Mathematics papers, native input and live grading accuracy have not been certified. Complete the remaining manual checks in the [implementation plan](../plans/maths-answer-spaces-plan.md) before closing this verification item.
