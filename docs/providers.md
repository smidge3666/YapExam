# Models and providers

YapExam separates provider connections from models and role assignment. Provider work is owned by main. There is no hardcoded default model, automatic provider fallback or automatic account sign-in.

## Roles and model selection

| Role | Purpose |
| --- | --- |
| Vision | Page observation, explicit manual repair reads and required visual grading |
| Grader | Text-only marking against the active marking scheme |
| Formatter | Whole-paper structuring (Stage 2), explicit answer normalization and automatic paper dictation formatting |

Subject override takes precedence over the global assignment; Use global removes the override. Unassigned roles remain unassigned. The shared model picker can assign existing roles; a click-drag-release does not select a model. Thinking settings are separate from model identity; preserve the provider's default when no override is set. Display known incompatibility or missing connection; do not infer missing capabilities.

Source: [ModelPicker.tsx](../src/app/renderer/ui/ModelPicker.tsx), [model-selection.ts](../src/app/renderer/ui/model-selection.ts), [role-resolution.ts](../src/app/main/analysis/role-resolution.ts).

## Provider kinds

**Custom API-compatible:** configure name, endpoint, secret and models. Explicit discovery uses the compatible /models endpoint; manual IDs are supported. Do not follow redirects, expose raw response bodies or assume image capability from an unrelated model. The custom provider picker shows its own models, not the entire native catalog.

**Pi-native providers:** the pinned Pi 1.8.0 runtime supports 37 chat providers with explicit API-key and/or OAuth connections. OpenAI offers its API key and Sign in with ChatGPT; OpenAI Codex is a separate Pi provider. Provider-specific authentication labels and prompts come from Pi. Main brokers browser opening, prompts, cancellation and reconnect. OAuth refresh is handled by Pi with credential-store locking; ambient environment credentials are denied. A failed refresh or OAuth HTTP 401 requires reconnect. A stable bare installation UUID is stored in the native auth directory; the old ChatGPT Plan host UUID is migrated read-only when valid. Disconnect removes the local credential, not a remote authorization grant. Native credentials require protected OS key storage and private credential files (0600 where supported). The shared transport admits one model request with no SDK retries or redirects, checks model image capability, bounds responses, clamps configured output-token limits to the selected model maximum, and rejects credential echoes. Each provider exposes its built-in model catalog without account discovery or a manual catalog refresh. A catalog entry does not establish subscription entitlement; a rejected request must surface an actionable error. Vision, visual grading and image-based repair require the selected model's image capability; text grading and Formatter require a compatible text model. Explicitly reassign any saved role that references a retired ChatGPT Plan connection; existing role settings are preserved. Five cloud/environment providers (Amazon Bedrock, Azure, Cloudflare AI Gateway, Cloudflare Workers AI and Google Vertex) are deferred; Azure-compatible endpoints can use Custom Provider. Typesafe has no chat models.

Source: [provider-service.ts](../src/app/main/provider-service.ts), [provider-store.ts](../src/app/main/provider-store.ts), [pi-native-service.ts](../src/app/main/pi-native-service.ts), [pi-native-transport.ts](../src/app/main/pi-native-transport.ts), [pi-native-inventory.ts](../src/app/main/pi-native-inventory.ts).

On Android, the loopback listener remains alive during browser sign-in. A GET callback matching the active browser authorization's listener, exact path, unique state and a single code or error requests a return to the existing app activity; Pi still validates the callback and performs the token exchange. Paused requests are delivered on resume or after a bounded 1,250 ms grace window, whichever happens first, without duplicate dispatch. For matching HTML completion/error responses, the loopback bridge also attempts a browser-driven, package-bound `yapexam://oauth-return` navigation and provides a Return to YapExam link if the browser declines the automatic navigation. The return intent carries no query, state, code or credential; MainActivity strips incoming browser data and extras before passing the intent to Capacitor. The response is not cached and sends no referrer. The browser success page alone is not evidence of a connected provider: the token exchange and protected credential commit must also succeed. Native diagnostics contain only operation stages, numeric HTTP statuses, counts, lifecycle/match flags and HTTP exception class names, never URLs, paths, query data, authorization codes, headers, bodies, credentials or exception messages.

The pinned direct OpenAI (Sign in with ChatGPT) flow and OpenAI Codex are distinct. Direct OpenAI uses `127.0.0.1` and does not use Codex JWT decoding. The mobile-only Codex bundle transform normalizes URL-safe base64, restores padding and decodes UTF-8 before parsing JWT claims; malformed payloads still fail closed. The direct OpenAI login, local synthetic token exchange, protected commit and rejected reconnect preservation have now been verified together on API 37, including WebView reopen; live acceptance remains unverified. See the measured evidence in [testing](testing.md).

## Credentials and speech

Main stores keys through Electron async safeStorage; summaries expose presence/status only. Blank Custom Provider key updates retain the existing key. Native API-key entry trims surrounding whitespace, rejects empty keys, internal whitespace and control characters, and accepts at most 16,384 characters after trimming. Weak Linux basic_text storage is disclosed where permitted; routes requiring protected OS storage must refuse unavailable protection. Never send secrets to the renderer, logs, manifests or benchmark reports. Do not inspect real credential blobs or active profiles for offline tests.

Deepgram is a separately configured speech-to-text connection, not an LLM role. Test/recording actions are explicit. Main owns the authenticated bounded transport and microphone session lifecycle; language follows the active answer schema. Paper dictation keeps a session-scoped live WebSocket warm between holds: idle frames are dropped locally and only KeepAlive messages are sent every five seconds (no idle PCM); Finalize cuts utterances without closing the socket, with FIFO result routing and a bounded drain. After 180 seconds idle the connection sleeps; paper departure, window blur/hide, device loss and close release microphone tracks. Microphone permission, device and renderer PCM faults produce a redacted warning; normal sleep/departure does not. A new recording requested during close waits for the existing lease to drain and starts only if still wanted. Capture and Formatter have independent exclusive leases so formatting can run while the microphone is warm or streaming; capture alone locks Deepgram credential edits. Practice continues to use the single-take transport. Speech availability does not prevent typing or local PDF use.

Source: [safe-storage.ts](../src/app/main/safe-storage.ts), [pi-native-credentials.ts](../src/app/main/pi-native-credentials.ts), [pi-native-interaction.ts](../src/app/main/pi-native-interaction.ts), [Deepgram stream](../src/app/main/voice/deepgram-stream.ts).

## QA guard

[qa-budget.ts](../src/app/main/qa-budget.ts) provides opt-in, main-owned campaign accounting at the actual outbound transport boundary. For authorized live QA use a fresh isolated profile, exact-route binding, durable reservation before dispatch, request ceiling/deadline, and sticky stop on guard-defined transport/status failures. Never reset the stop latch, refund uncertain requests, reuse an uncertain receipt, circumvent the configured guard or switch providers to finish a campaign.

The guard admits the explicitly configured Custom Provider transport only; native Pi model requests are blocked before authentication or dispatch while the guard is enabled.

Request counts and estimated credit/cost are different measures; a nominal request ceiling is not a monetary guarantee. Live testing requires separate owner authorization, appropriate source/scope review, exact build and prompt binding, and a documented stop policy. Offline tests use synthetic or loopback transports only.
