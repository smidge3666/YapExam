# LearnHarness — owner-approved source reference

SPM Harness is heavily inspired by LearnHarness. The owner explicitly authorized
consulting its open-source code for agent setup. Local checkout: `~/Projects/Learn`
(`/home/psyop/Projects/Learn` on this host). This is a reference, not a runtime
path or dependency. Do not modify the reference checkout while inspecting it.

Inspected revision: `af2e5437f20691019f97d63686d83762f5e13d00`.

## Useful entry points

- `src/agent/models.ts`: one model/stream factory, resolved provider/model/thinking
  inputs, provider-source injection, per-operation custom-provider revalidation.
  It forwards `reasoning` to `streamSimple`; unset preferences and clamping are
  explicit. SPM must not adopt its default-thinking order or image-capability
  overrides without its own decision and measurements.
- `src/server/custom-provider.ts`: `createProvider`/`createModels` custom endpoint
  registration, main/server-held credential resolver, per-model base URL,
  reasoning capability metadata and `openai-completions` adapter. Its comments
  correctly distinguish `reasoning: true` from a UI thinking selection: without
  reasoning capability, a client may clamp requested high to off. Do not infer
  capability from a model-name string.
- `src/agent/subagents/pdf-reader.ts`: triage first, bounded extraction/rendering,
  rendered images placed directly in the reading agent's context, injected engine
  thinking forwarded per call, usage accounting and unread-finish guard. Its
  deliverable is a teaching brief, **not** exact formatting-anchor transcription;
  its selective reading strategy cannot substitute for full per-page scheme
  initialization in SPM. Native canvas is not automatically approved for SPM.
- `components/sidebar.tsx` (shell, not agent): the sidebar the SPM shell was restyled
  from — session rows (title over a mono meta line), a `SESSIONS` heading with a
  search field, and a three-segment kind filter. SPM adopted the layout, type ramp
  and palette but **dropped the kind filter** (decisions §31.2) because only one kind
  of session exists, and **reserved** the Practice row instead of building it.
- `components/settings/agent-section.tsx` (`segmentRow`, `saveSegment`,
  `deleteSegment`): the prompt-segment editor pattern SPM's Settings → Schemas copies
  — one editor open at a time, a read-only source view opposite the editable text, a
  `Save` that is inert until the draft differs from disk, `Delete` only where a file
  can be deleted, and a quiet inline confirmation (never a file path in the status).
  Its source files under `src/agent/prompts/` (a title, then plain English prose per
  fragment) are the model for how SPM's bundled schema `.md` files are written.

These are design references. Installed SPM package types and measured behavior
remain authoritative; Learn's dependencies and security model may differ.
SPM prompts remain Markdown files, not Learn's inline instruction strings.

## License and reuse

The inspected checkout's root `LICENSE` is **GNU Affero General Public License v3**,
not a permissive license. The owner permits source reuse, but that does not remove
upstream notice/source/license obligations. Before copying/adapting substantive
code, preserve provenance and notices and establish compatible licensing and
source-distribution obligations (including relevant network-use provisions).
The owner subsequently confirmed they intend to share SPM's source and accept
this copyleft reuse direction. This resolves the owner's distribution-intent
question, not the need to preserve upstream notices, provenance and applicable
license/source obligations for any actual reuse.
No substantive Learn source was copied in this probe; patterns were inspected.
Do not copy credentials, local settings, logs, user PDFs or private data.

## Owner lifecycle amendment

The owner now wants both PDFs initialized/read at new-session creation. This
supersedes the original prompt's separate initial Analyze action. Record that
workflow in SPM's own spec, keep local CRUD provider-independent, and visibly
block initialization when prerequisites are unavailable. No future-role execution
is authorized by “initialize both”. Bold anchors must work before Gate 2.
