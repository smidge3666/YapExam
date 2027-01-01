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
| Android OS-background analysis | Keep the app visible and the screen awake during analysis. The API 37 Home reproduction now completes an isolated render after removing its dependency on display frames. The full [background gate](testing.md#android-phase-five-background-execution-gate), including screen lock, still needs a rerun. The short foreground service is limited to browser sign-in. |
| Viewer/native platforms | Large scanned-page blanking was fixed and checked offline on the original N9 pair; owner hardware retest and broader GPU/display/Windows file-lock behavior remain unverified. |
| Subject/corpus coverage | The five-paper corpus does not certify authentic paired Mathematics, Biology, rotated papers or broader non-SPM workflows. |
| Provider availability | Pi-native supports standard API-key and OAuth chat providers; five cloud/environment providers and classifier-only Typesafe remain unavailable. A [live Android OpenAI test](testing.md#android-openai-browser-sign-in) verified one account and model. Built-in models may be unavailable to a particular subscription. The optional [Android AGY build](providers.md#android-arm64) targets ARM64. CLI startup on device, Google sign-in, session reuse and text/image turns still need physical validation. Other accounts and actual speech recognition remain unverified. |
| Distribution | Linux `.deb` and `.AppImage` packages, Windows x64 NSIS `.exe` installers (via `electron-builder`), and Android APKs are distributed through GitHub Releases and the GitHub Pages download site. macOS installers and desktop signing remain outstanding. |
| Android upgrades | Both APK release jobs now require stable signing. Owner [keystore setup and physical upgrade checks](testing.md#android-signing-and-upgrades) are pending. Earlier debug-signed installs with a different certificate require a verified folder backup before manual reinstall. Workspace retention, Android permission return and the system installer still need device verification. |

## Other exam formats (backlog)

- **Open-ended grading.** YapExam needs a marking scheme to grade written answers. It can’t assess questions that accept any well-reasoned answer without a fixed rubric.
- **Printed marks.** Grading needs a clear maximum score. That favours papers like SPM and IGCSE and can leave questions without printed marks ungraded.
- **Page layout.** Synthetic two- and three-column observations now cover ordering and pairing. Live transcription and pairing accuracy on dense landscape exams with unusual labels remain unknown. Focus has mobile renderer coverage, with physical Android acceptance pending.

Longer term, simplify the rules and let the LLM interpret more of each paper’s layout and grading criteria.

## Known bugs

Individual bug reports and feature tasks are tracked in [GitHub Issues](https://github.com/smidge3666/YapExam/issues):

- [#2 — Cross-page Roman-numeral subquestions cannot be selected](https://github.com/smidge3666/YapExam/issues/2) (Pahang 5(c))
- [#3 — Detached answer spaces in Mathematics papers](https://github.com/smidge3666/YapExam/issues/3) (Mathematics and Additional Mathematics; implementation and synthetic checks complete, authentic paired-paper extraction/marking and native acceptance pending)

## Handling defects

Keep only high-level release limitations here; track individual bugs in GitHub Issues and close them via PRs (`Fixes #<issue>`). When a release limitation is resolved, update the relevant system document and record real verification in [testing](testing.md).

Uncertain or missing source evidence must remain blocked for grading. Distinguish an implementation defect, an upstream model/transport failure, an unreviewed case and a missing measurement. Never present an untested path as a measured failure or success.

No live tests, production changes or new release approval are implied by this document.
