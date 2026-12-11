# Known issues and release status

Base application development is complete; **live release readiness remains unverified**. The latest retained Round 9 v2 report records NO-GO for a claim of live readiness, not a claim that every implemented feature is broken.

## Open release limitations

| Area | Current evidence / limitation |
| --- | --- |
| Live extraction and semantic marking | Round 9 v2 performed inventory and 77 focused offline tests only. Fresh live extraction, independent source review and broad grading coverage remain unperformed. |
| Multi-page evidence and maximums | Historical Round 8 had 14 conflicts and 4 incomplete rubrics after retry. Two P0 chain/maximum defects were corrected in retained offline projection; fresh live verification is absent. Do not count historical conflicts as all still reproducible. |
| Grading response reliability | One uncertain Round 8 grade receipt; split diagnostic verified offline, no new live result. Do not replay the uncertain receipt. |
| Visual grading | Current adaptive routing, source-crop integrity and handwriting inputs require authentic live and native acceptance; mock contract tests are not visual semantic accuracy. |
| Manual question repair | Implemented in UI, IPC and host (including v4 manual repair), but integrated desktop acceptance has not yet been recorded. |
| Answer draft durability | Normal in-app departure, window close and app quit flush pending typed, finalized spoken and handwritten drafts while the app renderer is available. A failed write, busy answer operation or missing acknowledgement requires an explicit choice before closing without saving. An unavailable renderer (including a crash or unfinished load) bypasses the handshake; abrupt termination (including SIGKILL or power loss) can still lose an unflushed edit. |
| Viewer/native platforms | Large scanned-page blanking was fixed and checked offline on the original N9 pair; owner hardware retest and broader GPU/display/Windows file-lock behavior remain unverified. |
| Subject/corpus coverage | The five-paper corpus does not certify authentic paired Mathematics, Biology, rotated papers or broader non-SPM workflows. |
| Provider availability | Pi-native supports standard API-key and OAuth chat providers; five cloud/environment providers and classifier-only Typesafe remain unavailable. Real account entitlement, live native authentication and model responses, and actual speech recognition are not certified by offline tests. |
| Distribution | The inspected package provides dev/build/preview scripts, not evidence of tested installer or cross-platform release packages. |

## Known bugs

Individual bug reports and feature tasks are tracked in [GitHub Issues](https://github.com/smidge3666/YapExam/issues):

- [#2 — Cross-page Roman-numeral subquestions cannot be selected](https://github.com/smidge3666/YapExam/issues/2) (Pahang 5(c))
- [#3 — Detached answer spaces in Mathematics papers](https://github.com/smidge3666/YapExam/issues/3) (Mathematics and Additional Mathematics; implementation and synthetic checks complete, authentic paired-paper extraction/marking and native acceptance pending)
- [#39 — W/S question navigation must automatically save the outgoing answer](https://github.com/smidge3666/YapExam/issues/39) (reported regression: switching after dictation or answering requires manual saving; persist before switching without automatic grading)
- [#40 — Space microphone shortcut must not activate focused paper controls](https://github.com/smidge3666/YapExam/issues/40) (reported regression: Space can activate stale focused buttons or questions; consume the microphone shortcut without breaking text entry, dialogs or deliberate keyboard accessibility)

## Handling defects

Keep only high-level release limitations here; track individual bugs in GitHub Issues and close them via PRs (`Fixes #<issue>`). When a release limitation is resolved, update the relevant system document and record real verification in [testing](testing.md).

Uncertain or missing source evidence must remain blocked for grading. Distinguish an implementation defect, an upstream model/transport failure, an unreviewed case and a missing measurement. Never present an untested path as a measured failure or success.

No live tests, production changes or new release approval are implied by this document.
