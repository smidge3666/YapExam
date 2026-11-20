# Model providers

Spec §20. Phase 1 implements configuration, testing, discovery, and per-role
routing. It implements **no model calls** — nothing in Phase 1 sends a prompt.

## Principles

1. **No provider is hardcoded.** No OpenAI, Anthropic, or Ollama default exists
   anywhere in the code. The user adds every provider.
2. **No default model.** Every role starts unassigned. An unassigned role is a
   visible gap (spec §22.12).
3. **The key never leaves main.** The renderer sees `hasKey: boolean` and
   nothing else.
4. **Discovery is not persistence.** A test-connection result is shown, not
   stored. Only an explicit save persists a provider.

## Provider record

`providers.json` — metadata only:

```jsonc
{
  "version": 1,
  "providers": [
    {
      "id": "a1b2...",
      "label": "OpenRouter",
      "baseUrl": "https://openrouter.ai/api/v1",
      "hasKey": true,
      "thinkingLevelMap": {
        "off": null,
        "low": "low",
        "medium": "medium",
        "high": "high"
      },
      "createdAt": "…",
      "updatedAt": "…",
      "lastDiscovery": { "at": "…", "ok": true, "modelCount": 312 }
    }
  ]
}
```

The key lives in `keys/<providerId>.bin` as a `safeStorage` blob. One file per
provider: deleting a provider is one unlink, and a corrupt key never blocks the
metadata.

## Key handling

| Rule | Implementation |
|---|---|
| Encrypted at rest | `safeStorage.encryptStringAsync()` (async API only — the sync one is deprecated in Electron 45). |
| Honest about weak storage | `getSelectedStorageBackend() === "basic_text"` → `SafeStorageInfo.weak = true` → UI warning. §4A.6. |
| Key rotation | `decryptStringAsync()` returns `shouldReEncrypt`; when true, the key is re-encrypted on next save. |
| Never logged | The logger redacts any value matching `/^sk-[A-Za-z0-9_\-]{8,}$/` and any field named `apiKey`/`key`/`authorization`. |
| Never sent to renderer | No channel returns a key. `ProviderSummary` has `hasKey` only. |
| Never in an error | Provider errors are classified into `ProviderErrorKind`; the raw response body is never surfaced, because a 401 body can echo the key. |
| Leave-unchanged | `ProviderInput.apiKey === null` on update keeps the stored key. The renderer cannot resend what it does not have. |

## Test connection & discovery

Runs in main. `GET <baseUrl>/models` with `Authorization: Bearer <key>`.

- **Timeout:** 15 s, aborted with `AbortController`.
- **Redirects:** not followed. A redirect on a discovery call is a misconfigured
  base URL, and following it would send the key to an unvetted host.
- **Response:** parsed as OpenAI-compatible `{ data: [{ id, owned_by, ... }] }`.
  Anything else → `bad_response` with a message saying the endpoint is not
  OpenAI-compatible.
- **Classification:**

| Status | Kind | Retryable |
|---|---|---|
| 401 / 403 | `unauthorized` | no |
| 429 | `rate_limited` | yes |
| 5xx | `server` | yes |
| Network/DNS | `network` | yes |
| Timeout | `timeout` | yes |
| 200 but unparseable | `bad_response` | no |
| 404 | `unsupported` | no |

- **Metadata:** `context_length` / `context_window` and `architecture.input_modalities`
  are read when present. Both are optional in the wild; absence yields `null`
  and `[]`, and the UI shows "unknown" rather than guessing.

## Manual model IDs

Discovery is optional. A user can type a model ID directly, because many
OpenAI-compatible endpoints do not implement `/models` (local llama.cpp, some
corporate gateways). A manual ID is stored in the routing table exactly like a
discovered one; nothing downstream distinguishes them.

## Settings navigation

Settings has one persistent top navigation bar with three Phase 1 tabs:

- **Appearance** — local accent, background, panel, text, and muted colors.
- **Providers** — provider metadata, encrypted key, connection test, and discovery.
- **Models** — assign discovered/manual models to the Vision, Formatter, Grader,
  and Checker roles via a **global role assignment** with an optional
  **per-subject override**. These selections are stored for later routing but do
  not invoke models in Phase 1.

There is no Team tab in Phase 1. The navigation remains visible while switching
tabs; Providers is not rendered as a separate page that drops the Settings shell.

## Per-model thinking policy

Thinking is configured per discovered model, not once for an entire provider.
Each model has a dropdown:

- **Use reported** — use the reported provider/model capability map.
- **Custom** — expand the app levels (`off`, `minimal`, `low`, `medium`, `high`,
  `xhigh`, `max`). Each level has an enabled checkbox and a provider-specific
  value field.

Phase 1 stores these settings only. It does not call a model or translate the
values into a request. A model-specific setting overrides the provider-level
legacy map when Phase 5 builds a request.

## Universal role routing and subject model selections

Role assignments are universal across subjects. The Models settings page has one
role table for Vision, Formatter, Grader, and Checker. Each row has separate
Model ID and Thinking level dropdowns; the selected thinking level is persisted
with that universal role assignment.

A subject's `＋` action adds a curated model selection using two dropdowns:

1. **Model ID** — a discovered model from a configured provider.
2. **Thinking level** — one of the app thinking levels.

The subject selection stores provider ID, model ID, and thinking level. It can
then be selected in the universal role table. There are no free-text display-name
or model-ID fields for this flow.

## Per-role routing

### Role resolution: subject override, else global

This is the **one** rule that decides which model runs a role. It applies to
every role (vision, formatter, grader, checker) and to every model-backed task:

```
effectiveModel(role, subject) =
    subject.roleOverrides[role]     if that override is set
    else roleRouting[role]          // the global assignment
```

Or in words: **the subject's override if set, else the global assignment.**
There is no third fallback and **no default model anywhere** (spec §22.12) — if
neither is set, the role is unassigned, model-backed work for that role is
unavailable, and the UI says so instead of silently choosing something.

The control that sets it is a per-subject override with an explicit
**"Use global (default)"** option. Choosing that option clears the override; it
does not copy the global value into the subject, so a later change to the global
assignment still reaches that subject.

| Subject override | Global assignment | Effective |
|---|---|---|
| set | any | the subject's override |
| "Use global (default)" | set | the global assignment |
| "Use global (default)" | unset | **unassigned** — the role cannot run |

The resolution happens in main, at task-invocation time, not at save time and
not in the renderer: a global assignment changed mid-session takes effect on the
next task without touching any subject.

**This is configuration only.** Phase 1 stores it and calls no model. Nothing
here selects a model implicitly.

### Per-role fields

| Field | Notes |
|---|---|
| Provider | Any configured provider. |
| Model | From discovery, or typed. |
| Thinking | `preset` (off/minimal/low/medium/high/xhigh/max — pi-ai's union) or `custom` JSON. |
| Temperature | Optional; `null` = provider default. |
| Max output tokens | Optional; `null` = provider default. |

**Thinking levels are mapped per provider (spec §20).** Each provider record
carries a `thinkingLevelMap` from the app's level names to that provider's own
values. A role stores a level *name*; the value is resolved through the map of
the provider that role's model belongs to.

- The shape is pi-ai's `Model.thinkingLevelMap` — `Partial<Record<level, string | null>>` —
  so the map can be handed to the model catalog unchanged in Phase 5.
- An **absent** key means "use the provider's default for this level".
- A **`null`** value means "this provider does not support this level". Assigning
  such a level to a role is rejected at save time with a message naming the
  provider, rather than failing later at request time.
- The map is edited on the provider screen, not the subject screen, because it
  describes the provider's vocabulary, not the subject's preference.

**`custom` thinking is a JSON string.** It is provider-specific (Anthropic
budget tokens, OpenAI reasoning effort, an arbitrary blob). Stored as text and
validated in main on save; an invalid value is rejected with a message rather
than crashing a structured clone. `custom` bypasses the map entirely — it is the
escape hatch for a provider whose vocabulary the map does not cover.

### Image-input capability

Some endpoints report `architecture.input_modalities`; many do not. When the
vision role resolves to a model:

- discovery says the model accepts `image` → proceed;
- discovery positively says it does **not** → **warn** in the UI (a warning, not
  a block — the report may be wrong);
- discovery says nothing (`[]` or no metadata) → **allow**, because "unknown" is
  not "incapable" and most OpenAI-compatible gateways omit the field.

The first analysis attempt is the real test; a model that rejects image content
produces the same classified error a 400 would.

**Checker/grader family separation (spec §22.15).** Phase 1 does not enforce it —
there are no model calls to route yet. The routing table records the provider
for each role, so the check is a comparison of two `providerId`s when Phase 5
needs it. Noting it here so it is not forgotten.

## Settings access

Providers are accessed from the Settings gear at the bottom of the sidebar. They
are not part of the file-explorer navigation. Subjects and sessions are local
folders and can be created without a provider; provider configuration is needed
when model-backed tasks are invoked.
