# Manual answer-scheme repair: first release

**Status: implemented; initial desktop acceptance passed 20/20 assertions.** This is an emergency correction for one existing question, not another way to analyse a paper. It works even when the automatic match looks fine but the student can see that it is wrong. The [master spec, §8](../master-spec.md#8-pdf-viewer-requirements) records the decision. The owner chose an editable preview over a read-only preview, so minor extraction errors can be corrected without another provider call. Cancel now also closes the repair pane and returns to the question view.

## Build three things

1. **Open the scheme from the question.** On 3(b), the student clicks **⋯ → View / fix answer scheme**. The existing scheme pane opens beside the question without moving the question or losing an answer draft. Show what was found for 3(b). If the automatic match has a known page, open it; older matches provide a page, not an exact rectangle. If nothing was found, say **No linked page** and let the student scroll the scheme normally. Opening it never calls Vision.
2. **Select and read one area.** The student clicks **Select area** and left-drags from the start of the printed answer to its end. Holding near the bottom edge scrolls the scheme down, even with the pointer still; holding near the top scrolls it back up. The start stays fixed across page breaks. Moving away from the edge stops scrolling. Releasing shows the selected pieces in page order; the student can redraw or cancel. Only **Read selected area** sends them together to Vision. Show the proposed answer, scoring instructions and printed marks beside the selection so the student can check them, including a total printed on the last page.
3. **Use the correction for that question.** **Use for 3(b)** saves the reviewed scheme in place of the automatic match for display and grading. It does not edit the paper, the student's answer or neighbouring questions. Show **Manually linked · scheme pp. 8–9** and highlight the saved selection when reopened. **Cancel** leaves the current scheme alone; **Restore automatic match** undoes a saved correction, including returning to **No linked page**. If the old score no longer matches, stop showing it as current and offer to grade again. Neither Apply nor Restore starts grading.

The reviewed preview is editable: criteria and their marks, scoring rule, selection instructions and the printed maximum. Edits only take effect through Use for the question; no edit or cancellation changes the automatic evidence.

## What stays out

No right-click shortcut or second entry on the Analysis screen: the question menu is the one place to learn. No separate page picker: the existing paper already scrolls. No disconnected selections: crossing a page break in one drag covers the continuation case. Keep the existing page Retry for a failed question page where no question was found to select.

## How it fits the app

- **Viewer:** Use committed scheme pages to find the automatic match. Keep the two viewers independent. For a manual selection, remember the part inside each page, not the space between pages. Use the existing PDF reader to produce those pieces so zooming or scrolling a page offscreen doesn't lose it. Keep controls keyboard-accessible and labelled in English and Malay.
- **Reading:** Ordinary analysis still reads one whole page at a time. Only manual Read sends the ordered pieces in **one** request, through the configured Vision model and editable Vision instructions. Validate the current question, PDFs, selected page range and image limits before sending. If the full selection cannot be read together, the read fails, or the result is unusable or clearly belongs to another question, explain why and keep the previous scheme. Never silently omit a page, guess missing marks or send extra requests.
- **Saving and grading:** Save the confirmed correction separately from the automatic evidence, bound to this session, analysis run, source PDFs and question. Both the display and the grader must read the same active scheme. Include the correction in the check for whether a saved grade is current. Reject a late result if its source or target changed. Reopening restores a saved correction without another call. A repaired question does not change a failed page into a successful page.

**File budget:** Aim for **three new implementation files**: one for the viewer selection, one for reading and saving repairs, and one focused test file. Extend the existing question menu/viewer, shared app messages, Vision instructions, translations and grading code; no new screen, role, dependency or database. This is an estimate, not a reason to combine unrelated code. This revision replaces the existing plan rather than adding another document.

## Done when these three student checks pass

1. **Missing scheme, answer across pages.** Open an unmatched question. Select from the bottom of one scheme page to the printed total on the next by holding the pointer near the edge. The question stays still. Release sends nothing. Click Read: one request contains both selected pieces in order, and the preview includes the last-page total.
2. **Wrong scheme on a graded answer.** On a paper with 3(a) and 3(b), fix only 3(b) using a scheme that would give a different score. Close and reopen. The correction and student's wording remain; the old score isn't current. Grade again explicitly and verify the score follows the correction. The scheme and score for 3(a) do not change.
3. **Cancel, fail and undo.** Preview a replacement and cancel; then repeat with a failed read. Neither changes the saved match or score. Apply a valid replacement, then restore: the original automatic match returns. Repeat Restore on an originally unmatched question and verify it returns to **No linked page**.

When implemented, run these checks in the built desktop app with fixture papers and a counted local test provider, alongside `npm test`, `npm run typecheck` and `npm run build`. That verifies the workflow and what is sent, not the accuracy of a live model on every paper.

## Verification

After the Cancel closeout fix: `npm test` 542/542 (49 files), typecheck and build passed. Built `node scripts/manual-scheme-repair.mjs` passed 20/20 assertions on an isolated Xephyr/Metacity display with loopback-only networking. The cancellation checks also require the repair view to disappear and only the question viewer to remain, both after a preview and after a failed read. Exactly four Vision calls, three Grader calls and one model discovery request; no unexpected provider routes or renderer exceptions. No live provider calls. Potential existing limitation: discovery responses without image modality metadata may omit image parts in the Vision transport; the acceptance fixture explicitly advertises image support. This is outside the Cancel fix.
