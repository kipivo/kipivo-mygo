# ADR-0005: Database-backed provider credentials and host-controlled web search

- **Status**: Implemented
- **Date**: 2026-12-26
- **Owners**: API (`apps/api`), Database (`packages/db`), Desktop Host (`internal/host`)

## Context

Kipivo MyGo needs a DeepSeek web-search capability that works for both the web
application and the desktop worker. DeepSeek offers server-side conversation
tools (`deepseek_web_search` and `deepseek_read_url`) as well as a standalone
Search API. The server-side tools use provider-specific message blocks and
continuation signatures that the generic agent adapter does not currently
model.

The first implementation also needs a clear credential policy. Provider keys
must be stored in the account database rather than an operating-system
keychain. A browser, WebView, agent worker, log, task payload, and relay frame
must not receive a provider key in plaintext. The existing desktop worker can
call model endpoints locally, while the API already owns authenticated users,
PostgreSQL access, and same-origin RPC.

## Decision

### 1. Store provider credentials in PostgreSQL with application-layer encryption

Add a user-scoped `provider_credentials` table in `packages/db` with these
logical fields:

- `id`, `user_id`, `provider`, and `purpose`
- encrypted key material as `bytea`
- encryption `key_id` and a non-secret display hint such as the final four
  characters
- `created_at`, `updated_at`, `last_used_at`, and optional `revoked_at`

The initial purpose is `web-search` and the initial provider is `deepseek`.
The table is generic so model credentials can use the same ownership and
rotation rules later. A unique constraint covers `(user_id, provider, purpose)`
for the default credential. Named profiles can be added only when a second
real use case requires them.

The API encrypts keys before writing them with AES-256-GCM. The active 32-byte
encryption key is supplied as a deployment secret such as
`KIPIVO_CREDENTIALS_KEY`, never stored in PostgreSQL. The ciphertext envelope
contains a version, key id, nonce, and authentication tag. Associated data
binds the ciphertext to the user, provider, purpose, and credential id, so a
row cannot be moved between accounts or purposes without failing decryption.

Key rotation uses a small server-side key ring. New writes use the active key
id. Reads accept the active and still-supported previous ids, then re-encrypt
with the active id on the next update. Database backups therefore contain only
ciphertext, while the deployment secret remains the root of trust.

### 2. Keep credential APIs write-only and metadata-only on reads

Authenticated RPC procedures expose:

- `credentials.list`, returning provider, purpose, `hasKey`, key hint and
  timestamps
- `credentials.set`, accepting a key once and returning only metadata
- `credentials.remove`, revoking and deleting the credential
- `webSearch`, accepting a query and bounded options without accepting a key

Every procedure derives `user_id` from the Better Auth session. Callers cannot
select another user by passing an id. The key is rejected when it is empty,
contains control characters, or exceeds the configured length. It is never
returned by an API response, stored in browser storage, included in a desktop
binding, or written to logs and task transcripts.

### 3. Run DeepSeek Search in the API service

The API decrypts the credential only for the duration of an outbound request
to `POST https://api.deepseek.com/v1/tools/search`. It applies a timeout,
query length limit, result-count limit, response-size limit, and per-user rate
limit. It returns a sanitized result shape containing title, URL, snippet,
summary, site name, date, authority, and citation metadata. Raw request
headers, keys, and provider diagnostics stay inside the API service.

The first feature uses the standalone Search API instead of injecting
DeepSeek's server-side tools into the generic `pi-ai` tool list. This gives
Kipivo a stable structured result and avoids losing provider-specific
`server_tool_use`, result blocks, signatures, and citations during multi-round
continuation.

### 4. Let the desktop Host mediate the capability

The built-in worker receives a narrow `web_search` native tool when native
tools are available. The Go Host forwards the request to the authenticated API
using the existing account session and fails closed when the account or
credential is unavailable. The worker receives only bounded search results and
citation metadata. It never receives the DeepSeek key.

The web application calls the same authenticated RPC directly. The desktop and
web paths therefore share validation and provider failure handling. Account and
upstream rate limits apply to both paths.

### 5. Provide a simple user experience

The credential API provides a write-only key field, a configured indicator, the
final four-character hint, replace and remove actions. Existing keys are never
returned. The Agent exposes an explicit `web_search` tool and marks results as
untrusted external content with source URLs. An unset credential produces a
setup message instead of a provider stack trace.

## Explicit Non-Goals

- Do not use macOS Keychain, Windows Credential Manager, browser storage, or a
  local plaintext credential file for this feature.
- Do not return decrypted keys to the WebView, Go worker frames, Rust helper,
  relay, task store, or saved conversation history.
- Do not add DeepSeek's provider-specific server tools to the generic adapter
  until their message blocks and continuation signatures have first-class
  types and tests.
- Do not make the database encryption key itself recoverable from the database.
  Losing the deployment secret makes ciphertext unrecoverable by design.
- Do not upload existing local model profiles automatically. Migration requires
  an explicit user action and a separate review of the local-to-account trust
  boundary.

## Consequences & Verification

The database becomes the account-level source of truth and makes a configured
search key available on authenticated devices. A database breach alone yields
ciphertext, while compromise of both the database and deployment secret still
reveals keys. The API deployment must therefore protect the encryption secret,
restrict database access, use TLS, and handle backups as sensitive material.

The implementation must add:

- Drizzle schema and migration tests for ownership, uniqueness, deletion, and
  encrypted-at-rest values
- crypto tests for tampering, associated-data mismatch, and key rotation
- API tests proving keys are absent from responses, logs, and serialized task
  payloads
- Search API tests for bounds, rate limits, provider errors, citation mapping,
  and a disposable fake upstream
- desktop native-tool tests proving only search results cross the Go/worker
  frame and that missing credentials fail closed
- architecture checks preventing credential modules from being imported by
  browser UI or Rust helper code
