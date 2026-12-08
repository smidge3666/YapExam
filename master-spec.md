# YapExam — Master Spec Sheet

**Version:** 6.6 · **Status:** Base version complete; Markdown marking-scheme redesign implemented; bounded offline acceptance passed; v3 corpus live comparison stopped pending separate authorization. · **Audience:** Coding agents + human owner

**Normative model selection and visual grading (2026-12-08, owner authorized):** Implement [model selection and visual grading plan v3](docs/model-selection-and-visual-grading-plan_3.md) §§2–9 on an isolated worktree. The shared picker bulk-assigns existing roles only. Optional schema `visionGrading` defaults to automatic. Source fragments explicitly classify visual evidence and retain scheme rectangles; missing classification requires reanalysis. The active correction supersedes automatic scheme evidence. Text-only grading uses Grader; visual grading uses Vision with the Grader prompt, the same v3 Markdown and validator, clean question and scheme source crops, and direct composited image answers when handwritten. Draw mode is global within the paper, ink belongs to the selected answering unit, and linked stimulus boxes retain neutral dashed styling. Practice retains independent evidence; stale or unavailable required evidence blocks grading. No live calls, paid tests, automatic fallbacks or migration are authorized. Existing conflicting historical contracts are superseded only in this scope.

**Owner decision (2026-12-08, targeted v3 release fixes):** Preserve the stopped corpus evidence and remain offline. Vision must omit objective-only answer keys from structured-paper extraction; an objective-only scheme page uses the empty scheme envelope. Emit canonical non-null scheme unit IDs and continue only a matching adjacent open unit; use a whole-reply null when identity cannot be grounded. A false optional question `stimulusOnly` flag means absence, while true remains restricted to an unmarked numbered setup root. Missing family identity and disconnected scheme chains remain fail-closed. No new crop subsystem or inference replay.

**Owner decision (2026-12-08, corpus QA budget clarification):** The owner explicitly withdraws the strict credit-liability prerequisite for this campaign: 80,000,000 credits is a planning estimate, approximately RM3–5 is manageable, and testing should proceed using the normally configured provider. Do not invent a provider-guaranteed price bound or present estimates as caps. Preserve the opt-in hard-credit mode for campaigns that require it; add an explicitly authorized estimation-only mode with the same exact-route, durable request-count, cancellation, stop, and uncertainty protections. Record reported token usage and estimated credits separately, with unknown usage explicitly unresolved. Stop on entitlement/rate failures or uncertain dispatches; no automatic top-up, purchases, authentication bypass or unrelated profile changes. This decision supersedes the prior verified-credit-liability prerequisite for this specific corpus QA campaign only.

**Owner decision (2026-12-08, corpus QA spending authorization):** The owner has configured the v3 asAi provider and authorizes at most 80,000,000 existing credits for the corpus QA campaign, with GPT-6.1 Terra for Vision and MiniMax M3.1 Flash for Grader/Formatter. No top-up or purchase. This supersedes the earlier absence of live authorization, not the fail-closed safety prerequisites. Verify the exact configured routes, actual at-send request and credit liability enforcement, and provider-enforced billing bounds before paid inference. Current public rates and nominal token limits are evidence for conditional calculations, not a provider guarantee of all billed input/output/other units or fixed prices. Keep uncertain reservations charged against the local ceiling. Do not disable the gate or use alternate routes to complete coverage. Offline acceptance remains authorized independently.

**Owner decision (2026-12-08, v3 corpus QA continuation):** Implement an explicitly opted-in, main-owned campaign request ceiling at the actual outbound provider dispatch boundary. The ceiling must cover concurrent requests and transport retries, survive restart, reserve before sending, and never refund an uncertain dispatch. Fail closed on route drift, unsupported dispatch paths, missing or invalid budget state, and exhausted budget. Cancellation before dispatch sends nothing; cancellation after reservation cannot restore an uncertain allowance. No credentials in QA configuration, renderer state, logs or ledger; no account setup, migration, bypass, external inference or paid requests authorized during offline development. Normal non-campaign operation retains its existing behavior. A request ceiling is not a monetary guarantee; actual paid use also requires separately authorized spending and a verified provider-side or transport-level liability bound. Preserve v3 marking contracts and accepted UI; narrow general viewer performance fixes are authorized when supported by reproduced evidence and regression tests. All live evaluation remains separately gated on owner setup and spending authorization.

**Normative marking-scheme redesign (2026-12-08, owner approved):** [Marking-scheme redesign plan](docs/marking-scheme-redesign-plan.md) §§2–15 supersedes all conflicting compiled-rubric, keyword-exact, evidence-span, selection-parser and grading rules in this document and the earlier schema redesign. Vision transcribes scheme pages into a minimal envelope (`isContinuation`, `parentTotals`, `schemeText`, printed nullable maximum); question extraction and adjacent context remain intact. The host stitches only confirmed contiguous fragments, retains printed allocations/provenance, and resolves marks independently of rubric semantics. Unknown/conflicting maxima block only the affected unit or aggregate. Fresh workspace v3 rejects old profiles before writes; preserve existing files. Grader receives verbatim Markdown, saved answer, question, known child allocations, effective maximum and applicable diagrams/schema. The tool-free reply is either `graded` with lean items (`id`, `scope`, `availableMarks`, `awardedMarks`, `reason`), `totalAward`, `confidence`, or `needs_review` with reason. Whole nonnegative marks; awarded sum must equal total, bounded by known child and unit caps; empty or unknown non-null scopes rejected. Grader applies semantic alternatives, rejection, mandatory wording, caps and dependencies before returning net awards; no exact-substring gates, rule arrays or separate deduction parser/field. Only a clean unique literal `Mx = 0 if My = 0` dependency matched to item IDs is enforced independently, using a simple source occurrence check, never a method parser. Missing/ambiguous mappings are not automatic review triggers. Retire the four legacy rubric modules. Keep manual repair, Practice independence, revision/digest guards, durable cancellation, Clear grade tombstones and other accepted concurrent fixes. Explicit Retry only; all milestones A–F are offline, with mocked providers and no live calls. Separate owner approval required for any live comparison. Earlier contracts below are historical where inconsistent.

**Owner decision (2026-12-08, standalone QA fixes):** Add per-selected-question Clear grade with confirmation, durable ungraded tombstone and no undo history. Preserve the entire saved answer, existing ink and independent Practice snapshots. No grading starts on clear or reopen; explicit Grade saved answers / Continue grading may grade cleared eligible answers again. Preserve feedback across harmless overlay redraws, resolve Practice display maxima without overriding explicit unknown/conflict, and separate passive answer reads from mutation admission while retaining teardown drainage. Repair independent offline selectors and geometry; defer schema-dependent mocks and performance optimization. No live provider calls.

**Normative schema redesign (2026-12-08, owner authorized):** [Schema simplification plan](docs/schema-simplification-plan.md) §§1–10 supersedes conflicting runtime rules below, including §§7, 10–16 and 22. The workspace is versioned before any application writes; older and unversioned nonempty profiles are rejected without migration. A fresh default profile is used. Schema identity is the filename stem; only a single canonical language tag is machine-readable. Markdown prose is reference data for Vision and Grader; Formatter receives text and target language only. Printed headings and instructions determine section evidence. Speech assessment uses tagged words, no exemptions. Grading uses verified verbatim options and anchors, source-backed marks and printed deductions, and strict host validation. Schema digest changes require explicit fresh analysis; saved answers remain intact. Practice retains independent snapshots and checks current schema identity before paid work and commit. No paid acceptance calls are authorized. Historical decisions below remain evidence of the earlier contract.

**Changelog vs 5.98:** Owner requests a non-selectable Home wordmark with no hidden fallback letters in the mathematical glyph spans. All wordmark characters and glyph masks use the active theme text token, not fixed black/white. Preserve the accessible heading name.

**Changelog vs 5.97:** Center the Home wordmark using the supplied mathematical y and summation glyphs, with monochrome brand colors adapted for light/dark contrast; remove the WELCOME eyebrow. Add a renderer-local session calendar derived solely from existing session creation timestamps, with customizable visibility, range, color and week start in Appearance. Counts exclude deleted sessions and do not imply completion. See [session heatmap plan](docs/session-heatmap-plan.md).

**Changelog vs 5.96:** Owner supplies the YapExam logo. Use the new yΣ artwork for the renderer favicon and native window icon (macOS Dock at runtime), as a black rounded-square tile with a white outline and transparent corners (`icon.png`). For the sidebar Home brand, use a white-on-transparent alpha mask (`icon-mask.png`) with the same glyph and a rounded-square outline; both inherit the active theme foreground via currentColor. Preserve the supplied artwork and existing navigation. Installer/executable packaging remains separate.

**Changelog vs 5.95:** Owner adds pen size and color controls to the floating writing toolbar, and a pressure sensitivity toggle in Settings → General. Persist preferences locally; snapshot width/color/pressure per new stroke. Mouse and pressure-disabled pen use constant width; supported stylus pressure varies width. Recognition export stays dark ink on white, retaining geometry and width; display colors do not enter Vision.

**Changelog vs 5.94:** Owner moves the replacement warning to the first attempted pen stroke inside an already answered selected question. Cancel blocks the stroke; Continue drawing allows the next stroke without modifying the saved answer or grade until successful save. Consent is scoped to the answer revision; a later revision requires fresh consent (before saving if ink already exists). No second warning for the same revision. Pen/Eraser shortcuts are configurable in General settings, default P/E; Ctrl+Z undoes the selected question’s drawing in Write Mode without intercepting text editing. No new submission step or change to batch grading.

**Changelog vs 5.93:** Owner requests a replacement warning for handwriting on a question with a saved answer. Entering Write Mode and drawing do not replace it; warn in the composer and require explicit confirmation before Grade or Save without grading scans ink. Cancel preserves the existing answer, grade and ink. Confirmation is scoped to the current question and revision; no merging of input methods.

**Changelog vs 5.92:** Owner authorizes implementation of all three milestones of the [handwritten answers plan](docs/handwritten-answer-plan.md), superseding the rollback and documentation-only limits. Selected-box-only ink, composer-side Write Mode, cancellable Vision transcription, revision-checked save and single-unit grade; no paid acceptance calls, Practice changes or image retention.

**Changelog vs 5.91:** Owner revises the [handwriting UX](docs/handwritten-answer-plan.md): place a Write Mode toggle beside the selected question’s answer composer, not the global/sidebar controls. Pen and eraser input is admitted only inside the selected unit’s existing question box (each confirmed fragment on its own page); outside clicks remain native and a stroke ends at the boundary. Clip ink rendering and export to those boxes. Preserve ink on mode changes and unit switches, and preserve the one-click Grade flow. Documentation and standalone demo only; no production implementation or live calls authorized.

**Changelog vs 5.90:** Owner requests rollback of handwriting Milestone 1. Remove both the composer prototype and partial on-paper capture refactor; preserve the latest design and historical record. No handwriting runtime is implemented; do not resume without owner instruction.

**Changelog vs 5.89:** Owner approves the [one-click handwritten Grade flow](docs/handwritten-answer-plan.md): Grade reads the selected unit’s ink with Vision, commits clear text, then grades that exact revision. Pause before saving or grading an unclear reading. Show “What we read” with the mark and allow an explicit correction and regrade without rescanning. No mandatory preview, automatic scan on pen lift or change to typed/voice Send. This updates the plan, not runtime behavior.

**Changelog vs 5.88:** Owner corrects the [handwritten answers plan](docs/handwritten-answer-plan.md): Draw Mode belongs next to the sidebar; students write on printed answer spaces, not a composer sheet. Use renderer-only, page-normalized ink tagged by selected unit; mode off leaves ink visible and clicks unchanged. Read exports only that unit’s ink. This is a design correction, not a runtime change or approval of recognition, persistence, grading work or live calls.

**Changelog vs 5.87:** Owner approves [handwritten answers](docs/handwritten-answer-plan.md), Milestone 1 only. Paper composer Write mode captures pen/mouse ink in a bounded renderer-only sheet, ignores touch ink, supports erasing/undo/clear, and exports an opaque white PNG at a longest edge of at most 2,048 px. Preserve typed/voice drafts when entering Write; confirm before discarding ink. No recognition, new IPC, answer persistence or grading changes until separate milestone review.

**Changelog vs 5.86:** Owner authorizes the renderer-only Settings → Debug consolidation: four independent persistent preferences, scoped reset, toast presentation suppression without replay, and toolbar-only PDF metrics visibility. Keep Practice reveal independent; no CoS, main, preload, IPC or provider changes. No live calls.

**Changelog vs 5.85:** A numeric criterion ID may restart on a connected scheme continuation. Disambiguate collisions in projection only when the printed Roman scopes distinguish the rows; the same applies to restarted printed point codes on connected `sum_all` fragments only when no selection rule depends on their labels. Preserve the printed codes in page evidence; never infer missing scopes. Accept a sole alternative pool whose whole-unit and group instructions redundantly say “any one”, including equivalent parenthesized bilingual lines; conflicting or additional conditions still require review. A capped pool may have a printed count instead of a printed mark cap when its individually allocated members exactly cover the specified point-code range. Enforce the count only, never invent a mark maximum. An adjacent closed canonical label provides numbering context on scheme pages as well as question pages (not permission to continue the closed row). Vision may mark the verbatim second wording of one bilingual criterion as `translation` (a complete line-delimited suffix); each printed wording is then a separate option for the same single award. Never interpret arbitrary line breaks as alternatives. Grader may receive deterministic lexical availability hints derived from its existing inputs, never an invented translation or weaker evidence requirement. Preserve the input identity of unchanged awards and never replay uncertain dispatches automatically.

**Changelog vs 5.84:** Live corpus continuation confirms Putrajaya 44/44 pages and all eleven printed root totals. Add bounded host-authored grading response failure diagnostics (fixed reason codes, never raw replies, evidence spans, answer text or provider data). Preserve strict validation and durable dispatch semantics, no automatic uncertain retry or digest changes. An explicitly selected synthetic test-only unit may be retried once to establish the failure cause; do not automatically replay committed grades.

**Changelog vs 5.83:** For repeated Vision validation failures, supply bounded host-authored validation feedback from the immediately preceding durable attempt of the same page. Never send raw failed model output or user data in diagnostics; preserve strict validation, retry limits, and explicit repair scope. Retest failed pages on the existing run. Treat horizontal whitespace within an independently printed numbered parent as typography; recover a stale inherited first-letter ID only when an explicit printed immediately-next numbered heading establishes it. For adjacent committed fragments of one parent, verify sequential Roman labels against every explicit local allocation and heading before recovering a missing open hint, including already-coalesced child sequences. Never infer numbering across gaps or duplicate, missing or ambiguous scope. Supply the canonical last committed question unit ID from the immediately previous selected physical page (including when closed) as bounded identity context; the printed new root remains authoritative and a closed last ID never authorizes continuation.

**Changelog vs 5.82:** Owner authorizes live corpus acceptance, excluding speech, with GPT-6.1 Terra for Vision and explicit configured provider routes for Formatter and Grader. Admit diagram-backed ChatGPT Plan grading only when the connected account lists the selected exact OpenAI Responses slug and the pinned Pi catalog declares image input for that match. Unknown or text-only metadata still blocks before dispatch; never omit required evidence or infer permission from Pi. Retain fixed origin, account entitlement, durable receipts, local validation and no automatic provider fallback. Test with synthetic typed answers, preserve existing sessions, stop on provider permission or quota failures.

**Changelog vs 5.81:** Owner requests a full navigation sidebar slide-in on application launch and a more visible Settings entrance/exit. Use a left-to-right launch slide, floating Settings scale/translate and fading backdrop; preserve the active settings tab and modal interaction barrier until an approved close finishes. Departure-driven teardown remains immediate. All motion follows the independent animation-speed preference and reduced-motion accessibility. No live calls.

**Changelog vs 5.80:** Owner requests an independent device-local animation speed debug preference in General, from 10% to 100% of normal speed in 10-point increments. It applies immediately to visual animation and transition durations and stagger delays, including the scheme overlay release delay; never changes model timeouts, PDF rendering or speech logic. It remains independent of marking-scheme debug visibility, persists across restarts, and respects reduced motion. No live calls.

**Changelog vs 5.79:** Owner requests eased sidebar and launch animations, 75% default zoom for both PDF viewers, and one shared right-side overlay for Analysis/Grading and Marking scheme. The selected overlay slides above the previous one without moving or resizing the question PDF; both toggles remain accessible. The left navigation also overlays the paper when opened. Preserve independent reader lifetimes, persisted panel width, manual repair cancellation, and reduced-motion accessibility. No live calls.

**Changelog vs 5.78:** Owner approves implementation of [Practice saved question cards](docs/practice-plan.md): independent immutable local snapshots, explicit capture/update, subject archive/delete choice, revision-scoped reviews and explicit grading only when eligible. No live provider calls authorized. The linked plan governs the feature; implementation and verification status are recorded there.

**Changelog vs 5.77:** Owner requests distinct Home navigation and session-list labels, a reachable Subjects index for creation, and subject deletion within the existing settings disclosure. Add direct model-configuration navigation from missing-Vision admission and a return-to-Analysis action from blocked Grading; retain departure and paid-run barriers. Models exposes provider/catalog prerequisites and explicit assignment/add affordances. Wrap PDF filenames above their actions; Filter and Agent log disclosures start collapsed, with log polling only while open. No routing, grading or storage semantics change; no live calls.

**Changelog vs 5.76:** Owner renames the Reference preset to `learnharness dark` as a homage. Preserve the existing default colors and status semantics; migrate stored Reference selections without losing color edits.

**Changelog vs 5.75:** Owner requests theme-aware physical page status colors. Use each LearnHarness palette’s success, error and warning for scanned, failed and scanning, with theme-derived pending and unselected surfaces. Reference uses the corresponding upstream Default semantics. Existing explicit per-state overrides remain device-local across theme changes; Reset returns to the current theme. Migrate legacy full palettes by retaining only differences from the former defaults. Grade overlays and analysis state remain unchanged.

**Changelog vs 5.74:** Replace Neutral, Sage and Clay with all ten non-default LearnHarness palettes (four light, six dark); retain Reference unchanged as the default in place of LearnHarness Default. Group presets by light/dark, adapt the upstream color data to YapExam tokens, persist selections and custom presets, and reset retired active built-ins to Reference. Apply theme-aware chrome, controls and native form color scheme; keep PDF pixels, display filters and independent grade/status overlays unchanged. No provider calls.

**Changelog vs 5.73:** Owner requests smooth PDF scrolling without white loading flashes. Replace the fixed pixel prefetch window with a device-local General setting (0, 1, 2 or 3 adjacent pages on each side, default 2), applied immediately to both independent viewers. Render visible pages first, reserve capacity for visible work, and preserve the existing eight-canvas/32-million-pixel hard limits; do not eagerly retain the entire document. Unpainted pages use the theme surface, not white. Display only; no analysis raster changes or live calls.

**Changelog vs 5.72:** Owner requests a stricter Vision distinction between standalone diagrams/stimulus and answerable tasks, plus manual removal of falsely detected questions. Offer Remove question from the existing question menu with confirmation, scoped to the current run and unit. Hide all its fragments from selection and grading, preserve the original PDF and raw extraction, persist the correction across reopening and same-run retries, and keep unrelated answers and grades intact. Fresh analysis is a new run; no live calls authorized.

**Changelog vs 5.71:** Owner requests compact controls: unnumbered smaller page-map tiles with accessible status tooltips and navigation, no visible legend; separators between analysis/grading, filters and map; retain saturation and add persistent display-only contrast. Settings order General, Appearance, Models, Providers, Agents, Schemas. Use folder icons for subject expand/collapse. Open the scheme from a right-aligned control as an independent right overlay without changing question-view geometry or scroll; preserve manual repair and teardown. Compact analysis status and agent log; omit routine log-open events from new logs and visible historical activity while retaining substantive diagnostics, pagination and export. No live calls.

**Changelog vs 5.70:** Owner supplies an annotated UI mockup: use a prominent serif paper title, a compact logo-only session sidebar, a floating Settings window with vertical navigation, filename-only schema and agent entries (preserve underlying metadata), editable multi-language tag choices and repeatable exempt-term groups, and a collapsible paper controls sidebar. Add local display-only PDF inversion and saturation controls and a question/scheme physical-page status map based on the current durable analysis evidence, with configurable status colors; distinguish unselected, pending, active, committed and failed pages. Preserve reader geometry, raw analysis images, grading, settings draft/departure safeguards and explicit paid-run admission. No live calls authorized.

**Changelog vs 5.69:** Owner reports N9 Biology Q2 split and a selectable shared diagram. Ignore promotional footer/watermark text when deciding whether a Roman parent continues; separately emit numbered shared setup as stimulus-only evidence, with task boxes excluding the shared setup/diagram. Recover an adjacent same-parent successive Roman fragment from independently matching printed task headings and scoped local allocations even when the preceding open hint is missing or the transcription begins with a shared setup. A pure figure/caption-only unscored numbered root with confirmed children is stimulus, never an independent answer; do not infer stimulus from missing marks alone. Reject standalone explicit join/follow Telegram promotional lines in extracted question text, rather than silently discarding question content. When a shared inline diagram precedes an independently labelled task and the reported task box includes that diagram, the derived overlay may exclude the diagram using its page-local geometry; preserve source text, figure links and marks. No guessing across failed or unselected pages; no live paid calls authorized by this fix.

**Changelog vs 5.68:** Owner requests Settings → General with a persistent page-analysis Vision per-call timeout in seconds (default 60; integer 5–600). Main validates and applies it on subsequent analysis/Continue/retry admissions; the slow warning is the smaller of 40 seconds and two-thirds of the deadline. Other role, manual repair and bitmap deadlines remain unchanged. While a selected question's saved answer loads, display loading text as the answer editor placeholder and retain screen-reader status without a visible extra row. Restore the question-specific placeholder when loaded. No live calls for verification.

**Changelog vs 5.67:** Owner authorizes a live diagnostic and repair of the configured ChatGPT Plan Vision route. A synthetic page reproduced a successful HTTP response carrying SSE without a Content-Type header. Allow that case through the existing bounded stream validator. The same route emits a non-content `response.metadata` event among text deltas; skip that event, not unknown event types generally. Do not accept an explicitly wrong media type, unvalidated text or partial completion.

**Changelog vs 5.66:** Owner requests implementation of the [Pi provider authentication plan](docs/pi-provider-auth-plan.md). Add a separate Pi-native connection route and audit all pinned 43 factories, starting with OpenRouter; enable only modes whose credential isolation, authorized client use, request destination and accounting contracts are established. Retain the existing ChatGPT Plan adapter and custom providers; Codex remains unavailable. Offline synthetic validation only; no real sign-in, paid calls, profile migration or automatic assignment.

**Changelog vs 5.65:** Owner authorizes a bounded isolated verification only after offline checks: SBP Chemistry, Kelantan Physics and Selangor Chemistry (113 initial Vision pages), with controlled diagram-backed API Grader verification only after clean SBP pairing. Use configured roles, bundled prompt hash and protected storage. Check Plan access-token freshness locally before analysis admission; require renewal in the normal app when expired or within the dispatch renewal window. Never refresh/revoke a copied grant or substitute a provider. Read-only benchmark reconciliation distinguishes caller entries, durable outcomes and independently witnessed transmissions. This is not release or personal-profile migration authorization.

**Changelog vs 5.64:** Owner authorizes implementation of the [Pi upgrade and ChatGPT Vision plan](docs/pi-upgrade-chatgpt-vision-plan.md), offline only. Target exact aligned Pi AI/Durable/Chord 1.8.0; rehearse legacy SQLite migration and restore on disposable data before release. Repair the bounded Responses stream reader with safe stage diagnostics, retain fixed origin/auth and final successful completion, and expose static Pi model browsing without auto-assignment or inferred account access. Exact account catalog matches may enrich metadata but do not authorize diagram grading until separately approved. Preserve custom endpoints, manual IDs and overrides. No live inference, owner-profile migration or release authorized.

**Changelog vs 5.63:** Owner requests a concise ChatGPT Plan provider modal matching the custom provider editor. Remove the apparent enable/disable switch; connection is authorization, not a routing preference. Sign in, cancel, reconnect, refresh models and disconnect explicitly; model assignment alone controls role routing. Preserve protected storage, consent disclosure, unavailable-model handling and role-specific restrictions; no network work on opening the modal.

**Changelog vs 5.62:** Owner requests failed-page recovery by default. For a current unchanged partial analysis, primary action retries only failed pages in the same run; full rerun remains explicitly labelled and confirmed. Repair sends target and immediate physical same-slot neighbors within the selected range (when present), with clearly labelled context-only images; extract, validate and commit target only. No cross-slot or out-of-selection data; preserve successful pages, answers, corrections and grades whose inputs remain current. No automatic paid recovery. Explicit retries must be interruptible without advancing the batch.

**Changelog vs 5.61:** Owner requests quiet analysis diagnostics: missing bold/underline anchors, low confidence, slow model and intermediate retries go to logs only, not toasts. Keep terminal errors visible. Show compact recent activity at the bottom of the session sidebar; preserve detailed inspection/export and bounded safe reads.

**Changelog vs 5.60:** Owner requests prompt confirmed departure, schema-independent dictation, grading safely settled questions after Stop, and live audio waveform. On confirmed departure cancel outstanding Vision work and retry sleeps promptly, preserve committed pages and account for interrupted attempts without reporting intentional cancellation as a page failure; Continue remains explicit. Ordinary errors remain visible. Recording, editing and saving answers require no schema; missing policy means unassessed speech/no length rule, not invented grading or language rules; Normalize still requires an applicable target policy. Permit explicit grading on a clean stopped run only for units with demonstrably closed question and scheme evidence or reviewed scheme correction and closed question evidence; no grading while Vision owns the scheduler or has recoverable live tasks. Recheck evidence and saved revisions at commit; later changed evidence invalidates old grade identity. Unconfirmed/incomplete units remain ungraded; no automatic paid calls. Show local real microphone amplitude waveform and interim text during capture; no audio persistence, additional network calls or microphone access.

**Changelog vs 5.59:** Owner chooses stop-on-departure rather than background analysis. Before navigating away from a session with active Vision analysis (including admission and Retry), ask whether to stay or stop and leave; cancelling must leave the run untouched. After confirmation show closing feedback while the existing durable drain and reader-release barriers complete. No automatic resume or change to paid task cancellation semantics. Expose microphone, Normalize (only with non-whitespace draft text and not during recording) and Send directly in the answer composer; retain Close and recording/retake/keyboard safeguards.

**Changelog vs 5.58:** Owner authorizes BUG-009/010: fix pre-analysis PDF display and loading latency. Do not silently discard ordinary high-resolution scans using PDF.js's source-image rejection limit; use its worker-side image resizing and the existing bounded viewer canvas budgets. Give visible unpainted pages priority over speculative prefetch and resume normal prefetch when visible work settles. Expose document/page loading feedback; preserve independent lazy viewers, true page geometry, cancellation and teardown. No analysis or provider changes or live calls.

**Changelog vs 5.57:** Owner authorizes BUG-001–008 and BUG-011–012 in [bug log](docs/bug-log.md), excluding BUG-009/010. Remove redundant copy, use deliberate model selection clicks, auto-save subject settings, suggest editable session names from question filenames, and simplify Providers, Schemas, Appearance and Analysis. Keep existing security, explicit paid-run confirmation, page scope and error safeguards; advanced page selection remains available outside the primary sidebar. Existing schema heading aliases remain readable; new sections may use their ID as the whole-line heading with no separate pattern. New schemas start with no sections. No live API calls are authorized for verification.

**Changelog vs 5.56:** Owner authorizes Step 3 (Vision, manual scheme repair and Grader), including unfinished Step 2 prerequisites. Offline only. The documented ChatGPT plan preview explicitly excludes `temperature` and `max_output_tokens`: reject explicit values before dispatch and omit both when unset, rather than synthesizing an API default. Keep local output limits. Unknown image capability may warn for Vision but blocks diagram-dependent grading. No new live calls are authorized.

**Changelog vs 5.55:** Owner authorizes ChatGPT plan provider Step 2 (typed Normalize only). Implement the approved local OAuth, secure credential lifecycle, account catalog, provider UI and Responses dispatch for Formatter. Vision/Grader plan routes remain unavailable; no live verification or automatic model selection is authorized. Existing API-compatible providers remain unchanged.

**Changelog vs 5.54 — printed question identity and context:** Within a parent, successive visibly labelled Roman children are fragments of one answer. Distinct tasks repeating a printed alphabetic label keep the original label and separate source-addressed occurrences; duplicate Roman task labels preserve the child evidence under their parent. All affected answers require identity review before grader dispatch. Repeated output without distinct printed-task evidence still fails validation. An explicitly identified unmarked root stimulus with confirmed child tasks and no standalone scoring evidence contributes its text and page-local diagrams to each child, not an answer box or mark. Section headings carry across adjacent selected evidence; a selection gap alone proves nothing. A printed section extent anchored at its start can justify the resumed numbered question after excluded answer sheets. Failed/unsettled selected pages invalidate that continuity; never borrow a parent, section instruction or rubric from a gap by proximity.

**Changelog vs 5.53 — benchmark P0 contract:** Scheme fragments may additionally carry `markGroups`: a group ID, kind (joint award, alternative answers, independently capped pool, or unresolved), printed group marks, scope and verbatim member rows with nullable individual marks. A missing/displaced row allocation is evidence, not zero or a reason to discard the page. Illegible printed quantities still retry. Count a joint/alternative award once; never apportion a merged mark by division. Keep group allocation, selection instruction, parent maximum and question allocation independent. Compare awardable criterion capacity (after applicable choices and caps) with observed allocations, even on a finalized partial run. A proven rubric deficit, unresolved group, or uncertain identity is a localized drift flag and typed pre-dispatch Needs review, not a zero. Repair replaces only active scheme evidence. No storage migration or digest-format change for ordinary criteria. A literal new sibling after one failed question page can be recovered against the last confirmed family as provisional evidence; never continue an open row or inherit section/marks across the failure. Do not propagate a provisional family as confirmed. Duplicate, reversed and otherwise malformed current-page rows still reject. Local SQLite attempt diagnostics retain only fixed check names, structural paths and type summaries; agent log allowlist unchanged.

**Changelog vs 5.52:** Owner approves the [ChatGPT plan provider contract](docs/chatgpt-plan-provider.md) (§20). Step 1 only: typed provider kinds and compatible reads of existing profiles. OAuth, UI, discovery and Responses dispatch are not enabled; stop after compatibility validation for review.

**Changelog vs 5.51:** An empty Vision reply is a retryable delivery failure, not a successful page. It uses the same two automatic retries as malformed output, not a separate budget. This supersedes immediate settlement for `empty_model_result`; auth, configuration and image-size failures keep their existing behavior.

**Changelog vs 5.50:** Bitmap acquisition must keep progressing when the application window is minimized or occluded. Preserve PDF.js display rendering and the single shared raster permit; do not extend the broker deadline or change model retry policy.

**Changelog vs 5.49:** Offline benchmark corrections. Grading resolves all committed page-local links, including shared-only references. A scheme page may supply the verbatim continuation of the preceding open unit's final scoring row without assigning a second mark to it. This does not admit ungrounded parents, null criterion scores, guessed mark splits or renumbered printed typos.

**Changelog vs 5.48:** Owner authorizes the shared-diagram validation correction: a question unit may reference a page figure marked `sharedAcrossUnits: true` without repeating its inline placeholder. Every referenced figure must exist on the page; every inline placeholder must be well-formed and listed in that unit's `figureRefs`. Non-shared references still require inline placement. This supersedes the older one-placeholder-per-reference interpretation in the Phase 3 contract. Offline verification only; no paid benchmark rerun authorized.

**Changelog vs 5.47:** Owner approves the [YapExam rebrand](docs/yapexam-rebrand-plan.md). Use YapExam for display and `yapexam` for package and default profile identity. The owner needs no migration; select a fresh profile, keep the old one untouched, and honor explicit profile overrides. Rename renderer preference keys; no changes to examination or provider behavior.

**Changelog vs 5.46:** Owner authorizes offline [rasterizer and upload optimization](rasterizer-upload-plan.md): exact opaque-white initial renders settle locally, and a main-only run-scoped WebP trial retains 1600 px. PNG remains the normal profile. No lookahead rasterization or paid trial without separate approval.

**Changelog vs 5.45:** Owner approves the [two-lane analysis plan](two-lane-analysis-plan.md). One run and one Harness/SQLite writer; one sequential lane per slot, one unsettled page per lane and one analysis raster across both. No dependency or storage migration. Stop and departure drain both lanes; explicit Continue reserves recovered tasks before waking the scheduler. Progress projections are serialized and final pairing occurs after both lanes drain.

**Changelog vs 5.44:** Owner approves the [question mark fallback plan](docs/question-mark-fallback-plan.md). Capture scoped printed marks in existing Vision calls, resolve maxima on the active scheme projection, enforce independent child caps, and keep one answer and grade per unit. No automatic reanalysis or migration.

**Changelog vs 5.43:** Add Settings → Agents for editing the three role Markdown prompts using the schema notebook and source editor. Save creates or replaces a user override; Restore default removes the override. No new roles or automatic model calls.

**Changelog vs 5.42:** Clarify scoped selection counts in §14 for repaired and automatically linked rubrics. An explicit “Any 3P” limits the labelled P rows, not every row in the question; equivalent Malay and English lines express one instruction.

**Changelog vs 5.41:** Cancel in manual scheme repair discards the pending selection/preview and closes the scheme pane, returning to the question view without changing saved evidence or answers.

**Changelog vs 5.40:** Owner approves editable manual scheme repair preview and implementation. The student may edit extracted criteria, scoring instructions/rule and printed marks before explicit Apply; the automatic evidence remains intact.

**Changelog vs 5.39:** Owner accepts the reduced manual scheme repair plan (§8): one question-menu entry, one continuous selection and a reversible correction used for grading. Plan only; existing analysis and grading behavior is unchanged.

**Changelog vs 5.38:** Owner requests a flatter Settings and Schemas layout: one Settings title, one divider below tabs, unboxed schema groups, bottom-of-document Save/Cancel, and consistent dropdowns for language selection. Alternative separators stay in the schema source and are explained in Markdown rather than exposed as a dedicated control. No grading semantics change.

**Changelog vs 5.37:** Record the requested continuous multi-page selection and drag-edge auto-scroll for the manual scheme repair plan (§8). Planning only; no runtime change.

**Changelog vs 5.36:** Owner authorizes the schema editor redesign: structured controls for supported YAML fields, an in-place formatted Markdown body editor, one source-preserving draft and explicit save/cancel. Unsupported header structures fall back to whole-file text editing. Preserve file identity, main-side validation, user-copy shadowing, and existing grading semantics.

**Changelog vs 5.35:** Owner declares the base version done and ends phase-based development. Future changes are independent fixes or feature requests. Historical reports, deferred non-SPM acceptance and outstanding verification limits remain evidence; completion does not certify untested behavior.

**Changelog vs 5.34:** Owner directs continuation to Gate 8c: profile the 40-page desktop workflow and document the pinned-version upgrade rehearsal. No live calls or dependency changes.

**Changelog vs 5.33:** Proceed with Gate 8b: export only the current session's safe agent log as JSON, and verify existing notification and credential behavior offline. No live calls or 8c work.

**Changelog vs 5.32:** Owner authorizes Gate 8a only: rehearse two witnessed grading crashes in the built app with a counted local grader. No change to grading or recovery semantics; later gates require approval.

**Changelog vs 5.31:** Owner defers Phase 7 rather than making non-SPM acceptance a prerequisite for hardening. Plan Phase 8 against the shipped SPM flow; no gate implementation, live calls or dependency upgrades authorized. The deferred acceptance criterion stays open.

**Changelog vs 5.30:** Owner restores only the vertical sidebar divider and moves its collapse control just outside the right edge, with smooth reversible animation and reduced-motion support. Subject settings hide by default behind a gear at the right of the subject header; sidebar gear and schema-error navigation directly reveal the settings. Keep the existing subject/session actions.

**Changelog vs 5.29:** Owner requests a seamless shell: temporary product name and logo inside the sidebar, sidebar toggle at the top left (including collapsed state), Settings retained at the sidebar bottom, and no title-bar, sidebar or Settings divider. Preserve frameless drag regions and window actions.

**Changelog vs 5.28:** Owner requests a single-row rounded composer, question-specific placeholder, plus disclosure for microphone and Normalize beside Send, and a top-right saved-answer disclosure on the selected question box. Keep active recording stop visible, saved revision checks, debug disclosure and existing grading tab.

**Changelog vs 5.27:** Owner requests a compact floating answer composer over the question PDF, click-to-start/stop microphone and icon-only Normalize/Send, a grading tab beside Analysis in the session sidebar, and selected-box score detail in a pop-up. Keep keyboard hold-to-talk, draft and saved-revision safeguards; no grading runtime changes or Phase 7 work.

**Changelog vs 5.26:** Enforce question-paper numbering at page commit, for all subjects. Preserve standalone alphabetic labels as evidence rather than asking Vision to guess a root.

**Changelog vs 5.25:** Owner approves Gate 6b and the appearance extension and directs Phase 6 closure and commit. Preserve offline verification evidence and limits; no new live calls or Phase 7 implementation authorized.

**Changelog vs 5.24:** Owner requests customizable question-box border and fill colors before approving Phase 6. Settings → Appearance provides independent color and opacity per result state, a preview and reset controls. Device-local renderer preferences; defaults preserve grade distinctions. No grading behavior changes or new calls.

**Changelog vs 5.23:** Owner approves 6a and authorizes 6b: saved-revision score, keyword hits/misses and verified model answer or localized fallback. Review reads saved results only; no new live calls, main runtime, preload, IPC or dependency changes.

**Changelog vs 5.22:** Owner approves the revised Phase 6 plan. Show saved marks on every question fragment in 6a; defer Answer Panel feedback to 6b. No new grading calls.

**Changelog vs 5.21:** Owner narrows Phase 6 Answer Panel feedback to score, keyword hits/misses and the scheme model answer. Confidence stays in the agent log, not beside the score. No change to grading, answer editing or gate authorization.

**Changelog vs 5.20:** Owner approves Phase 5 and directs closure. Preserve the recorded offline gate evidence and measurement limits; no live grading result is asserted and no new provider calls or Phase 6 implementation are authorized.

**Changelog vs 5.19:** Owner approves 5c and accepts its recorded limitations. Authorize offline 5d only: explicit grading controls, saved scores, accessible EN/MS agent log and built Electron acceptance; no live calls, Phase 6 overlays or Phase 8 export. Stop for owner review.

**Changelog vs 5.18:** Owner approves 5b, including full-page diagram bitmaps with bounding boxes, explicit Retry on failed attempts and deferring Electron UI and live checks. Authorize offline 5c only: typed agent log projection at write/read, Formatter metadata, bounded selected-session read IPC. No 5d or live calls.

**Changelog vs 5.17:** Owner approves 5a and its three limitations (strict near-exact matching, conservative ambiguous rubric rejection, no live semantic verification). Authorize offline 5b only: one durable grader task and session grade family, committed diagram linkage, explicit recovery and teardown. No 5c or live calls.

**Changelog vs 5.16:** Owner approves one structured chat call per gradable unit, deterministic host validation and labelled grader-estimated confidence. Native classifier probabilities are unavailable. Attach linked diagram bitmaps before the sole call or leave ungraded. Authorize Step 0 and offline 5a only; no live calls or 5b. See [Phase 5 plan](docs/phase5-plan.md).

**Changelog vs 5.15:** Owner confirms live Deepgram/manual tests and notification interaction pass and approves Phase 4 closure. Record final offline regression and preserve cross-platform gaps; relocate original Phase 4 plan under docs/handoff. No Phase 5 implementation or agent live calls authorized.

**Changelog vs 5.14:** Phase 4 owner feedback: avoid native blocking discard dialogs and explicitly release held pointer/keyboard input when a recording finishes or fails. No change to saved-answer semantics or live-service authorization.

**Changelog vs 5.13:** Owner requested restoration of subject folders in the sidebar, accessible subject schema/medium settings on the right, and theme-consistent input controls to unblock Phase 4 manual testing. Preserve explicit speech-profile selection, write-only credentials and schema validation; no live checks authorized.

**Changelog vs 5.12:** Owner approved the Phase 2 PDF viewer and closed its manual gate on 2026-12-03. Consolidate Phases 1–3 into one document per phase; preserve original reports in Git and retain historical measurement limitations. No runtime changes or Phase 4 approval.

**Changelog vs 5.11:** Authorize only the Phase 4d offline gate. Verify the built app with fake audio, loopback services and isolated profiles; prove the SQLite commit/ACK boundary and zero replay. Keep absolute profile paths out of startup logs. No live services, hardware microphone access or later-phase work.

**Changelog vs 5.10:** Authorize only the offline 4c.5 UX pass (decision §51): optional typed answers with no speech evidence, configurable hold-to-talk, and opt-in marking-scheme diagnostics. Preserve the existing commit and speech-provenance contracts. Stop before 4d.

**Changelog vs 5.9:** Authorize the two 4b preflight corrections and then the 4c renderer gate only (decision §50). A hold can cancel its pending connection by exact capture identity. A covering empty final resolves a tentative hypothesis without adding text. Mic access is audio-only for the trusted active top-level capture owner, never a persistent grant. No live services or real microphone testing.

**Changelog vs 5.8:** Authorize Phase 4b only. Answers use session-scoped Documents, not duplicate conversation Entries. Keep speech and unsent formatting in memory, reuse the same SQLite Harness and separate safe voice events into `session-log.jsonl` through the existing session sink. No live service or renderer capture approval.

**Changelog vs 5.7:** Adopt the [simplified Phase 4 plan](docs/phase4-plan.md) for the remaining gates. Documentation only; no change to 4a results or authorization.

**Changelog vs 5.6:** Approve the Phase 4 answer-loop contract and implement its schema and credential foundations only. See §4A.3c and the [bounded plan](docs/handoff/phase4-original-plan.md).

**Changelog vs 5.5:** Close Phase 3 with the read-only package registry and published export check (§4A.3b). Deepgram remains planned for Phase 4, but neither `pi-listen` package offers a standalone streaming API. No dependency selection, upgrade or implementation.

**Changelog vs 5.4:** Reconcile Phase 3 documentation with shipped Unified Vision, including the active Markdown schema fields, analysis admission and read-time re-tagging. No runtime changes.

**Changelog vs 5.3:** Record the owner's Gate 5 sign-off. Positive live scheme-body anchor recall was not demonstrated by the verified slices. This decision adds no runtime changes or Phase 4 implementation.

**Changelog vs 5.2:** Question continuations contribute only newly printed page-local allocations, which main adds by unit ID. Clarify the strict scheme reply shape and source-only keyword anchors. Validation diagnostics identify the failed check without logging reply content. No alternate extraction path, scheme-cap inference, or recovery state change.

**Changelog vs 5.1:** The renderer draws every current-run question fragment, including continuations, using the rendered viewport dimensions. A unit still has one scoring identity. Drift is a non-blocking, localized warning on its question regions.

**Changelog vs 5.0:** Owner clarification: incomplete coverage is always unknown; complete coverage with any unit drift is suspicious. Restore context only from the adjacent committed physical page. Keep printed root aggregates separate from alphabetic caps.

**Changelog vs 4.33 (Phase 3 / Gate 5 simplification):** Replace PDF-native analysis with one renderer-to-Vision path for both slots, one normalized box per gradable parent, and same-slot previous-page context in place of an orphan stitcher. Join independently extracted question and scheme fields into `GradableUnit`; Phase 5 host code, not the model, applies the printed scheme cap. Replace the v4.x campaign and acceptance matrix with three checks (§23); retain its plans, reports, and results as historical evidence, not as v5.0 authorization or acceptance. No app code or runtime resource changes in this revision. Earlier changelog entries describe their own versions.

**Changelog vs 4.32 (fresh Gate 5 campaign):** §4A.34 binds the closed four-attempt medium check as historical evidence before the corrected candidate can send. New campaign only, with its own 12-attempt check and 282-attempt conditional full stage. No app behavior, deadline, model, retry or acceptance changes.
**Changelog vs 4.31 (offline live-check corrections):** §4A.36 defines page-local own-introduction recovery and source-referenced mark scope. No new live request or acceptance waiver.
**Changelog vs 4.30 (Gate 5 readiness correction):** §4A.35 requires a verified estimate bound to the current PDFs and selection before Start, Analyze again, or Continue. No request, deadline, retry or acceptance-policy change.
**Changelog vs 4.29 (Gate 5 measurement controls):** Clarifies the controller/writer leases, frozen source and prior-attempt provenance, and same-candidate audit binding of §4A.34. No new spending authorization, product defaults, timeout changes or relaxed criteria.
**Changelog vs 4.28 (complete Gate5 authorization):** Owner §43 explicitly permits necessary fixes/docs and bounded paid work through Gate5, including the planned94-page real-paper run. Medium only; unchanged deadlines/retries/security/acceptance criteria. Preserve prior pilot10 attempts, freeze source truth and enforce finite per-campaign send limits before execution (initial4-input check plus94-page run, up to294 new attempts). No unmetered loop, truth rewriting, later Steps6–7 or invented owner verdict. This supersedes earlier pending/no-paid/full-run statuses, not their frozen evidence.
**Changelog vs 4.27 (offline source-quality correction):** Owner §42 authorizes offline corrections for printed parent identity, local Roman grouping/accepted geometry and shared-stimulus linkage. Subsequent separately authorized Gate 5 page-analysis calls use medium through existing configuration, never a hardcoded default or owner-profile rewrite. No new paid call/restart/full run/deadline change. §4A.33 records source-referenced native identity, page-local unresolved families and explicit text-stimulus blocks before implementation. Cached evidence stays immutable and offline tests are not new provider-accuracy certification.
**Changelog vs 4.26 (isolated credential correction/restart):** Owner §41 permits correcting only the disposable normal-main credential bootstrap and one restart of the unsent §39 pilot. First prove the bootstrap offline with a synthetic credential; copy only necessary opaque safeStorage context if required, never export/inspect plaintext or weaken storage/security defaults. Preserve the first failure/sentinel and bind its zero-send receipt and original eight-input matrix into fresh preflight. Keep the aggregate 24-attempt ceiling including all failures/retries; no further restart, product-message/premature-Start fix, full run or Steps 6–7 is authorized.
**Changelog vs 4.25 (authorized recovered-run correction):** Owner authorized the narrow recovery fix (§40): main projects a durable `running`/`stopping` run with no current runner claim or work admission as `stopped` on `analysis:state`, after the existing staleness precedence. Opening/reading does not mutate the manifest, schedule work, reset counters or mint a run. The existing Continue action explicitly resumes the same run after normal preflight. Live/admitted work remains in progress. No new status/channel, prompt, model default, dependency or automatic resume. Revalidate three real-PDF crash cases through UI without diagnostic IPC bypass before the approved pilot. See §4A.31 and contract §10.1.
**Changelog vs 4.24 (Gate 5 pilot authorization):** Owner explicitly authorized the four physical page-2 pilot inputs at medium and high on `asai/gpt-6.1-sol` via `https://serveras.click/v1`, eight initial requests, **24 attempts maximum including retries**, no temperature/output-token overrides. Complete the remaining offline prerequisites, freeze pilot ground truth and prove the send-boundary cap/settings before sending. Credentials remain inside the app's normal main-owned safeStorage mechanism in an isolated profile, never in chat, renderer, scripts or evidence. Stop after the pilot for evidence review; full 94-page run, manual retries and new paid datasets remain unapproved. See decisions §39.
**Changelog vs 4.23 (Gate 5 interview decisions):** Freeze and validate the v4.23 candidate including viewer centering/zoom, preserving the owner's lockfile diff. Accept at most 1 of 36 selected Sejarah K2 pages hitting the 60 s cutoff on any attempt, with all 36 completing successfully. Use a matched same-payload/same-timing loopback comparison to assess viewer interference; real-provider causal attribution remains unverified. Require post-drain resource counts to return to baseline and compare the 20-cycle heap series with a matched idle control, normal-use and forced-GC observations separate; unresolved growth leaves the criterion open. Owner authorized continuing Gate 5 offline; no provider/model/destination or attempt budget has yet been approved. See decisions §38 and contract §7.1. No Steps 6–7 work.
**Changelog vs 4.22 (viewer polish):** Center the paper in its full pane, and apply zoom presets in one layout change while sharper page renders replace the scaled previews. See §8.
**Changelog vs 4.21 (pre-measurement blockers):** Close the selected session’s Harness on leaving the screen, before activating another. Explorer status reads must not retain a Harness, and estimates need no Harness and must stop on leaving the screen. Build PDF.js assets before Vite packages the renderer. Wait for the smoke app to exit before removing its test profile. See §4A.30.
**Changelog vs 4.20 (Gate 5 slot removal correction):** Before the existing Remove IPC can unlink a session copy, block new PDF readers for that slot and await PDF.js loading-task destruction for the active viewer and renderer analysis readers, including ones already closing. Teardown failure refuses the removal with a notification and log. Main permits unlink only with analysis idle, reserves that boundary against new work, and keeps file authority, paths and slot validation. Removal remains immediate and unconfirmed, does not reopen the other slot, and does not change historical analysis or the owner’s source PDF. See §4A.29.
**Changelog vs 4.19 (Gate 5 measurement scope):** For this gate, the owner approved the real
36-page scanned Sejarah K2 pair in place of a single 30+ page scanned PDF. This covers two PDFs,
not single-document stress; real-paper accuracy still has to be measured on both selected pairs.
Recovery uses the built app with a local counting endpoint, and a fresh independent reviewer audits
before the owner decides. Also corrects the Gate 4 record: `session:removePdf` **did** ship
(see §4A.28 note); `session:sha256` did not. No app behavior, time limits or paid-test
authorization changed. See §23, `docs/phase3.md` §34 and `docs/phase3.md` §7.1.
**Changelog vs 4.18 (Gate 4 — session screen, explorer status, question overlay):** Records §4A.28
before the code that depends on it. The session screen, the explorer's status action and the question
overlay are built from **committed evidence only**, with **zero paid app-model calls**. Three seams
had to be settled first, and this entry is the record: (1) **stored boxes are not all PDF points** —
contract §12's "the stored value is already points" is **retracted**, because it contradicted §4A.21,
contract §3.3 and the typed `Box.unit`; a stored box names its own frame and the **reader** converts
(owner decision §33.1). (2) **`analysis:estimate`** is added as one invokable channel whose whole job
is to project committed knowledge — routing, counts, calls, tokens, time — with no model call and no
render (§4A.28.2, contract §9.6). (3) **`analysis:rerun` is not added**: `analysis:start` already
mints a new run for `complete`/`complete_with_failures`/`stale` and resumes only `stopped`/`running`,
so "Analyze again" needs no channel and cannot be routed through Resume by accident (§4A.28.3,
contract §10.1). §4A.28.4 records the confirmation flow after **[Not now]** and on **Analyze again**.
`session:removePdf` and `session:sha256` remain unbuilt and are not needed: slot/range mutation uses
the existing `session:*` surface and hashing stays in main.
**Changelog vs 4.17 (owner decision: single-model grading):** The dual-model cross-checking
architecture is **removed**. Grading rests on the **grader role alone**: no checker role, no
second-provider audit, no `CHECK` task phase, no `REOPEN_GRADE` pass, no checker flags in the
agent log, the post-grading panel or the acceptance criteria. §15 (Checker) is retired; §22 rule 15
is replaced by a one-grader rule; §20's routing table drops to three roles and the four-role
vocabulary becomes three; §23 Phase 5 loses the Checker Task. Rationale, the rejected
alternatives and what replaces the checker's safety function are recorded in owner decision
§32 of `docs/phase3.md`. The role vocabulary (`checker` in `ROLES`) and the parked
`diagram_policy.placeholder_behaviour` wording are updated in the same change so no document
still describes a worker that will never exist. Historical gate reports and past model-retest
records keep their original wording (§4A is evidence, not current behaviour).
**Changelog vs 4.16 (owner shell/schema directive):** The desktop shell is restyled to the
**Learn Harness** sidebar and panel reference (surfaces, type ramp, hairlines, control shapes,
palette sampled from the reference images): greyscale by default, the palette in one module
(`src/app/renderer/ui/palette.ts`) mirrored by `:root` tokens, the old purple kept only as a
preset. §7 is amended: the sidebar lists **sessions directly** under a search field, the two menu
rows are `SESSIONS` (active) and `PRACTICE` (**reserved — a place in the menu, no action**), the
`TEACHING / PRACTICE / ALL` filter is **removed**, and the welcome screen's placeholder skeleton is
replaced by real recent sessions and subjects. Settings gains a **Schemas** tab that is a list of the
`.md` files on disk with an inline editor (the Learn Harness prompt-segment pattern), replacing the
per-subject schema dropdown; `schema:read`/`schema:write`/`schema:delete` are added. §16's schema
format is narrowed to what code reads: only `schema_id`, `display_name` and
`sections[].id`/`heading_pattern` remain in frontmatter, and the bundled schemas are rewritten as
**human-readable English documentation** (§6). Unread schema keys are removed rather than left
misleading. Owner decisions: `docs/phase3.md` §31.

**Changelog vs 2.0:** Desktop shell changed from Tauri to Electron; Pi Durable adopted as the durable execution base; orchestrator reframed as a Pi Durable Harness configuration; voice path aligned to `pi-listen` (Deepgram); grading aligned to Pi's native Judge API; explicit pinning policy for the experimental Pi Durable API.
**Changelog vs 3.0:** §4A added — package facts verified against `@earendil-works/pi-durable@1.5.2` during the Phase 1 spike, with every spec/package conflict recorded and the spec amended to match. Affected: §4 (storage + grading rows), §8 (Electron import note), §14 (Judge API), §20 (secret storage), §22 (rules 6 and 18). Recovery evidence is now consolidated in [Phase 2 validation](docs/phase1.md#pi-durable-recovery).
**Changelog vs 3.1:** Phase 1 shell revised to a pure file explorer. Subjects/sessions are writable local folders without providers; Providers moved behind the sidebar Settings gear; product name changed to SPM Harness; decorative gradient removed in favor of editable appearance tokens. Settings now keeps one persistent navigation bar for Appearance, Providers, and Models; Team is not included. Thinking configuration is model-specific, with reported or custom modes.
**Changelog vs 3.2:** Custom subject model selections use dropdowns (provider-discovered model ID plus thinking level), and universal roles now expose a separate thinking-level dropdown.
**Changelog vs 3.3:** Phase 2 pins `pdfjs-dist@6.5.438` and records its core-API signatures in §4A.8; records the session-scoped `question://` HTTP Range transport and exact CSP additions in §4A.9; implements and measures the virtualized question-paper viewer. Automated gate passed except the documented software-rendering frame-p95 target; human hardware review remains.
**Changelog vs 3.4:** At the owner’s direction, Phase 2 now includes the lazily mounted marking-scheme side viewer and optional additive proportional scroll sync. Filename-based question/scheme guessing and warnings are removed because import slots are explicit. These items were previously assigned to Phase 6 or out of scope; this entry resolves that conflict before implementation.
**Changelog vs 3.5:** Proportional scroll synchronization was removed at the owner’s direction. The question and marking-scheme viewers remain independent and independently scrollable; the lazy scheme panel and resizable persisted width remain. Phase 2 UI hardening adds persisted viewer margin (0–300px, default 48px), dark application scrollbars, dynamic shell sizing, settings exit/navigation, and bounded settings/model scrolling.
**Changelog vs 4.6 (Gate 2 approval + guardrails):** Gate 2 contract approved by the
owner with caveats: fix 2 was not independently audited; the 60 s timeout is unvalidated
until Gate 5; the image cap is unverified against the provider. Owner decisions recorded:
Step 3b is split into **vision path first, native path second**; two new guardrails added
to the contract: (a) a scheme page with marks but **zero bold/underline anchors** gets a
visible non-blocking flag; (b) an **empty or null HTTP-200 model result** is a page
failure, never a success. Both are normative and are reflected in contract §5
(structured-output validation) and §16 (error taxonomy). Evidence:
`docs/phase3.md` §§18–19, `docs/phase3.md` §§5/16.

**Changelog vs 4.8 (Gate 3b-i decisions):** Three owner decisions recorded before the
code that depends on them (rule 19), and one earlier permission withdrawn.
**§9's "the question paper's marks may be passed as read-only context to scheme
analysis" is withdrawn for Phase 3:** scheme analysis now extracts its own printed
evidence from the page alone, and both sources are preserved separately for a later
local comparison. §4A.20 records the amendment and §21 of
`docs/phase3.md` holds the decision text. Also recorded: the public schema
parser boundary is the contract §15 result union (a typed throw stays internal), and
the paid Sejarah diagnostic is deferred, so the vision build gate runs at **0 paid
model calls** against a local fake endpoint. No product behaviour outside Phase 3
changes; the timeout, provider image-cap and real-paper accuracy claims remain
**unvalidated** and are not asserted here.

**Changelog vs 4.15 (Gate 3c Round 2):** §4A.27 records the approved conservative defaults for ambiguous printed identities and totals with unknown scope or choices. No paid calls or Gate 4 changes.

**Changelog vs 4.14 (Gate 3c owner decisions — pairing):** Records §4A.26 before the code that
depends on it. Contract §16c was **self-contradictory**: `paired` (equal ID sets) and
`suspicious` (a mark disagreement) could both hold for equal IDs with unequal marks, and
`unknown` covered only a zero-page slot, so **a partial run had no defined outcome**. The gate
stopped on exactly that, and the owner decided: a proven **comparable** disagreement beats equal
ID sets (suspicious, ID match still reported); incomplete coverage with nothing proven is
**unknown**, never an inference from a failed page or a mark of zero; partial coverage **with** a
proven mismatch is **suspicious plus an explicit partial-coverage flag and warning**; printed
totals compare **only like-for-like** scopes and choice rules, otherwise **not comparable**;
`maximum: null` is **absence, not a mismatch**; section-tag disagreement is **per-unit drift** and
never changes pairing; out-of-range pages are excluded entirely. Contract §16c/§16c-bis/§16d and
`phase3.md` §29 amended in the same commit. No limit, dependency, IPC, CSP or model change.
**0 paid model calls.**

**Changelog vs 4.13 (Gate 3b-ii round 6):** Records §4A.25 before the code that depends on
it. The mark reader gains an **invariant** rather than another format rule: an item the
structure call **explicitly assigns** as a mark or total must yield a valid value or **fail
visibly**; it may never silently disappear. Rounds 4 and 5 each narrowed the parser and each
left `if (!mark) continue` in place, so a reviewer reproduced four assigned forms (`? marks`,
`?2 marks`, `� marks`, `[�]`) that all committed with **zero** maximum observations.
Requiring the parser to recognise every mangled spelling is unbounded; requiring an *assigned*
cell to be readable is one rule. Assigned prose or an identifier is now **rejected visibly**
rather than stored or dropped, and the **body-text heuristic is untouched** — the invariant
governs assignment, never scanning. No limit, owner rule, dependency, IPC or CSP change.
**0 paid model calls.**

**Changelog vs 4.12 (Gate 3b-ii round 5):** Records §4A.24 before the code that depends on
it. The mark reader becomes a **grammar over the whole label**, not a scan of it. Round 3 had
replaced a digit scan with a stricter scan (reject a literal `?`, collapse digit runs), which
left three holes a reviewer reproduced on real Durable tasks: `2? marks` was classified as
prose, so an **explicitly assigned** maximum **silently vanished**; `[2� markah]` (a
missing-character glyph) and `[2 + 2 markah]` each committed a definite **2**. Exactly three
forms are now supported — bare digits; a bracketed quantity with at most one trailing unit
word; number plus one configured unit — and anything else mark-*shaped* is unreadable, keeps
its label, and fails `null_mark_value` instead of vanishing or guessing. Readable labels,
prose/identifier exclusion and the round-4 open-failure fix are unchanged. No limit, owner
rule, dependency, IPC or CSP change. **0 paid model calls.**

**Changelog vs 4.11 (Gate 3b-ii round 4):** Records §4A.23 before the code that depends on
it. Two narrow corrections, both found by negative controls rather than argument. (1) A
**partly unreadable printed quantity is unreadable, not a value**: `[2? markah]` and
`[?2 markah]` used to yield a confident `2` because the label was classified as a mark and its
first digits were then taken. A quantity is now read only when it is **complete** — no `?` in
the cell and one distinct run of digits — otherwise the exact label is preserved and the page
retries then fails `null_mark_value`. The readable forms (`[2 markah]`, `2 marks`) are
unchanged. (2) A **PDF that will not open now settles its own waiter**: opening happened
outside the guarded region and the queue swallowed the rejection, so main waited out a 120 s
timer on a failure the renderer already knew about. Fixed on the measurement path and on the
**render** path, which had the identical defect. No limit (timeout, image cap, guardrails),
no owner rule and no pricing claim changes. **0 paid model calls.**

**Changelog vs 4.10 (Gate 3b-ii round 3):** Records §4A.22 before the code that
depends on it. Four corrections to what 3b-ii had already built, each found by a
reviewer reproduction: (1) a **page measurement** now has the same teardown, identity
and cache-freshness properties a bitmap had — closing/deleting cancels it instead of
waiting out its 120 s timer, a reply is bound to the **run, page and renderer** that
were asked, and the renderer keys the measured document by **run** rather than by a
constant key; (2) a **readable printed mark is read** — `[2 markah]` and `2 marks`
yield their printed value instead of being called unreadable, and the unit vocabulary
is configuration (`nativeMarkUnits`), not a rule in code; (3) the print→viewer
transform is read off **PDF.js's own `PageViewport`**, with the view-box origin, and
is compared against `getViewport()` itself for all four rotations rather than against
a second copy of the table; (4) the **product** installs the schema loader, so a
schema edit reaches an already-committed page's read. Two interfaces changed shape:
the inspection reply gained `runId` (request identity), and `PageTaskDeps.config`
gained `nativeMarkUnits`. No limit (timeout, image cap, guardrails, mark rule), no
owner rule and no pricing claim changes. **0 paid model calls.**

**Changelog vs 4.9 (Gate 3b-ii digital path):** Records §4A.21 before the code that
depends on it. The digital path reads the PDF's own text, fonts, geometry and
drawing operators deterministically and calls a model **only for structure**, on both
paths; the structure reply carries item **IDs and roles**, never a transcript, box,
mark value or figure text. Stored boxes become **PDF points** in a named frame, which
needs the new `PageAnalysis.pageHeightPt` field (measured: two page heights in one
document). The page-underline requirement moves from "unbuilt" to **BUILT on the
digital path only**, with the ruled-line evidence and its measured counts. No limit
(timeout, image cap, guardrails), no owner rule and no pricing claim changes.
**0 paid model calls**; real-body recall stays NOT MEASURED.

**Changelog vs 4.7 (Gate 3a foundations):** Corrects §4A.4, which claimed every
Document declares all four semantics fields. Installed `pi-durable@1.5.2`
`DocumentSemantics` types `history`/`fork` as `never` for `session` and `task`
scope, so of the app's four Documents only the conversation-scoped `RunState`
declares them; `PageAnalysis`, `AnalysisManifest` and `QuestionUnit` are forbidden
from doing so. `scope` and `checkpointWhen` remain mandatory everywhere. Owner
decision approving the Gate 3a agent-log design is `docs/phase3.md` §20.
No product behaviour changes in this entry; it corrects a false generalisation
before the code that depends on it was written (rule 19).

**Changelog vs 4.5 (Gate 2 contract decisions):** Owner decisions taken during the Gate 2
contract, recorded here before any code relies on them (rule 19). **§7's Session-creation
initialisation is amended:** analysis no longer begins unconditionally at session creation.
One confirm dialog now precedes the first analysis, showing the selected page counts, the
p50–p95 time range, the effective vision model and a cost line ("cost unknown" when the
provider reports no pricing), with **[Start analysis]** and **[Not now]**; [Not now] keeps
the session with a red icon and Analyze available. This supersedes v4.2's "a separate
initial Start/Analyze click is no longer required" for the *start* of work only — v4.2's
"do not pay to re-analyse on every open" and all Stop/resume, immutable-page and explicit
re-run rules stand. Also recorded: a **60 s hard per-call timeout with a 40 s slow-endpoint
warning** (§4A.19), a **3 000 000 B per-page image cap** with one fallback re-render at
1024 px long edge then a visible `image_too_large` page error, **one definition of analysis
staleness** (PDF replaced/removed or page-range change; schema edits re-run the host
normaliser locally with no model call; prompt edits are shown per page via `promptHash`),
per-slot page ranges with **K1 unsupported**, and the YAML dependency `yaml@2.8.1` (ISC).
Evidence: `docs/phase3.md`, `docs/phase3.md` §15b,
`docs/phase3.md`.

**Changelog vs 4.4 (Gate 1 pass + handoff decisions):** Gate 1 passes. Normative additions:
both analysis paths normalise into one shape, with PDF-native ID-only structure normalised by a
single shared host step (§4A.17); `heading_pattern` is line-wise so a bilingual heading matches a
single-line pattern (§4A.17); null mark values are page errors retried to the cap, settled visibly,
never guessed, and failed pages are re-runnable alone; page rasterisation uses a separate
renderer-side instance one page at a time, never the visible viewer's canvases; `agent-log.jsonl`
is Phase 3 scope; redaction is never weakened — colliding payload fields are renamed.
§4A.3 corrected: `pi-ai@1.5.2` ships `classify()`, the missing "equivalent"; §4A.3b records
`pi-listen@1.0.3` on the registry with its API still unverified. Nothing is built on either.
Owner decisions of record: `docs/phase3.md`.

**Changelog vs 4.3 (owner Gate 1 closure clarification):** Exclude duplicated
response-only labels beside writing lines from question-box geometry when the
same labels already appear in the diagram (the supplied J/K example). Preserve
the diagram, including its labels; do not expand the rectangle to include repeated
answer-entry labels. The transcript can retain those labels as source text.
This resolves the pending entry-label decision, not the need to validate boxes.

**Changelog vs 4.2 (owner box/anchor acceptance decision):** Question boxes contain
question text and sub-part-specific diagrams, not printed answer lines; distant marks labels
may remain outside. Marks remain question metadata stored once across fragments. Bold in
the answer-scheme body is the primary formatting acceptance criterion. Cover/header
underlines are not grading anchors or a Gate 1 blocker; genuine answer-scheme-body
underlines remain within the transcription contract. Owner intends to share source and
accepts Learn's copyleft reuse direction, with upstream obligations still to be honored.

**Changelog vs 4.1 (owner initialization/reference decision):** Both session PDFs are
read/initialized when a new session is created, rather than requiring a separate initial
Analyze click. This supersedes the original Phase 3 prompt's “analysis is NEVER automatic”
for initial creation only. Local session creation remains available without a provider;
initialization must remain visibly pending/blocked until prerequisites are satisfied.
No default model or silent fallback is introduced. Bold-anchor preservation must work
before advancing beyond Gate 1. LearnHarness at `~/Projects/Learn` is an owner-approved
source reference; see `docs/phase3.md` for provenance and license constraints.

**Changelog vs 4.0 (Phase 3 owner clarification):** Section headings and section counts are
paper-specific, never hardcoded or assumed universal. Papers without section headings are supported
with `unspecified` tags. The supplied Sejarah K2 uses A/B only; the owner confirms the Muar question
PDF and PG-labelled combined K1/K2 scheme are the intended pair. K1 multiple-choice answers in that
scheme are outside the selected K2 paper and must not enter K2 alignment or mark totals.

**Changelog vs 3.9 (Phase 3 pre-flight):** Adds §4A.10–4A.13. §4A.10 fixes the definition of
"released" (it exists only in code today: leaving the prefetch zone plus a hysteresis distance). §4A.11
restores the Phase 2 memory and frame-time results as **measurements only** — the 500 MiB target is
dropped by the owner, cleaned and real-use numbers are reported side by side, the 646.6 MiB pass-10
spike is recorded, and GPU and software frame-time results are kept separate with software p95 still
open. §4A.12 specifies the app-language contract (key, values, fallback), separate from the BM/DLP
answer medium, implemented as one shared module. §4A.13 records that an exploratory measurement used
`pdftotext` as an external developer tool, never as a shipped dependency.

**Changelog vs 3.8:** At the owner's direction, subject folder rows are clickable again: clicking a
folder name selects that subject and opens it in the main view. This supersedes the v3.7 rule that
made the name inert. The chevron still only expands/collapses and the trailing control still only
starts a new session, so the three affordances stay distinct. Documented in §7.

**Changelog vs 3.7:** Shell layout pass. Window controls are reordered to minimise (left), full-screen (middle), close (right) — the red close control sits at the far right. Viewer controls move out of the window chrome into the question viewer's own toolbar, with the session Close action at the right end of that toolbar and Delete session in a footer strip at the bottom-left of the question pane. A welcome home screen becomes the launch view, with a placeholder Recent sessions section. Documented in §7.

**Changelog vs 3.6:** Phase 2 shell interaction pass. The native OS title bar is replaced by an in-app window chrome with macOS-style close/minimise/full-screen controls driven by main-process window IPC. The explorer tree becomes container-first: subject folders are no longer clickable rows, only the chevron expands/collapses a folder and only session rows are actionable. The dedicated viewer toolbar strip is removed; viewer controls (page indicator, zoom, scheme toggle, panel resize, canvas counter) move into the window chrome / panel header. Documented in §7 and §8.

---

## 1. Product Summary

YapExam is a desktop application for Malaysian SPM students to practise Paper 2 (science stream + Sejarah) by:
1. Loading a real past-paper PDF and its answer-scheme PDF.
2. Presenting the paper as an infinite-scroll view with each mark-bearing sub-part boxed.
3. Letting the student answer in BM or English by talking or typing (see §4A.3b for the voice integration constraint).
4. Formatting the spoken answer into a written answer in the subject's medium.
5. Grading it against the scheme using **keyword-exact** logic (bolded/underlined scheme terms are mandatory near-exact matches) via one structured chat call and deterministic host validation.
6. Displaying a green/yellow/red overlay per sub-part with marks, keyword hits, and misses.

The app is bilingual (Malay / English UI). **All grading rules, schemas, section policies, and role prompts live in editable Markdown files** — not hardcoded — so the same app can grade STPM, A-Levels, university coursework, or any rubric-based exam. Durable execution is provided by **Pi Durable**, not by a custom state machine.

---

## 2. Scope & Non-Goals

**In scope**
- Paper 2 only (structured + essay). Science stream subjects + Sejarah.
- Two PDFs per session (question paper + answer scheme).
- Typed or voice answer input (optional transcription → written form).
- Per-sub-part grading with rubric keyword anchoring.
- Post-grading review overlay.
- Subject-level settings including BM / DLP (English-medium) toggle.
- Editable Markdown role files and grading schemas — the **only** place rules are defined.
- Pluggable model providers (any OpenAI-compatible endpoint, or custom base URL + API key).
- Agent log panel and error notifications.
- Crash recovery via Pi Durable checkpoints.

**Explicitly out of scope (v1)**
- Paper 1 (objective), Paper 3 (practical).
- Roman-numeral sub-parts (i, ii, iii) as separate answer units — grouped under their parent (a/b/c).
- **Hardcoded length penalties anywhere in code.** Length policy is read from the schema `.md` file. Default SPM schema states that only Bahagian A carries limits; Bahagian B, C, and other sections do not. **(v4.17: the length-policy key is authored in each schema but parked as a comment until the grader exists — see §16 "One position on the schema format".)**
- Synchronisation between the scheme side panel and the current question (removed in 3.6; the two viewers remain independent).
- Disagreement logging backend / analytics.
- Retention policy (trial papers only; local storage).
- Cost ceiling / budget mode (user picks models per role).
- Mobile / web deployment (desktop only for v1).
- **Exactly-once external side effects.** Pi Durable guarantees admitted work is recoverable, not that every external effect happens exactly once.

---

## 3. Target Users

- **Primary:** SPM candidates in Form 4–5, science stream + Sejarah.
- **Secondary:** DLP students answering science subjects in English.
- **Tertiary:** STPM / A-Level / pre-university / university students — anyone who supplies their own schema and paper pair.

Users are assumed to be on **budget laptops** — the app must remain responsive on modest hardware.

---

## 4. Tech Stack

| Layer | Choice | Rationale |
|---|---|---|
| Desktop shell | **Electron** | Guaranteed PDF rendering consistency across Windows / macOS / Linux; no system-WebView variance. Trades ~200 MB idle footprint for predictable viewer behaviour on heterogeneous school hardware. Pi Durable has demonstrated desktop integration in Electron-based apps (Cherry Studio). |
| UI framework | React + TypeScript | Portable and well-supported in Electron. |
| PDF rendering | **PDF.js 6.5.438** with virtualized lazy rendering | Configurable page-based prefetch; canvases released outside bounded window; render jobs cancelled on scroll. Exact pin verified in §4A.8. |
| STT (Phase 4) | **Deepgram** via a main-owned adapter | The scoped Pi CLI extension streams to Deepgram internally, but neither `pi-listen` package exposes a standalone streaming API (§4A.3b–c). |
| Durable substrate | **Pi Durable** (`@earendil-works/pi-durable`) **+ `@earendil-works/chord`** | Provides Harness, Conversation, immutable Entries, Task checkpoints, Document store, and crash recovery in one commit stream. `chord` is a required host dependency: every Harness call takes a Chord `Context` (§4A.2). |
| Grading primitive | **Structured chat via pi-ai@1.8.0** | One tool-free completion per unit; locally validated evidence and marks; grader-estimated confidence only (§4A.3). |
| Local storage | SQLite via `openNodeSqliteStorage()` from `@earendil-works/pi-durable/storage/sqlite/node` | The Harness opens one Session over one storage backend and serializes commits. Built on Node's `node:sqlite`; requires **Node ≥ 22.19** and still emits an experimental warning (§4A.4). |
| Model providers | User-configured (API key + base URL + discovery) | Per-role routing with thinking levels. |

**Critical note on Pi Durable stability:** The package is **experimental** and its API can change without notice between releases. Pin the exact version in `package-lock.json`, and treat Pi Durable upgrades as deliberate migrations — rehearse storage recovery before upgrading.

**v5.65 upgrade target:** all three embedded Pi packages 1.8.0 exactly; historical 1.5.2 API evidence below remains historical. SQLite v3 migration requires a consistent pre-upgrade backup with writers closed and rollback via the old app/lockfile plus restored old data, never reopening migrated data in 1.5.2. Verify the actual port and recovery before shipping.

---

## 4A. Verified Package Facts & Spec Conflicts

Verified package facts in this section take precedence over assumptions about a package API. See
[Phase 2 validation](docs/phase1.md#pi-durable-recovery) for the recovery evidence.

The v4.x Phase 3 gate entries below record their original decisions and measurements. Where they
describe native/routed extraction, mixed coordinate frames, orphan/geometry machinery, or the
v4.x Gate 5 campaign and acceptance rules, those portions are **historical only**. The active v5.0
contract is §§7, 9–10 and 23 and [the Phase 3 contract](docs/phase3.md#phase-3-runtime-contract). The lifecycle and
recovery safeguards in §§4A.29–31 and verified-estimate gating in §4A.35 still apply; any
campaign-specific references in those entries remain historical.

**Pinned versions (v5.65):** `@earendil-works/pi-durable@1.8.0`, `@earendil-works/chord@1.8.0`,
`@earendil-works/pi-ai@1.8.0` — all exact, no ranges. The earlier 1.5.2 probes below are retained as historical evidence.

### 4A.1 React is transitively pinned

`@earendil-works/chord@1.5.2` declares an *optional peer* on `react@19.3.0` **exactly**. The app
must therefore pin `react` and `react-dom` to `19.3.0`. Any other React version produces `ERESOLVE`,
and forcing past it nests a second `chord` copy under `pi-durable` — two copies means two incompatible
`Context` types. `npm ls @earendil-works/chord` must show exactly one deduped current pin (1.8.0 after v5.65).

### 4A.2 Chord is a host dependency

The spec never names `chord`, but every Harness call takes a `Context` from
`@earendil-works/chord/context` (`BACKGROUND_CONTEXT` for non-cancellable work). It is a direct,
exactly-pinned dependency, not a transitive detail.

### 4A.3 Grading binding — structured chat (owner approved)

The former spec proposed a native Judge taking a `JudgmentRequest` with typed bool / choice / score
questions and returning probabilities plus entropy-derived confidence. **No export named `Judge` or
`JudgmentRequest` exists in `pi-durable@1.5.2` or `pi-ai@1.5.2`.**

**Corrected 2026-11 (Phase 3 handoff, rule 18):** the earlier text here also claimed no
*equivalent* exists. That is **false**, verified directly in the installed
`pi-ai@1.5.2` `dist/types.d.ts`:

| Spec (§14) concept | Installed `classify()` API |
|---|---|
| `score` question (ordered rubric strings) | `ClassifierScoreQuestion { type:"score"; instructions; criteria: string[] }` |
| `choice` question (2–16 labels) | `ClassifierChoiceQuestion { type:"choice"; instructions; criteria: Record<string,string> }` |
| `bool` question (true/false rubric) | `ClassifierBoolQuestion { type:"bool"; instructions; criteria: { true; false } }` |
| probabilities + entropy confidence | `ClassifierChoiceAnswer { choice; probabilities; confidence }` |
| bool probability | `ClassifierBoolAnswer { probability }` |
| request carrying state + questions | `ClassifierContext { state: JsonObject; images?: ImageContent[]; questions }` |
| result | `ClassifierResult { api; provider; model; answers; usage?; stopReason }` |

`Models.classify()` never rejects: unknown providers, unconfigured auth and providers without a
classifier return an error result. Only models whose `input` includes `"image"` accept `images`.

**Consequences.** (a) The primitive Phase 5 needs **does** ship in a pinned dependency; §14's
"no available API" framing is obsolete. (b) `classify()` is a *separate model surface* from chat
streaming — its catalog entries are classifier models (`type: "classifier"`), not the chat models
this app's role routing selects, so Phase 5 cannot simply hand a chat `ModelRef` to it. That
mismatch must be designed before Grading is built. (c) Nothing is built on this in Phase 3.

**Resolved 2026-12-03:** use one tool-free structured chat completion on the configured grader route, with deterministic host validation. The classifier alternative is rejected for this phase because it requires different model routing and does not provide answer spans. Confidence is a grader estimate, not a native probability or calibrated accuracy. No fallback, repair call or automatic retry. Linked original diagram bitmaps must be resolved before dispatch; if missing or the configured route lacks declared image capability, leave ungraded without a call.

### 4A.3b Phase 3 close-out: registry and export check

**2026-12-02**, public npm registry: `npm view <package>@latest version license repository exports main types dist.tarball --json`. These are `latest` dist-tag results, not recommendations or changes to the app's pins.

| Package | Latest | License | Registry repository URL / directory |
|---|---|---|---|
| `pi-listen` | `1.0.3` | MIT | `git+https://github.com/codexstar69/pi-listen.git` |
| `@codexstar/pi-listen` | `7.2.2` | MIT | `https://github.com/codexstar69/pi-listen.git` |
| `@earendil-works/pi-durable` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/durable` |
| `@earendil-works/pi-ai` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/ai` |
| `@earendil-works/chord` | `1.7.0` | MIT | `git+https://github.com/earendil-works/pi.git` · `packages/chord` |

**No clean Electron streaming export.** Read the published tarballs without installing or executing them. Neither voice manifest declares `exports`, `main` or `types`; both register `extensions/voice.ts` under `pi.extensions`. The unscoped `1.0.3` uses Python `transcribe.py` to POST a recorded audio file to Deepgram, not stream it. The scoped `7.2.2` does stream over WebSocket, but the session lifecycle lives inside the Pi CLI extension alongside terminal UI and child-process audio capture (SoX). Its internal `extensions/voice/deepgram.ts` exposes URL/key helpers and audio constants, not a standalone streaming session API. Deep-importing that file is not a supported integration.

**Phase 4 implication:** use an Electron-specific adapter in main for the Deepgram connection and credentials, not a renderer import or a wrapper that starts the whole CLI extension. Keep microphone audio and sanitized transcript/status events on a narrow IPC boundary. Select and verify the actual client/transport before implementation; this was static inspection, not a microphone, Electron or live Deepgram test.

**Grading:** the `pi-ai@1.7.0` public root re-exports its Models declarations, which still expose `Models.classify()` and `ClassifierContext`. No named `Judge` or `JudgmentRequest` was found in the inspected Pi AI and Pi Durable root declarations or the Pi AI Models/types declarations. The shipped `1.5.2` API evidence and resolved Phase 5 binding decision remain in §4A.3; at the time of this investigation Pi Durable, Pi AI and Chord were pinned at `1.5.2` (superseded by the v5.65 upgrade).

### 4A.3c Phase 4 Deepgram main transport and language evidence

Neither Pi voice extension exposes a standalone streaming interface. Electron 45.3.2 (Node 24.22.2) sent a header-authenticated WebSocket binary frame in a loopback probe. Phase 4b will use this built-in transport in main for the fixed Deepgram TLS endpoint, with bounded PCM IPC (~100 ms nominal frames) and finalization deadlines; verify again in built main. No CLI extension, SDK install, stored audio, credential in URL, or renderer network permission. Multilingual recognition may omit language tags: never infer them from subject medium. Verify live accuracy separately; no spending authorized here.

Settings → Providers has a separate write-only Deepgram password input. Clear it immediately on Save; send the new value only renderer → main, never return it. Store using async safeStorage; allow Linux basic_text with an explicit weak-storage warning, never substitute plaintext if unavailable. No clipboard flow. Require explicit STT profile selection, independent of formatter routing. Only explicit Test makes the main-only GET /v1/auth/token call; discard the body. Opening Settings and Save make no network requests.

### 4A.4 Documents require explicit semantics

Rule 6 applies to document, task and registry definitions too: use the typed helpers from `durable.ts`'s dynamic import boundary. Keep the exact current pins and existing document semantics and addresses; the 1.5.2 declarations below record the original verification.

`defineDoc` and `defineDocFamily` require explicit `scope`, `initial()` (or `initial(seed)`
for a family) and `checkpointWhen(value, ops, info)`. Returning `true` from `checkpointWhen`
stores a complete base. Only conversation-scoped Documents declare `history` and `fork`.
This corrects the original Phase 3 spike wording that required those fields on every scope.
In installed `@earendil-works/pi-durable@1.5.2`, `DocumentSemantics` (`dist/types.d.ts`) is:

```ts
{ scope: "session"; history?: never; fork?: never }
| LatestConversationSemantics      // history: "latest";  fork: "current" | "initial"
| RewindableConversationSemantics  // history: "rewindable"; fork: "asOf" | "current" | "initial"
| { scope: "task"; history?: never; fork?: never }
```

So the accurate rule is:

| Scope | `history` / `fork` |
|---|---|
| `conversation` | **Required** — declared explicitly, with a reason. |
| `session` | **Forbidden** by the types. Omitting them is a type constraint, not a preference or an omission. |
| `task` | **Forbidden** by the types. Same. |

`RunState` is conversation-scoped (`history: "latest"`, `fork: "initial"`). Page results,
the analysis manifest and any persisted gradable-unit projection are session-scoped; they
must never declare those fields. The historical compile proof (including `TS2769` for the
invalid session declaration) is linked from [Phase 3 contract §1](docs/phase3.md#1-pi-durable-152).

### 4A.5 The Electron import problem is CommonJS-only

Spec §8 and rule §22.6 state that a static import of Pi Durable "fails during Electron startup".
Measured on Electron 45.3.2 / Node 24.22.2:

| Main entry | Import style | Result |
|---|---|---|
| `.mjs` (ESM) | static `import` | **works** |
| `.mjs` (ESM) | dynamic `import()` | works |
| `.cjs` (CommonJS) | `require("@earendil-works/pi-durable")` | root export resolves |
| `.cjs` (CommonJS) | `require("@earendil-works/chord/context")` | **fails** — `ERR_PACKAGE_PATH_NOT_EXPORTED`; the `./context` subpath has no `require` condition |

The real constraint is that CommonJS cannot reach `chord`'s subpath exports. The dynamic-import
requirement is retained regardless (rule §22.6), because it also keeps the `node:sqlite`
experimental warning off the startup path and provides a single seam for the pinned-version check and
the Phase 8 upgrade rehearsal.

### 4A.6 `safeStorage` is not always real encryption

Spec §20 says keys are "encrypted at rest with the OS keychain". On Linux, Electron's `safeStorage`
silently falls back to a `basic_text` backend when no keyring is available — a **hardcoded password**,
which is obfuscation, not protection. The provider layer therefore reads
`getSelectedStorageBackend()` at runtime and warns in the UI when it is `basic_text`, instead of
claiming the key is protected.

Electron 45 also deprecates the synchronous `safeStorage` API. The app uses
`isAsyncEncryptionAvailable()`, `encryptStringAsync()`, and `decryptStringAsync()` exclusively, and
honours the returned `shouldReEncrypt` flag so a rotated keyring key re-encrypts on next save.

### 4A.7 One writer per storage

Pi Durable documents "one process writes a storage at a time; there is no cross-process locking".
SQLite file locks make a read-only second opener safe; JSONL does not. **One Electron main process per
`userData` directory is an invariant**, enforced at startup rather than assumed.

### 4A.8 PDF.js 6.5.438 package facts

Phase 2 pins `pdfjs-dist@6.5.438` exactly. The installed package uses `getDocument`, `getPage`, `getViewport`, `render({ canvas, canvasContext, viewport })`, and `RenderTask.cancel()`. Older option names and render signatures are superseded by the installed package.

### 4A.9 PDF transport and CSP facts

Phase 2 uses `question://id-<subjectId>/<sessionId>?slot=question|scheme`, allowlisted to exactly those two slots with main-owned fixed filenames (`question.pdf`, `scheme.pdf`), Phase 1's ID/path protection, and HTTP Range responses. The `id-` host prefix and query-slot form are required: a bare 32-hex host is not a parseable URL host for Electron's `standard` scheme or `pdf.js getDocument`. Whole-file IPC ArrayBuffer transfer was rejected for the 200 MB Phase 1 limit because it risks multiple full copies. Local cMaps, standard fonts, and wasm are bundled. Gate 1 measured page 1 rendering, a real PDF.js worker target (0 before opening, 1 after), local cMap/font/wasm fetch and wasm compilation, and a `206` Range response in both dev and production using a real paper PDF; the main JSONL log recorded `pdf.range`. CSP adds `worker-src 'self' blob:` and `connect-src question:` (alongside the existing dev Vite sources in dev), plus the installed PDF.js 6.5.438 requirement for `wasm-unsafe-eval`; `script-src` does not allow `unsafe-eval`. Windows handle behavior remains untested.

### 4A.10 "Released" has one meaning

**Historical rule (superseded by v5.74):** §8 formerly said canvases were released once a page left the viewport, which was ambiguous — the viewer has
*two* zones, and they are not the same distance from the viewport.

**Definition.** A page is **released** when it leaves the *prefetch zone* and travels a further
**hysteresis** distance. Concretely, in `src/app/renderer/pdf/controller.ts`:

| Zone | Root margin | Effect on enter | Effect on leave |
|---|---|---|---|
| Active (prefetch) | `prefetchMarginPx` = 700 px | page becomes active, canvas may render | — |
| Release | `prefetchMarginPx + hysteresisPx` = 880 px | — | page is released: canvas backing store zeroed, DOM removed |

The 180 px hysteresis exists because two `IntersectionObserver`s with the *same* margin fire in the
same frame, so a page straddling the boundary would release and immediately re-render on every scroll
tick. The release margin is therefore strictly larger than the entry margin; a page must be 180 px
further away to be released than it needed to be to be admitted. "Released" is never used in this
spec to mean "left the viewport", and the memory caps in §4A.11 are enforced by a separate counter
pass that can release pages earlier than either observer.

### 4A.11 Phase 2 memory and frame-time results are measurements, not targets

**There is no memory target.** The original 500 MiB figure was dropped by the owner after
measurement; it is not a pass/fail threshold and must not be reintroduced as one. All numbers below
are renderer RSS on this Linux host, with worker count reported separately, measured on
`fixtures/40-scan.pdf` under synthetic 4× CDP CPU throttling. Full data and reproduction steps:
[Phase 2 validation](docs/phase2.md#pdf-viewer-regression-baseline).

**The two numbers are not interchangeable and are never merged into one "peak".**

| Run style | Scope | Result |
|---|---|---|
| **Cleaned steady state** (`pdf-viewer-force-cleanup` between passes, acknowledged pass boundary) | retention *after* a cleanup pass | 324.9 MiB pass 1 → 328.0 MiB pass 10; forced-cleanup peak 333.1 MiB; growth 0.95% |
| **Real use** (`--no-force-cleanup`, peak sampled per pass) | no cleanup, closer to actual use | passes 1–9: 378.8, 389.3, 397.9, 380.0, 383.9, 383.2, 395.2, 390.6, 383.9 MiB |
| **Real use, pass 10** | same run | **646.6 MiB** — recorded, not hidden, and explicitly deferred/open by the owner |

The cleaned figure is **not** a real-use peak and is never labelled as one. The pass-10 spike in the
real-use run is a known open observation: nine passes flatten, the tenth does not. It is not a pass,
and it is not a silent omission either.

**Frame time is reported per rendering path, never as one number.**

| Path | Run | First page | Frame p95 |
|---|---|---|---|
| GPU enabled | 4× CPU, scanned fixture | 1,741 ms | **19.1 ms** |
| GPU disabled (software) | 4× CPU, scanned fixture, 3-pass | 1,618 ms | 45.8 ms |
| GPU disabled (software) | 4× CPU, scanned fixture, 10-pass | 1,640 ms | **47.7 ms** |

The GPU path is inside the 33 ms budget. **The software-rendering p95 (47.7 ms) is open** and
remains open until the owner tests real modest hardware; it is not a documented pass, and quoting the
19.1 ms GPU figure as the app's frame time would be a false claim about software-only machines.

### 4A.12 The app-language contract is one module, separate from the answer medium

The UI language and the BM/DLP **answer medium** are two different things and are never stored in
one setting:

| Concept | What it controls | Where it lives |
|---|---|---|
| **App language** | the language of buttons, labels, tooltips, accessible names | renderer UI preference (`yapexam-language`) |
| **Answer medium** | the language a spoken answer is normalised into (§12) | subject settings (`subject.json`) |

They are deliberately orthogonal: a DLP (English-medium) subject may be used by a student who
prefers a Malay interface, and a BM subject by one who prefers English. Single module:
`src/app/renderer/i18n.ts`. Its contract:

- **Key** — a stable dotted string (`session.slot.remove`). Never shown to a user. Never contains
  rule content: a key names a UI control, never a section name, mark policy, or exam board.
- **Values** — one entry per language in a typed `AppStrings` interface, so a missing `ms` value is a
  **compile error**, not a silent English string at runtime.
- **Fallback** — English. Lookup falls back to `en` if a language lacks a key, and never throws. A
  gap is therefore cosmetic, never a crash and never a blank label.

The Phase 2 viewer strings (`src/app/renderer/ui/pdf-viewer-strings.ts`) are now a thin compatibility
re-export over this module: the viewer copy moved into `i18n.ts` and every Phase 2 call site is
unchanged. Accessibility names (`aria-label`, `title`) come from the same keys as the visible text, so
the two cannot drift.

### 4A.13 `pdftotext` is a developer instrument, not a dependency

Step‑0 pre-flight used the system `pdftotext`/`pdfinfo` (poppler-utils) to inspect the owner's real
papers ahead of the probe. It is a command-line tool on the developer's machine: it is **not** added
to `package.json`, is **not** shipped, and no application code path calls it. The previous PDF.js
text-extraction path is historical (§4A.21); v5.0 uses PDF.js to display and rasterize PDFs, not to
extract text or formatting for analysis.

---

### 4A.16 Gate 1 probes — superseded by the pass recorded in §4A.18

**Historical.** This section recorded the option-2 closure probe as NO-GO for two
reasons: untyped scheme mark lists and an answer-entry geometry conflict. Both were
subsequently resolved — typed mark roles (§4A.17 / handoff §3) and the owner's
J/K decision (v4.4) — and Gate 1 passed. The original measurements are retained
below because they are evidence, not because they are current constraints.

Evidence: `docs/phase3.md`; editable probe prompt archived at
`docs/phase3.md`, not installed as an application role. No Harness
or Phase 3 application features built. Audited scheme bold spans and parent
roman grouping pass on the samples, and native structure associates all 71
nonempty items exactly once with criterion/total marks separate. Image-path
scheme observations still mix criterion marks and totals in an untyped list;
these must not be summed or interpreted by a guessed maximum. A common typed
criterion/total observation contract remains to be validated.

Excluding distant marks resolves the original box conflict, but a later question
has answer-entry labels on successive ruled lines. The grouped rectangle around
both labels crosses an answer line; output explicitly reports the conflict.
Excluding duplicated response-entry labels from geometry while retaining them in
transcript was subsequently approved by the owner in v4.4: keep labels inside the
diagram, exclude their repetition beside answer-writing lines. Do not silently replace owner option 2
with disjoint geometry or call a conflicted page complete.

Continuation flags disagree at 1024/1600 despite a visible next-page roman child.
They are uncertain observations, not authority for deterministic stitching.
Bilingual question section headings are preserved as raw newline-separated text;
generic heading-line/alias association needs validation, not hardcoded names.
Cover/header underline criteria remain excluded; genuine body underline recall
is unmeasured in the tested pages. Gate 2 has not started.

### 4A.15 pi-ai custom OpenAI-compatible endpoint and high thinking

Measured on pinned pi-ai 1.5.2: `createProvider`, `createModels`, the lazy
`openai-completions` API and `completeSimple` accept the owner's saved base URL and a
main/host-held credential resolver for the current assigned models. A temporary model
object declaring `reasoning: true` keeps `high` and sends `reasoning_effort: high`.
Without reasoning capability, pi-ai's thinking clamp can suppress a selected level.
Current saved discovery has no reasoning capability/map metadata; do not infer it
from model names or silently persist the probe hypothesis.

Request acceptance is not proof of internal effort budget. On one diagnostic each:
DeepSeek returned 334 reasoning tokens high and zero with effort omitted; Kimi
reasoned in both; Opus returned no thinking/reasoning breakdown; GPT vision
returned small thinking fields. Gate 2 must surface unknown/unsupported mapping.

### 4A.14 Phase 3 Gate 1 probe limitations — **SUPERSEDED BY §4A.18**

> **SUPERSEDED. Do not read this section as a current constraint.** It records the
> Gate 1 NO-GO state as measured on the Kimi probe. Gate 1 subsequently **PASSED**
> against `asai/gpt-6.1-sol` at `high`; the current result and its acceptance table
> are in **§4A.18**. The output contract that resolved these limitations is
> **§4A.17**; the typed-marks and J/K geometry decisions are in
> [`docs/phase3.md`](docs/phase3.md#phase-3-owner-decisions) §0, §3 and §11.
>
> What this section still legitimately documents: the measured per-model failure
> modes (empty HTTP-200 responses, roughly 120 s non-streaming 502s, PDF.js
> `getTextContent()` style limitations). Those are endpoint and library facts and
> remain relevant evidence. Its *verdict* — "Gate 1 has not passed" — is historical
> and wrong as of `fea79a5`.

**Historical owner acceptance condition:** bold anchors must be demonstrably
preserved before advancing beyond Gate 1; throughput or nonempty output alone is
not a pass.

**Historical verdict (superseded):** Gate 1 had not passed at the time of writing.
Evidence: `docs/phase3.md`. No Harness or
Phase 3 application features were built. Discovery's image modality does not
establish actual image delivery: 10 of 18 streaming image responses from the
configured endpoint/model returned empty output with confidence zero and traces
reporting no image. Non-streaming image calls also hit a roughly 120-second 502.
These are measured endpoint/model results, not a universal vision limitation.

PDF.js 6.5.438 `getTextContent()` styles expose generic font families, not a
complete bold/underline contract. For this digital sample, enabling
`fontExtraProperties` and loading the operator list exposes font names; embedded
bold font names identify terms even when the optional bold boolean is absent.
Underlining requires drawing-operator analysis; complete underline detection and
structural output are not yet validated. The loading task, not PDFDocumentProxy,
provides the measured `destroy()` API in this installed version.

**Geometry conflict resolved by owner (v4.3, option 2):** some sampled marks labels
follow printed answer lines. Boxes need not enclose distant marks labels; retain
those marks as question metadata. Box question text and its own diagrams, excluding
printed answer lines. This supersedes the original brief's requirement that every
marks label be inside its box. Shared stimuli remain linked outside sub-part boxes.
Grouping, text/diagram coverage and exclusion of answer lines still require validation.

**Formatting acceptance clarified (v4.3):** bold in answer-scheme content is the
primary requirement. Missing underline styling on covers or document headers is
not a grading-anchor failure and does not block Gate 1. Genuine underlined spans
in the answer-scheme body are still preserved; no change to that requirement is
inferred. Earlier reports retain historical results under the earlier criteria.

### 4A.17 Phase 3 output contract, heading matching, and rasterisation ownership

Owner decisions of record: `docs/phase3.md` §1–§4.

| Question | Decision |
|---|---|
| Do both paths emit the identical shape natively? | No. PDF-native pages emit **ID-only structure** (`bodyItemIds`/`markItemIds`/`totalItemIds`/`sectionItemIds`/`unassignedItemIds`); one **shared host normaliser** produces the common `PageAnalysis` for both producers. Normalisation is deterministic and idempotent, re-runnable on committed page data with no model call. Proven on one page (71/71 items, 0 unknown/duplicate/omitted) and only through a throwaway normaliser — the product normaliser is still to be written. |
| `heading_pattern` matching | `string \| string[]` (backward compatible). Matching is **line-wise**: split the raw heading on newlines and allow **any single line** to match any pattern, case-insensitive, whitespace-collapsed. This is required because real headings are bilingual (`"Bahagian A\nSection A"`). A bilingual-heading test is mandatory. No heading → `unspecified`. |
| Printed mark label with unparseable value | **Page error.** Retry to the configured cap, then settle visibly as failed. Never commit a guess. Failed pages are re-runnable on their own without re-paying for committed pages. Analysis may therefore finish as complete-with-failures. |
| Where page images come from | **Renderer**, from a **separate** PDF.js instance used only for analysis, **one page at a time**, never the visible viewer's canvases. Memory must be measured before it is called acceptable. `@napi-rs/canvas` is present only as an optional transitive dependency of `pdfjs-dist`; this decision does not adopt a main-process native rasteriser. |

Measured seconds per page for one physical page at three long edges (same page, same
model/effort, one call each): 1024 → 36.608 s, 1600 → 34.051 s, 2048 → 41.938 s. These are
single samples from a developer host, not a throughput budget, and no cost was reported.
Resolution and image-size caps belong to the single config module (§2 of the Gate 2 contract),
not to this section.

### 4A.18 Gate 1 result — PASS

Gate 1 is **passed** on the tested samples. Evidence: `docs/phase3.md`,
`docs/phase3.md` §0, and the gitignored probe artefacts under
`tmp/probe/` (raw SSE, content, metrics, annotated PNGs).

| Criterion | Result |
|---|---|
| Scheme-body bold anchors | Biologi 2/2 and scanned Sejarah 3/3 at 1024 and 1600, 0 invented in audited scope |
| Bold from the digital path | Native item extraction retains both terms; a typed structure model over PDF item IDs associated 71/71 items once |
| Question-subpart grouping | Grouped parent units only; no standalone roman, F/H/P or furniture blocks |
| Boxes | Question text and own diagram enclosed; answer lines excluded; distant marks labels outside by design; repeated J/K entry labels excluded from geometry while kept in the diagram |
| Marks | criterion / maximum / selection_instruction as separate typed observations; maxima 2/2/1; alternatives not summed into a cap |
| Section heading | Raw bilingual heading preserved; line-wise matching decision recorded (§4A.17) |
| Figures | Literal `<figure id="…"/>` placeholders present in transcript text |
| 1024 null values | Did **not** reproduce with the current typed prompt |

**Not certified by Gate 1**, and carried forward explicitly: whole-paper accuracy,
`<u>` recall in answer-scheme bodies (no sampled page contains a genuine body
underline), OCR of the 12-page Sejarah question paper, shared stimuli spanning
several alphabetic units, and model-delivery reliability (an earlier round returned
10 of 18 empty HTTP-200 responses). Gate 1 proves the *contract and per-page
behaviour on samples*; §5 of the Phase 3 brief is the measurement gate.

### 4A.19 Gate 2 contract decisions that amend this spec

Recorded before implementation (rule 19). Full contract: `docs/phase3.md`;
owner decisions: `docs/phase3.md` §15b.

| Spec clause | Was | Now | Why |
|---|---|---|---|
| §7 "Initial PDF analysis (v4.2)" | "A separate initial Start/Analyze click is no longer required." | **One confirm dialog precedes the first analysis** — selected page counts, p50–p95 time range, model name, cost line (`cost unknown` when unreported), **[Start analysis]** / **[Not now]** | Owner decision §15b.4. The dialog exists because analysis *may cost money* and the user must see the scope before paying. [Not now] leaves the session red with Analyze available. All other v4.2 rules (no re-analysis on every open, Stop/resume, immutable pages, explicit re-run) are unchanged. |
| §9 / §21 (implicit) | no per-call ceiling | **60 s hard timeout, 40 s slow warning** | Owner decision §15b.1. Measured: 9 of 31 Gate 1 calls exceeded 60 s and 18 of 31 exceeded 40 s, all at `high` thinking. A `medium` call at 40.943 s also exceeded the warning, so the medium-safety premise is **assumed, not demonstrated** — the limit is to be validated at Gate 5. |
| §9 rasterisation (§4A.17) | no image size cap | **3 000 000 B per page**, one fallback re-render at **1024 px** long edge, then a visible **`image_too_large`** page error | Owner decision §15b.6. Largest real render measured 875 208 B (3.43× headroom); a heavily scanned page reaches 1 742 334 B (1.72× headroom). The configured provider exposes no per-image limit, so this local cap is the only enforced one. |
| §7 / §9 staleness | implied PDF-hash staleness, schema/role edits ambiguous | **One definition:** stale ⟺ PDF replaced/removed ∨ page range changed. **Schema edit** → re-run the host normaliser locally on committed pages, **no model call**. **Prompt edit** → not stale; per-page `promptHash` plus a re-run banner. | Owner decision §15b.7. Removes a real contradiction between the earlier state diagram and its prose. |
| §7 session settings | none | **Per-slot "pages to analyse"** (`5-12, 14`), default all pages, stored in the session manifest; out-of-range pages never rasterised or sent; **K1 unsupported and skipped** | Owner decision §15b.3. Lets the owner analyse a page subset (the Sejarah K1/K2 combined scheme) without inventing K1 detection. |
| §4 / §16 dependencies | YAML library unspecified | **`yaml@2.8.1`, exact-pinned** (ISC, no dependencies, registry-verified) | Owner decision §15b.5. ISC imposes no copyleft on this AGPLv3-distributed work. Installed in Step 3. |
| §5 / §16 (new) | no empty-result guardrail | **Empty/null HTTP-200 model result → page failure, never success** (error code `empty_model_result`) | Owner decision §19.3. An empty body, literal `null`, or `{}` from a model is a delivery failure; re-run the page, do not commit it. |
| §16 (new) | no zero-anchor flag | **Scheme page with marks but zero bold/underline anchors → visible non-blocking flag** (`zero_anchor_scheme`) | Owner decision §19.2. Commits marks normally; flags a probable prompt/rasterisation problem without blocking the run or forcing a re-payment. |

**Conflict recorded, not silently resolved:** the Phase 3 prompt's step-2 instruction
"every Document declares scope, history, fork, checkpointWhen explicitly" **cannot** be
satisfied as written. The installed `@earendil-works/pi-durable@1.5.2` types make
`history`/`fork` **`never`** for `scope: "session"`, so two of the four Documents legally
have no such fields; `initial()` is also mandatory and was missing from an earlier draft.
The contract records the real declarations, their reasons, and a compile proof rather
than declaring impossible fields.

---

### 4A.20 Gate 3b-i decisions: independent scheme extraction, parser boundary, no paid calls

Recorded **before** the code that depends on them (rule 19). Decision text:
`docs/phase3.md` §21. Contract sections amended in the same commit:
§5 (validation), §6 (config), §15 (parser boundary), §16 (taxonomy), new §16h
(independent extraction) and §16i (no-paid-call build seam).

| Clause | Was | Now | Why |
|---|---|---|---|
| §9 (question segmentation) + `pdf-initialization.md` "recommended question-first data flow" | "The question paper's marks **may be passed as read-only context** to scheme analysis to help association" | **Withdrawn for Phase 3.** Scheme analysis input is the scheme page image, the vision prompt and its own page position — **no question-paper marks, maximums or mark-derived context** | Owner decision §21.2. Passing one source into the other makes a disagreement between them unmeasurable: if the question paper informs the scheme, a scheme that quietly copied a question allocation can no longer be distinguished from one that read its own printed total. Two independent extractions are the only way Gate 3c can compare them. |
| §9 / §10 (mark semantics) | marks compared per question during analysis | **Both sources are preserved separately with provenance** (`slot`, `pageKey`, `observationId`, `role`, `label`, `value`); comparison is a **later local step** (contract §16c/§16d, Gate 3c) and never feeds back into extraction | Owner decision §21.2. Keeps extraction and reconciliation as separate, individually testable stages, so a comparison bug cannot corrupt stored evidence. |
| Contract §15 interface | `parseSchema(text)` documented as returning `SchemaParseResult`, implemented as a typed throw | **§15 result shape at the public boundary** — `{ ok: true, schema }` \| `{ ok: false, code, message }`; a typed throw remains **internal** | Owner decision §21.3, resolving the Gate 3a review's open interface item. Callers must not need `try/catch` to block analysis, and a bad schema must never escape as an unhandled rejection. |
| §23 Phase 3 / Gate 1 probe plan | the paid three-call medium/low Sejarah diagnostic was the next measurement | **Deferred, not run.** The vision build gate runs at **0 paid model calls** against a local fake OpenAI-compatible endpoint; the 60 s cap, the provider image cap and real-paper accuracy remain **unvalidated** | Owner decision §21.1. A build gate must not depend on a paid measurement, and nothing in the build validates the cap. |

**Not amended, deliberately:** the 60 s timeout, the 3 000 000 B image cap and the
`zero_anchor_scheme` / `empty_model_result` guardrails stand exactly as v4.6–v4.7
recorded them. This entry changes *what may be passed to the model*, not any limit.

---

### 4A.21 Gate 3b-ii: the digital page path, structure-only, and what the PDF's own data can and cannot give

Recorded **before** the code that depends on it (rule 19). Contract sections amended in the
same commit: §2.1 (page-height provenance and the box frame), §3.1/§3.3 (two wire shapes,
one normaliser), §4.1 (routing and the `showText` measurement), §5 (structure-reply
validation), §16j (structure-call independence), §16k (re-tagging without a model), §16l
(native marks are observations, never facts). Owner decisions of record: `phase3.md`
§§1–4, 9, 12–13, 15b.3, 15b.7, 19.1 (cited, not restated as new decisions).

| Clause | Was | Now | Evidence |
|---|---|---|---|
| §4A.17 "both paths emit the same shape" | One shape, produced by "a shared host normaliser" that was to be written in the digital step | **Two wire shapes, one normaliser — and the structure call is used by ONE producer in this gate.** The digital producer reads the PDF itself (deterministic, no model) and then makes a **structure call** that replies with **item IDs and their role only**: a section item, or a question block rebuilt from body/mark/total IDs, with an optional explicit number — no transcript, box, mark value or figure text. The **vision path still makes the §5 transcription call**; it does not make a structure call until Gate 4 gives it one. One `page-normaliser.ts` converts both replies into one `PageAnalysis` | The native path already had no other way to be source-faithful: text, geometry and formatting are facts of the file, and a model asked to repeat them can only add error. Measured: the Biologi scheme (29 digital pages) yields **1 989 text items, max 106 per page**, all with font, size and box |
| §2.1 `PageAnalysis.blocks[].box` | Documented as normalised 0–1, "converted once, in the shared host normaliser, before storage — the stored value is already points" | **Stored boxes are PDF points at scale 1, top-left origin, page-relative** (the frame Phase 2's viewer uses). Digital boxes are unioned from source item rectangles. Vision (0–1) boxes stay in the 0–1 space they were reported in until Gate 4's overlay converts them against the page size it actually rendered — the conversion needs that size, which the page path does not measure | The two sentences contradicted each other and neither matched the code (vision boxes were stored 0–1). A pixel space would break on the two page sizes this paper uses: measured **544.32×849.16** and **595.32×953.92 pt** in one digital document |
| New: `PageAnalysis.pageHeightPt` | — | **Added.** A PDF-point box is meaningless without its page height, and the page record is the only durable place it can live | Same measurement: two heights in one document, so a default height would be wrong for 1+ pages |
| §6 `digitalTextRunMin` | 20, justified by `showText` counts (digital 72–290, scanned 0–2) | **Unchanged (20), and the run counter is fixed.** The renderer counted `OPS.showText`/`showSpacedText` only, but PDF.js groups content into `constructPath` (`stroke`/`fill*`) operators: a scanned page whose only text is a watermark reports **0–2 runs** by any measure, while a digital line reports **one `showText` per line**. Measured with the same counter on all four supplied papers: every page of the three scanned files is **0–2**; the digital scheme is **72–290** and stays **29 of 29** digital after the fix | pbk. The alternative (`constructPath` sub-ops like `endPath`/`eoFill`) would be counting paths, not text, and the threshold's justification is a *text* run |
| New: structure-call independence (§16j) | Only the **vision** call's input shape excluded cross-slot material | The **structure** call is equally independent, and additionally excludes **this page's own extracted marks**. It organises the page's own items; it is never told a mark value | A structure model that can read a mark value can copy it into a "maximum", which is exactly the failure `phase3.md` §21.2 exists to prevent |
| New: re-tagging (§16k) | §10.2 said a schema edit re-runs "the host normaliser locally on committed pages, no model call" | **Named as a separate, idempotent function** (`retag`) over stored page text and source items. It rewrites only derived fields, never an observation | Owner decision §15b.7 already required this; the step that builds the normaliser is where it has to exist |
| New: native marks (§16l) | "Extract and classify, never invent" (decisions §9) | On a digital page the app records **what the file prints** — the item's text, whether its font is bold, whether a ruled line sits under it — as *observations*. It does **not** decide that a number is a criterion mark or a maximum | The design brief forbids "mark assignment" from PDF data; a font is evidence of formatting, not of role |
| Underline | `<u>` marked as an open requirement, unbuilt on both paths | **BUILT for the digital path only**, from two operator classes with a declared evidence kind. The vision path still has no `<u>` of its own | Measured on the digital scheme: 130 ruled-line/text overlaps; a line whose width is within **0.85–1.20×** the run it sits under isolates **13 candidates**, each a genuine bilingual body underline (visually confirmed on pages 6, 10 and 21). Stroke-drawn rules: **4 in the whole document, 1** matching a run. Everything else is table-cell shading |
| Figures | `<figure id>` placeholders on both paths | Digital pages: a **picture placement** (image XObject under its CTM) becomes a figure with its own PDF-point box; the placeholder is inserted at the anchor item nearest that placement | The digital scheme places **3** images, all small (100×100, 45×45 pt). The 29-page question papers in the same set have up to 31 placements each, so the rule is exercised at the right scale |

**What this entry does NOT claim.** No structure call was made (0 paid calls; the build runs against a local fake endpoint). Real-body recall of bold or underline on the owner's papers is **not measured** — the annotated-sample comparison is Gate 5. Digital pages are **not** covered by Gate 5's scanned-paper requirement, so those numbers remain NOT MEASURED until the owner asks for them.

---

### 4A.22 Gate 3b-ii round 3: measurement teardown, readable marks, PDF.js geometry, product re-tag

Recorded **before** the code that depends on it (rule 19). Four corrections to what
§4A.21 had already built, plus one stale claim. Contract sections amended in the same
commit: §4.1 (the measurement pass), §6 (`nativeMarkUnits`), §9.4 (the inspection
channels and their counts), §13 (a stored box's frame), §16k (product re-tag),
§16l (mark labels are read, not failed). Owner decisions cited, not restated:
`phase3.md` §1, §3, §9, §15b.7, §19.2.

| Clause | Was | Now | Why |
|---|---|---|---|
| Closing and deleting | Cancelled the **bitmap** broker, then drained | Cancels a pending **measurement** too, and latches it, exactly as the bitmap broker latches on shutdown | A page waiting on a renderer that had gone away sat on the inspection's own **120 s** timer and held the close open; measured with a withheld reply, both `close()` and `closeForDeletion()` failed to settle inside 500 ms |
| New: measurement identity | `analysis:requestInspection` carried ids, slot and page; the reply carried no run | The request carries the **run**, and the reply carries `runId`; main records the **sender window** it was delivered to and refuses a reply or a failure report whose run or window does not match | A late answer for an older measurement of the same page could settle a newer request; measured, and the bad reply was **accepted** |
| New: measurement failure | An explicit measurement failure went through the bitmap-only `page_render_failure` handler | `failInspection` settles the pending measurement; the handler offers the report to the measurement first and falls through to the bitmap path only when none matches | The bitmap handler could never find an inspection waiter, so the page waited out its timer instead of failing now |
| Renderer document cache | Inspections were cached under the constant key `"inspect"` | Cached by **run**, like a render, and the older document for that session/slot is disposed | A replaced PDF in the same session/slot was measured against the **previous file's** document |
| New: readable printed marks | `readPrintedMark` returned a value only for bare digits, and tests pinned `[2 markah]` as **unreadable** | A bracketed quantity (`[2 markah]`, `(1)`) or a number followed by a configured **mark unit** (`2 marks`, `2 markah`) yields its printed value; `null` is reserved for a mark-shaped cell printing **no** number (`[?]`, `[ markah ]`) | Measured: two real tasks with a legible maximum each spent **3** structure calls and failed `null_mark_value`. A mark whose number is printed is read, not guessed; decisions §3's fail-visibly rule still applies to a label with no number |
| New: mark-unit vocabulary | — | Config key `nativeMarkUnits`, default `["markah", "mark", "marks"]` | The words are paper wording, not glyph rules; a third language is a config change. Listed as singular/plural rather than stemmed so `marking`/`marked` cannot become a unit |
| Print→viewer transform | `(H − y, W − x)` for 90°, no view-box origin, tested by dimensions and round-trip only | The table is read off **`PageViewport.transform`**, all four rotations carry the view-box origin, and the tests compare against `getViewport().convertToViewportPoint` **itself** | Measured mismatch on a `/Rotate 90` fixture: the viewer draws the run at **(400, 200) pt**, the product stored **(430, 306.944) pt**. 90° and 270° were swapped, and a round-trip through the same wrong transform cannot catch that |
| Product re-tag | `setSchemaLoader()` was called **only in tests** | `registerAnalysisIpc` — the function `ipc-handlers.ts` calls at startup — installs it, using the same `schemaFor` the analysis paths use; an unreadable schema yields `null` rather than throwing | Every seam-level test passed while the shipped app installed no loader, so a schema edit changed no page on screen |
| Mixed-document routing evidence | The mixed fixture routed at a cutoff of **1**, on extracted item counts | The fixture carries enough real body lines to clear the **shipped** cutoff of **20**, and a second test counts the page's real `showText` operators | A cutoff chosen to make a sparse fixture pass proves the rule, not production behaviour |
| Stale claim: "3b-ii added no channel" | Contract §9.1 said 3b-ii needed nothing new over the wire | **Corrected.** 3b-ii adds **`analysis:requestInspection`** (push) and **`analysis:submitInspection`** (invoke), plus `onAnalysisRequestInspection` on preload; §9.4 records both, their payloads and why they exist | The measurement pass is the only way routing can read a page's operator count without producing a PNG — the alternative was a digital page failing `image_too_large` before its text-only path was reached |

**Channel count, recounted rather than adjusted.** §9's table's "13 invoke + 1 push" is a
**future** total, and it is still wrong for today: implemented are **8 analysis invokes**
+ **2 analysis pushes**, against the table's 11 invokes + 1 push. The three invokes still
unbuilt are `estimate` and `rerun` (Step 4) and `unit` (3c); `progress` is the push still
unbuilt (3c). §9.4 carries the count that the code actually implements, so a reader will no
longer mistake the planned total for the current one.

**What this entry does NOT claim.** No paid model call. The structure call was not made
against a provider: every reply is a local fixture, and PDF extraction runs locally.
Real-body recall, live-provider behaviour, Windows and packaging remain **unverified**.
The one-cell-wide underline ambiguity (§4A.21) is unchanged.

---

### 4A.23 Gate 3b-ii round 4: a complete quantity, and an open that reports

Recorded **before** the code that depends on it (rule 19). Two narrow corrections, both found
by a reviewer negative control. Contract sections amended in the same commit: §9.4 (the open
failure is a measurement failure), §16j (how a printed mark's value is read), §16l (unchanged
boundary, restated for the new reading rule). Owner decisions cited, not restated:
`phase3.md` §1, §3, §9, §19.2.

| Clause | Was | Now | Why |
|---|---|---|---|
| A printed mark's **value** (contract §16j/§16l; display surfaces for gate 5) | A label that *looked* like a mark had its value taken from the **first run of digits** in it, so `[2? markah]` and `[?2 markah]` both read as `2` | A quantity is read only when it is **complete and unambiguous**: no `?` anywhere in the cell, and exactly one distinct run of digits. Otherwise `value: null`, label preserved verbatim, page retries then settles `null_mark_value` | Measured: two real Durable tasks with `[2? markah]` and `[?2 markah]` assigned as printed maxima **both committed `maximum: 2` after one call**. A cell the file marks as uncertain must not become a definite maximum: that is decisions §3's rule, and a false total would reach Gate 3c. A two-number cell (`[2 / 3 markah]`) is a range or correction, not a value, and is unreadable for the same reason |
| A **document that will not open** (contract §9.4) | Opening awaited **outside** the guarded region on both the measurement path and the render path; the queue swallows a rejected handler | Opening is inside the guarded region, and a rejection reports the same **bound** failure (run, page, phase) as a measurement/render failure, so the waiter settles at once | Measured: with an injected rejecting opener the open was attempted **once** and **zero** failure reports were sent, so main waited out its 120 s timer on a known failure. The render path had the identical defect; fixing only the path the review named would have been half a fix |

**Unchanged, deliberately.** The readable forms (`[2 markah]`, `2 marks`, `[10 marks]`, `(1)`,
`2 markah`, `7`) still read, at the same values, in **one** call. The 60 s timeout, the
3 000 000 B image cap, the `zero_anchor_scheme` / `empty_model_result` guardrails and every
owner decision in `phase3.md` §3 stand exactly as recorded. This entry narrows what counts
as a *readable* quantity; it does not change the rule that an unreadable one must fail.

**What this entry does NOT claim.** No paid call, no provider contact, no built-app rerun.
Real-body recall, live-provider behaviour, Windows, packaging and the first-clean-build asset
gap remain **unverified**. The built-app mixed-wire evidence is a temporary script and its kill
landed during a **vision** call, so it is not a digital in-flight kill test.

---

### 4A.24 Gate 3b-ii round 5: a mark label is matched whole, not scanned

Recorded **before** the code that depends on it (rule 19). One correction, found by a reviewer
negative control on three forms an **assigned** printed maximum can take. Contract sections
amended in the same commit: §16j (the value rule), §16l (the observation boundary, restated).
Owner decisions cited, not restated: `phase3.md` §1, §3, §9.

| Clause | Was | Now | Why |
|---|---|---|---|
| How a printed mark's value is read (contract §16j/§16l) | A **scan over the label**: round 3 rejected any literal `?` and collapsed digit runs into a `Set`, then took the value; a separate shape test decided whether the label was a mark at all | A **grammar over the whole label**. Exactly three forms are supported — bare digits (`2`, `10`); a bracketed quantity, optionally followed by one unit word (`[2]`, `[2 markah]`, `(1)`); number plus one configured unit, whitespace only between (`2 markah`, `2 marks`). Anything else mark-*shaped* is `unreadable` | Measured, three cases, each assigned as a printed maximum on a real Durable task: `2? marks` was called prose, so the assigned cell **vanished** and the page committed with **no** maximum; `[2� markah]` (replacement glyph for a lost character) and `[2 + 2 markah]` each committed a definite **2**. A scan asks "does a number appear?"; the question is "is the whole cell one number?" |
| An **assigned** mark cell that cannot be read (contract §16l/§16j) | The normaliser did `if (!mark) continue`, so a cell the shape test called prose disappeared without a trace | Every mark-*shaped* label returns a `PrintedMark` with `value: null`, which the normaliser reports in `unreadableMarks`; the page retries to the cap and then settles `null_mark_value`. Only genuine prose and identifiers still return no mark | Silence is the one failure that loses a printed maximum without a trace, which is what decisions §3 exists to prevent — and what happened to `2? marks` |
| Figures' and non-mark body text (unchanged) | prose and identifiers excluded from automatic body scanning | **Unchanged.** The grammar widens only what counts as *unreadable*, never what counts as a mark | Widening "unreadable" must not widen "mark", or a question number or an answer line could become a criterion |

**Unchanged, deliberately.** The readable forms (`[2 markah]`, `2 marks`, `[10 marks]`, `(1)`,
`2 markah`, `7`) read at the same values in **one** call. The round-4 open-failure fix on both
the measurement and render paths is untouched. No limit, owner decision, dependency, IPC,
preload or CSP change.

**What this entry does NOT claim.** No paid call, no provider contact, no built-app rerun.
Real-body recall, live-provider behaviour, Windows, packaging and the first-clean-build asset
gap remain **unverified**, exactly as §4A.23 recorded them.

---

### 4A.25 Gate 3b-ii round 6: an assigned mark is readable or visible, never absent

Recorded **before** the code that depends on it (rule 19). One **invariant**, not another
format rule. Contract sections amended in the same commit: §16j (the assignment invariant),
§16l (the observation boundary). Owner decisions cited, not restated: `phase3.md` §1, §3, §9.

| Clause | Was | Now | Why |
|---|---|---|---|
| An item **explicitly assigned** as a mark or total (contract §16j) | `addMarks()` did `if (!mark) continue`: a parser miss on an assigned item was treated as permission to skip it | **The invariant: a value, or a visible failure — never an absence.** A readable value is stored. A cell that yields a value **or no parse at all** is reported in `unreadableMarks` with the item's **own printed text** as the label, so the page retries to the cap and settles `null_mark_value` | Measured, four real Durable tasks: `? marks`, `?2 marks`, `� marks` and `[�]`, each explicitly assigned as a printed maximum, **all four committed after one call with zero maximum observations**. Round 4 fixed a scan, round 5 fixed a grammar — both narrowed the *parser* and both left the skip. Recognising every mangled spelling is unbounded; requiring an assigned cell to be readable is one rule |
| Prose or an identifier **assigned** as a mark (contract §16j) | skipped by the same line, so a wrong assignment was silently absorbed | **Rejected visibly**: nothing stored as a mark, and the contradiction reported, so the page fails rather than committing a page whose assigned evidence is missing | A prose line named as a `maximum` is a model claim that is simply false. Storing it would invent a mark; dropping it loses the claim. Reporting it does neither |
| Scanning **unassigned** body text (contract §16l) | prose and identifiers are not marks | **Unchanged, deliberately.** A cell that is not a mark stays not a mark, so an unassigned question number still cannot become a criterion | The invariant governs **assignment**, not **scanning**. Applying it to the scan would make every prose line in a block an unreadable mark, which is the opposite failure |

**Unchanged, deliberately.** The three readable forms of §4A.24 (`[2 markah]`, `2 marks`,
`[10 marks]`, `(1)`, `2 markah`, `7`) read at their printed values in **one** call. The round-4
open-failure fix on the measurement and render paths is untouched. No limit, owner decision,
dependency, IPC, preload or CSP change.

**What this entry does NOT claim.** No paid call, no provider contact, no built-app rerun.
Real-body recall, live-provider behaviour, Windows, packaging and the first-clean-build asset
gap remain **unverified**, exactly as §4A.23 recorded them.

---

### 4A.26 Gate 3c: pairing precedence, partial coverage, and totals that are not comparable

Recorded **before** the code that depends on it (rule 19). Owner decisions of record:
`phase3.md` §29, given directly in answer to the Gate 3c truth table. Contract sections
amended in the same commit: §16c (pairing), §16c-bis (new: printed-total comparison), §16d
(drift).

**The conflict this settles.** Contract §16c defined `paired ⟺ equal ID sets`, `suspicious ⟺
ID difference ∨ mark disagreement`, `unknown ⟺ either slot has zero committed pages`. Equal ID
sets with one unequal mark therefore satisfied `paired` **and** `suspicious` at once, and a
**partial run had no defined outcome at all**. The Gate 3c prompt requires stopping when "both
paired and suspicious can be true under unresolved wording" — which was the case, so the gate
stopped rather than choosing silently.

| Clause | Was | Now | Why |
|---|---|---|---|
| Pairing status (contract §16c) | Three conditions, two of which could hold together; no partial-run case | **Precedence, decided:** a proven **comparable** per-question disagreement beats equal ID sets, so that case is `suspicious` and **never** `paired`, while the ID match is still reported | "Same question numbers, disagreeing marks" is a stronger and more actionable finding than "numbers differ". Making `paired` win would hide a real disagreement behind a set comparison |
| Partial coverage (contract §16c) | `unknown` meant only "a slot has zero committed pages" | **`unknown` if the selected evidence is incomplete and no disagreement has been independently proven**; a failed page is never read as an absent question or a mark of zero | Absence of evidence is not evidence of absence. Treating a failed scheme page as a maximum of 0 would invent a mismatch, and treating it as an absent question would invent an ID difference |
| Partial coverage **with** a proven mismatch | no defined outcome | **`suspicious` + an explicit partial-coverage flag + a warning** | A user should not have to wait for unrelated pages to learn about a disagreement already proven; the flag keeps the status from overstating the evidence |
| Printed totals (new contract §16c-bis) | "check detected marks against any total the paper prints" (Phase 3 prompt Step 3), with no scope rule | **Compared only like-for-like** — same covered question set and same choice rules — otherwise **not comparable**, with its own label | A narrowed range or an optional-question paper cannot be compared with a whole-paper total. Reporting that as "mismatch" accuses the user's scope choice; reporting "verified" asserts a check that never happened |
| `maximum: null` (contract §16d) | `mark_mismatch` flagged whenever allocation and maximum differed | **`mark_mismatch` requires both values present.** `null` is **absence** of a printed maximum, never a disagreement | Sejarah 1(b) prints 15 criteria and no cap; its `null` maximum is correct behaviour (decisions §9), not a pairing problem |
| Section-tag disagreement (contract §16d) | listed beside mark drift with no statement of its effect on pairing | **Per-unit drift only**; it never changes the overall pairing status | Pairing asks "is this the right pair of documents?"; a tag asks "did both extractions label this one question the same way?" Reporting the second as the first would condemn a correctly paired paper |
| Out-of-range pages (contract §16c, owner §15b.3) | "only the selected range is compared" | **Excluded entirely** — cannot create an ID difference, mark mismatch, coverage gap or total difference | An unselected page is outside the user's scope by their own choice; letting it affect a result they cannot act on invents work |

**Status vocabulary, restated so it cannot be read two ways.** `paired` = equal ID sets **and**
no comparable mark disagreement **and** fully covered. `suspicious` = a comparable mark
disagreement, or unexplained one-sided IDs after coverage, or a mismatch proven on a partial run
(always with per-question evidence). `unknown` = a slot has no committed pages, or coverage is
incomplete with nothing proven. The status is **derived** from committed pages on every
evaluation, never incremented, so replay and reordering cannot change it.

**What this entry does NOT claim.** No paid model call in this gate. Pairing and drift are
computed from committed pages only, with **no** feedback into extraction (owner §21.2). Real
whole-paper pairing on the owner's four papers remains unmeasured until Gate 5; the Gate 3c
evidence is deterministic fixtures plus the committed page records.

---

### 4A.27 Gate 3c Round 2: preserve evidence without certifying ambiguity

Owner decisions of record: `docs/phase3.md` §30. A question block whose parent cannot
be established stays individually addressable with its verbatim identifier, page and mark
provenance. It is flagged as unresolved and cannot certify pairing or imply an absent counterpart.
An independently established mismatch between resolved question identities is still reportable.
Page coverage remains a separate dimension. Group evidenced Roman children under their parent;
combine same-page boxes only where a union does not include known unrelated material. Otherwise
flag the geometry and retain the source boxes as evidence, not as an accepted overlay box.

Preserve printed totals from both slots. Unknown printed scope or choice rules mean
`not_comparable`, even if the observed sums agree. A section tag or equal question counts do not
prove scope. Choice-rule detection is out of Gate 3c. Never derive a scheme maximum from criteria
or an unproven set of children.

### 4A.28 Gate 4: committed evidence on screen, one frame per box, and a read that starts nothing

Recorded **before** the code that depends on it (rule 19). Contract sections amended in the same
commit: §9.6 (the estimate channel and the recounted surface), §10.1 ("Analyze again" reconciled
with `analysis:start`'s own run identity), §12 (the retracted "already points" sentence, and what an
overlay layer may contain). Owner decisions of record: [`phase3.md`](docs/phase3.md#phase-3-owner-decisions)
§33. Sub-rules: **4A.28.1** the frame, **4A.28.2** the estimate, **4A.28.3** "Analyze again",
**4A.28.4** confirmation flow.

**Gate 5 preflight correction (v4.20):** the `session:removePdf` row below was wrong: Gate 4
registered the channel in `src/app/main/ipc-handlers.ts`, exposed it in `src/shared/ipc.ts`,
and wired the session screen's Remove action. The registered channel is not itself proof of
viewer-close-before-unlink. `session:sha256` remains unbuilt; file hashing stays in main.

| Clause | Was | Now | Why |
|---|---|---|---|
| §4A.21 / contract §3.3 / contract §12 on a stored box's frame | §4A.21 and §3.3 say a vision box stays normalised 0–1 and only a digital box is points; contract §12 said the normaliser converts everything "once" so **the stored value is already points** | **§12 is retracted; §4A.21 and §3.3 stand.** A stored `Box` names its own frame in `Box.unit`, and the **reader** converts. `pdf-points` is multiplied by the viewer's `scale`; `normalised` is multiplied by that page's own displayed point size first, then by `scale`. A reader with no page geometry draws nothing | Three documents disagreed and one of them matched nothing in the code. `page-normaliser.ts` stores `unit: "normalised"` on a vision page; there is no conversion into points on that path anywhere. Converting at commit time would need a page measurement the vision path does not make, and would rewrite already-committed evidence — a new measurement disguised as a typo fix |
| Overlay contents | "render committed question boxes" | **Only the current run's committed fragments, from the stitched unit's accepted `fragments[].box`.** A `null` safe box draws nothing: the renderer never unions `sources` to recover one, never widens the region to "cover" the unit | §4A.27 already made the source boxes *evidence*, not an accepted box. A union in the renderer would repaint exactly the overlap the stitcher rejected — answer lines, a shared stimulus, a distant mark label — and would do it in the one place no test can see the rejection |
| Overlay evidence binding | `analysis:page` returns "a page's committed analysis" | Bound to subject + session + **run** + the recorded selection. A reply whose `runId` is not the run on display is discarded, not painted | `analysis:page` deliberately falls back to an **older** run when the current run has no record for that page key (contract §16g-quater). Painting that fallback would show a previous document's geometry on a replaced PDF |
| New channel: `analysis:estimate` | Listed in contract §9's plan; **never shipped** | **Added** — one invoke, projecting committed knowledge only (contract §9.6). No model call, no render, no Harness opened for work. Page counts come from the same `trustedPageCount` the start path uses; the digital/scanned split from `decideApproach` with the config threshold; tokens and time from the §11 measured sample; `cost: null` | The estimate is the spend guard §15b.4 requires, and every input to it is a rule this spec puts in main (§22 rules 3–4, 12). A renderer-side estimate would be a second copy of the routing threshold and the measured distributions |
| `analysis:rerun` | Planned row in contract §9 | **Not added.** "Analyze again" is `analysis:start` | `analysis:start` already decides run identity from the file hashes plus the recorded selection, and resumes only `stopped`/`running`. A second channel would duplicate that rule in a second place, and the two would eventually disagree about a stopped run, where "again" and "continue" are the same operation |
| `session:removePdf` / `session:sha256` | Planned rows in contract §9 | **Not added and not needed.** Slot replacement and removal use the existing session surface; PDF hashing stays in main and is already what §10.2's staleness rule reads | The handoff's own requirement is that file paths, credentials and authority stay in main. A channel that returned a hash would hand the sandbox a comparison it must not be trusted to make, and staleness is already computed in main on every `analysis:state` read |
| Confirmation after **[Not now]** and on **Analyze again** | §15b.4 specifies one dialog before the first analysis; it does not say what happens next | **One dialog per Analyse press, never a remembered suppression.** [Not now] closes the dialog, changes nothing, emits no error, keeps the session and leaves Analyze available. Analyze again re-opens the same dialog with the current counts, because it is a second spend. Resume from `stopped` does not re-confirm — it is the same run continuing | Owner §15b.4 requires the dialog to guard spending, not to teach the user to dismiss it. Remembering [Not now] would make the *next* Analyse press silent, which is the exact failure the dialog exists to prevent. Contract §10.1's row describes what each state's button does; §4A.28 describes when the dialog appears |
| Explorer status action | A colour per state in the session list | Each row carries a **keyboard-accessible action** that opens its session screen, and the state is carried by an i18n tooltip **and** an accessible name in English **and** Bahasa Melayu, never by colour alone. `running`/`stopping` get a distinct in-progress indicator rather than a third colour | Contract §10.1 already says "never colour alone"; the missing half was an action. Colour plus a tooltip is still mouse-only, so the row needs a real control with a name |
| What the explorer shows about analysis quality | — | Page failures, pairing, per-unit drift and printed-total uncertainty are **shown without blocking local work**: the session stays openable and analysable, and a partial or ambiguous comparison is never displayed as verified | §4A.26/§4A.27 and owner §29 already require "preserve and flag" over "certify". Gate 4 is where those flags first have a surface, so it is where "flag, never certify" has to hold in the UI too |

**What this entry does NOT claim.** No paid app-model call was made in Gate 4. Gate 4 adds no answer
input, no voice path, no formatter or grader, no grading colours, no scroll synchronisation, no log
panel and no Recent-sessions tracking. Real-body recall, live-provider behaviour, Windows and
packaging remain **unverified**; the viewer measurements in the Gate 4 report are fixture results on
this host, split into GPU and software and into forced-cleanup and real-use, with no memory target.

---

### 4A.29 Gate 5 corrective requirement: await slot release before unlink

The [offline checkpoint](docs/phase3.md#archive-gate-5-offline-report) observed the copied question and
scheme files disappearing while their worker targets were still live. Owner authorized the
focused correction and continuation of offline Gate 5, not live-provider requests. A frame/DOM
unmount is not a teardown acknowledgement. With the installed PDF.js 6.5.438,
`PDFDocumentLoadingTask.destroy(): Promise<void>` waits for setup/transport teardown and destroys
its owned workers; `PDFDocumentProxy.cleanup()` is not a substitute. The single-window renderer
holds a per-slot exclusion during the existing Remove action, joins outstanding closes and awaits
this promise (visible and analysis readers) before invoking main. Main refuses active analysis and
blocks new work during the fixed-slot mutation. It does not close the unrelated SQLite handle just
to unlink a PDF: an initial correction that closed it caused a concurrent status read to fail.
A closed or absent viewer needs no new reader; a failed close must leave the session copy in
place and report a safe error. The other slot is
not unmounted to remove this one. No new IPC, dependency, provider setting or CSP change.

---

### 4A.30 Gate 5 preparation: session lifecycle and reproducible builds

The owner asked to fix the known blockers before resuming measurement. Ordinary Close and switching
must save settled work, drain the active page and release the old Harness; selecting the next session
never implicitly starts or resumes a run. Browsing status can read existing durable state but must
release any temporary handle and never create a database just for a row. Status, read and work
admission must not race a close. Estimates are local, need no SQLite handle, and cancel on Close
or supersession; a canceled estimate is not a user-facing analysis error. Main's page-count parser
also awaits loading-task destruction rather than page-cache cleanup. On session deletion, main drains
the run and releases SQLite, then the renderer drains queued PDF work and releases its readers;
both acknowledgments precede unlink. A failed release refuses deletion and is surfaced.

The production build stages offline PDF.js runtime assets **before** renderer bundling; smoke
checks wait for Electron shutdown before removing the disposable profile. No new dependencies,
model settings, paid/live authorization or Gate 5 acceptance is implied.

---

### 4A.31 Gate 5 correction: recovered idle work is presented as resumable

Owner decision §40 authorizes this correction after the measured UI failure. The durable
manifest records the last committed execution state, not whether this process currently
owns a runner claim. A read-only reopened Harness intentionally schedules nothing, so a
durable `running`/`stopping` label alone cannot select a live-only Stop action.

`analysis:state` projects those two persisted states as `stopped` **only when main has no
current runner claim and no work admission for the session**. Staleness still wins. This
is a read projection, like staleness: the raw manifest, run ID, page evidence, counters and
fingerprints remain unchanged. A live/admitted run is never projected as idle. State reads compare monotone runner and
admission revisions across all awaited snapshots; any activity change restarts the read,
so an old active-run snapshot cannot become a false Continue action after completion (or
a whole admission/execution cycle during the read). The existing
localized Continue control invokes `analysis:start`, whose normal PDF/range/config checks
reuse the original run for matching durable `running`, `stopping` or `stopped` states and
skip committed pages. No work is implicitly resumed by opening,
status/units/page reads or estimates. No new IPC field/channel or stored status is needed.

The correction does not fix the separate premature-Start finding or certify heap return
to baseline. The named pilot approval and its 24-attempt ceiling remain unchanged; the
full run is unapproved.

### 4A.32 Gate 5 developer bootstrap: preserve the normal application identity

Under owner §41, the wrapper's credential bootstrap was tested offline before any restart.
With a public synthetic credential saved/read through the shipped ProviderStore/ProviderService,
a missing blob and a deliberately wrong Electron application name both fail the local auth
check; the same blob under the project's normal application name succeeds. Copying `Local State`
is not necessary in the successful blob-only case on this gnome_libsecret host.

A no-transport real-credential availability probe confirms the difference: the old wrapper
identity fails; the package-derived normal identity resolves authorization inside main. Its
synthetic discovery response checks only header presence in Electron main, never reads/exports
its value, and makes no transport call. This proves local credential availability, not provider
key validity or successful inference. The underlying keyring internals are not independently
inspected.

Developer wrappers using existing encrypted credentials must set the package-derived normal
application name **before** storage initialization and explicitly retain their disposable
`userData` and `sessionData` paths, so changing identity cannot select the owner's profile.
Stage only the selected opaque `.bin` when sufficient. No password-store flag, plaintext
fallback, product credential-code change or extra renderer channel is introduced. Preserve
synthetic negative controls, old failed execution/sentinel and the zero-send receipt; perform
fresh wire/cap verification before the single §41 restart. No further restart or full run.

### 4A.33 Gate 5 offline source correction — local identity and shared text

Owner §42 permits only the offline correction pass. Paid accounting stays **10/24**; high
is not selected for future Gate 5 analysis. Medium remains a role/subject configuration
choice for any separately authorized run, not a shipped default or a TypeScript policy.

**Native parent identity:** the current validator accepts only a number literally present
in one body item, and the normaliser independently re-derives the bare local label. This
cannot retain a printed parent from a separate heading shared by several blocks. Extend
native assignments with optional `numberItemIds`: identity references, not item ownership.
A local part/body item plus a same-page printed numeric parent may support a composite
identifier. All referenced items must exist; a referenced local part must belong to that
block; marks/another question's body cannot be used as parent evidence. No guessed parent,
filename/other-slot lookup or language/section-heading rule in TypeScript. Legacy literal
identifiers remain accepted. The host records source item/text provenance on a composite
block and uses only validated source-backed numbers, never an arbitrary model suggestion.

**Unresolved local families:** `(c)` and `(c)(i)` may group under the unique explicit `(c)`
on the same page/slot, retaining an unresolved page/block address and every original
printed-number/mark source. This never supplies an absent Arabic parent or merges partial
labels across pages. Figures referenced by fragments of that same family are not thereby
shared between unrelated questions. Compose only same-frame source/own-figure regions;
shared figures, shared-text blocks and unrelated content remain exclusion blockers. A
rejected/unsafe union stays null; the renderer does not draw rejected raw rectangles.

**Shared text:** add optional `kind: "stimulus"` and `stimulusId` to page blocks, with exact
text/box evidence and question `stimulusRefs` linking to it. Omitted kind means question for
legacy pages. Stimulus blocks carry no marks/answerable child identity; validation rejects
contradictions, duplicate/missing targets and unknown references. Native stimulus bodies
still obey one-time item ownership; references do not consume text twice. Stimulus blocks
are excluded from question-unit identity, marks and pairing evidence, but remain in page
transcripts/evidence and block unsafe question-box unions. No new renderer channel/panel,
model role, dependency or later-phase feature is introduced.

**Test-clock correction (§43):** the 400 ms deadline regression repeatedly aborted before
its local server observed the request under full-suite load. Make that unit assertion use
a controlled timer clock advanced only after real loopback request receipt; do not increase
or bypass the product60s deadline. Preserve failed receipts and retain real-wall-clock caller
probes separately. Fake-clock unit proof is never reported as wall-clock suitability evidence.

Prompts document these contracts in Markdown. Old committed pages are not rewritten;
producer-contract tests with real local pages and deterministic captured-result replay
are offline implementation evidence, not proof that a provider follows the revised prompt.
Owner §43 subsequently permits necessary bounded medium-only paid validation and the full94-page run, with separate finite send accounting and independent evidence review. This does not validate a revised prompt without new evidence or authorize Steps6–7.

### 4A.34 Gate 5 campaign execution safeguards (§43)

The initial medium-only campaign has a four-input check (cap12) and a94-page full run
(cap282), at most294 new transport attempts plus the preserved prior10. Each stage learns
its exact production payloads locally first, binds source/build/prompt/schema/gold hashes,
and uses one persistent fsynced send ledger with max3 attempts per page fingerprint. An
unexpected duplicate payload or changed binding fails preflight rather than weakening it.
Only a source-reviewed successful check may unlock full execution.

Use private persistent disposable profiles/execution assets under ignored measurement data
for long runs, not a transient `/tmp` location already observed disappearing on interruption.
Controller identity/halt guards deny new fetches and exit the measurement app if its owner
process disappears. On the Linux measurement host, a process-held controller lease serializes
stage commands and a separate app writer lease protects the ledger and isolated profile through
cleanup. Never unlink the lease files. The offline approval, one-shot admission and durable
reservation-prefix witness are anchored outside the movable evidence tree. Refuse aliased
measurement paths and use a write-once boot configuration for each collector launch. A resumed
stage must use the same profile/run/ledger and normal Continue, skip committed pages, and
prove the old writer exited before releasing its stale meter lock. Missing/corrupt continuation
evidence or disagreement with the anchored witness stops instead of resetting accounting. Remove staged ciphertext after the app exits; retained analysed data may
be used offline with all external egress disabled.

The frozen originals, every selected source render and ledger, and the ten-attempt §41 journal
must verify against the recorded provenance. The corrected candidate's new campaign binds the
closed §43 check (four sends, independent BLOCK-FULL) to its original approval, journal,
committed evidence, finished receipt and anchored admission. Those 14 earlier sends are immutable
and separate from the fresh 12 + 282 ceiling (308 aggregate maximum through this campaign).
Do not reuse either historical allowance. Full-stage admission requires a successful check
on these exact same candidate bindings, including the built assets, prompts, schemas, model,
and source truth. Bind the independent source audit to the exact check approval, journal and
committed evidence using the separately managed reviewer artifacts, outside campaign output;
a terminal app status or campaign-local verdict is not acceptance.
These are developer measurement controls, not new product IPC/defaults or a claim of
exactly-once external billing.

### 4A.35 Gate 5 correction — Start/Continue waits for verified counts

The session panel previously enabled Start or Continue before the estimate was ready and
substituted zero for missing counts; main rejected the resulting request. Enable Start,
Analyze again, and Continue only after a valid estimate for the current session, both PDF
hashes, and the current two range drafts. Ignore out-of-order estimate replies, and show a
localized reason while pending or unavailable. Never reuse a previous range's estimate or
submit zero fallback counts. If a selection changes while confirmation is open, dismiss
it; a ready estimate must not reopen it or start analysis. Continue still uses the same
run and requires no new spending confirmation. Main still re-derives and validates the
counts; no IPC contract or model settings change.

### 4A.36 Offline corrections after the four-input source audit

A text block reported as stimulus may contribute to a question's accepted fragment only
when its explicit printed number exactly names that same-page parent, and every consumer
is a Roman child of that parent. Never infer an Arabic parent, borrow across pages, or
absorb an introductory paragraph for several alphabetic families. Preserve raw page evidence;
derive the own-introduction relationship in stitching. Its exclusively attached figure can
be included even when raw `shared` reflected sharing within that one family. All unrelated
figures/text, genuinely shared references and mixed frames remain exclusion blockers; unsafe
unions stay null. No renderer-side recovery of rejected boxes.

Native structure assignments may carry `markScopes`: each entry names an owned mark item
and `childItemIds` referencing one of the block's own printed Roman labels. Multi-label
paths are refused: this input cannot establish nesting rather than sibling order. Empty
`childItemIds` explicitly assigns the mark to the parent. Explicit scoped blocks require `numberItemIds` so validation and normalization resolve
the identical source-backed parent, not a suggestion found elsewhere in the body. The host
composes the observation's `printedNumber` from that parent and the source label, retaining
the item references.
Unknown/duplicate/foreign/non-Roman references are refused. On newly normalized blocks with
Roman children, an omitted mapping yields `printedNumber: null` (unresolved scope), not a
parent maximum. Blocks without children retain legacy parent scope. Durable conversion,
stitching, duplicate detection and pairing preserve child/unresolved scope; neither scheme
criteria nor child maxima are summed into an invented parent maximum. Old committed page
evidence is never rewritten. Source-corrected assignments in an offline replay must be labeled
as such, not represented as fresh provider accuracy.

### 4A.37 Pi 1.8 native provider authentication boundaries

The OpenRouter OAuth helper reads `PI_OAUTH_CALLBACK_HOST` outside the injected AuthContext and exchanges authorization material through direct fetch without a redirect prohibition. Do not enable the flow until that boundary is constrained. The SDK account catalog helper may follow redirects and fall back to static models after authorization failure; the implemented OpenRouter explicit-key route instead uses a fixed-origin, no-redirect, bounded account catalog request. The account catalog and static metadata are intersected, never conflated. Other native modes are not approved for dispatch merely because their factories exist.

## 5. High-Level Architecture

```
┌───────────────────────────────────────────────────────────────┐
│                        Electron Desktop Shell                  │
│                                                                │
│  ┌─────────────┐  ┌──────────────────────────┐  ┌──────────┐ │
│  │  Left panel │  │  Infinite-scroll PDF view │  │ Scheme   │ │
│  │  Subject /  │  │  (question paper)         │  │ panel    │ │
│  │  Session    │  │  + box overlays            │  │ (toggle) │ │
│  │  explorer   │  │  + answer input per box    │  │          │ │
│  │             │  │                           │  │ ┌──────┐ │ │
│  │             │  │                           │  │ │Agent │ │ │
│  │             │  │                           │  │ │log   │ │ │
│  │             │  │                           │  │ │panel │ │ │
│  │             │  │                           │  │ └──────┘ │ │
│  └─────────────┘  └──────────────────────────┘  └──────────┘ │
│                                                                │
│  ┌──────────────────────────────────────────────────────────┐ │
│  │  Pi Durable Harness (one Session per active paper)       │ │
│  │  - serializes commits, schedules Tasks                    │ │
│  │  - Conversation holds immutable transcript Entries        │ │
│  │  - Documents hold scheme, answers, grades (versioned)    │ │
│  │  - recovery resumes from last committed checkpoint        │ │
│  └──────────────────────────────────────────────────────────┘ │
│           │              │             │            │          │
│      ┌────▼──┐      ┌────▼────┐   ┌────▼───┐                 │
│      │Vision │      │Formatter│   │Grader  │                 │
│      │ Task  │      │ Task    │   │ Task   │                 │
│      └───────┘      └─────────┘   └────────┘                 │
│       reads          reads          reads                    │
│       vision.md      formatter.md   grader.md                │
│                                                                │
│  ┌──────────────────────────────────────────────────────────┐ │
│  │  Notifications (toasts) — errors, warnings, agent flags   │ │
│  └──────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────┘
```

**Architectural shift from 2.0:** The deterministic orchestrator state machine is **replaced by Pi Durable's Harness**. The Harness opens one Session over one storage backend, serializes commits, and schedules Tasks. Each worker (Vision, Formatter, Grader) is a **Task phase** inside Pi Durable, not a separate process the orchestrator drives. Pi Durable restores committed state after a crash. In Phase 3, opening a session schedules nothing; the user clicks **Continue** to resume the same extraction run at the first unfinished selected page. No custom checkpoint mechanism is built.

Phase 4 uses the same session Harness for an optional Formatter Task and an explicit Send commit; merely recording or formatting never marks a unit answered.

**Important boundary:** Pi Durable does **not** replace a model-selection layer or provider adapter. The Harness needs models, execution environments, external idempotency, and client policy supplied by the host. Those are the responsibility of the Electron app and the model-provider configuration layer (§20).

---

## 6. Directory Structure

```
/harness
  /resources
    /agents
      vision.md
      formatter.md
      grader.md
    /schemas
      spm-science.md
      spm-sejarah.md
      stpm-science.md       ← example, user-editable
      a-level-science.md    ← example, user-editable
      generic-keyword.md    ← fallback for any rubric-based exam
  /docs
    architecture.md           ← desktop, sessions, providers, schemas, viewer
    phase1.md                 ← foundation and recovery rehearsal
    phase2.md                 ← approved viewer and regression baseline
    phase3.md                 ← Unified Vision contract, decisions and evidence
  /src
    /app                    ← Electron main + renderer
    /durable                ← Pi Durable Harness configuration
    /pdf                    ← PDF.js viewer components
    /agents                 ← LLM client adapters, one per role
    /models                 ← provider registry, discovery, routing
    /notifications          ← toast system
```

Every rule that could vary by exam board, subject, or level lives in a `.md` file under `resources/schemas/` (or its user-data override). Code that reads these files is a **generic interpreter** — it does not know what "Bahagian A" is, only that the schema defines a section named `A` with certain policies.

**The bundled schemas are documents for a person.** Each one opens with a title, then the YAML
frontmatter, then plain English prose explaining every field, how heading matching works, and what
the file deliberately does not decide. Settings → Schemas presents the selected file’s active settings above its formatted Markdown instructions (§16). Unsupported YAML can be edited as whole-file text. The active fields include identity, display name, sections, language and supported grading policies. Inactive policy comments remain intact; the prose body is not sent to Vision. A schema that declares no sections
(`generic-keyword`) is legitimate: its headings resolve to `unspecified`. User copies live in `<userData>/schemas/` and shadow a bundled file of the
same stem; bundled files are never written.

---

## 7. File Explorer & Session Model

**Window chrome (v3.7):** the window is frameless. Main sets `frame: false` and the renderer draws
its own title bar with macOS-style traffic-light controls on the right
(owner preference over the native macOS left placement): close, minimise, and
full-screen/restore. Their left-to-right order is minimised, full-screen, close, so the red close
control is the right-most element of the window. The product name (temporary) and placeholder logo live in the sidebar header and return to the welcome screen. The sidebar toggle sits immediately outside its right divider, at the main column’s top left, and moves with the sidebar during collapse/expand. The sidebar width animates; hidden contents are inert, and reduced-motion preferences disable animation. The main column has a compact, borderless draggable strip with the three window controls on the right. Only the vertical sidebar divider is retained; the title strip and Settings footer remain borderless.
Those three controls are the only window actions, and each is a dedicated IPC
channel handled in main (`window:close`, `window:minimize`, `window:toggleFullScreen`); the renderer
never receives `BrowserWindow`, and no channel accepts a window id, path, or bounds. The title bar is
the drag region (`-webkit-app-region: drag`); every interactive control inside it opts out with
`no-drag` so buttons remain clickable. macOS control ordering and glyphs are used on every platform
for now; per-platform chrome is a later refinement, not an unimplemented stub.

**Home screen (v5.98):** the launch view is Home, not the explorer. It carries a centered mathematical
YapExam wordmark without a welcome eyebrow, an optional session calendar, and a **Recent sessions** section listing the newest five real sessions
(title over `date · subject`, opening the paper) and a **Subjects** list with each subject's session
count. Empty states say what to do next and offer the action. The v3.8 dimmed-slot placeholder is
gone: real session data has been stored since Phase 3, so fabricated slots would be a lie. The
product name in the sidebar header returns to this screen; expand the sidebar first if collapsed.

**Tree interaction (v5.14):** the sidebar contains a single subject/session tree. Each
subject folder has a chevron to expand or collapse its sessions and a clickable name
that opens its subject page. Sessions remain newest first within each folder, with the
existing status action. Empty subjects remain visible. Search matches subject or session
names and reveals matching children. Selecting a folder uses the existing session departure
barrier. The subject page shows sessions at full width by default. A gear at the right of its header reveals or hides Subject settings with explicit schema and medium selection that persist on change, without a Save button. The sidebar subject gear directly opens the settings. The global
Schemas tab remains the Markdown editor; choosing a schema does not modify that file.
A speech schema error directs the user to the current subject page with settings revealed. No schema is silently
assigned. Provider and other form controls use the current appearance tokens, including
the write-only Deepgram field.

**Left panel (persistent):** the sidebar has HOME and active PRACTICE
menu rows, a SESSIONS search heading with a Subjects index control, the subject/session tree and SETTINGS at the bottom.
PRACTICE opens independent saved-question review using the session departure barrier; the former TEACHING / PRACTICE / ALL filter remains removed.

```
[HOME]
[PRACTICE]                        ← independent saved-question review
SESSIONS          [Subjects index] [search…]
  ▾ Biology                       ← folder; opens subject settings and sessions
      2024 SPM Paper 2
      2023 Trial Paper 2
  ▸ Sejarah
[⚙ SETTINGS]

Subjects/                         ← on disk
  Biology (SPM)/
    Sessions/
      2023 Trial Paper 2/
        question.pdf
        scheme.pdf
        responses/   ← per-question transcripts + grades (Pi Durable Documents)
        agent-log.jsonl
```

The product name shown in the shell is **YapExam**. Do not show the old
product labels. Avoid decorative product subtitles, phase labels, or
"workspace" status copy in the primary shell.

**Subject-level settings:**
- Medium: **Bahasa Melayu** or **English** in the UI; retain the existing BM/DLP storage identifiers and schema mappings for compatibility.
- Active schema selection (any `.md` file in `/schemas/`), made on the subject itself. The
  chooseable list is the same set of files Settings → Schemas lists and edits.
- Per-role model + thinking level. Thinking levels are **mapped per provider**: each provider carries a `thinkingLevelMap` from the app's level names to that provider's own values, and a role's level resolves through the map of the provider its model belongs to (§20).

**Session creation:** the user creates a session from the selected subject folder and imports **two PDFs through two separate, explicit slots** — one for the question paper, one for the answer scheme. Prefill the editable name from the question filename (without the PDF extension), preserving a deliberately edited name when either slot changes. Allow renaming existing sessions without changing their identity. The user chooses which file goes in which slot; the app never infers the assignment from filenames. The main process copies each chosen file into the session folder. A single "choose both" picker is not offered, because a user who picks the scheme first would silently get the wrong file in the wrong slot.

**PDF analysis:** After import, both slots use the same Vision Task (§10). Keep page-range editing in a compact optional scope dialog and the detailed estimate in the existing run confirmation, not the primary sidebar. Preserve saved scopes, verified estimates and disabled reasons; never silently broaden a selection. Open/import does not
start model work. Confirm each new run with the selected counts (at most one initial call per page,
excluding retries; proven white pages are skipped), estimated time, effective model and cost (`cost unknown` if unreported),
with **[Start analysis]** and **[Not now]**. No inspection is needed to estimate. A stopped or
recovered run uses explicit **Continue** without a new-run confirmation. Preserve progress,
immutable committed pages and the explicit **Analyze again** action. Missing prerequisites block
analysis with a visible reason, not session CRUD; no model is chosen automatically. File removal,
replacement and range changes invalidate the current overlay; prompt and schema changes do not
make a run stale (contract §10).

If the two PDFs cannot be paired, surface a **notification** (non-blocking); allow the session to proceed with known limitations. Pairing is a *verification* of the user's explicit choice, never a substitute for it.

A scheme may contain answers for additional papers. Alignment and mark-total comparison must be
scoped to the selected question paper, not all numbered entries in the scheme. In the supplied
Sejarah fixture, the owner confirms that the Muar K2 question PDF and PG-labelled K1/K2 scheme are
the intended pair: K1 multiple-choice answers are excluded from K2 alignment and totals, even where
question numbers overlap. This does not introduce Paper 1 answering or grading support. Ambiguous
paper membership must be flagged rather than silently matched by number alone.

**Deletion and practice:** Session deletion removes its own files but never saved practice snapshots. Subject deletion without saved cards remains immediate. With saved cards require explicit Keep in Practice (default), Delete practice cards too, or Cancel; recheck under the deletion barrier and recover interrupted operations. Archived subject keys remain immutable and never merge by name.

**Session state is a Pi Durable Session.** Opening a session opens a Harness over the session's storage backend. The session survives crash because Pi Durable commits conversation entries, task checkpoints, and application documents to one commit stream before anything is shown.

**Recovery rehearsal:** Before shipping any Pi Durable upgrade, kill the process mid-grading and confirm the session resumes at the correct task phase with the rubric and the student's answer intact. This is mandatory per the Pi Durable documentation.

---

## 8. PDF Viewer Requirements

**Highest-risk component. Build explicitly, not by default.**

- PDF.js virtualized infinite scroll.
- Page-based lookahead/behind: visible pages plus the configured adjacent pages, nearest first within the existing canvas and pixel budgets.
- Release canvases outside the bounded page window; unpainted pages use the theme surface.
- Render jobs **cancelled** when the user scrolls away mid-render.
- Test with a **40-page paper**, not a 3-page sample.

**Two viewer instances:**
1. **Question paper** (centre) — always mounted.
2. **Answer scheme** (right side) — lazily mounted when explicitly opened from the paper header, page map, or manual repair. Closing it releases its worker and canvases after the bounded exit animation; PDF removal and session departure still tear down immediately.

**Do not unify the two viewers into one shared state object.** Each instance owns its document, worker, queue, observers, counters, and scroll position.

**No permanent viewer toolbar (v3.7):** the standalone strip that previously sat above the document is
gone so the paper gets the full pane height. The page indicator and zoom control live in the window
chrome; the marking-scheme and Analysis/Grading toggles stay in the paper header above both overlays. Both right panels share the persisted scheme width, resizable from the scheme pane. The
viewer keeps no floating control bar over the document text.

**Independent scrolling:** The question and marking-scheme viewers scroll independently. Proportional scroll synchronization was removed in v3.6; the scheme panel remains lazy-mounted and its width is user-resizable/persisted.

**Accepted manual scheme repair plan:** Enter only from a question’s ⋯ menu, open the existing scheme pane and select one continuous area across consecutive pages. Holding near either vertical edge scrolls only that pane. Release previews locally; only explicit Read sends the selected areas together to Vision. The preview permits editing extracted answer criteria, scoring instructions/rule and printed marks before Apply. Apply makes the reviewed scheme current for display and grading of that question only; Cancel preserves the current match and Restore returns to the automatic one, even if missing. Keep saved answers and original analysis evidence; do not show a superseded grade as current or regrade automatically. Ordinary page analysis and Retry remain unchanged. No right-click shortcut, Analysis-screen entry, separate page picker or disconnected selections. See the [implementation plan](docs/manual-scheme-repair-plan.md).

**Centering and discrete zoom (v4.23):** Each viewer fills its pane and centers the paper; when the scheme is open, each paper has its own column. Presets are multipliers of the widest page’s fit-to-width scale. Set the final geometry for the pages and overlay together, keep the vertical reading position, and center the horizontal view when it overflows. Scale already-painted canvases immediately, then replace them with final-resolution renders without resizing the page again. Preview and replacement buffers count toward the same existing memory limits.

**Electron-specific note:** Load Pi Durable with `dynamic import()` in the Electron main process, as the Pi adapter in Cherry Studio does. The original rationale — "a static import fails during Electron startup" — was measured in Phase 1 and is only true for CommonJS entry points, and only for `chord` subpath exports (`ERR_PACKAGE_PATH_NOT_EXPORTED`); a static ESM import works (§4A.5). The dynamic-import boundary is retained anyway, and is the single module in main that references the package.

---

## 9. Gradable Units & Question Boxes

**Independent Practice snapshots (v5.79):** follow the approved [Practice plan](docs/practice-plan.md). Save settled units with exact committed source evidence and bounded copied assets, not whole PDFs. Use immutable subject keys and PDF/locator identity, explicit revision-checked updates, separate draft/latest assessment and aggregates, and offline self-check. Never mutate exam answers, silently omit necessary context, or dispatch a provider without explicit eligible admission. Keep unsupported capture or grading paths fail-closed until implemented and verified.

The shared, grading-ready record is flat: one `GradableUnit` per `unitId` in the
selected question/scheme pair. A printed alphabetic part such as `1(a)`, `1(b)`,
or `1(c)` is a unit; use top-level `1` only when it has no alphabetic subparts.
Roman children stay inside their parent, never as separate units.

For new scoped evidence, each question fragment records an explicit parent maximum or null, distinct printed child labels with nullable allocations, and printed instructions establishing required, optional or unclear children. A missing scoped record is legacy evidence. Main derives a child sum only from complete, contiguous, closed required parts with known allocations; repeated bilingual labels are counted once. Resolve the effective maximum from the active explicit scheme maximum, explicit question maximum, then verified child sum, otherwise null. Keep raw evidence independent, show disagreement and known child limits, and never use a numbered family total for an alphabetic unit. Optional children are not automatically summed. Manual repair preserves read-only extracted row scope. Existing run data is preserved; a confirmed fresh analysis creates new run-scoped answers, repairs and grades.

```ts
interface GradableUnit {
  unitId: string;
  sectionTag: string;
  questionText: string;
  runId: string;
  box: [number, number, number, number] | null; // first fragment summary; not used for overlays
  fragments: Array<{ pageKey: string; box: [number, number, number, number] }>;
  questionMarks: number | null;
  questionScope?: {
    parentMaxMarks: number | null;
    children: Array<{ label: string; maxMarks: number | null }>;
    requirement: "required" | "optional" | "unclear";
    instruction: string | null;
    complete: boolean;
    conflictingChildren?: string[];
  };
  schemeMaxMarks: number | null;
  schemeMaximumConflict?: boolean;
  marks?: {
    maximum: number | null;
    source: "scheme" | "question" | "children" | "unknown";
    children: Array<{ label: string; maxMarks: number | null }>;
    shared: boolean;
    review: "scope" | "choice" | null;
    questionMaximum?: number; // present alongside schemeMaximum on disagreement
    schemeMaximum?: number;
  };
  scoringRule: "any_k_of_n" | "sum_all" | "alternative_branches" | "banded_rubric" | "unknown";
  selectionInstruction: string | null;
  criteria: Array<{ id: string; text: string; marks: number; scope?: string | null }>;
  markGroups?: Array<{ id: string; kind: "joint" | "alternatives" | "capped" | "unresolved";
    marks: number | null; scope: string | null; instruction: string | null;
    rows: Array<{ id: string; text: string; marks: number | null }> }>;
  driftFlags: Array<"question_only" | "scheme_only" | "mark_mismatch" | "section_mismatch" |
    "rubric_undercoverage" | "group_unresolved" | "family_uncertain" | "identity_collision" | "section_uncertain">;
}
```

- **Question evidence:** preserve `questionText` with literal `<figure id="…"/>`
  placeholders where diagrams appear and the independently printed `questionMarks`. Each inline
  placeholder must match a valid page figure ID in the unit's `figureRefs`. A non-shared figure
  reference requires an inline placeholder; a figure marked `sharedAcrossUnits: true` may also be
  linked from other units without duplicating the placeholder. On each question fragment record only
  that page's newly printed allocations, counting bilingual labels once and leaving an absent
  allocation `null`. When projecting the unit, add non-null allocations from its continuation
  pages to the initial allocation; do not add a repeated cumulative total. This unscoped metadata
  is retained for compatibility and is never itself a fallback cap. Scoped evidence records the
  explicit unit maximum and visible Roman children separately; the joined record additionally
  records whether the selected contiguous fragments establish completeness. Tag the unit with
  the matching section ID from the active schema Markdown file. Match the verbatim
  heading one whole line at a time, case-insensitively after collapsing whitespace.
  No match means `"unspecified"`; never assume section names or counts.
- **Scheme evidence:** preserve the printed parent maximum as `schemeMaxMarks`;
  absence is `null`, not zero, a question allocation, a child sum or a sum of
  criteria. A trailing total explicitly for the gradable unit can supply its cap. A total for a numbered family with alphabetic children is separate `parentTotalMarks` metadata, never a child's cap or a new gradable unit.
  Classify the scoring rule from the scheme, keep the printed selection instruction
  verbatim (e.g. `"Mana-mana 4 x 1"`), and merge parallel BM/EN lines for the same
  criterion into one entry with one mark value. Keep separately credited aspect and reason columns distinct; a printed joint allocation belongs once to the joint criterion, not once per language or component. At the very top of a scheme page, optional `continuedCriterionText` carries the remaining words of the previous page's final scored row (including its anchors). Accept only for the first fragment of the same adjacent committed open unit with a final criterion to extend. Append to that criterion when projecting, without changing either committed page, score or scope. Require numeric marks on independently gradable rows. Preserve a null row allocation as unresolved group evidence, not zero. A visible continuation point code (`continuedCriterionId`) must agree with the adjacent row: retain mismatched or ambiguous text for review instead of attaching it by position. Without a grounded unit the ordinary invalid-page path still applies. Preserve literal `<b>` and `<u>`
  spans in criterion text as mandatory keyword anchors. New rows record their printed Roman
  child label, explicit `parent` scope, or `null` for unresolved scope; omitted scope is legacy.
  Manual repair binds this read-only evidence to unchanged extracted rows, and edited or added
  rows cannot inherit a scope. Resolve marks only after selecting the active scheme.
- **Alignment:** main joins committed question and scheme evidence locally by
  `unitId`; neither slot sees the other's evidence during extraction. Keep both
  marks on a disagreement, never overwrite one with the other, and surface drift
  non-blockingly. After one selected failed predecessor, a literal progressing new question sibling may be retained under the preceding confirmed family with `provisionalFamily`. All siblings dependent on that provisional identity remain review-only; a genuinely new printed root resets it. A selection gap is not this exception. Do not infer a missing counterpart from incomplete coverage.
  Incomplete selected coverage (including an empty slot) always yields `unknown`. With complete coverage any unit drift, including section drift, yields `suspicious`; otherwise `paired`. Details: [Phase 3 contract §16](docs/phase3.md#16-pairing-drift-and-errors).
- **One click region per question fragment:** draw each fragment on its `pageKey`,
  including continuations. They all select the same unit and do not duplicate its
  marks. Scheme-only units have no question regions. Indicate any unit drift with
  a non-blocking yellow badge and localized explanation on its regions.
- **One coordinate frame:** store all boxes as `[x, y, width, height]` in normalized
  `0..1` relative to the displayed page, top-left origin. Render only the active
  run's non-stale fragments, multiplying by the current rendered page viewport
  width and height, with no PDF-point conversions. These are click targets,
  not pixel masks: no unsafe-union rejection, dotted-line clipping or special
  `J:`/`K:` exclusion checks. Phase 3 clicks only select/highlight; Phase 4 uses the
  same region for voice input and Phase 6 for grading colours.

---

## 10. Unified Vision Extraction — `resources/agents/vision.md`

Every selected physical page in **both** slots (`question` and `scheme`) goes through
the same checkpointed page Task. The renderer uses a separate PDF.js analysis reader
to make a **1600 px long-edge opaque canvas**, never borrowing the visible viewer's canvas.
After successful initial rendering, a single full-resolution RGBA readback may prove that every pixel is opaque white. Only that case returns a byte-free `blank` result. Uncertain or nonwhite pixels follow the normal image path. The production `png-default` profile encodes PNG with a 3,000,000 byte cap; an isolated main-only `webp-trial` override pins WebP quality 0.90 and a trial 1,000,000 byte cap at admission. A valid expected-format image over its cap is re-rendered once at **1024 px** with the same profile; a second overflow fails as `image_too_large`. MIME, header, dimensions and digest must agree; format mismatch is terminal even over cap, with no resend. Grading and manual repair retain their existing PNG limits. Main calls the
configured Vision model using the Markdown prompt for image results, one image per call. A proven blank is atomically committed as `cover_or_blank`, with local origin, no units/figures/transcript, no fabricated model/prompt/image/usage/latency and zero calls. Earlier paid attempts survive Retry. At most two slots
are active, with one unsettled page per slot and one active analysis raster across both.
Main admits pages in sorted, deduplicated physical order within each slot; retries occupy
only their lane. An empty HTTP-200 body, literal `null`, or `{}` fails that attempt with `empty_model_result`. Only a later valid reply may commit successfully. If the third attempt is still empty, settle the page visibly as failed with `empty_model_result`; do not automatically retry again. The renderer releases the raster permit after submit acknowledgement,
including any fallback. Keep display-intent PDF.js renders progressing even when the window is minimized or occluded. Cancel a PDF render that stops yielding progress for 20 seconds and bound the encoder callback wait to 20 seconds. These are renderer stall guards, not a longer main request deadline. No page outside the selected ranges is rasterized or sent.
Each bitmap acquisition has a main-issued request ID; match its purpose, run, slot,
page, sender and phase. Fallback retains that ID. Ordinary Continue skips both committed
and terminal failed pages. An explicit Retry failed pages action claims one main-owned batch of only the current run’s failed targets; the compatibility single-page Retry remains available. For unchanged runs with unfinished pages, Continue is primary; after every page has settled with failures, Retry failed pages is primary and Analyze all again is separately confirmed. A batch needs no whole-paper cost estimate to retry.
Progress reports active keys by slot and serializes durable read, persist and publish. Local blanks count once toward coverage and progress but never supply pace samples, call counts or prompt-edit hash comparisons; pre-scan estimates remain upper bounds. Local commits log `analysis.task.commit` with `imageCount: 0` and no model-start event. No same-slot lookahead in ordinary analysis; explicit failed-page repair alone may read adjacent selected images as context. No live WebP check without separately approved positive-anchor pages, model and budget.
Final pairing and manifest settlement follow both lanes. Estimated elapsed time is
based on the longer lane, while estimated calls and tokens sum both slots.
Ordinary analysis Stop latches admission and drains both lanes; explicit failed-page batch Stop also cancels its active tasks and prevents further admissions. Navigation away from active analysis first asks
for explicit confirmation, without stopping or blocking the run on Cancel. Confirmed departure
cancels outstanding Vision requests, retries and bitmap waits before draining and releasing the shared Harness, logs and PDF readers. Committed evidence survives; intentional interruption must not be treated as a terminal page failure. Continue is explicit; an interrupted dispatched request may already be chargeable. Show closing feedback while awaiting acknowledgement. Failed departure
prevents deletion or opening another session.
Manual scheme Read/Apply/Restore and Normalize require a current,
non-stale finalized run and an idle analysis runner. Grading can also admit a demonstrably closed unit in a clean stopped run, without any pending Vision task. Require closed evidence in both slots (or an applicable reviewed manual scheme and closed question evidence), then enforce all existing rubric, identity, source and answer-revision checks. Unknown or incomplete units stay ungraded. Partial evidence cannot establish a global mismatch or an automatic maximum for an unconfirmed unit.

**Sliding context:** main reads the immediately preceding committed physical page
in the same slot and run and passes its trailing open parent ID and verbatim
section heading as read-only `previousOpenUnitId` and `previousSectionHeading`.
Question pages also carry the optional verbatim `previousSectionInstruction`, when established
by that adjacent committed page (including an instruction-only page). Reset it on a new section
without an applicable printed instruction; do not treat a choice of whole questions as a choice
among children of one answered question.
For example, `"1(c)"` and `"Bahagian A"` can ground a continuation `(ii)`
or a trailing `JUMLAH: 6` / `Total: 6` on the next page. The model assigns
that evidence directly to its parent `unitId`. A new printed ID or heading takes
precedence. Ordinary sliding context never crosses slots, selection gaps or uncommitted pages; do not
invent a parent when the image and allowed context cannot establish one. Explicit failed-page repair may additionally render immediately adjacent physical pages in the original same-slot selection, label them as context-only (including locally proven blanks), and extract and commit only its target. A context-render failure refuses the paid attempt.
Proven local blanks copy the eligible immediate predecessor's trailing open unit, heading, section instruction (including absent versus null) and section tag. Only uninterrupted selected, committed local blanks are transparent to adjacent-content validation and pairing, including retry bounds from the full manifest. Ordinary model-read empty pages retain their existing semantics. Re-tag from the carried heading on reads; local blank scheme pages do not emit zero-anchor warnings.

**Question paper numbering (all subjects):** Return question units in printed order. For a newly printed alphabetic sibling without a printed root, Vision may return the literal `(b)` as the question `unitId`; main qualifies it with the current family on this page or the final family of the adjacent committed question page. The narrowly review-flagged single-failure exception above applies only to a new sibling, never to Roman or unlabelled continuations. Roman or unlabelled fragments continue the adjacent open gradable unit instead. Without grounded context do not invent a number. Printed page IDs and the trailing open-unit pointer remain canonical. A second distinct task with the same printed ID has a separate projected answer address (`printedId@physicalPage.row`, one-based) and both occurrences carry the identity-collision review flag. Successive separately boxed Roman children on one page coalesce only after their labels, marks, text and physical order validate. A new root advances by one in contiguous content; a selected slice may start mid-paper or skip roots across missing pages. A root never restarts, including after section changes. Existing committed question pages bound the order even across gaps and when repairing an earlier page; this check does not supply model context across gaps. Reject inconsistent output through normal page validation, rather than silently merging it with earlier answers. No subject toggle or renumbering of existing saved work.

**Extract, do not grade.** Preserve source wording, printed headings, figures, mark
values, scoring instructions and scheme-body anchors. The model classifies only what
the scheme prints; it does not infer a cap or evaluate an answer. Main validates the
structured output before committing a page.

**Delete the alternate path:** no PDF-native text extraction or operator-list
inspection, font-name bold parsing, vector-stroke underline subtraction,
`structure.md` or ID-only calls, `analysis:requestInspection` /
`analysis:submitInspection`, or `pdf-points` conversions. No `MarkObservation`
arrays, `unresolved_orphan` taxonomy, `numberItemIds`, `markScopes` or multi-page
orphan state machines. Main combines canonical data by ID; the only local qualification is the printed alphabetic sibling rule above.

---

## 11. Voice Answer Flow

**One question at a time.**

1. Selecting a boxed sub-part opens a compact floating answer composer over the question PDF; recording starts only on an intentional microphone click or keyboard hold. Clicking the microphone again stops dictation; Escape or loss of session/window focus cancels.
2. **Deepgram** via a main-owned streaming adapter returns the transcript. Verify per-segment language metadata in Phase 4 rather than assuming it is available (§4A.3b). No schema is required to acquire the microphone or transcribe.
3. The composer accepts typing without a mic, a Deepgram key, or a previous take. Recording, review and Send work without a schema: absent language policy yields unassessed speech and no invented length limit. During a take the replaceable interim preview is separate from the editor and accompanied by a bounded, local waveform of actual PCM amplitude. No additional capture or persisted audio is needed. On completion the transcript becomes editable wording; changes do not change speech evidence.
   - **Send** (also Ctrl+Enter or Cmd+Enter in the composer) → durably commit raw transcript, optional normalized text, final edited text and language provenance to the current unit; mark answered only after commit. Typed-only drafts use the same revision and submission-receipt checks, with empty transcript/segments and `unassessed` language (`typed_only` basis, no speech warning). No normalization or grading on Send. Confirm before discarding unsent work. Use an in-panel nonblocking confirmation rather than a native JavaScript dialog; confirming a retake clears unsent wording and requires a fresh explicit microphone click or hold before recording. Release held input and pointer capture on every terminal or finishing capture state.
   - **Normalize** → optional configured Formatter with an applicable normalization language policy, when Vision does not hold the scheduler or need Continue; this works for either input source.
4. Hold-to-talk defaults to Space and can be rebound or reset in local Settings. The active shortcut is available in the microphone button label and tooltip. Printable keys without a non-Shift modifier never intercept text entry. Escape is cancel only; Escape, Tab, Enter and Backspace cannot be bound.
5. Local Debug mode defaults off. When on, a collapsible Answer Panel section shows the selected unit's existing Phase 3 scheme projection. Only exact, balanced `<b>` and `<u>` anchor tags can become markup; all other content is React text. It does not request a new extraction or grade. The toggle is in Settings → Debug (`yapexam-debug-mode`). The [Debug consolidation](docs/cos-debug-integration-plan.md) preserves this behavior and keeps Practice scheme reveal independent.

**Handwritten answers (paper sessions):** [Handwriting plan](docs/handwritten-answer-plan.md). Write Mode beside the selected question composer enables mouse/pen ink only within the confirmed boxes for that question, including separate continuation fragments. Keep normalized strokes in renderer memory across zoom, scrolling, mode changes and unit switches; touch/wheel remain native. The floating Pen/Eraser/Undo/Clear toolbar affects only the selected unit. Pen size (1–12 PDF points, default 3) and color are adjustable and persisted; General settings controls pressure sensitivity (on by default). Each stroke retains its original style and sampled width across redraw/undo/export. Mouse uses constant width. Default dark ink adapts to inverted paper; custom colors are preserved on screen. Recognition renders all ink dark on white. Before the first pen stroke on a saved answer, show a revision-scoped replacement warning; cancellation leaves ink and saved answer untouched. Confirmation allows the next stroke without committing anything. The same revision does not prompt again; a newly saved revision needs fresh consent. General settings configure Pen (P) and Eraser (E); Ctrl+Z undoes ink only in Write Mode outside editors and dialogs. Grade or Save without grading explicitly exports an opaque white, ink-only PNG (≤2,048 px longest edge, ≤4 MiB), then calls the configured image-capable Vision route with the separate Handwriting prompt. Cancel and stale replies never commit. Unclear readings require confirmation or correction; visual-only answers cannot be graded as text. Commit the final text through the existing revision-checked AnswerDoc transaction with optional `inputBasis: handwriting`, then clear only matching submitted ink. Grade starts only the saved unit/revision. Show the matching grade and What we read, and allow Correct & regrade without a new scan. A failed grade leaves the answer saved. Confirm unsaved ink on paper departure; no image retention, PDF mutation, automatic scans or Practice changes. Existing typed and voice Send behavior is unchanged.

**Length limits are schema-driven.** In the default SPM schemas, only Bahagian A carries limits; Bahagian B, C, and other sections have none. In other schemas (STPM, A-Levels, generic), the user defines which sections have limits — or none at all. The app never warns about rambling unless the active schema's policy for that section says a limit applies.

---

## 12. Language Handling — `agents/formatter.md`

**Normalization is an optional explicit Formatter Task for a typed or transcribed draft.** Formatter:
- Removes filler words and repeated tokens.
- Restores punctuation and sentence boundaries.
- **Normalizes the answer to the current schema's target for the subject's medium.**
- Preserves substantive content — never paraphrases content, only cleans structure.

**Language warning — three tiers, driven exclusively by thresholds in schema Markdown:**

| Condition | UI signal | Behaviour |
|---|---|---|
| Answer medium matches subject medium | No indicator | Continue |
| Mix exceeds the schema threshold | **Orange bar:** "Don't mix languages" | Continue; Normalize is optional |
| Foreign fraction reaches the schema threshold | **Red warning** with re-record prompt | Warn loudly; student chooses re-record or proceed |

**Language-policy specifics live in the schema `.md`** — including whether BM is always allowed (true for SPM), which tagged scientific terms are exempt (explicit vocabulary), and whether DLP accepts both BM and EN (true). Changing exam board = editing the schema.

---

## 13. Grading Pipeline — Pi Durable Harness

**The pipeline is a Pi Durable Harness, not a custom state machine.** The Harness opens one Session per active paper, serializes commits, and schedules Tasks. Each stage below is a Task phase:

```
INGEST      → vision transcribes paper + scheme (Vision Task)
SEGMENT     → per-page unit evidence + normalized question boxes (Vision Task, same commit)
READY       → student picks a box (client state)
ANSWER      → typed wording or explicit mic hold → transcript and reviewed edits (draft)
FORMAT      → optional Formatter Task; does not mark answered
SEND        → atomic committed answer; Phase 4 stops here
GRADE       → grader produces judgment (Grader Task)
OVERLAY     → result surfaced to student (client reads committed Document)
ERROR       ←── (any Task can settle as error; notification raised)
```

**One grading pass, no second model.** Grading relies on the **grader role alone** (v4.18, owner
decision [`phase3.md`](docs/phase3.md#phase-3-owner-decisions) §32). There is no `CHECK` phase, no audit pass
over the grader's output, and no `REOPEN_GRADE` loop in which a second model sends work back. The
safety function a checker would have served — catching an invented rubric clause, a penalty on an
unlimited section, or a semantic-only match graded as exact — is carried by the grader's own
structured output and by deterministic host validation of it, not by a second opinion.

- **Conversation Entries are immutable.** Phase 4 stores transcript and formatted/final wording together in the committed answer Document, not in separate Entries. Unsent drafts and Formatter text stay in main memory; durable operation markers and task inputs carry identity only.
- **Documents hold the scheme, answers, and grades.** Typed JSON Documents declare scope and checkpoint semantics as in §4A.4; only conversation-scoped Documents declare history and fork. Original rubric and answer evidence is immutable.
- **Tasks are checkpointed.** If the process dies mid-grading, reopen paused; Continue skips committed grades. An uncertain dispatched attempt requires explicit Retry.
- **Replay safety is explicit.** Each tool call's replay policy is committed before execution. External side effects must supply idempotency keys where exactly-once behaviour matters. For grading, writes to the grading Document should be marked safe to replay only if the write is idempotent; otherwise an interrupted grader Task settles as an error result the model reads on its next turn.

**What the Harness does *not* do:** It does not select models, add ambient credentials, retry, or fail over. The host (Electron app + model-provider layer) supplies the model binding, execution environment, and client policy.

**Every Task transition and outcome is logged to `agent-log.jsonl` as safe metadata** (§18), not raw inputs, reasoning, or outputs.

---

## 14. Grader — `agents/grader.md`

**Scoring philosophy: keyword-exact.** The philosophy itself is defined in the schema; `grader.md` describes *how* to apply it.

**Grading primitive:** one tool-free structured chat completion through the configured grader role, using the existing provider binding (§20). The request contains the committed final answer, question, ordered criteria with markup and printed marks, selection instruction, scoring rule and active schema/section policy. The host validates the bounded JSON response against the same committed evidence. Native probabilities are unavailable; confidence is a labelled grader estimate.

**For each `GradableUnit` (Phase 5):**
1. Resolve the active schema and section policy. Read the matching committed answer revision.
2. Preserve mandatory bold/underlined anchors and printed alternatives and selection rules. For an any-of rule naming a criterion family (e.g. `Mana-mana 3P` and `Any 3P` on successive lines), resolve the printed label against numbered criterion IDs. Limit positive rows in that family only; other criteria remain independently markable. Reject conflicting instructions or unresolved scope rather than guessing a whole-question limit or a missing printed maximum.
3. Resolve linked original diagram bitmaps from each committed question fragment's `figureRefs` before dispatch, including shared diagrams with no inline placement in that fragment. Identify attachments by (page key, figure ID); attach each once per page in inline order followed by shared-only links in reference order. If any required image is absent or the configured route lacks declared image capability, leave the unit ungraded.
4. Invoke the configured grader exactly once, without tools, automatic repair or retry. Validate criterion IDs, points, actual answer spans, mandatory anchors, alternatives, selection rules and applied policy in main.
5. Fail closed on missing or unsupported rubric structure, invalid evidence or invalid output. Never turn a failed grade into zero.
6. Apply a length deduction only when the section policy permits it and committed scheme text establishes both the limit and deduction. A numeric schema hint alone is insufficient.
7. Validate the uncapped award and selection rules in main. When scoped evidence is present, cap each known child subtotal independently, add parent-scoped points once, apply a permitted deduction once, and clamp to the resolved parent maximum when known. Store the effective denominator, source and applied child subtotals with the raw award. Ambiguous row membership or unsupported child choice is a typed pre-dispatch ungraded review reason; do not call the model. Include changed scoring inputs in the existing digest and commit check. Legacy records without scoped evidence retain their previous digest, prompt inputs and saved denominator.

**Hard rules in `grader.md`:**
- Do **not** invent rubric clauses.
- Do **not** apply a length penalty to a section the schema marks as unlimited.
- If a unit references a diagram, attach its linked original bitmap before the sole call; otherwise leave it ungraded.
- Return, per sub-part: marks awarded / total, keyword hits (list), keyword misses (list), confidence, evidence spans, and **which section policy was applied**.
- **Confidence is a model estimate, not calibrated accuracy** — label it as an estimate in the agent log (§18); do not show it in the Answer Panel.

**Model note:** needs rubric discipline, not raw intelligence. The structured completion is stateless and tool-free, so the grader model is invoked through the host's provider binding, not through a general agent loop.

---

## 15. Checker — retired in v4.18

**There is no checker.** This section is kept as a stub rather than renumbered so that every
existing `§15`/`§16` reference and every historical gate report still points where it did; the
slots below §15 were not renumbered either. The section numbers in this document are therefore not
contiguous by design.

The checker was a second model that audited the grader and could send a sub-part back for a new
Grading Task. It is **removed from the architecture**: grading rests on the grader role alone
(v4.18, owner decision [`phase3.md`](docs/phase3.md#phase-3-owner-decisions) §32). Rejected alternatives,
including the mandatory different-provider-family rule that used to sit in §22.15, and what
replaces the checker's safety function are recorded in that decision entry. No `agents/checker.md`
file exists, no `checker` role exists in the routing vocabulary, and no `CHECK` task phase runs
(spec §13, §20, §23; `src/shared/types.ts` `ROLES`).

A settings file or subject file written before v4.18 may still contain a `checker` routing entry.
It is **read and ignored gracefully** — never a validation error, never a block, never silently
surfaced as an unassigned role the user must fix.

---

## 16. Grading Schemas — Fully Modular

Schemas are **plain Markdown files** in `resources/schemas/` or its user-data override. The user selects one per subject, and can create, edit and delete their own in Settings → Schemas.

**Active schema contract (v5.58).** New schemas default to zero sections. Section IDs are the whole-line headings when no explicit `heading_pattern` is present; retain legacy explicit heading patterns/aliases and their meaning. The structured editor supports adding/removing sections and editing the ID and length policy; existing aliases remain preserved and accessible through source editing. Optional `sections[].length_limit` is `none`, `per_scheme`, or `{max_words: positive integer}`. Missing means no hint. No numeric hint for per_scheme without an explicit printed word bound; marks are not word limits. No penalty in Phase 4.

Optional `language` has three required fields: `by_medium` maps subject medium ids to `{allowed: [language tags], normalize_to: tag}`; `code_switch` declares mixed_above, wrong_at_or_above and min_tagged_fraction; `exempt_terms` is a list of `{for_medium, language, terms: [literal words or phrases]}`. See the editable bundled files and the approved plan for exact examples. Seed ratios respectively **0.05, 0.80, 0.8** are file data only. Interpret final spoken word evidence, not normalized or edited text. Exclude longest whole tagged exempt phrases. With insufficient coverage report unassessed. Otherwise red if foreign/tagged ≥ wrong threshold; else orange if (tagged − largest single allowed-language count)/tagged > mix threshold; otherwise no bar. Red requires explicit override on the reviewed draft. A declared policy lacking the subject medium is a configuration error; old files without a language block are valid and unassessed. A-Level maps BM to Malay and DLP to English only. Phase 5a activates validated matching and diagram policies; obsolete classifier-specific keys stay parked. No Grader in Phase 4.

**Editing.** Settings → Schemas lists files by display name and opens one selected
file at a time. Show supported settings (display name, sections, length limits,
language and grading choices) above the Markdown body as flat groups without surrounding cards. Use a multi-select dropdown for allowed languages and a single-select dropdown for normalization; show configured medium IDs directly (e.g. BM and DLP). Alternative separators are documented in the body and editable through the existing source view, with the YAML policy unchanged. Save and Cancel remain in normal document flow below the notebook. A pencil enables in-place
formatted editing with keyboard undo; unfamiliar syntax stays as source and
embedded HTML/media is inert. Keep one original-source draft; replace only edited
YAML values or body text, never serialize the whole header. If a header cannot
be safely represented, offer the existing whole-file text editor. An inline Edit source control also allows structural edits not covered by the settings. Save is enabled
only for a changed draft; Cancel restores the last saved file, and navigating
away from unsaved changes requires confirmation. Main remains the authoritative
validator; save failure retains the draft. Bundled files are read-only: saving
one writes the user's copy to `<userData>/schemas/<stem>.md`, which shadows the
bundled file; deleting the copy restores it. Ids are validated file stems and
remain unchanged by structured edits. Saving does not launch analysis or grading
or rewrite past results. The grader receives the current supported policy and
Markdown body as context on explicit grading admission.

**Provided schemas (editable by user):**
- `spm-science.md` — SPM science stream (Bahagian A/B/C), BM or DLP.
- `spm-sejarah.md` — SPM Sejarah, Bahagian A/B only (papers print no C).
- `stpm-science.md` — example for STPM.
- `a-level-science.md` — example for A-Levels.
- `generic-keyword.md` — fallback; declares no sections, so every page is `unspecified`.

**Rules for coding agents:**
- Code **reads** the frontmatter keys above. The prose body is documentation; quoting it to the Grader belongs to Phase 5.
- Code **never** hardcodes the word "Bahagian A", never hardcodes a length policy, never hardcodes "SPM" behaviour. If the active schema has no such concept, the app simply does not apply it.
- Phase 3 reads the schema at Start (including Continue) and Retry admission. Optional `heading_pattern` accepts a string or list of strings (defaults to the section ID when omitted) and matches whole printed lines after trimming, collapsing whitespace and ignoring case. On page and unit reads, main re-tags committed evidence against the current valid schema without modifying stored pages or calling a model. An invalid schema blocks new analysis work visibly (notification and log); existing evidence remains readable with stored tags. Grading and its use of schema policy are still future work.

---

## 17. Post-Grading UI

**Same infinite-scroll question paper view**, with results overlay:

- Each fragment of a subpart shows the current committed score and an EN/MS text label: by default **green** (full marks), **yellow** (partial marks), **red** (zero marks). Without a printed maximum, omit the denominator and keep a positive score neutral by default. Missing, failed and outdated grades have no score or grade badge.
- Settings → Appearance allows independent border and fill colors for full, partial, zero, unknown-maximum and ungraded boxes, with shared border and fill opacity controls, a single interactive state preview and reset controls. Existing divergent opacities may remain until a shared control is changed, then apply that value to all states. Theme presets use a compact selector with locally saved custom presets. Overlay preferences persist locally, independent of app theme presets. Selection, focus, drift indicators and grade labels remain distinct; custom colors never change marks.
- Typing or normalizing an unsent draft leaves the saved mark alone. A successful revised Send clears it on all fragments; reopening reads the current revision without starting grading.
- Click a box → open the floating composer. On a selected graded fragment, activate the top-left score control to toggle a feedback pop-up. The pop-up shows only:
  - Marks awarded / total (marks alone if the total is unknown).
  - Keyword hits (green) and misses (red), labelled and showing the scheme’s exact expected terms.
  - The scheme’s model answer, or “No model answer provided” if none is identifiable.
- The compact editor uses one row with a question-specific placeholder and direct microphone, Normalize and Send controls. Normalize appears only with non-whitespace draft text and not during recording; its existing eligibility checks remain. A separate top-right control on the selected answered fragment opens the last committed answer; the composer contains no saved-answer text. The active recording stop remains visible. The compact editor stays available; the feedback does not repeat the student's answer or display confidence or section policy. Start/Continue/Stop/Retry and grading progress live in a Grading tab beside Analysis in the right sidebar. After completed analysis, default to Grading; Analysis remains accessible. No automatic grading on tab changes.

**No question-to-scheme alignment or synchronization.** The two viewers scroll independently; the scheme panel is lazy-mounted and independently resizable.

---

## 18. Agent Log Panel

**Located below the Analysis and Grading controls in the right side panel.** Compact recent activity is visible; detailed inspection remains toggleable, collapsible and available. Automatic log-read failures are logged and shown inline rather than producing repetitive toasts; explicit export errors still notify.

**Shows, per Task phase:**
- Worker name (Vision / Formatter / Grader).
- Timestamp, duration, model used, thinking level.
- Allowlisted input and output summaries (sizes, counts and outcome, not raw content).
- Labelled grader-estimated confidence (for Grader Task); native probabilities unavailable.
- Token counts (in / out / thinking).
- Task phase status (running / committed / settled-as-error / reopened).
- Sanitized errors and retry metadata.

**Purpose:** if the grader behaves unexpectedly, the student can inspect the task outcome without developer tools. The panel projects safe metadata only. Never log prompts, page images, raw model responses or reasoning, filesystem paths or secrets.

**Storage:** append-only `agent-log.jsonl` per session. Survives crash. Export in the Agent log panel saves a JSON array of the same projected entries for the selected paper. Main validates the current visit and owns the save dialog; cancelling leaves the destination untouched. No raw JSONL, credentials or destination paths travel back to the renderer. The panel reads from this file; the file is the source of truth.

---

## 19. Notifications

In 4a Settings and schema errors use the existing notification/log path. Session-scoped deduplication and retry UI are gated in 4c.

**Toast-style notifications, top-right, dismissible.** Non-modal so they never block the student's flow.

**Triggers:**
- API errors (401, 429, 5xx) — with retry action.
- Model discovery failure (bad base URL / key).
- STT failures (Deepgram unreachable, quota).
- Terminal Vision failure; missing anchors, low confidence, slow replies and intermediate retries are log-only.
- Question/scheme alignment drift (yellow flag).
- Schema parse errors (invalid YAML).
- **Pi Durable Task settled as error after a crash** (with "inspect log" action).
- File write failures, disk-full.

**Severity levels:** `info`, `warning`, `error`. Warning and error are also appended to the agent log so they are not lost when the toast dismisses.

**Batch/deduplicate:** identical notifications within 5 seconds collapse into one with a count.

**Debug toast suppression:** a default-off renderer-local `yapexam-suppress-notifications` preference suppresses visual toast presentation only; clear pending toasts, discard arrivals while muted and never replay them on unmute. Preserve existing notification generation, logs, inline blockers and confirmation dialogs. Toast-only warnings are intentionally hidden as well; no replacement counter or history UI. This is a narrow presentation exception to rule 14 in §22, not a change to error logging or handling.

---

## 20. Model Provider Configuration

**Provider choice is fully user-configurable.** There is no default provider or model. API-compatible endpoints remain user-configurable; the approved optional ChatGPT plan kind must instead restrict tokens to OpenAI’s documented endpoints. Provider configuration is a Settings concern,
not part of the file explorer. Subjects and sessions are local folders and do not require a provider
to create or edit.

**v5.65 catalog and stream:** Pi's bundled chat catalog is a lazy main-only static metadata source. Keep account-visible slugs/order/display names authoritative; enrich exact OpenAI Responses chat matches, never add Pi-only plan slugs. The custom provider UI no longer offers bundled catalog suggestions; endpoint discovery and explicitly typed manual IDs remain separate from built-in provider inventory. Static metadata is not endpoint capability proof. Only safe metadata crosses IPC. Keep unknown diagram-grade capability blocked for plan routes; v5.83 admits exact account-visible Pi image-capable matches. Reject incompatible explicit thinking settings before dispatch. Responses accepts successful completion only, separates final-answer text from commentary, and records only bounded allowlisted stage/reason diagnostics. No implicit network on browsing.

**v5.67 Pi-native providers:** One native connection per upstream ID per profile; stable app connection IDs remain independent of upstream IDs and custom endpoints. Preserve untagged legacy reads and all existing routing and identities. Audit every pinned factory by auth method, trusted origin, catalog and supported role; listed is not connected, and static metadata is not account entitlement. Only explicitly audited modes may connect or dispatch; unsupported modes must have a reason. Main owns provider construction without network or credential resolution, strictly protected async credential storage, serialized refresh/logout, cancellation and generation checks. No CLI store, ambient identity, environment fallback, key commands, arbitrary endpoint or redirect. Idle status is local and non-refreshing. Prompt responses and browser actions require the owning trusted window and current interaction; no secrets or raw SDK events cross IPC. Route only the selected native provider/model; no fallback or hidden retries. Existing Plan identity and admission rules remain intact, and diagram evidence gates remain unchanged. Local logout does not claim remote revocation. Rollback disables native admission without deleting credentials or changing assignments.

**Implemented first slice:** 43 pinned factories, nine upstream OAuth capabilities, zero enabled native OAuth flows. Only explicit OpenRouter API-key setup and text Formatter dispatch are enabled. The fixed account catalog endpoint admits only exact pinned text chat models; explicit refresh, in-memory 15-minute expiry and no static fallback. Native Vision/repair/Grader and remaining key/cloud modes are blocked until verified. Disconnected assignments remain visible.

**Settings navigation:** The floating Settings window has persistent vertical navigation in this order: General, Appearance, Models, Providers, Agents, Schemas, Debug. Navigating between tabs must not remove the navigation. The [Debug consolidation](docs/cos-debug-integration-plan.md) places marking-scheme debug (false), animation speed (`yapexam-animation-speed`, 100%, 10–100 in 10-point steps), toast suppression (false) and PDF toolbar metrics (`yapexam-pdf-metrics`, false) in one renderer-local panel. Toolbar visibility never changes metric events or viewer behavior. Reset debug settings restores only these four values; Appearance resets remain separate. No CoS, provider, main, preload or IPC integration.

**Model-specific thinking configuration:** Each discovered model has an independent thinking policy.

**Subject custom model selections:** The subject `＋` control opens dropdowns, not free-text fields. The first dropdown selects a discovered model ID from a configured provider. The second selects an app thinking level. A custom subject selection stores provider ID, model ID, and thinking level.

**Universal role thinking:** The universal role table has separate dropdowns for Model ID and Thinking level. Changing a role's model does not silently erase its thinking selection unless the selected model is a subject custom selection with its own stored level.
The policy is either `reported` (use the model/provider-reported capabilities) or `custom`. Custom
expands to every app thinking level and lets the user mark each level enabled/disabled and enter the
provider-specific value. These are configuration values only in Phase 1; they do not invoke models.

**Deepgram credential** is separate from model discovery. See §4A.3c for the write-only Save, weak storage warning, explicit STT profile and auth Test.

**ChatGPT plan contract (Steps 2–3 authorized for offline implementation).** In Step 1, normalize an absent provider kind to `api-compatible` in memory, save new/edited API providers with an explicit kind, and preserve provider IDs, key blobs, cached discovery/model settings and global/subject routes. Loading is not a disk migration. Do not treat other kinds as API-compatible. `chatgpt-plan` has no API-key field, editable endpoint, or manual model IDs. Step 2 permits account connection and explicit typed Normalize; Step 3 additionally permits Vision, manual scheme repair and Grader, subject to existing evidence and capability requirements. No session migration, automatic assignment or fallback to another provider (including environment keys).

For the subsequent local desktop implementation:

- One connected ChatGPT account per app profile. Main owns browser authorization, PKCE, state/nonce, ID token verification, credentials and requests. Persist the **issued** `client_id` immediately after validating the registration callback and **before** exchanging the code. A pending registration is not a verified grant. A failed exchange must reuse that ID on the next authorization, not register another app. Bind the resulting registration to verified identity before enabling use.
- Require both granted `resource.invoke` and `chatgpt.tokens.use.direct` for inference. Without `offline_access` or a usable refresh token, do not claim a renewable connection or attempt refresh: a valid, otherwise authorized access token can be used until expiry, then require explicit reauthorization. Store credentials only through injectable, main-owned async secure storage. Hard-refuse persistent plan login if async `safeStorage` is unavailable or Linux reports `basic_text`; tell the user to enable/unlock an OS keyring and retry. No plaintext fallback. The existing API-key and Deepgram policies are unchanged.
- Disconnect preserves the installation `ext_agent_host_id` and saved exam work, but removes account-bound registration metadata (including pending/verified `client_id`), tokens, identity hints and the account catalog. Attempt documented session revocation when a renewable session exists; local disconnection does not depend on remote success, and unconfirmed revocation is surfaced. This is distinct from removing the registered app in ChatGPT Settings. Later connection requires fresh registration. Old routes remain visibly disconnected; no silent reassignment. This differs from reauthorizing an existing registration.
- Use the selected account’s plan catalog. OpenAI’s [models-and-inference contract](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) documents `models[]`, `visibility`, `display_name` and `slug`, **not** an explicit image capability such as `input_modalities`. Do not assume a real response lacks other fields, or infer image support from the slug. As of v5.83, an exact account-visible slug enriched from the pinned OpenAI Responses chat catalog with declared image input is a trusted capability source for diagram-backed Grader. Unknown or text-only models remain blocked; if the contract later specifies a modality field, explicitly validate and parse it. Text-only grading and existing Vision unknown-capability policy are distinct.
- Plan inference uses only public Responses with `store: false`, `stream: true`, and terminal `response.completed` before host validation. On this fixed-origin route a missing Content-Type header is not proof of a bad stream: validate the SSE body as usual. Reject an explicit non-SSE media type. Resolve role options before dispatch. The [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) exclude both `temperature` and `max_output_tokens`; reject either explicitly configured option (including one inherited from global settings) before dispatch, omit both when unset, and retain local response-size bounds. Plan failures do not trigger an API-key fallback. Preserve role prompts, diagram requirements and existing recovery/dispatch boundaries.

**Provider setup screen (v5.58):** The Providers panel has a deliberate-click add menu for Providers or Custom Provider. The built-in picker presents provider names and availability with a search field in its header; one ChatGPT entry opens the existing plan adapter in place of the blocked Codex listing. This is a presentation change only: native Codex admission remains blocked. Custom providers open in a modal for adding/editing; Deepgram occupies the adjacent panel. ChatGPT Plan opens in the same native modal style, with concise status, sign-in, reconnect/cancel, explicit refresh and disconnect actions (no enable switch). Connected registrations appear as clickable provider rows; model assignment controls dispatch. Remove Manage Usage from the UI, retain essential error and capability notices and never connect or discover on opening Settings. Model selectors commit only on a separate deliberate activation, not release of the opening press.

**API-compatible provider setup screen:**
- **Base URL** (OpenAI-compatible endpoint; e.g., `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, local `http://localhost:11434/v1`, custom corporate endpoint).
- **API key** (stored encrypted at rest; never logged; redacted in agent log).
- **Provider label** (user-chosen, e.g., "OpenRouter", "Local Ollama").
- **Test connection** button → runs `/v1/models` (or equivalent discovery call) and shows the list.

**Model discovery:**
- On provider save, fetch available models via the discovery endpoint.
- Show them in a dropdown, with context length and modality metadata when the endpoint exposes it.
- Users can also **paste a model ID manually** if the endpoint does not list it.
- The provider page retains the discovered model list and exposes model-specific thinking settings.

**Thinking-level mapping (per provider, not global).** Each provider record carries a
`thinkingLevelMap`: the app's level names (`off` / `minimal` / `low` / `medium` / `high` /
`xhigh` / `max`) mapped to that provider's own values — an effort string, a token budget, or
`null` for "this provider does not support this level". A role's thinking level is stored as a
level name and resolved through the map of the provider that role's model belongs to. The shape
matches pi-ai's `Model.thinkingLevelMap` (`Partial<Record<level, string | null>>`), so the map
can be handed to the model catalog unchanged. A level mapped to `null` is rejected at save time
with a message naming the provider, rather than failing later at request time.

**Per-role routing** (vision / formatter / grader):

| Field | Options |
|---|---|
| Provider | Any configured provider |
| Model | Any model from that provider's discovery (or manually typed) |
| Thinking level | **Preset** (off / minimal / low / medium / high / xhigh / max, resolved through the provider's `thinkingLevelMap`) **or Custom** (e.g., Anthropic budget tokens, OpenAI reasoning effort string, or "provider-specific: `{...}`" JSON field) |
| Temperature | Optional; default per role |
| Max output tokens | Optional |

**Default routing table** (user can override):

| Role | Intelligence rank | Default character | Notes |
|---|---|---|---|
| **Vision** | 1 (highest) | Best document-vision model on the selected provider | Benchmark on scanned exam papers. |
| **Grader** | 2 | Strong instruction-follower, mid-to-upper tier | Rubric discipline beats raw intelligence. |
| **Formatter** | 3 (least) | Efficient model | Normalisation is lower-cognitive-load. |

There are three roles. Grading is **one** grader with no audit pass or second opinion (v4.18,
owner decision §32); the ranking above expresses which role deserves the better model, not a
cross-check between models.

**Agent prompt editing:** Settings → Agents lists Vision, Grader, Formatter and Handwriting with their active Markdown files. Handwriting is a prompt only, using the existing Vision route. Reuse the source-preserving notebook, full-source option, explicit Save/Cancel and dirty-draft confirmation from Schemas, without YAML settings or new-file controls. Save atomically writes a nonempty prompt (maximum 512 KiB) to `<userData>/agents/<role>.md`, shadowing the bundled prompt. Restore default removes only the user's copy after the bundled file is readable. Main accepts only the four fixed prompt IDs; no paths are supplied by the renderer. Existing prompt loading and provenance apply to subsequent tasks; edits do not launch any task or rewrite committed results.

**Grader binding:** the host resolves the configured grader role and binds the Provider, credentials and completion options. Use one structured chat completion, with declared image capability required when a unit references a diagram. No implicit model, fallback or automatic retry.

**Secrets:** encrypted at rest with the OS keychain via Electron `safeStorage` (async API only). Never written to `agent-log.jsonl` (redacted as `sk-…REDACTED`). The OS keychain is not guaranteed: on Linux without a keyring, `safeStorage` falls back to a `basic_text` backend that is obfuscation, not encryption. The provider screen reads `getSelectedStorageBackend()` and warns when that fallback is active rather than claiming the key is protected (§4A.6).

**No default models shipped.** On first launch, the app may show an informational prompt to configure a provider before model-backed work begins, but the file explorer remains writable: creating subjects, renaming subjects, changing subject settings, and importing sessions do not require a provider. Provider configuration is accessed from Settings.

**Appearance settings:** The shell has a user-editable theme with at least accent, background, panel,
and text colors. The default is `learnharness dark`, a flat neutral dark theme without a decorative gradient; Settings → Appearance includes six additional dark and four light presets. Theme values are
local UI preferences and do not affect grading or schema behavior.

---

## 21. Failure Modes & Recovery

| Failure | Recovery |
|---|---|
| Vision misreads a diagram | Placeholder emitted; attach linked bitmap before the sole grading call or leave ungraded and notify |
| Question/scheme alignment drifts | Best-effort alignment + yellow flag notification |
| STT quality low | Optional confirmation step; re-record |
| Student mixes languages | Orange warning; continue |
| Student uses wrong language entirely | Red warning; student chooses re-record or proceed |
| Grader awards semantic-only match | Host validation of the grader's structured output rejects it (no second model) |
| Grader applies length penalty to unlimited section | Host validation against the section's schema policy rejects it; notification raised |
| Process killed mid-extraction | Reopen paused; explicit same-fingerprint Continue installs the host and selection, reserves both recovered task IDs before scheduling, joins them and skips committed pages. Up to two interrupted uncommitted pages may be sent again; external calls are not exactly-once |
| Process killed mid-grading | Pi Durable reopens storage and resumes at the last committed Task checkpoint |
| Pi Durable Task settles as error after crash | Notification with "inspect log"; student can re-run the Task or accept partial result |
| User edits a role or schema `.md` mid-session | Vision prompt: read fresh for each page Task; schema: read on analysis admission and when re-tagging committed page/unit evidence (§16) |
| Provider/API error | Notification with retry; error logged to agent log |
| Invalid schema YAML | Notification and log; analysis blocked until fixed, but CRUD and existing session state are preserved |
| Pi Durable upgrade changes storage format | Roll forward only — rolling back may leave conversations unreadable |

---

## 22. Non-Negotiable Rules (for Coding Agents)

1. **Durable execution is Pi Durable's Harness, not a custom state machine.** Each worker is a Task phase inside the Harness.
2. **Role prompts live in Markdown files only.** Never inline into TypeScript.
3. **Schema rules live in schema `.md` files only.** Never hardcode section names, length policies, language policies, or "SPM" behaviour in code.
4. **Code that reads schemas is a generic interpreter.** It does not know what a "Bahagian" is — it only knows that a schema may define sections with policies.
5. **Pin Pi Durable exactly.** The package is experimental and its API can change without notice between releases. Upgrade only after rehearsing storage recovery.
   For v5.65 rehearse 1.5.2 → 1.8.0 on copies, including recovery, backup and old-version restore; never use the owner's only copy or treat downgrade of migrated data as rollback.
6. **Load Pi Durable dynamically in the Electron main process, from exactly one module.** Measured cause of the original failure: CommonJS cannot reach `chord` subpath exports (`ERR_PACKAGE_PATH_NOT_EXPORTED`); static ESM import does work (§4A.5). The dynamic boundary is kept as the single seam for the pinned-version check and the upgrade rehearsal.
7. **PDF viewer is virtualized.** Page-based prefetch, canvas release, render-job cancellation. Test with 40-page paper.
8. **Two PDF viewers are independent.** Do not share state.
9. **Roman-numeral sub-parts group under their parent a/b/c box.**
10. **`<b>` and `<u>` markers survive vision transcription.** They are the keyword anchors.
11. **Length policy is read from the active schema per section.** The default SPM schema states only Bahagian A carries limits; other schemas may differ. The code has no opinion.
12. **No default model hardcoded.** User must configure at least one provider before sessions can run.
13. **Every Task phase and outcome is logged to `agent-log.jsonl` as allowlisted metadata.** No silent worker invocations, raw prompts, images, model output or reasoning.
14. **Every error generates a notification AND is logged.** No swallowed exceptions. The default-off Debug toast suppression preference hides only visual presentation (§19), never error generation, logging, inline faults or confirmations.
15. **One grader, no cross-check.** Grading is performed by the grader role alone. Do not add a second model that audits, re-grades, or vetoes a grade, and do not hardcode a provider-family rule for one. The controls that replace it are deterministic: schema-driven rules, the grader's own structured evidence output, and host validation of that output before it is committed or shown.
16. **Keep the Electron boundary intact.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`. Filesystem paths and secrets never reach the renderer or `agent-log.jsonl`. Use validated IDs and the fixed-slot PDF protocol; redact at write time.
17. **Do not infer exactly-once external effects from Pi Durable's durability guarantee.** Use idempotency keys where a write must not duplicate.
18. **Verify a primitive exists before building on it.** The approved grading primitive is structured chat completion in `pi-ai@1.8.0` (original 1.5.2 verification in §4A.3); neither verified Pi voice extension offers a standalone streaming API (§4A.3b–c). Confirm the package, its version, and its API — and pin it — before writing code that depends on it. Never stub a primitive to make a phase look complete.
19. **Record spec/package conflicts in §4A, not in chat.** If measurement contradicts the spec, amend the spec first, then build. [Phase 2 validation](docs/phase2.md#pdf-viewer-regression-baseline) links the original evidence.
20. **The workspace shell is a file explorer.** Do not put Providers or other settings sections in the explorer navigation. Put them behind the sidebar gear icon.
21. **Subjects are local folders.** Subject and session CRUD must not be blocked by missing providers. Providers are required only when a model-backed task is invoked.
22. **Use the YapExam name.** Do not show former product names or unnecessary product subtitles, phase labels, or workspace status copy in the primary shell.
23. **Avoid decorative gradients.** Use a flat theme driven by editable appearance tokens; the default theme must be neutral and configurable.

---

## 23. Completed base version and ongoing maintenance

The owner declared the base application complete on 2026-12-04. There is no active phased build plan, next phase or mandatory gate sequence. Treat future work as individually scoped improvements, fixes or maintenance against the current product contract.

The base includes:

- Local Electron workspace, subject/session management, provider configuration and durable storage.
- Independent virtualized question and marking-scheme PDF viewers.
- Unified Vision extraction, section tagging and gradable-unit pairing.
- Typed or spoken answers, optional normalization, explicit saving and schema-driven language warnings.
- Explicit grading of saved answers, persisted evidence, customizable result overlays and saved-answer/grade detail.
- Safe agent log inspection and export, notification deduplication and tested process-crash recovery.

The [documentation map](docs/doc-map.md) indexes the historical plans, decisions, evidence and their tested revisions. Those records are retained for reproducibility, not as work instructions.

Known verification limits remain: positive live extraction anchor recall and live grading were not established; live speech checks were owner-reported. Non-SPM/custom-schema acceptance is deferred, not completed. Hardening checks passed offline on Linux except the software frame-time target (66.6 ms p95 versus 33 ms); secure-keyring, Windows, macOS, modest-laptop and other untested configurations are not certified. The [schema editor redesign](docs/schema-editor-plan.md) is implemented as an independent improvement after base completion. See the [hardening record](docs/phase8-plan.md) for detailed evidence.

For subsequent changes, update this spec when behavior changes, validate the affected behavior and record results, including any limitations. Do not initiate unrelated work solely because it appeared in an old roadmap.

---

## 24. Product acceptance reference (original v1 criteria)

These are retained product targets, not an outstanding phase checklist or a claim that every target has been verified. See §23 for the base completion decision and evidence limits.

- A trial SPM Paper 2 (science + Sejarah) can be loaded end-to-end from two PDFs.
- Every gradable parent has a normalized box for each question fragment; Roman-numeral subparts are grouped.
- The student can answer each box by voice in BM, EN, or mixed.
- Language warnings fire correctly per the active schema (orange mixed / red wrong-language / no warning for BM).
- Formatting normalizes filler and preserves content.
- Grading uses one structured chat call per unit with deterministic host validation of mandatory exact/near-exact keyword evidence and explicit alternatives.
- **Length penalty is applied only to sections whose schema policy specifies a limit. Bahagian B, C, and other unlimited sections in the SPM schema never receive a length penalty.**
- Post-grading overlay shows green/yellow/red per box, clickable for detail.
- Every role's behaviour changes when its MD file is edited.
- Every schema change (including length policy) changes grading behaviour without rebuild.
- User can add a provider with base URL + API key, discover models, and assign models + thinking levels per role.
- Errors surface as notifications and are logged in `agent-log.jsonl`.
- Agent log panel shows safe input/output summaries, grading confidence, token counts, and sanitized errors per Task.
- The app remains responsive on a modest laptop with a 40-page paper loaded.
- The session survives a process kill mid-grading and resumes at the last committed Task checkpoint.
- Swapping to `generic-keyword.md` lets the app grade a non-SPM rubric-based paper.

---

**End of spec.** This document is the current product contract. If a decision turns out wrong, edit this file *first*, then implement and revalidate the affected behavior. **Any rule that a user might reasonably want to change for STPM, A-Levels, or a university course belongs in a `.md` file, not in the spec and not in code.** The pinned Pi Durable version and recovery rehearsal notes belong in [Phase 2 validation](docs/phase1.md#pi-durable-recovery) and must be updated before any upgrade.
