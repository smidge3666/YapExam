# Gate 1 — current assignments and high-thinking probe

**Overall: still NO-GO. Audited scheme bold anchors now pass on these samples.**
Gate 2 has not started. No application feature or dependency changes.

> **Annotated 2026-11-23 (docs/doc-map.md §2 — evidence is annotated, not rewritten).** This
> report records the **four-role** configuration in force at this commit, including a `checker`
> role. The dual-model cross-checking architecture was **removed** at spec **v4.18** (owner
> decision [`handoff/decisions.md`](handoff/decisions.md) §32): grading rests on the grader role
> alone and the role vocabulary is now three. The measurements below are unaffected — they are
> about the **vision** model's high-thinking behaviour — but the `Checker` row is history, not a
> current setting, and re-reading it as today's routing would mislead.

## Configuration and method

Read current saved roles (all high):

| Role | Model |
|---|---|
| Vision | `asai/gpt-6.1-sol` |
| Checker | `asai/claude-opus-5.5` |
| Grader | `asai/deepseek-v4.1-flash-1017` |
| Formatter | `asai/kimi-k2.7` |

All use the owner's saved OpenAI-compatible endpoint. Keys remain in a throwaway
host process; nothing is sent to an app renderer. Saved settings not modified.

Unlike previous probes, this uses pinned **pi-ai 1.5.2** `createProvider`,
`createModels`, `openAICompletionsApi` and `completeSimple`, with a host credential
resolver and user-configured base URL. No custom HTTP model adapter is required
for these measured calls. Learn's corresponding pattern was inspected, not copied.
See `docs/learnharness-reference.md`.

The probe retained the same vision Markdown prompt and real-page rasterisations,
1024/1600 long-edge, max 16,000 tokens, streaming, client retries disabled. It
removed explicit temperature 0: saved temperature is null, and no reasoning-model
sampling assumption was imposed. Thus this is **not a model-only controlled
comparison** with the earlier no-effort/temperature-0 requests.

A capability hypothesis `reasoning: true` was explicitly supplied to the temporary
pi-ai model object to test the owner's high preference. Saved discovery has no
reasoning capability/map metadata. This hypothesis was not persisted as a fact.
`getSupportedThinkingLevels` and `clampThinkingLevel` then keep high. A boolean
reasoning=false would silently suppress it; a role dropdown alone proves nothing.
No new default model, thinking map or hardcoded app routing was introduced.

`onPayload` saves only model, effort field, token cap and image count; transport
response clones preserve raw SSE locally. Captured request summaries show
**reasoning_effort: high** for every high call and absent effort for controls.
The credential and page image bytes are not included in those summaries.

## Thinking-setting verification — evidence and limits

All high/omitted-effort calls below returned HTTP 200. Diagnostic text task was a
small arithmetic problem, **not grading/checking/formatting a student's answer**.
No future-role Task or pipeline was built. All six diagnostic answers gave 158,
the correct result.

| Assigned model | High evidence | Omitted-effort control | Conclusion |
|---|---|---|---|
| GPT vision | high sent; 22–180 thinking characters on tested image pages; reasoning-token breakdown absent | same Biologi p2: no thinking block | Request transmission verified, returned thinking field observed; internal high budget not provable |
| Opus checker | high sent; 0 returned thinking chars, no reasoning breakdown; 12.887 s | 0 thinking chars; 10.264 s | HTTP acceptance only; high-vs-default effect **unverified** |
| DeepSeek grader | high sent; 334 reasoning tokens, 835 thinking chars; 2.382 s | 0 reasoning tokens/chars; 1.165 s | Reasoning activation observed in this pair; exact internal high budget unverified |
| Kimi formatter | high sent; 301 reasoning tokens, 711 thinking chars; 9.125 s | 325 reasoning tokens, 751 thinking chars; 11.562 s | Reasoning present in both; omission does not disable provider default; high effort distinction **unverified** |

“Omitted-effort” is not a guaranteed explicit upstream off setting. No repeatable
latency claim or reasoning-strength ranking follows from one diagnostic pair.
Client payload and response fields cannot establish that the gateway used the
named upstream model or the requested internal computation budget. Do not report
all four settings as fully working merely because the server accepted the JSON.

## Vision calls: raw metrics

| Sample (physical PDF index) | Edge | Setting | Seconds | Input / output tokens |
|---|---:|---|---:|---:|
| Biologi scheme p2 | 1600 | high | 22.921 | 6742 / 863 |
| Biologi scheme p2 | 1024 | high | 31.419 | 5590 / 1184 |
| Biologi scheme p2 | 1600 | omitted effort | 18.089 | 6742 / 612 |
| Sejarah scanned scheme p2 | 1600 | high | 64.565 | 6742 / 2800 |
| Sejarah scanned scheme p2 | 1024 | high | 74.578 | 5590 / 2839 |
| Biologi question p2 | 1600 | high | 32.025 | 6862 / 1013 |
| Biologi question p2 | 1024 | high | 36.974 | 5666 / 1053 |
| Biologi scheme cover p1 | 1600 | high | 19.727 | 6802 / 684 |
| Biologi scheme cover p1 | 1024 | high | 19.027 | 5628 / 645 |

9/9 image calls returned nonempty JSON at HTTP 200. No cost was returned. pi-ai's
model cost slots were zero solely to satisfy the temporary model shape; normalized
zero is **not free usage** (`totalFromProvider: false`). Dollar cost is unavailable.

For the six high content-page calls (not cover/control), mean latency 43.747 s;
40 scanned pages extrapolate to **29.2 minutes sequentially**. This is sample
arithmetic excluding schemes, retries and commits, not a reliable session SLA.
40-page dollar projection unavailable. Digital structure calls not measured.

## Bold anchors: sample pass, not paper-wide certification

Same manually audited body scopes as earlier reports; no document furniture in
the anchor denominator. Ground truth: Biologi `dua`, `two` (2 spans); Sejarah
`Nyatakan dua undang-undang bertulis tersebut.`, `Jelaskan perkara yang terkandung
dalam 1 (a)`, `Hukum Kanun Melaka` under (b) (3 spans).

| Path/sample | Correct exact bold spans | Invented bold/underline spans in audited body scope |
|---|---:|---:|
| GPT high, Biologi scheme 1024 | 2/2 | 0 |
| GPT high, Biologi scheme 1600 | 2/2 | 0 |
| GPT omitted effort, Biologi scheme 1600 | 2/2 | 0 |
| GPT high, scanned Sejarah 1024 | 3/3 | 0 |
| GPT high, scanned Sejarah 1600 | 3/3 | 0 |
| Previous native Biologi item extraction (not rerun) | 2/2 | 0 |

Other bold structural labels/mark numerals are returned on Sejarah; those were
not audited comprehensively and are not claimed as verified grading anchors.
This clears the owner's bold requirement **on these two pages only**, not on all
papers. Additional true keyword-anchor and underline samples remain appropriate.

## Remaining failures and gaps

- Cover headings with visible underlining are returned without `<u>` markers at
  both resolutions. This cover is not an answer rubric, but it demonstrates that
  general underline preservation is still not satisfied. Native underline
  detector remains unbuilt/unvalidated; do not silently call that path complete.
- The annotated 1600 question page tightly encloses question text and the whole
  plant, and includes literal `<figure id="fig-1"/>` in a transcript block.
  However **0/2 text boxes include the distant mark labels**. It returns document
  furniture as blocks, gives `(c)(i)` a separate block, and leaves captions and
  introductory text as separate blocks. It is not the required grouped overlay.
- Question p2 high includes numeric marks 2/1 and both printed BM/English labels.
  Scheme p2 preserves 2/2/1 aggregate cells and `BAHAGIAN A`/`SOALAN 1`; multiple
  header lines may be merged inside markup, so a canonical raw-heading field
  still needs an explicit contract. The text body is not a complete validated
  common digital/scanned structured output.
- No tested question page has a section heading; question-heading test still
  outstanding. Cross-page stitching not built (Gate 1 has no Harness).
- Single-rectangle/include-marks/exclude-answer-lines conflict still requires the
  owner to approve disjoint regions or an exception for distant marks labels.
- Original prompt remains unchanged for comparability; a revised prompt/output
  contract is not an implemented or measured solution yet.

## Learn reference and initialization amendment

Learn's model/provider injection and reasoning forwarding are useful references.
Its PDF reader generates a selective teaching brief, not an exact scheme
transcript, so it is not a drop-in replacement. Its inline instructions/native
canvas assumptions must not override SPM's Markdown/security/dependency rules.
Root license is AGPLv3; no substantive source copied.

Owner requests reading/initializing both PDFs at new-session creation. Recorded
in master-spec.md v4.2 **before implementation**. This supersedes the prompt's
“analysis never automatic” for initial creation; local CRUD remains available
without providers and initialization then shows a blocked reason. Explicit
re-run, Stop/resume and no automatic paid reanalysis on every open remain the
intended constraints. Replacement/existing-session lifecycle details await Gate 2.
No lifecycle code was built during this probe.

## Local raw attachments

- Script: `tmp/probe/pi-probe.mjs`; diagnostic text: `tmp/probe/diagnostic-prompt.md`
- Full response/usage/payload summaries: `tmp/probe/raw/gpt-*` and
  `tmp/probe/raw/new-*-diagnostic.*` (`.sse.txt`, `.pi-result.json`, `.content.txt`,
  `.request-summary.json`, `.metrics.json`). No raw reasoning pasted in this doc.
- Nine annotated PNGs: `tmp/probe/annotated/gpt-*.png`.
- All files above gitignored; no real PDFs/images/raw responses committed.

## Subsequent owner clarification (v4.3)

Owner selected option 2: distant marks labels need not be enclosed; marks remain
metadata. Cover/header underlines are not grading anchors and no longer block
acceptance; scheme-body bold is the priority. Actual answer-scheme-body underlines
remain in scope. The observations below retain the original gate decision for
provenance, not as a claim those superseded criteria still block progress.
Grouping and full question/own-diagram coverage still need revised validation.

## Gate decision and validation (at time of probe)

**Overall NO-GO:** bold sample results now meet the requested criterion, but
underline preservation and grouped geometry still fail/remain unresolved. Need
owner geometry decision, revised editable output contract and remaining native/
question-heading checks before a defensible Gate 1 pass. Do not jump to Gate 2.

`npm test` PASS (30 tests), `npm run typecheck` PASS, `npm run build` PASS.
No application/dependency/CSP changes; no smoke/leak rerun (probe/docs only).
