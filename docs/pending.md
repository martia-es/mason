# Mason — Outstanding items

Last updated: November 28, 2026. Status of the `services/catalog` service.

## Authentication-related items

| Item | Details |
|---|---|
| Environment access | `GET /apis/{slug}/environments` returns secret *references* (not secrets) to any authenticated user. |
| Directory synchronization | Teams are managed in Mason; they are not synchronized with IdP groups. |

## UI console items

| Item | Details |
|---|---|
| Non-JSON bodies | The console only sends JSON bodies; form, multipart, and raw modes are still examples (their fields are not read). The proxy already supports them. |
| Parameters | The console derives parameters from the route (`{id}`) and an example; it does not read `parameters` from the contract. |
| Variables in headers, parameters, and body | `{{KEY}}` is currently resolved only in the base URL. Expansion to other fields remains undecided. |
| Edit lint policies | Policies are code (`lint-policies.yaml`) and the UI displays them as read-only via `GET /lint-policies`. Editing them in the UI would require storing them in the database and losing Git versioning: product decision pending. |

## Known limitations

| Item | Details |
|---|---|
| Secrets | `env://` and `vault://` (KV v2) are supported. Cloud secret managers (AWS/GCP/Azure) still need to be added behind the same `SecretResolver` port. |
| Auditing | Audit is recorded after the call: if recording fails, the request has already been sent. No retention or rotation. |
| Proxy: large files | Multipart files are sent as base64 inside JSON and limited by `MASON_PROXY_MAX_REQUEST_BYTES` (256 KB by default). Large files would require accepting `multipart/form-data` directly in Mason and forwarding it without base64 encoding. |
| Environments | No per-environment variant management (e.g. different credentials per operation). Only security schemes declared in the contract are executed. |
| Operation search | Indexes only the latest **published** version of each API (not `deprecated`: an API disappears if its latest published version becomes deprecated). Without authentication, visibility is not distinguished. |
| Visibility | Without authentication, search and docs also show APIs/versions in `draft`. With authentication, filter by status and team. |
| Generated docs | Text is shown without Markdown rendering (escaped only). Schemas appear as JSON examples, without a field table. There is no “try” feature (it depends on the proxy console). |
| Docs: `$ref` | Only local references (`#/...`) are resolved, with depth and size limits; external references remain unresolved. |
| `GET /apis` | The response shape has changed: it is now `{items, total, limit, offset}` instead of a list. There are no consumers yet. |
| Postgres/Redis tests | Require `TEST_DATABASE_URL` and `TEST_REDIS_URL`; without them, 78 tests are skipped (CI does not allow skips). |

## Resolved

- **Working console and policies in the UI** (November 29, 2026): in API mode, the console sends requests through `/try` and `/try/stream` (proxy errors are translated: 403 `readonly`, 409 missing variable or credential, 429, 502/504…; the service audits, the UI only refreshes). `GET /lint-policies` (read-only) powers the policies page. `make dev` starts the backend with `MASON_PROXY_ENABLED`, `MASON_INSECURE_DEV`, and `MASON_PROXY_ALLOWED_NETWORKS=127.0.0.0/8` (local development only).

- **Variables and secrets per environment** (November 29, 2026): `GET/PUT/DELETE /variables` (global; only admins may write) and `/apis/{slug}/variables` (owner team). Each key exists in every environment (empty values are not stored; a new environment starts empty), and the API-level value takes precedence over the global one. A secret stores only its reference (`env://`, `vault://`), validated on save. `{{KEY}}` is resolved in the base URL on each proxy request: missing value → 409 without a network call, invalid resolved URL → 422, and resolved secrets are masked in the response, headers, URL, and audit. `GET /apis/{slug}/environments/{name}/resolved` provides a preview with secrets masked. Migration 0012 (`env_variable`, `env_variable_value`); deleting a global environment deletes its values. The UI in API mode now uses these endpoints and `/environments` (the seed loads data through the real API).

- **Global environments** (November 29, 2026): `GET/PUT/DELETE /environments` (description and console rule: `open`/`confirm`/`readonly`); writes and deletes are admin-only, reads are open to any authenticated user. An API environment whose name is not a global environment is **automatically adopted** (rule `open`), and migration 0010 groups existing environments by name. The database enforces this with an `ON DELETE RESTRICT` foreign key, and the API returns 409 if an environment is deleted while linked APIs use it. The proxy enforces `readonly` on the server: only GET/HEAD are allowed; other methods return 403 and are audited as `blocked` without calling upstream (`confirm` is UI-only). The per-API `environment` table remains unchanged (it is not renamed to `api_environment`).

- **Import from URL** (November 29, 2026): `contract_url` in `POST /apis/import` and preview in `POST /contracts/fetch`. Accepts a direct spec link (JSON/YAML) or a docs page (Swagger UI, Redoc, `/docs`) from which it extracts the spec; when there are no clues, tries common paths (up to 12 requests). Uses the SSRF-protected forwarder (redirects revalidated, HTTP/HTTPS only, 5 MB, 10 seconds) and shares `MASON_PROXY_ALLOWED_NETWORKS`, so internal APIs require adding their network. Authorization is checked before download. UI: “From URL” tab in Import. Pending: `/contracts/fetch` has no dedicated rate limit and does not support specs requiring authentication.

- **Deprecation with sunset** (November 28, 2026): deprecating a version requires `sunset` (future date) and `successor` (published version); it cannot be retired before sunset unless an admin uses `force`. Docs include `Deprecation`/`Sunset`/`Link` headers, and `GET /me/migrations` lists which of a user's API dependencies are being retired. There is no active notification channel (email/webhook).

- **Vault, binary data, and native SSE** (November 28, 2026): `vault://<mount>/<path>#<field>` (KV v2, only under `MASON_VAULT_PREFIX`, short cache, HTTPS except loopback; token is omitted from errors; tested against real Vault). `/try` returns `body_encoding: base64` for binary data and masks bytes before encoding. `/try/stream?format=raw` forwards the upstream body unchanged as `text/plain` or `text/event-stream` with `nosniff` and CSP `sandbox`. WebSocket is still unsupported.

- **Ranked search and linter `$ref` support** (November 28, 2026): relevance ordering (exact slug > prefix > contains > name > tags > description; for operations, exact path/operationId first), identical in memory and Postgres, with trigram indexes (migration 0008). The linter resolves local `$ref` references. Substring search semantics are retained (no `tsvector`) to preserve partial searches such as `/orders/{id}`.
- **Lint policies as code** (November 28, 2026): versioned rules per team, with configurable severity, enable/disable settings, and an optional threshold to block imports. See `docs/lint-policies.md`.

- **Metadata, repositories, and dependencies** (November 28, 2026): `PATCH /apis/{slug}` (name, description, tags, validated `repo_url`, visible in docs), `api_dependency` with `PUT/DELETE /apis/{slug}/dependencies/{target}`, `GET .../dependencies` and `.../dependents` (without filtering other teams' drafts).

- **Breaking-change checks and semver** (November 28, 2026): `info.version` must be semver; imports compare with the immediately preceding published/deprecated version and return 409 with change details when a breaking change lacks a major bump (minor bump for 0.x). `GET /apis/{slug}/diff?from=&to=`. See `docs/compatibility.md`.
- **Draft visibility** (November 28, 2026): APIs and versions in `draft` are visible only to their team and admins (others receive 404); this applies to search, docs, proxy, and audit too (audit is queried by API, or in full only by an admin).

- **OIDC authentication, teams, and authorization** (November 28, 2026): JWT validation by JWKS, `team`/`app_user`/`team_member`, authorization by owner team (including imports to existing APIs), platform admin, audit and per-user rate limits; the proxy will not start without authentication. Verified against real Keycloak. See `docs/auth.md`.
- **Proxy hardening** (November 28, 2026): body-size limit while receiving (413, including chunked requests) and `X-Forwarded-For` accepted only with `MASON_TRUSTED_PROXY_HOPS`.
- **Database immutability** (November 28, 2026): trigger prevents changes to contract, hash, version, or date, even through direct SQL (migration 0006).
- **Migrations on startup, Docker, CI** (November 28, 2026): `MASON_AUTO_MIGRATE` with advisory lock (tested with 4 processes), Dockerfile with lock, non-root user, and migrations; image and Compose tested with Keycloak; CI workflow with no skipped tests.

- **Shared rate limits with Redis** (November 27, 2026): `MASON_REDIS_URL`. Atomic sliding window (Lua script, server clock), one shared quota across all replicas. Fails closed if Redis goes down. Tests against real Redis: replicas, concurrency (40 threads, 10 allowed), expiry, outage.
- **Proxy streaming** (November 27, 2026): `POST .../try/stream` (SSE with Mason events). Secrets split across chunks, split UTF-8 characters, byte/time limits, mid-stream errors, exact auditing, and immediate upstream cleanup if the consumer disconnects (tested with a real server).
- **Multipart and forms** (November 27, 2026): `multipart` (text and base64 files) and `form` (urlencoded) in `/try` and `/try/stream`. No header injection, safe boundary, size limit before decoding.
- **Masking gap on truncation** (November 27, 2026): if the size limit cut a response in the middle of a secret, that segment was not masked (also in `/try`). Fixed.
- **Proxy test console** (November 27, 2026): per-API environments (`environment`), credentials injected by reference, SSRF protection, rate limiting, auditing, and limits. See `docs/proxy.md`. Disabled by default. 97 dedicated tests; 11 defenses verified through mutation.
- **Endpoint search** (November 27, 2026): `GET /operations?q=&method=&tag=&api=&limit=&offset=`. The `api_operation` index is written in the same transaction as the version; migration `0003` fills in existing versions (covered by a test). Same results in memory and Postgres.
- **Catalog search** (November 27, 2026): `GET /apis?q=&tag=&lifecycle=&owner_team_id=&limit=&offset=` with totals and pagination. Escapes `%` and `_`; same behavior in memory and Postgres (shared contract tests).
- **Generated documentation** (November 27, 2026): `GET /apis/{slug}/docs` (latest published version) and `/apis/{slug}/versions/{v}/docs`, as JSON and `.html`. Includes authentication guide, parameters, examples (from the contract or generated and labeled), and `curl` with placeholders (`$API_KEY`), never secrets. HTML escapes all contract data and uses CSP.
- **Single import transaction** (November 27, 2026): `UnitOfWork` (port plus SQL and in-memory adapters). If any step fails, no orphan API remains. Concurrent imports return 409 instead of 500. Covered by tests, including a real race with two threads.
