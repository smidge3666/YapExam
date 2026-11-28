Here is the rewritten spec sheet. It switches the desktop shell to **Electron** and grounds the architecture in **Pi Durable** as the durable execution substrate, replacing the custom orchestrator state machine with Pi Durable's native Harness/Conversation/Task primitives.

---

# SPM Harness — Master Spec Sheet

**Version:** 4.19 · **Status:** Phase 3 in progress (Gate 4 built); Phase 2 awaiting owner manual gate · **Audience:** Coding agents + human owner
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
§32 of `docs/handoff/decisions.md`. The role vocabulary (`checker` in `ROLES`) and the parked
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
misleading. Owner decisions: `docs/handoff/decisions.md` §31.

**Changelog vs 2.0:** Desktop shell changed from Tauri to Electron; Pi Durable adopted as the durable execution base; orchestrator reframed as a Pi Durable Harness configuration; voice path aligned to `pi-listen` (Deepgram); grading aligned to Pi's native Judge API; explicit pinning policy for the experimental Pi Durable API.
**Changelog vs 3.0:** §4A added — package facts verified against `@earendil-works/pi-durable@1.5.2` during the Phase 1 spike, with every spec/package conflict recorded and the spec amended to match. Affected: §4 (storage + grading rows), §8 (Electron import note), §14 (Judge API), §20 (secret storage), §22 (rules 6 and 18). Recovery evidence is now consolidated in [Phase 1–2 validation](docs/foundation-validation.md#pi-durable-recovery).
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
`docs/handoff/decisions.md` §§18–19, `docs/phase3-contract.md` §§5/16.

**Changelog vs 4.8 (Gate 3b-i decisions):** Three owner decisions recorded before the
code that depends on them (rule 19), and one earlier permission withdrawn.
**§9's "the question paper's marks may be passed as read-only context to scheme
analysis" is withdrawn for Phase 3:** scheme analysis now extracts its own printed
evidence from the page alone, and both sources are preserved separately for a later
local comparison. §4A.20 records the amendment and §21 of
`docs/handoff/decisions.md` holds the decision text. Also recorded: the public schema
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
`decisions.md` §29 amended in the same commit. No limit, dependency, IPC, CSP or model change.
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
decision approving the Gate 3a agent-log design is `docs/handoff/decisions.md` §20.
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
Evidence: `docs/phase3-contract.md`, `docs/handoff/decisions.md` §15b,
`docs/handoff/gate-2-report.md`.

**Changelog vs 4.4 (Gate 1 pass + handoff decisions):** Gate 1 passes. Normative additions:
both analysis paths normalise into one shape, with PDF-native ID-only structure normalised by a
single shared host step (§4A.17); `heading_pattern` is line-wise so a bilingual heading matches a
single-line pattern (§4A.17); null mark values are page errors retried to the cap, settled visibly,
never guessed, and failed pages are re-runnable alone; page rasterisation uses a separate
renderer-side instance one page at a time, never the visible viewer's canvases; `agent-log.jsonl`
is Phase 3 scope; redaction is never weakened — colliding payload fields are renamed.
§4A.3 corrected: `pi-ai@1.5.2` ships `classify()`, the missing "equivalent"; §4A.3b records
`pi-listen@1.0.3` on the registry with its API still unverified. Nothing is built on either.
Owner decisions of record: `docs/handoff/decisions.md`.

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
source reference; see `docs/learnharness-reference.md` for provenance and license constraints.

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

SPM Harness is a desktop application for Malaysian SPM students to practise Paper 2 (science stream + Sejarah) by:
1. Loading a real past-paper PDF and its answer-scheme PDF.
2. Presenting the paper as an infinite-scroll view with each mark-bearing sub-part boxed.
3. Letting the student answer **verbally** in BM or English (Deepgram via `pi-listen`).
4. Formatting the spoken answer into a written answer in the subject's medium.
5. Grading it against the scheme using **keyword-exact** logic (bolded/underlined scheme terms are mandatory near-exact matches) via Pi's native **Judge API**.
6. Displaying a green/yellow/red overlay per sub-part with marks, keyword hits, and misses.

The app is bilingual (Malay / English UI). **All grading rules, schemas, section policies, and role prompts live in editable Markdown files** — not hardcoded — so the same app can grade STPM, A-Levels, university coursework, or any rubric-based exam. Durable execution is provided by **Pi Durable**, not by a custom state machine.

---

## 2. Scope & Non-Goals

**In scope**
- Paper 2 only (structured + essay). Science stream subjects + Sejarah.
- Two PDFs per session (question paper + answer scheme).
- Voice-only answer input (transcription → written form).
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
| PDF rendering | **PDF.js 6.5.438** with virtualized lazy rendering | IntersectionObserver + prefetch margin; canvases released off-viewport; render jobs cancelled on scroll. Exact pin verified in §4A.8. |
| STT | **Deepgram** via `pi-listen` | Pi's voice package supports Deepgram streaming for hold-to-talk STT, with Deepgram recommended for live streaming. |
| Durable substrate | **Pi Durable** (`@earendil-works/pi-durable`) **+ `@earendil-works/chord`** | Provides Harness, Conversation, immutable Entries, Task checkpoints, Document store, and crash recovery in one commit stream. `chord` is a required host dependency: every Harness call takes a Chord `Context` (§4A.2). |
| Grading primitive | **`classify()` in `pi-ai@1.5.2`** (the "Judge API" equivalent) | No `Judge`/`JudgmentRequest` export exists, but `classify()` takes typed bool/choice/score questions over `{state, questions}` and returns probabilities and confidence (§4A.3). It is a separate classifier-model surface, so Phase 5 must bind classifier-capable models or drive grading with structured chat output. |
| Local storage | SQLite via `openNodeSqliteStorage()` from `@earendil-works/pi-durable/storage/sqlite/node` | The Harness opens one Session over one storage backend and serializes commits. Built on Node's `node:sqlite`; requires **Node ≥ 22.19** and still emits an experimental warning (§4A.4). |
| Model providers | User-configured (API key + base URL + discovery) | Per-role routing with thinking levels. |

**Critical note on Pi Durable stability:** The package is **experimental** and its API can change without notice between releases. Pin the exact version in `package-lock.json`, and treat Pi Durable upgrades as deliberate migrations — rehearse storage recovery before upgrading.

---

## 4A. Verified Package Facts & Spec Conflicts

Everything below was measured against the installed packages during the Phase 1 spike, not inferred
from documentation. **Where this section and any other part of the spec disagree, this section wins**
— it describes what the packages actually do. See [Phase 1–2 validation](docs/foundation-validation.md#pi-durable-recovery) for the recovery evidence and reproduction steps.

**Pinned versions:** `@earendil-works/pi-durable@1.5.2`, `@earendil-works/chord@1.5.2`,
`@earendil-works/pi-ai@1.5.2` — all exact, no ranges.

### 4A.1 React is transitively pinned

`@earendil-works/chord@1.5.2` declares an *optional peer* on `react@19.3.0` **exactly**. The app
must therefore pin `react` and `react-dom` to `19.3.0`. Any other React version produces `ERESOLVE`,
and forcing past it nests a second `chord` copy under `pi-durable` — two copies means two incompatible
`Context` types. `npm ls @earendil-works/chord` must show exactly one deduped 1.5.2.

### 4A.2 Chord is a host dependency

The spec never names `chord`, but every Harness call takes a `Context` from
`@earendil-works/chord/context` (`BACKGROUND_CONTEXT` for non-cancellable work). It is a direct,
exactly-pinned dependency, not a transitive detail.

### 4A.3 The Judge API does not exist — but `classify()` is the equivalent

Spec §14 specifies `Judge::evaluate` taking a `JudgmentRequest` with typed bool / choice / score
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

Recorded, not resolved: Phase 5 decides whether to bind `classify()` to classifier-capable models, or
to drive grading with structured chat output.

### 4A.3b `pi-listen` exists on the registry

Spec §4 and §11 name `pi-listen` without a verified package. Registry evidence (Gate 1 handoff):
`pi-listen@1.0.3`, published 2026-03-12, maintainer `engaze`, repository
`github.com/codexstar69/pi-listen`, described as "Voice input, first-run onboarding, and side-channel
BTW conversations for Pi".

**Still unverified:** its exported API surface, whether it wraps Deepgram, its license, and whether
it is suitable for an Electron renderer or must run in main. A single publication in 2026-03 is a
maintenance-risk signal, not proof of abandonment. Phase 4 must read its real exports and pin the
exact version before building; rule 18 is therefore **partially** satisfied — the package exists,
the API does not yet have evidence.

### 4A.4 Documents require explicit semantics

Spec §13 says Documents are "typed JSON records with revision history". In practice `defineDoc()`
requires four declarations with **no defaults**, and refuses to compile without them:

| Field | Values | Consequence |
|---|---|---|
| `scope` | `session` \| `conversation` \| `task` | Who owns the document's lifetime. |
| `history` | `latest` \| `rewindable` | `rewindable` enables `snapshotAsOf()`; `latest` is cheaper. |
| `fork` | `initial` \| `current` \| `asOf` | What a forked conversation starts with. |
| `checkpointWhen` | `(value, ops, info) => boolean` | **Mandatory policy.** Returning `true` stores the change as a complete base, bounding replay. |

**Correction (v4.8, Phase 3 Gate 3a).** An earlier version of this section said
"Every application Document in this app declares all four explicitly." That is
**false for two of the three scopes, and the type system forbids it**. In the
installed `@earendil-works/pi-durable@1.5.2`, `DocumentSemantics`
(`dist/types.d.ts:46–54`) is:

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

`scope` and `checkpointWhen` are declared explicitly for **every** Document, with
no defaults. Of this app's four Documents, therefore, **only the
conversation-scoped `RunState` declares `history`/`fork`**; `PageAnalysis`,
`AnalysisManifest` and `QuestionUnit` are session-scoped and those fields are
forbidden. The compile proof is contract §19.1, which also reproduces the original
`TS2769` failure that arose from trying to declare them anyway.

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

§8 says canvases are released once a page leaves the viewport, which is ambiguous — the viewer has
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
[Phase 1–2 validation](docs/foundation-validation.md#pdf-viewer-regression-baseline).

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
| **App language** | the language of buttons, labels, tooltips, accessible names | renderer UI preference (`spm-harness-language`) |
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
to `package.json`, is **not** shipped, and no application code path calls it. The shipped text-extraction
path is PDF.js's `getTextContent()`, which is already pinned (§4A.8). Recorded so a later reader does
not mistake a measurement artefact for a product dependency.

---

### 4A.16 Gate 1 probes — superseded by the pass recorded in §4A.18

**Historical.** This section recorded the option-2 closure probe as NO-GO for two
reasons: untyped scheme mark lists and an answer-entry geometry conflict. Both were
subsequently resolved — typed mark roles (§4A.17 / handoff §3) and the owner's
J/K decision (v4.4) — and Gate 1 passed. The original measurements are retained
below because they are evidence, not because they are current constraints.

Evidence: `docs/phase3-closure-probe.md`; editable probe prompt archived at
`docs/phase3-closure-prompt.md`, not installed as an application role. No Harness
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
> [`docs/handoff/decisions.md`](docs/handoff/decisions.md) §0, §3 and §11.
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
Evidence: `docs/phase3-probe-report.md`. No Harness or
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

Owner decisions of record: `docs/handoff/decisions.md` §1–§4.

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

Gate 1 is **passed** on the tested samples. Evidence: `docs/phase3-progress.md`,
`docs/handoff/decisions.md` §0, and the gitignored probe artefacts under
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

Recorded before implementation (rule 19). Full contract: `docs/phase3-contract.md`;
owner decisions: `docs/handoff/decisions.md` §15b.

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
`docs/handoff/decisions.md` §21. Contract sections amended in the same commit:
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
(native marks are observations, never facts). Owner decisions of record: `decisions.md`
§§1–4, 9, 12–13, 15b.3, 15b.7, 19.1 (cited, not restated as new decisions).

| Clause | Was | Now | Evidence |
|---|---|---|---|
| §4A.17 "both paths emit the same shape" | One shape, produced by "a shared host normaliser" that was to be written in the digital step | **Two wire shapes, one normaliser — and the structure call is used by ONE producer in this gate.** The digital producer reads the PDF itself (deterministic, no model) and then makes a **structure call** that replies with **item IDs and their role only**: a section item, or a question block rebuilt from body/mark/total IDs, with an optional explicit number — no transcript, box, mark value or figure text. The **vision path still makes the §5 transcription call**; it does not make a structure call until Gate 4 gives it one. One `page-normaliser.ts` converts both replies into one `PageAnalysis` | The native path already had no other way to be source-faithful: text, geometry and formatting are facts of the file, and a model asked to repeat them can only add error. Measured: the Biologi scheme (29 digital pages) yields **1 989 text items, max 106 per page**, all with font, size and box |
| §2.1 `PageAnalysis.blocks[].box` | Documented as normalised 0–1, "converted once, in the shared host normaliser, before storage — the stored value is already points" | **Stored boxes are PDF points at scale 1, top-left origin, page-relative** (the frame Phase 2's viewer uses). Digital boxes are unioned from source item rectangles. Vision (0–1) boxes stay in the 0–1 space they were reported in until Gate 4's overlay converts them against the page size it actually rendered — the conversion needs that size, which the page path does not measure | The two sentences contradicted each other and neither matched the code (vision boxes were stored 0–1). A pixel space would break on the two page sizes this paper uses: measured **544.32×849.16** and **595.32×953.92 pt** in one digital document |
| New: `PageAnalysis.pageHeightPt` | — | **Added.** A PDF-point box is meaningless without its page height, and the page record is the only durable place it can live | Same measurement: two heights in one document, so a default height would be wrong for 1+ pages |
| §6 `digitalTextRunMin` | 20, justified by `showText` counts (digital 72–290, scanned 0–2) | **Unchanged (20), and the run counter is fixed.** The renderer counted `OPS.showText`/`showSpacedText` only, but PDF.js groups content into `constructPath` (`stroke`/`fill*`) operators: a scanned page whose only text is a watermark reports **0–2 runs** by any measure, while a digital line reports **one `showText` per line**. Measured with the same counter on all four supplied papers: every page of the three scanned files is **0–2**; the digital scheme is **72–290** and stays **29 of 29** digital after the fix | pbk. The alternative (`constructPath` sub-ops like `endPath`/`eoFill`) would be counting paths, not text, and the threshold's justification is a *text* run |
| New: structure-call independence (§16j) | Only the **vision** call's input shape excluded cross-slot material | The **structure** call is equally independent, and additionally excludes **this page's own extracted marks**. It organises the page's own items; it is never told a mark value | A structure model that can read a mark value can copy it into a "maximum", which is exactly the failure `decisions.md` §21.2 exists to prevent |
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
`decisions.md` §1, §3, §9, §15b.7, §19.2.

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
`decisions.md` §1, §3, §9, §19.2.

| Clause | Was | Now | Why |
|---|---|---|---|
| A printed mark's **value** (contract §16j/§16l; display surfaces for gate 5) | A label that *looked* like a mark had its value taken from the **first run of digits** in it, so `[2? markah]` and `[?2 markah]` both read as `2` | A quantity is read only when it is **complete and unambiguous**: no `?` anywhere in the cell, and exactly one distinct run of digits. Otherwise `value: null`, label preserved verbatim, page retries then settles `null_mark_value` | Measured: two real Durable tasks with `[2? markah]` and `[?2 markah]` assigned as printed maxima **both committed `maximum: 2` after one call**. A cell the file marks as uncertain must not become a definite maximum: that is decisions §3's rule, and a false total would reach Gate 3c. A two-number cell (`[2 / 3 markah]`) is a range or correction, not a value, and is unreadable for the same reason |
| A **document that will not open** (contract §9.4) | Opening awaited **outside** the guarded region on both the measurement path and the render path; the queue swallows a rejected handler | Opening is inside the guarded region, and a rejection reports the same **bound** failure (run, page, phase) as a measurement/render failure, so the waiter settles at once | Measured: with an injected rejecting opener the open was attempted **once** and **zero** failure reports were sent, so main waited out its 120 s timer on a known failure. The render path had the identical defect; fixing only the path the review named would have been half a fix |

**Unchanged, deliberately.** The readable forms (`[2 markah]`, `2 marks`, `[10 marks]`, `(1)`,
`2 markah`, `7`) still read, at the same values, in **one** call. The 60 s timeout, the
3 000 000 B image cap, the `zero_anchor_scheme` / `empty_model_result` guardrails and every
owner decision in `decisions.md` §3 stand exactly as recorded. This entry narrows what counts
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
Owner decisions cited, not restated: `decisions.md` §1, §3, §9.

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
§16l (the observation boundary). Owner decisions cited, not restated: `decisions.md` §1, §3, §9.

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
`decisions.md` §29, given directly in answer to the Gate 3c truth table. Contract sections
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

Owner decisions of record: `docs/handoff/decisions.md` §30. A question block whose parent cannot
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
overlay layer may contain). Owner decisions of record: [`decisions.md`](docs/handoff/decisions.md)
§33. Sub-rules: **4A.28.1** the frame, **4A.28.2** the estimate, **4A.28.3** "Analyze again",
**4A.28.4** confirmation flow.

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

**Architectural shift from 2.0:** The deterministic orchestrator state machine is **replaced by Pi Durable's Harness**. The Harness opens one Session over one storage backend, serializes commits, and schedules Tasks. Each worker (Vision, Formatter, Grader) is a **Task phase** inside Pi Durable, not a separate process the orchestrator drives. Recovery is automatic: if the process dies mid-turn, reopening the storage picks the work up where it stopped. No custom checkpoint mechanism is built.

**Important boundary:** Pi Durable does **not** replace a model-selection layer or provider adapter. The Harness needs models, execution environments, external idempotency, and client policy supplied by the host. Those are the responsibility of the Electron app and the model-provider configuration layer (§20).

---

## 6. Directory Structure

```
/harness
  /agents
    vision.md
    formatter.md
    grader.md
  /schemas
    spm-science.md
    spm-sejarah.md
    stpm-science.md         ← example, user-editable
    a-level-science.md      ← example, user-editable
    generic-keyword.md      ← fallback for any rubric-based exam
    /custom                 ← user-created schemas live here
  /docs
    architecture.md           ← desktop, sessions, providers, schemas, viewer
    foundation-validation.md  ← recovery rehearsal and viewer regression baseline
  /src
    /app                    ← Electron main + renderer
    /durable                ← Pi Durable Harness configuration
    /pdf                    ← PDF.js viewer components
    /agents                 ← LLM client adapters, one per role
    /models                 ← provider registry, discovery, routing
    /notifications          ← toast system
```

Every rule that could vary by exam board, subject, or level lives in a `.md` file under `/schemas/`. Code that reads these files is a **generic interpreter** — it does not know what "Bahagian A" is, only that the schema defines a section named `A` with certain policies.

**The bundled schemas are documents for a person.** Each one opens with a title, then the YAML
frontmatter, then plain English prose explaining every field, how heading matching works, and what
the file deliberately does not decide. They are edited by hand in Settings → Schemas (a file list
with an inline editor, not a form), so a key that no code reads must not be left in them: the
frontmatter carries only `schema_id`, `display_name`, `sections[].id` and
`sections[].heading_pattern`. Policies that phase 4+ will read are added back when they gain a
reader. A schema that declares no sections (`generic-keyword`) is legitimate: every page is then
tagged `unspecified`. User copies live in `<userData>/schemas/` and shadow a bundled file of the
same stem; bundled files are never written.

---

## 7. File Explorer & Session Model

**Window chrome (v3.7):** the window is frameless. Main sets `frame: false` and the renderer draws
its own title bar with macOS-style traffic-light controls on the right
(owner preference over the native macOS left placement): close, minimise, and
full-screen/restore. Their left-to-right order is minimised, full-screen, close, so the red close
control is the right-most element of the window. The bar holds only the product name — with its
placeholder logo mark, top left, which also returns to the welcome screen — and those three glyphs;
the space between them stays blank until the header is designed.
Those three controls are the only window actions, and each is a dedicated IPC
channel handled in main (`window:close`, `window:minimize`, `window:toggleFullScreen`); the renderer
never receives `BrowserWindow`, and no channel accepts a window id, path, or bounds. The title bar is
the drag region (`-webkit-app-region: drag`); every interactive control inside it opts out with
`no-drag` so buttons remain clickable. macOS control ordering and glyphs are used on every platform
for now; per-platform chrome is a later refinement, not an unimplemented stub.

**Welcome screen (v4.17):** the launch view is a welcome home screen, not the explorer. It carries an
eyebrow, a short purpose line, a **Recent sessions** section listing the newest five real sessions
(title over `date · subject`, opening the paper) and a **Subjects** list with each subject's session
count. Empty states say what to do next and offer the action. The v3.8 dimmed-slot placeholder is
gone: real session data has been stored since Phase 3, so fabricated slots would be a lie. The
product name in the window chrome returns to this screen from anywhere in the shell.

**Tree interaction (v3.9):** each subject folder row carries three distinct affordances: the
chevron (left) toggles expand/collapse without navigating, the folder name selects that subject and
shows it in the main view, and the add-session control (right) opens the session dialog for that
folder. Session rows select a session. Clicking a folder name therefore leaves the open paper only
when a different subject is chosen, which is the owner's stated preference (v3.8 reversed the v3.7
inert-name rule).

**Left panel (persistent, v4.17):** the sidebar is the app's single navigation surface. From the
top: the `SESSIONS` menu row (opens the explorer), the reserved `PRACTICE` row, a `SESSIONS` label
with the search field, then the session list itself, and `SETTINGS` pinned at the bottom above a
hairline. Sessions read as a title over a quiet `date · subject` line and are listed newest first;
search filters them by session or subject name. Subjects are chosen from the welcome screen or by
opening one of their sessions — there is no second subject tree, because two navigation surfaces
over the same data read as a duplicate.

`PRACTICE` keeps a place in the menu and does nothing: it is reserved for a later phase, and an
inert row is the honest form of "not built yet". The former `TEACHING / PRACTICE / ALL` filter is
**removed** — it only distinguished two kinds of session when one kind exists. The subjects tree
shown below is the on-disk layout, not a second sidebar widget.

```
[SESSIONS]                        ← menu row, opens the explorer
[PRACTICE]                        ← reserved, inert
SESSIONS          [search…]       ← list heading + filter
  2024 SPM Paper 2                ← session row (newest first)
  2026-11-04 · Biology
  2023 Trial Paper 2
  2026-10-30 · Biology
...
[⚙ SETTINGS]                      ← bottom of sidebar

Subjects/                         ← on disk
  Biology (SPM)/
    Sessions/
      2023 Trial Paper 2/
        question.pdf
        scheme.pdf
        responses/   ← per-question transcripts + grades (Pi Durable Documents)
        agent-log.jsonl
```

The product name shown in the shell is **SPM Harness**. Do not show the old
"SPM Grader" label. Avoid decorative product subtitles, phase labels, or
"workspace" status copy in the primary shell.

**Subject-level settings:**
- Medium: **BM** or **DLP (English)**.
- Active schema selection (any `.md` file in `/schemas/`), made on the subject itself. The
  chooseable list is the same set of files Settings → Schemas lists and edits.
- Per-role model + thinking level. Thinking levels are **mapped per provider**: each provider carries a `thinkingLevelMap` from the app's level names to that provider's own values, and a role's level resolves through the map of the provider its model belongs to (§20).

**Session creation:** the user creates a session from the selected subject folder and imports **two PDFs through two separate, explicit slots** — one for the question paper, one for the answer scheme. The user chooses which file goes in which slot; the app never infers the assignment from filenames. The main process copies each chosen file into the session folder. A single "choose both" picker is not offered, because a user who picks the scheme first would silently get the wrong file in the wrong slot.

**Initial PDF analysis (owner amendment, v4.2; start gate amended in v4.6, §4A.19):**
After both session copies and the manifest have been committed during new-session creation,
initialize/read both the question and scheme PDFs using the configured vision role and
hybrid per-page path. **v4.6 amendment:** a **confirm dialog** now precedes the first
analysis — selected page counts, p50–p95 time range, model name, cost line
(`cost unknown` when the provider reports no pricing), with **[Start analysis]** and
**[Not now]**. [Not now] keeps the session with a red status icon and Analyze available.
Analysis still never starts on every open, and Stop/resume, immutable committed pages and
explicit re-run are unchanged. The dialog shows scope before money is spent; it is not an
extra click for its own sake. This is initialization only, not Formatter/Grader
execution. Keep progress, Stop/resume, immutable committed pages and explicit re-run
controls. Session creation/import still succeeds without model prerequisites; show a pending/
blocked initialization reason instead of silently skipping work or choosing a model. Replacing
PDFs, automatic retries after configuration changes and handling existing uninitialized sessions
remain lifecycle details to settle at Gate 2; do not infer paid re-runs on every open.

If the two PDFs cannot be paired, surface a **notification** (non-blocking); allow the session to proceed with known limitations. Pairing is a *verification* of the user's explicit choice, never a substitute for it.

A scheme may contain answers for additional papers. Alignment and mark-total comparison must be
scoped to the selected question paper, not all numbered entries in the scheme. In the supplied
Sejarah fixture, the owner confirms that the Muar K2 question PDF and PG-labelled K1/K2 scheme are
the intended pair: K1 multiple-choice answers are excluded from K2 alignment and totals, even where
question numbers overlap. This does not introduce Paper 1 answering or grading support. Ambiguous
paper membership must be flagged rather than silently matched by number alone.

**Deletion is immediate.** Deleting a subject deletes its sessions and their files, with no confirmation step and no refusal while sessions exist. The session folder is self-contained, so nothing outside it is affected.

**Session state is a Pi Durable Session.** Opening a session opens a Harness over the session's storage backend. The session survives crash because Pi Durable commits conversation entries, task checkpoints, and application documents to one commit stream before anything is shown.

**Recovery rehearsal:** Before shipping any Pi Durable upgrade, kill the process mid-grading and confirm the session resumes at the correct task phase with the rubric and the student's answer intact. This is mandatory per the Pi Durable documentation.

---

## 8. PDF Viewer Requirements

**Highest-risk component. Build explicitly, not by default.**

- PDF.js virtualized infinite scroll.
- `IntersectionObserver` with generous prefetch margin (~600–800px).
- Canvases released once a page leaves viewport.
- Render jobs **cancelled** when the user scrolls away mid-render.
- Test with a **40-page paper**, not a 3-page sample.

**Two viewer instances:**
1. **Question paper** (centre) — always mounted.
2. **Answer scheme** (right side) — lazily mounted only when the user explicitly opens it from the viewer toolbar. Closing it unmounts it, terminates its worker, and releases its canvases.

**Do not unify the two viewers into one shared state object.** Each instance owns its document, worker, queue, observers, counters, and scroll position.

**No permanent viewer toolbar (v3.7):** the standalone strip that previously sat above the document is
gone so the paper gets the full pane height. The page indicator and zoom control live in the window
chrome, and the marking-scheme toggle lives beside them. The resize handle remains on the scheme pane edge. The
viewer keeps no floating control bar over the document text.

**Independent scrolling:** The question and marking-scheme viewers scroll independently. Proportional scroll synchronization was removed in v3.6; the scheme panel remains lazy-mounted and its width is user-resizable/persisted.

**Electron-specific note:** Load Pi Durable with `dynamic import()` in the Electron main process, as the Pi adapter in Cherry Studio does. The original rationale — "a static import fails during Electron startup" — was measured in Phase 1 and is only true for CommonJS entry points, and only for `chord` subpath exports (`ERR_PACKAGE_PATH_NOT_EXPORTED`); a static ESM import works (§4A.5). The dynamic-import boundary is retained anyway, and is the single module in main that references the package.

---

## 9. Question Segmentation & Boxes

**Vision Task** returns structured question blocks with:
- Bounding box coordinates (for overlay rendering): enclose question text and its own
  diagrams, not printed answer lines. Distant marks labels may stay outside the rectangle
  (owner option 2, v4.3). Duplicated response-only labels beside writing lines are
  excluded from box geometry when already present in the diagram (v4.4); retain
  the full diagram and its internal labels. Shared stimuli are referenced, not
  duplicated inside each box.
- Question number (e.g., `1(a)`, `2(b)(i)`) — display sub-parts a, b, c as separate boxes. **Roman numerals (i, ii, iii) group under their parent, not separate answer units.**
- Mark allocation as question metadata, stored once per question, not duplicated across
  page fragments. A distant printed marks label need not lie within the box.
- Associated stimulus reference (diagram / passage).
- **Section tag** (see below).

**Section tagging.** Every question block must be tagged with its paper section identifier (the heading text as printed: "Bahagian A", "Bahagian B", "Section A", "Paper 2 Part I", etc.). The vision agent extracts the raw heading; the **meaning** of each section is defined in the active schema `.md` file, not in code.

- Section headings and counts vary by paper, subject and exam board. Never assume an A/B/C
  structure, require headings to exist, or hardcode heading text in application code. Schema
  heading patterns are editable data, not a fixed inventory of allowed headings.
- If section headers are absent or cannot be reliably identified, tag as `unspecified`.
- The supplied Sejarah K2 has Bahagian A/B only (owner confirmed); Biologi's A/B/C is not a
  universal contract. This is a fixture observation, not an application rule.
- The section tag is carried through to the grader and overlay.
- Section-derived policies (length limits, matching strictness, mark ceilings) are **looked up from the schema at grading time** — never hardcoded.

**Pre-grading overlay:** a subtle box drawn around each mark-bearing sub-part. Clicking a box focuses the answer input.

**Failure modes:**
- Vision cannot confidently transcribe a diagram → emits placeholder (§10).
- Question/scheme alignment drifts → best-effort alignment + visible **notification flag** near the affected box; accept alternative answers where listed.

---

## 10. Vision Agent — `agents/vision.md`

**Job:** transcribe the question PDF and scheme PDF faithfully. Do **not** interpret content.

**Required output contract:**
- Markdown with `<u>…</u>` for underlined answer-scheme-body spans and `<b>…</b>`
  for bolded answer-scheme-body spans. **These body markers are the grading anchors;
  bold preservation is the primary acceptance criterion.** Cover/header styling is
  not a grading anchor and its missing underlines do not block analysis acceptance.
  Preserve heading text independently of decorative styling.
- For diagrams that cannot be structurally transcribed: emit a `<figure id="…">` placeholder rather than guessing.
- Preserve numbering exactly as printed.
- Preserve mark allocations inline, e.g., `[3]`.
- Preserve **section headings verbatim** so downstream code can tag sections and look up policies from the schema.

**Model quality note:** "smart" here means **best document-vision model available**, not the strongest reasoning model.

**Boundary of responsibility:** transcribe, don't interpret. Interpretation belongs to the grader.

---

## 11. Voice Answer Flow

**One question at a time.**

1. Student taps a boxed sub-part → recording starts.
2. **Deepgram** via `pi-listen` returns transcript with language tags per segment. Pi's voice package supports Deepgram streaming for hold-to-talk STT and is the recommended backend for live streaming.
3. Transcript appears in the answer box. Student can:
   - **Send** → proceeds to normalization + grading.
   - **Normalize** → formatter runs, filler words removed, sentence boundaries restored.
4. Optional confirmation step: student reviews the transcript before grading.

**Length limits are schema-driven.** In the default SPM schemas, only Bahagian A carries limits; Bahagian B, C, and other sections have none. In other schemas (STPM, A-Levels, generic), the user defines which sections have limits — or none at all. The app never warns about rambling unless the active schema's policy for that section says a limit applies.

---

## 12. Language Handling — `agents/formatter.md`

**Normalization runs after transcription, before grading.** Formatter:
- Removes filler words and repeated tokens.
- Restores punctuation and sentence boundaries.
- **Normalizes the answer to the subject's medium** (BM subject → BM output; DLP subject → EN output).
- Preserves substantive content — never paraphrases content, only cleans structure.

**Language warning — three tiers, driven by thresholds in code:**

| Condition | UI signal | Behaviour |
|---|---|---|
| Answer medium matches subject medium | No indicator | Continue |
| A few words of the other language mixed in | **Orange bar:** "Don't mix languages" | Continue, format, grade |
| Answer is entirely in the wrong language | **Red warning** with re-record prompt | Warn loudly; student chooses re-record or proceed |

**Language-policy specifics live in the schema `.md`** — including whether BM is always allowed (true for SPM), whether English technical terms in BM subjects count as mixing (false for SPM science), and whether DLP accepts both BM and EN (true). Changing exam board = editing the schema.

---

## 13. Grading Pipeline — Pi Durable Harness

**The pipeline is a Pi Durable Harness, not a custom state machine.** The Harness opens one Session per active paper, serializes commits, and schedules Tasks. Each stage below is a Task phase:

```
INGEST      → vision transcribes paper + scheme (Vision Task)
SEGMENT     → question blocks + boxes + section tags (Vision Task, same commit)
READY       → student picks a box (client state)
ANSWER      → audio recorded → transcript (client state, committed)
FORMAT      → formatter runs (Formatter Task)
GRADE       → grader produces judgment (Grader Task)
OVERLAY     → result surfaced to student (client reads committed Document)
ERROR       ←── (any Task can settle as error; notification raised)
```

**One grading pass, no second model.** Grading relies on the **grader role alone** (v4.18, owner
decision [`decisions.md`](docs/handoff/decisions.md) §32). There is no `CHECK` phase, no audit pass
over the grader's output, and no `REOPEN_GRADE` loop in which a second model sends work back. The
safety function a checker would have served — catching an invented rubric clause, a penalty on an
unlimited section, or a semantic-only match graded as exact — is carried by the grader's own
structured output and by deterministic host validation of it, not by a second opinion.

- **Conversation Entries are immutable.** The student's transcript, the formatter's output and the grader's judgment are all Entries in the conversation. They are never mutated.
- **Documents hold the scheme, answers, and grades.** Documents are typed JSON records with revision history. The original rubric and the original answer are never mutated.
- **Tasks are checkpointed.** If the process dies mid-grading, reopening the storage picks the work up where it stopped.
- **Replay safety is explicit.** Each tool call's replay policy is committed before execution. External side effects must supply idempotency keys where exactly-once behaviour matters. For grading, writes to the grading Document should be marked safe to replay only if the write is idempotent; otherwise an interrupted grader Task settles as an error result the model reads on its next turn.

**What the Harness does *not* do:** It does not select models, add ambient credentials, retry, or fail over. The host (Electron app + model-provider layer) supplies the model binding, execution environment, and client policy.

**Every Task transition and output is logged to `agent-log.jsonl`** (§18) — no exceptions.

---

## 14. Grader — `agents/grader.md`

**Scoring philosophy: keyword-exact.** The philosophy itself is defined in the schema; `grader.md` describes *how* to apply it.

> ⚠️ **Primitive exists, binding unresolved.** §4A.3 records that no `Judge`/`JudgmentRequest` export
exists, but `pi-ai@1.5.2` ships `classify()` with typed score/choice/bool questions returning
probabilities and confidence. The description below is the intended contract mapped onto `classify()`
(§4A.3 table); Phase 5 must still decide how a classifier-capable model is bound, because classifier
catalog entries are not the chat models role routing selects.

**Grading primitive:** use Pi's **native Judge API** (`Judge::evaluate`). The Judge takes a `JudgmentRequest` containing **state** (the formatted written answer) and **questions** keyed by ID, each with rubric criteria:
- **bool**: optional true/false rubric strings.
- **choice**: 2–16 labels mapped to rubric text.
- **score**: 2–16 ordered rubric strings, lowest first.

The model returns **probabilities**, not a hard verdict. Score answers contain the weighted zero-based level index and confidence (one minus normalized entropy). This gives you a probabilistically grounded grade, not just "3/5".

**For each mark-bearing sub-part:**
1. Read the section tag; look up the section's policy from the active schema.
2. Extract keyword anchors from the rubric — underlined/bolded spans are **mandatory near-exact** matches.
3. Build a Judge `JudgmentRequest` per sub-part, with one question per mark-bearing criterion (or one score question per sub-part, depending on rubric granularity).
4. Call `Judge::evaluate`. Do **not** select the model inside the Judge — the Judge does not select a model, add ambient credentials, retry, or fail over. Model selection is handled by the host routing layer (§20).
5. Apply alternative answers verbatim from the scheme.
6. Apply length penalty **only if the active schema's policy for this section specifies one and the scheme states a limit**. Never invent one.

**Hard rules in `grader.md`:**
- Do **not** invent rubric clauses.
- Do **not** apply a length penalty to a section the schema marks as unlimited.
- If a vision placeholder for a diagram exists and grading depends on it, request the original image before finalising.
- Return, per sub-part: marks awarded / total, keyword hits (list), keyword misses (list), confidence, evidence spans, and **which section policy was applied**.
- **Confidence is a model estimate, not calibrated accuracy** — surface it alongside the score, especially for high-stakes feedback.

**Model note:** needs rubric discipline, not raw intelligence. The Judge API is stateless and tool-free, so the grader model is invoked through the host's provider binding, not through a general agent loop.

---

## 15. Checker — retired in v4.18

**There is no checker.** This section is kept as a stub rather than renumbered so that every
existing `§15`/`§16` reference and every historical gate report still points where it did; the
slots below §15 were not renumbered either. The section numbers in this document are therefore not
contiguous by design.

The checker was a second model that audited the grader and could send a sub-part back for a new
Grading Task. It is **removed from the architecture**: grading rests on the grader role alone
(v4.18, owner decision [`decisions.md`](docs/handoff/decisions.md) §32). Rejected alternatives,
including the mandatory different-provider-family rule that used to sit in §22.15, and what
replaces the checker's safety function are recorded in that decision entry. No `agents/checker.md`
file exists, no `checker` role exists in the routing vocabulary, and no `CHECK` task phase runs
(spec §13, §20, §23; `src/shared/types.ts` `ROLES`).

A settings file or subject file written before v4.18 may still contain a `checker` routing entry.
It is **read and ignored gracefully** — never a validation error, never a block, never silently
surfaced as an unassigned role the user must fix.

---

## 16. Grading Schemas — Fully Modular

Schemas are **plain Markdown files** in `/harness/schemas/`. The user selects one per subject, and can create, edit and delete their own in Settings → Schemas.

**One position on the schema format (v4.17).** The schema file **is** the grading-rule file —
that is this spec's design in §1, §2, §18 (length and language policy), §19 (keyword-exact) and
§22 rule 11, and it has not changed. What Phase 3 implements is a subset: today the code reads
only the **section mapping**. The remaining rules are **authored in the same file, commented
out**, and switch on one at a time in the commit that adds the code reading them.

| State | Keys | Meaning |
|---|---|---|
| **Active** | `schema_id`, `display_name`, `sections[].id`, `sections[].heading_pattern` | Read by the app now. |
| **Parked** (`#`-prefixed) | per-section `length_limit`, `matching`; `language`, `matching_policy`, `diagram_policy`, `judge`; `regions`, `levels`, `mediums` | Written down, carried by nobody, applied by nothing. Uncommented when their reader lands. |

A parked key is not a lie and not a promise: it is the rule kept in the place the spec says it
belongs, with a `#` that keeps it inert until something reads it. It is never deleted, because
deleting it would lose the authored policy and leave the format undocumented in its own file.

```markdown
---
schema_id: spm-science
display_name: "SPM Science (Paper 2)"
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
    # length_limit: "per_scheme"        ← parked: no reader yet
    # matching: "keyword_exact_or_near" ← parked: no reader yet
  - id: B
    heading_pattern: ["Bahagian B", "Section B"]
    # length_limit: none
    # matching: "keyword_exact_or_near"

# Grading rules are authored here and switch on with the code that reads them.
# language:
#   bm_always_allowed: true
#   technical_terms_exempt: true
#   dlp_accepts_bm_and_en: true
# matching_policy:
#   bold_underline: required_near_exact
#   synonyms: no_mark
#   alternatives: as_listed_in_scheme
---

# SPM Science (Paper 2)

Why this schema exists, what each field means, how heading matching works
(case-insensitive, whitespace-collapsed, line by line, whole line only), how to add
or remove a section, what is parked and what the file does not decide.
```

The prose body is documentation today; phase 4/5 quotes it into the grader prompt.
`ParsedSchema.body` is already carried for that (deferred TODO D3).

**Editing.** Settings → Schemas lists the `.md` files on disk and edits them in place, one editor
open at a time, with `Save` enabled only when the draft differs from the file (the Learn Harness
prompt-segment pattern). Bundled files are read-only: saving one writes the user's copy to
`<userData>/schemas/<stem>.md`, which shadows the bundled file; deleting the copy restores it. Ids
are validated file stems, so an edit can never escape the schema directory.

**Provided schemas (editable by user):**
- `spm-science.md` — SPM science stream (Bahagian A/B/C), BM or DLP.
- `spm-sejarah.md` — SPM Sejarah, Bahagian A/B only (papers print no C).
- `stpm-science.md` — example for STPM.
- `a-level-science.md` — example for A-Levels.
- `generic-keyword.md` — fallback; declares no sections, so every page is `unspecified`.

**Rules for coding agents:**
- Code **reads** the frontmatter keys above. The prose body is documentation today; phase 4 quotes it into the grader prompt.
- Code **never** hardcodes the word "Bahagian A", never hardcodes a length policy, never hardcodes "SPM" behaviour. If the active schema has no such concept, the app simply does not apply it.
- Editing a schema `.md` changes grading behaviour on the next invocation — no rebuild required. A schema that fails to parse blocks analysis visibly; it never silently falls back.

---

## 17. Post-Grading UI

**Same infinite-scroll question paper view**, with results overlay:

- Each sub-part box coloured **green** (full marks), **yellow** (partial), **red** (zero).
- Click a box → expand panel showing:
  - Marks awarded / total.
  - Student's normalized answer.
  - Keyword hits (green) and misses (red), with scheme's exact expected term.
  - Judge confidence.
  - Model answer derived from the scheme.
  - The section policy that was applied (e.g., "no length limit — Bahagian B").

**No question-to-scheme alignment or synchronization.** The two viewers scroll independently; the scheme panel is lazy-mounted and independently resizable.

---

## 18. Agent Log Panel

**Located in the right side panel, next to the answers button.** Toggleable, collapsible, always available (not just post-grading).

**Shows, per Task phase:**
- Worker name (Vision / Formatter / Grader).
- Timestamp, duration, model used, thinking level.
- **Input summary** (what the worker received — truncated, expandable).
- **Thinking / reasoning trace** (if the model returns one; rendered as collapsible block).
- **Output** (full structured output, expandable).
- Judge probabilities and confidence (for Grader Task).
- Token counts (in / out / thinking).
- Task phase status (running / committed / settled-as-error / reopened).
- Errors and retries with stack trace if available.

**Purpose:** if the grader behaves unexpectedly, the student can inspect exactly what each worker saw and produced — without needing developer tools. Pi Durable's Task phase telemetry (submission and task-phase spans, including tool identity and committed-entry events) is bridged to this panel.

**Storage:** append-only `agent-log.jsonl` per session. Survives crash. Exportable as JSON for debugging. The panel reads from this file; the file is the source of truth.

---

## 19. Notifications

**Toast-style notifications, top-right, dismissible.** Non-modal so they never block the student's flow.

**Triggers:**
- API errors (401, 429, 5xx) — with retry action.
- Model discovery failure (bad base URL / key).
- STT failures (Deepgram unreachable, quota).
- Vision low-confidence transcript (with "review" action).
- Question/scheme alignment drift (yellow flag).
- Schema parse errors (invalid YAML).
- **Pi Durable Task settled as error after a crash** (with "inspect log" action).
- File write failures, disk-full.

**Severity levels:** `info`, `warning`, `error`. Warning and error are also appended to the agent log so they are not lost when the toast dismisses.

**Batch/deduplicate:** identical notifications within 5 seconds collapse into one with a count.

---

## 20. Model Provider Configuration

**Fully user-configurable. No provider is hardcoded. Provider configuration is a Settings concern,
not part of the file explorer. Subjects and sessions are local folders and do not require a provider
to create or edit.

**Settings navigation:** Settings has a persistent top navigation with Appearance, Providers, and
Models. Team is not part of Phase 1. Navigating between these tabs must not remove the navigation bar.

**Model-specific thinking configuration:** Each discovered model has an independent thinking policy.

**Subject custom model selections:** The subject `＋` control opens dropdowns, not free-text fields. The first dropdown selects a discovered model ID from a configured provider. The second selects an app thinking level. A custom subject selection stores provider ID, model ID, and thinking level.

**Universal role thinking:** The universal role table has separate dropdowns for Model ID and Thinking level. Changing a role's model does not silently erase its thinking selection unless the selected model is a subject custom selection with its own stored level.
The policy is either `reported` (use the model/provider-reported capabilities) or `custom`. Custom
expands to every app thinking level and lets the user mark each level enabled/disabled and enter the
provider-specific value. These are configuration values only in Phase 1; they do not invoke models.

**Provider setup screen:**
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

**Judge API note:** The Judge does **not** select a model or add ambient credentials; the host must bind a Provider and StreamOptions before calling `Judge::evaluate`. The routing layer in this section is that binding.

**Secrets:** encrypted at rest with the OS keychain via Electron `safeStorage` (async API only). Never written to `agent-log.jsonl` (redacted as `sk-…REDACTED`). The OS keychain is not guaranteed: on Linux without a keyring, `safeStorage` falls back to a `basic_text` backend that is obfuscation, not encryption. The provider screen reads `getSelectedStorageBackend()` and warns when that fallback is active rather than claiming the key is protected (§4A.6).

**No default models shipped.** On first launch, the app may show an informational prompt to configure a provider before model-backed work begins, but the file explorer remains writable: creating subjects, renaming subjects, changing subject settings, and importing sessions do not require a provider. Provider configuration is accessed from Settings.

**Appearance settings:** The shell has a user-editable theme with at least accent, background, panel,
and text colors. The default is a flat neutral theme without a decorative gradient. Theme values are
local UI preferences and do not affect grading or schema behavior.

---

## 21. Failure Modes & Recovery

| Failure | Recovery |
|---|---|
| Vision misreads a diagram | Placeholder emitted; grader requests original image; notification raised |
| Question/scheme alignment drifts | Best-effort alignment + yellow flag notification |
| STT quality low | Optional confirmation step; re-record |
| Student mixes languages | Orange warning; continue |
| Student uses wrong language entirely | Red warning; student chooses re-record or proceed |
| Grader awards semantic-only match | Host validation of the grader's structured output rejects it (no second model) |
| Grader applies length penalty to unlimited section | Host validation against the section's schema policy rejects it; notification raised |
| Process killed mid-grading | Pi Durable reopens storage and resumes at the last committed Task checkpoint |
| Pi Durable Task settles as error after crash | Notification with "inspect log"; student can re-run the Task or accept partial result |
| User edits a role or schema `.md` mid-session | Takes effect on next Task invocation (fresh read) |
| Provider/API error | Notification with retry; error logged to agent log |
| Invalid schema YAML | Notification; session blocked until fixed; existing session state preserved |
| Pi Durable upgrade changes storage format | Roll forward only — rolling back may leave conversations unreadable |

---

## 22. Non-Negotiable Rules (for Coding Agents)

1. **Durable execution is Pi Durable's Harness, not a custom state machine.** Each worker is a Task phase inside the Harness.
2. **Role prompts live in Markdown files only.** Never inline into TypeScript.
3. **Schema rules live in schema `.md` files only.** Never hardcode section names, length policies, language policies, or "SPM" behaviour in code.
4. **Code that reads schemas is a generic interpreter.** It does not know what a "Bahagian" is — it only knows that a schema may define sections with policies.
5. **Pin Pi Durable exactly.** The package is experimental and its API can change without notice between releases. Upgrade only after rehearsing storage recovery.
6. **Load Pi Durable dynamically in the Electron main process, from exactly one module.** Measured cause of the original failure: CommonJS cannot reach `chord` subpath exports (`ERR_PACKAGE_PATH_NOT_EXPORTED`); static ESM import does work (§4A.5). The dynamic boundary is kept as the single seam for the pinned-version check and the upgrade rehearsal.
7. **PDF viewer is virtualized.** IntersectionObserver, prefetch margin, canvas release, render-job cancellation. Test with 40-page paper.
8. **Two PDF viewers are independent.** Do not share state.
9. **Roman-numeral sub-parts group under their parent a/b/c box.**
10. **`<b>` and `<u>` markers survive vision transcription.** They are the keyword anchors.
11. **Length policy is read from the active schema per section.** The default SPM schema states only Bahagian A carries limits; other schemas may differ. The code has no opinion.
12. **No default model hardcoded.** User must configure at least one provider before sessions can run.
13. **Every Task phase and output is logged to `agent-log.jsonl`.** No silent worker invocations.
14. **Every error surfaces as a notification AND is logged.** No swallowed exceptions.
15. **One grader, no cross-check.** Grading is performed by the grader role alone. Do not add a second model that audits, re-grades, or vetoes a grade, and do not hardcode a provider-family rule for one. The controls that replace it are deterministic: schema-driven rules, the grader's own structured evidence output, and host validation of that output before it is committed or shown.
16. **API keys never appear in the agent log.** Redact at write time.
17. **Do not infer exactly-once external effects from Pi Durable's durability guarantee.** Use idempotency keys where a write must not duplicate.
18. **Verify a primitive exists before building on it.** The grading primitive exists as `classify()` in `pi-ai@1.5.2` (§4A.3); `pi-listen@1.0.3` exists on the registry but its API is unverified (§4A.3b). Confirm the package, its version, and its API — and pin it — before writing code that depends on it. Never stub a primitive to make a phase look complete.
19. **Record spec/package conflicts in §4A, not in chat.** If measurement contradicts the spec, amend the spec first, then build. [Phase 1–2 validation](docs/foundation-validation.md) links the original evidence.
20. **The workspace shell is a file explorer.** Do not put Providers or other settings sections in the explorer navigation. Put them behind the sidebar gear icon.
21. **Subjects are local folders.** Subject and session CRUD must not be blocked by missing providers. Providers are required only when a model-backed task is invoked.
22. **Use the SPM Harness name.** Do not show "SPM Grader" or unnecessary product subtitles, phase labels, or workspace status copy in the primary shell.
23. **Avoid decorative gradients.** Use a flat theme driven by editable appearance tokens; the default theme must be neutral and configurable.

---

## 23. Phased Build Plan

Human review gates between phases.

**Phase 1 — Electron shell + file explorer + provider setup.**
Electron app skeleton (main + renderer), left panel (Subject → Session), subject settings, session creation with two PDFs. Provider configuration screen (base URL + API key + test connection + model discovery). Pi Durable dependency pinned and dynamically loaded in the main process.
*Deliverable:* create a subject, add a provider, see its models listed.
*Gate before Phase 2:* the [Pi Durable recovery spike](docs/foundation-validation.md#pi-durable-recovery) must pass (`node scripts/spike-gate.mjs`), and §4A must reflect the installed packages. Both are satisfied as of 3.1.

**Phase 2 — PDF viewer and question/scheme shell.**
PDF.js 6.5.438 virtualized question-paper viewer, lazy independent marking-scheme viewer, fixed-slot `question://` Range protocol, IntersectionObserver, canvas release, cancellation, local worker/cMaps/fonts/wasm, persisted scheme width, persisted 0–300px viewer margin (default 48px), dynamic shell sizing, and independently scrolling PDFs.
*Deliverable:* question and scheme PDFs open from explicit session slots with bounded canvas memory. **Phase 2 gate measured:** Gate 1 worker/assets/Range proof, 40-page measurements, deletion/error integration checks, and 10-pass memory evidence are documented in [Phase 1–2 validation](docs/foundation-validation.md#pdf-viewer-regression-baseline); software-rendering p95 remains open for owner hardware review. Status: awaiting owner manual gate.

**Phase 3 — Pi Durable Harness + Vision Task + section tagging.**
Open a Harness per session. Vision Task transcribes both PDFs, returns structured blocks with bounding boxes, mark allocations, section tags. Overlay renders boxes; roman numerals grouped. Schema is parsed and section policies are attached to boxes.
*Deliverable:* every mark-bearing sub-part boxed; section tags correct on a real SPM paper; session survives a process kill mid-vision.
**Phase 3 Gate 1 (probe) passed** — see §4A.18 and `docs/phase3-progress.md`. Steps 2–5 have not started; the Phase 3 deliverable above is not yet met.

**Phase 4 — Answer loop + notifications.**
Mic capture via `pi-listen` → Deepgram → transcript in box → optional Normalize → Send. Language warning bar (orange / red) driven by schema policy. Notification system wired in for STT and API errors.
*Deliverable:* answer five sub-parts by voice; transcripts appear; warnings fire per schema.

**Phase 5 — Grading Task + agent log.**
Formatter Task, Grader Task using Pi's Judge API. Judge `JudgmentRequest` built per sub-part from the schema's rubric mapping. Model routing table. Agent log panel + `agent-log.jsonl` written for every Task.
*Deliverable:* a fully answered paper produces per-sub-part scores with Judge probabilities, keyword evidence and section-policy evidence — inspectable in the log.

**Phase 6 — Post-grading overlay.**
The scheme side viewer moved to Phase 2 in v3.5. Phase 6 adds only the post-grading green/yellow/red box overlays and expandable detail; it does not rebuild the viewer.
*Deliverable:* full end-to-end flow on a real trial paper.

**Phase 7 — Schema polish + non-SPM support.**
Finalise all schemas (`spm-science`, `spm-sejarah`, `stpm-science`, `a-level-science`, `generic-keyword`); user can edit any `.md` and see behaviour change. Test with a non-SPM paper + custom schema.
*Deliverable:* swap `spm-science.md` for `generic-keyword.md` and grade a non-SPM rubric successfully.

**Phase 8 — Hardening + recovery rehearsal.**
Crash recovery rehearsal (kill mid-grading, confirm resume), key encryption, dedupe notifications, log export, memory profiling on 40-page session. Document the pinned Pi Durable version and upgrade procedure.
*Deliverable:* survives process kill mid-grading; restart resumes at last committed Task checkpoint.

---

## 24. Acceptance Criteria (v1)

- A trial SPM Paper 2 (science + Sejarah) can be loaded end-to-end from two PDFs.
- Every mark-bearing sub-part (a/b/c) has a box; roman-numeral sub-parts are grouped.
- The student can answer each box by voice in BM, EN, or mixed.
- Language warnings fire correctly per the active schema (orange mixed / red wrong-language / no warning for BM).
- Formatting normalizes filler and preserves content.
- Grading uses Pi's Judge API and awards marks only for exact/near-exact keyword matches and explicit alternatives.
- **Length penalty is applied only to sections whose schema policy specifies a limit. Bahagian B, C, and other unlimited sections in the SPM schema never receive a length penalty.**
- Post-grading overlay shows green/yellow/red per box, clickable for detail.
- Every role's behaviour changes when its MD file is edited.
- Every schema change (including length policy) changes grading behaviour without rebuild.
- User can add a provider with base URL + API key, discover models, and assign models + thinking levels per role.
- Errors surface as notifications and are logged in `agent-log.jsonl`.
- Agent log panel shows input, thinking, output, Judge probabilities, tokens, and errors per Task.
- The app remains responsive on a modest laptop with a 40-page paper loaded.
- The session survives a process kill mid-grading and resumes at the last committed Task checkpoint.
- Swapping to `generic-keyword.md` lets the app grade a non-SPM rubric-based paper.

---

**End of spec.** This document is the input to the build. If a decision turns out wrong mid-build, edit this file *first*, then re-run the affected phase — not the other way around. **Any rule that a user might reasonably want to change for STPM, A-Levels, or a university course belongs in a `.md` file, not in the spec and not in code.** The pinned Pi Durable version and recovery rehearsal notes belong in [Phase 1–2 validation](docs/foundation-validation.md#pi-durable-recovery) and must be updated before any upgrade.
