# Real-paper Practice lifecycle — current v3 Electron

**PASS 24/24, exit 0.** MRSM Chemistry 2026 Q3(b), actual source PDFs imported via picker tokens, byte hashes verified. Source-backed deterministic Vision on question physical pages 5–7 and scheme physical page 6, mock grader. Isolated v3 profile, Ozone headless 1920×1080 and loopback-only Linux network namespace. Current build used without runtime edits. Source PDFs were not changed.

## Assertions

1. Real import matches original PDF bytes.
2. All four selected pages commit with no failures.
3. Projected question contains shared page-6 stem and page-7 prompt, exact fixture Markdown and resolved maximum 2.
4. Original exam answer `Store it.` grades 0/2.
5. Saved card includes cross-page context, original 0/2 and no grading block.
6. Independent q:06/f1 crop bytes match stored checksum.
7. Duplicate bookmark unchanged, one card.
8. Practice shows decoded cross-page diagram with scheme hidden.
9. Snapshot carries v3 resolved maximum 2 and both independent observed maxima 2; exact fixture Markdown.
10. Header displays `2 marks`.
11. Independent answer `Recycle. Reduce the production of new polymer P.` commits 2/2, one attempt, correct status.
12. Reveal displays both scoring rows.
13. Hide removes rubric DOM.
14. Full Electron process restart retains deep-equal complete card and exact crop bytes; header 2 marks and scheme hidden.
15. Clear original grade gives ungraded/null; exact original saved answer retained (asserted immediately afterward).
16. Entire saved Practice detail deep-equal after original grade clear.
17. Changed schema file rejects new AI attempt with E_GRADE_SCHEMA; no grader request and entire card unchanged.
18. Explicit fresh four-page analysis under revised schema commits a new run and exact scheme fixture; card and crop remain unchanged.
19. Save from fresh run returns explicit update preview with changed schema digest; no implicit card mutation.
20. Actual source session Delete removes source folder and source link, exact Practice detail and crop unchanged.
21. Actual Delete subject / Keep in Practice detaches live subject, preserves original identity, unit, images, latest grade, original grade, attempt count, schema/content digest, source, status and assessment revision; crop bytes unchanged.
22. Second full restart retains deep-equal archived detail and exact crop; rubric hidden.
23. Archived UI has no Open original or enabled Grade.
24. Exact 8 Vision + 2 grade requests, original then Practice answers; no later inference; mock errors empty.

## Evidence and limits

`practice-real-requests.json` records all ten inference calls and zero mock errors. Both grade calls carry q:06/f1 with one image; original references source box and Practice references normalized full saved crop. Crop SHA-256 `17c627ec5b3c2d914674d8b4ad6228c89879d23fd88a32555fe4ec45438900cf`. Screenshots: card, revealed, restarted, archived-restart. Full assertions in `practice-lifecycle.mjs`, terminal `run.log`.

This extends the earlier interrupted real-paper run and establishes its original-answer/grade-clear assertions. Duplicate grading-attempt replay was omitted from this extension; duplicate bookmark passed. Existing synthetic Practice-grade gate verifies attempt idempotency, but no fresh real-paper duplicate grading-attempt result is claimed. Update preview was deliberately not applied, so preservation of the independently stored card rather than explicit recapture was verified. Model replies are deterministic source-backed fixtures, not real extraction or semantic accuracy measurements. Full process restarts use the harness's controlled stop; native window/keyboard behavior and arbitrary crash timing are not certified. Network namespace has loopback only and the wrapper blocks nonfixture fetches; this run did not independently count blocked external attempts. No external or live provider calls.
