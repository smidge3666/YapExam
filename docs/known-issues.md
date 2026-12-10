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
| Viewer/native platforms | Large scanned-page blanking was fixed and checked offline on the original N9 pair; owner hardware retest and broader GPU/display/Windows file-lock behavior remain unverified. |
| Subject/corpus coverage | The five-paper corpus does not certify authentic paired Mathematics, Biology, rotated papers or broader non-SPM workflows. |
| Provider availability | Native inventory is not equivalent to supported authentication/role routing. Real account entitlement, broader native routes and actual speech recognition are not certified by the offline suite. |
| Distribution | The inspected package provides dev/build/preview scripts, not evidence of tested installer or cross-platform release packages. |

## Known bugs

- [Cross-page Roman-numeral subquestions cannot be selected](known-issues/BUG-cross-page-roman-subquestions.md) — Pahang 5(c); open, user-reported.
- [Detached answer spaces in Mathematics papers](known-issues/BUG-detached-answer-spaces.md) — Mathematics and Additional Mathematics; detached-region ownership, grouped units, page jumps, virtual Answer sheet and manual selection implemented on the feature branch. Authentic paired-paper extraction/marking and native acceptance remain unverified.

## Handling defects

Keep only actionable unresolved problems or verification limitations here. When fixed, update the relevant system document and record real verification in [testing](testing.md); do not retain a permanent resolved-bug checklist. Historical reports remain under [validation-reports](validation-reports/README.md) and Git.

Uncertain or missing source evidence must remain blocked for grading. Distinguish an implementation defect, an upstream model/transport failure, an unreviewed case and a missing measurement. Never present an untested path as a measured failure or success.

No live tests, production changes or new release approval are implied by this document.
