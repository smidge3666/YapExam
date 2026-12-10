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

**Pi-native providers:** the pinned factory inventory is available for display without resolving credentials or making requests. The implemented native route is limited to explicit OpenRouter API-key authentication and text Formatter, with an explicitly refreshed catalog admitted against pinned models. Other native OAuth/key/cloud modes and native Vision/Grader/repair remain blocked. Do not treat inventory entries as working provider connections. ChatGPT uses its own connection rather than the separate blocked Codex route.

Source: [provider-service.ts](../src/app/main/provider-service.ts), [provider-store.ts](../src/app/main/provider-store.ts), [chatgpt-plan-service.ts](../src/app/main/chatgpt-plan-service.ts), [chatgpt-plan-transport.ts](../src/app/main/chatgpt-plan-transport.ts), [pi-native-service.ts](../src/app/main/pi-native-service.ts).

## Credentials and speech

Main stores keys through Electron async safeStorage; summaries expose presence/status only. Blank key updates retain the existing key. Weak Linux basic_text storage is disclosed where permitted; routes requiring protected OS storage must refuse unavailable protection. Never send secrets to the renderer, logs, manifests or benchmark reports. Do not inspect real credential blobs or active profiles for offline tests.

Deepgram is a separately configured speech-to-text connection, not an LLM role. Test/recording actions are explicit. Main owns the authenticated bounded transport and microphone session lifecycle; language follows the active answer schema. Speech availability does not prevent typing or local PDF use.

Source: [safe-storage.ts](../src/app/main/safe-storage.ts), [chatgpt-plan-auth.ts](../src/app/main/chatgpt-plan-auth.ts), [pi-native-credentials.ts](../src/app/main/pi-native-credentials.ts), [Deepgram stream](../src/app/main/voice/deepgram-stream.ts).

## QA guard

[qa-budget.ts](../src/app/main/qa-budget.ts) provides opt-in, main-owned campaign accounting at the actual outbound transport boundary. For authorized live QA use a fresh isolated profile, exact-route binding, durable reservation before dispatch, request ceiling/deadline, and sticky stop on guard-defined transport/status failures. Never reset the stop latch, refund uncertain requests, reuse an uncertain receipt, circumvent the configured guard or switch providers to finish a campaign.

Request counts and estimated credit/cost are different measures; a nominal request ceiling is not a monetary guarantee. Live testing requires separate owner authorization, appropriate source/scope review, exact build and prompt binding, and a documented stop policy. Offline tests use synthetic or loopback transports only.
