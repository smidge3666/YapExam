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

## Per-role routing

| Field | Notes |
|---|---|
| Provider | Any configured provider. |
| Model | From discovery, or typed. |
| Thinking | `preset` (off/minimal/low/medium/high/xhigh/max — pi-ai's union) or `custom` JSON. |
| Temperature | Optional; `null` = provider default. |
| Max output tokens | Optional; `null` = provider default. |

**Thinking levels are stored verbatim, not mapped.** Spec §20 says presets are
"mapped per provider"; that mapping is a model-call concern and belongs to Phase
5, where the request is actually built. Phase 1 stores the user's choice and
validates only that it is a member of the union. Pre-mapping now would bake in
assumptions about providers that are not configured yet.

**`custom` thinking is a JSON string.** It is provider-specific (Anthropic
budget tokens, OpenAI reasoning effort, an arbitrary blob). Stored as text and
validated in main on save; an invalid value is rejected with a message rather
than crashing a structured clone.

**Checker/grader family separation (spec §22.15).** Phase 1 does not enforce it —
there are no model calls to route yet. The routing table records the provider
for each role, so the check is a comparison of two `providerId`s when Phase 5
needs it. Noting it here so it is not forgotten.

## Workspace read-only

Zero providers → `readOnly: true`, `reason: "no_providers"`. Enforced in main on
every mutating handler (`E_READ_ONLY`), not merely by disabling buttons.
