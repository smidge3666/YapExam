
## Phase 2 amendment (v3.5): `question://` slots

- `question://` serves exactly `slot=question` and `slot=scheme` as fixed files inside the session directory (`question.pdf`, `scheme.pdf`). Renderer URLs: `question://id-<subjectId>/<sessionId>?slot=<slot>`. Missing/unknown slot returns 404; traversal or malformed id rejected (400). Renderer never supplies filenames.
- `session:create` / `session:update` no longer emit filename-pairing toasts.
