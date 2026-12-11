# Models and providers

YapExam separates provider connections from models and role assignment. Provider work is owned by main. There is no hardcoded default model, automatic provider fallback or automatic account sign-in.

## Roles and model selection

| Role | Purpose |
| --- | --- |
| Vision | Page observation, explicit manual repair reads and required visual grading |
| Grader | Text-only marking against the active marking scheme |
| Formatter | Whole-paper structuring (Stage 2) and explicit answer normalization |

Subject override takes precedence over the global assignment; Use global removes the override. Unassigned roles remain unassigned. The shared model picker can assign existing roles; a click-drag-release does not select a model. Thinking settings are separate from model identity; preserve the provider's default when no override is set. Display known incompatibility or missing connection; do not infer missing capabilities.

Source: [ModelPicker.tsx](../src/app/renderer/ui/ModelPicker.tsx), [model-selection.ts](../src/app/renderer/ui/model-selection.ts), [role-resolution.ts](../src/app/main/analysis/role-resolution.ts).

## Provider kinds

**Custom API-compatible:** configure name, endpoint, secret and models. Explicit discovery uses the compatible /models endpoint; manual IDs are supported. Do not follow redirects, expose raw response bodies or assume image capability from an unrelated model. The custom provider picker shows its own models, not the entire native catalog.

**ChatGPT connection:** explicit account sign-in, refresh, reconnect and disconnect; the fixed-origin Responses transport is separate from arbitrary custom endpoints. The account-scoped catalog and entitlement govern selectable models. Image grading is allowed only when the exact account-listed Responses model matches pinned image-capable metadata. Unknown/text-only visual routes fail closed. Do not imply that all subscriptions/models are eligible. Start/Continue/Retry check account readiness without silently refreshing through analysis admission.

**Pi-native providers:** the pinned factory inventory is available for display without resolving credentials or making requests. OpenRouter retains its explicit API-key/text Formatter route. Native OpenAI accepts only an explicitly entered `sk-` API key and exposes the Vision, Grader and Formatter roles through the pinned Pi Responses transport, including manual repair, image grading and Practice through the same callers. Both require protected OS storage, a connected local identity, an explicitly refreshed account model list intersected with exact pinned chat-model metadata, supported preset thinking and known input capabilities. Catalog access is not proof of successful inference or entitlement; unlisted or expired models fail closed. Native OAuth, Codex and other unaudited modes remain blocked; the existing ChatGPT connection is separate and unchanged.

### Native OpenAI audit (Pi AI 1.8.0)

- The `openai` factory declares `https://api.openai.com/v1`, the Responses API and a separate classifier API. The explicit key helper prompts for a stored credential and otherwise resolves environment keys; YapExam denies ambient auth context, strips sibling OAuth registration and validates the key prefix because the SDK distinguishes direct subscription tokens by the absence of `sk-`. The fixed `/v1/models` catalog request uses that exact stored key, refuses redirects, and intersects returned IDs with pinned Responses models. Classifiers and unknown models never enter the selectable catalog. A local generation-scoped lease is invalidated by reconnect/disconnect; secrets remain in protected main-owned storage.
- The Responses SDK exposes a fetch injection hook, `maxRetries: 0`, abort signals, and terminal events. YapExam checks the fixed `/v1/responses` POST, exact model and bearer, tool-free inputs, token/byte limits and `store: false`; it reconstructs outbound headers to avoid SDK/ambient identity headers, refuses redirects/repeated dispatch, and checks completed model identity, terminal usage and output. Responses that report an ID different from the requested model (including an unverified alias resolution) are refused. Uncertain native transport failures are not automatically replayed by page analysis. Existing graders and formatters retain durable admission and validation. Native inference is explicitly blocked when the QA guard is enabled; no new accounting route is claimed.
- The pinned `openai-chatgpt` OAuth code declares dynamic public-client registration with an installation UUID, PKCE S256, nonce, state, a loopback callback, direct-resource and offline-access scopes, token exchange/refresh at `auth.openai.com` and a bearer credential for `api.openai.com/v1`. However it reads an ambient callback bind host, uses global fetch for token exchange without redirect refusal or injected boundary, checks ID-token presence rather than validated account/audience identity, and does not establish YapExam-specific permitted client use or entitlement. Do not enable it on the basis of factory metadata. The separate `openai-codex` factory uses a different subscription backend and is out of scope. No real login, credentials, profile or provider requests were used for this audit.

Source: [provider-service.ts](../src/app/main/provider-service.ts), [provider-store.ts](../src/app/main/provider-store.ts), [chatgpt-plan-service.ts](../src/app/main/chatgpt-plan-service.ts), [chatgpt-plan-transport.ts](../src/app/main/chatgpt-plan-transport.ts), [pi-native-service.ts](../src/app/main/pi-native-service.ts).

## Credentials and speech

Main stores keys through Electron async safeStorage; summaries expose presence/status only. Blank key updates retain the existing key. Weak Linux basic_text storage is disclosed where permitted; routes requiring protected OS storage must refuse unavailable protection. Never send secrets to the renderer, logs, manifests or benchmark reports. Do not inspect real credential blobs or active profiles for offline tests.

Deepgram is a separately configured speech-to-text connection, not an LLM role. Test/recording actions are explicit. Main owns the authenticated bounded transport and microphone session lifecycle; language follows the active answer schema. Speech availability does not prevent typing or local PDF use.

Source: [safe-storage.ts](../src/app/main/safe-storage.ts), [chatgpt-plan-auth.ts](../src/app/main/chatgpt-plan-auth.ts), [pi-native-credentials.ts](../src/app/main/pi-native-credentials.ts), [Deepgram stream](../src/app/main/voice/deepgram-stream.ts).

## QA guard

[qa-budget.ts](../src/app/main/qa-budget.ts) provides opt-in, main-owned campaign accounting at the actual outbound transport boundary. For authorized live QA use a fresh isolated profile, exact-route binding, durable reservation before dispatch, request ceiling/deadline, and sticky stop on guard-defined transport/status failures. Never reset the stop latch, refund uncertain requests, reuse an uncertain receipt, circumvent the configured guard or switch providers to finish a campaign.

Request counts and estimated credit/cost are different measures; a nominal request ceiling is not a monetary guarantee. Live testing requires separate owner authorization, appropriate source/scope review, exact build and prompt binding, and a documented stop policy. Offline tests use synthetic or loopback transports only.
