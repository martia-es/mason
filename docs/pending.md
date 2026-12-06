# Mason — Outstanding items

Last reviewed: December 1, 2026. Status of the `services/catalog` service, checked against the current source tree. “Pending” includes implementation gaps and product decisions; the distinction is called out below.

## Authentication-related items

| Item | Details |
|---|---|
| Environment access | Closed December 1, 2026: listing per-API environments now requires membership in the owner team (or platform-admin status), in addition to API visibility. Writers were already restricted. Secret values are never returned. |
| Directory synchronization | Teams are managed in Mason; they are not synchronized with IdP groups. |

## UI console items

| Item | Details |
|---|---|
| Edit lint policies | Policies are code (`lint-policies.yaml`) and the UI displays them as read-only via `GET /lint-policies`. Editing them in the UI would require storing them in the database and losing Git versioning: product decision pending. |
| Inline "Try it" in HTML docs | The portal has inline “Try it”; the server-rendered `docs.html` intentionally has no script under its strict CSP and has no interactive console. |

## Known limitations

| Item | Details |
|---|---|
| Secrets | `env://` and `vault://` (KV v2) are supported. Cloud secret managers (AWS/GCP/Azure) still need to be added behind the same `SecretResolver` port. |
| Auditing | Audit is recorded after the call: if recording fails, the request has already been sent. No retention or rotation. |
| Proxy: large files | Multipart files are sent as base64 inside JSON and limited by `MASON_PROXY_MAX_REQUEST_BYTES` (256 KB by default). Large files would require accepting `multipart/form-data` directly in Mason and forwarding it without base64 encoding. |
| Environments | No per-environment variant management (e.g. different credentials per operation). Only security schemes declared in the contract are executed. |
| Visibility | Current code requires authentication for operation search and docs, and applies visibility rules to drafts. The earlier note claiming anonymous access to drafts is stale. |
| Docs: `$ref` | Only local references (`#/...`) are resolved, with depth and size limits; external references remain unresolved. Resolving them would mean bundling the spec at import time (SSRF-protected fetch, and the stored contract would no longer match its source hash): product decision pending. |
| `GET /apis` | The response shape is `{items, total, limit, offset}` rather than a list. Recheck compatibility before external consumers adopt it. |
| Postgres/Redis tests | Require `TEST_DATABASE_URL` and `TEST_REDIS_URL`; without them, integration tests are skipped locally. CI is configured to reject skips. |

## Verified implementation gaps and decisions

- **Contract URL fetch:** `POST /contracts/fetch` and URL-based `POST /apis/import` use the SSRF-protected forwarder with redirect revalidation, timeout and response-size limits, and a shared per-user limit (`MASON_CONTRACT_FETCH_RATE_PER_MINUTE`, default 10/minute). The fetcher sends no configurable authorization headers; authenticated/private contract sources are unsupported.
- **Secret managers:** the resolver currently supports `env://` and HashiCorp Vault KV v2 (`vault://`). AWS, GCP and Azure secret-manager adapters are not present.
- **Audit operations:** proxy/deployment events are recorded. Retention is configurable with `MASON_AUDIT_RETENTION_DAYS`; schedule `python -m catalog.bootstrap.audit_retention` to purge expired rows. It is disabled by default. Proxy auditing is two-phase (see [`proxy.md`](proxy.md)): a request is never sent unless its `started` event was written. Not covered: events from non-proxy actions (API deletion/restore, deployments) are still recorded after the action, and there is no alert or reaper for events stuck at `started`.
- **Large request files:** multipart file content is base64-encoded in the JSON proxy request and bounded by `MASON_PROXY_MAX_REQUEST_BYTES` (256 KB by default). Direct multipart forwarding is not implemented.
- **External OpenAPI `$ref`:** only local references are resolved. External references remain unresolved; bundling policy and source-hash semantics need a product/security decision.
- **Policy editing:** lint policies are served read-only from versioned code. Keep this as a product decision unless there is a clear requirement for database-backed policy editing.
- **Environment-level variants:** credentials/configuration are stored per API environment, but there is no separate per-operation/per-environment override model.
- **IdP group synchronization:** team membership is managed in Mason and is not synchronized from identity-provider groups.
- **Workflows:** definitions are persisted (migrations 0022–0023), owned by a team (only members and admins edit them), and **executed** by Mason through the proxy (migration 0024, [`workflows.md`](workflows.md)): references between steps, `fail`/`continue`/`compensate`, asynchronous runs with per-step history. Open points: runs are not resumed after a crash (they become `interrupted`), no retries, conditions, loops or parallelism, no retention for runs, and the UI has no run history view.
- **Roadmap status:** contract drafts, lint/diff analysis, guided design, deployment records, discussions and notifications are present in the current workspace. Treat these as early Phase 3/4 foundations; validate completeness, persistence, delivery channels and operational behavior before counting the corresponding roadmap outcomes as done.

## Recently closed

- **Deprecated API operation search** (December 1, 2026): global endpoint search includes the latest published or deprecated version, and marks results deprecated when the API version or operation is deprecated.
- **Cookie parameters in the console** (December 1, 2026): contract cookie parameters are editable and sent through Mason as a `Cookie` header.
- **Environment configuration visibility** (December 1, 2026): listing an API's environments requires owner-team membership or platform-admin access; secret values remain server-side.
- **Audit retention and purge** (December 1, 2026): configurable age filtering and scheduled cleanup; disabled unless an operator sets a positive retention window.

## Suggested sequencing

1. Validate the first real team’s producer/consumer workflow and confirm the new environment-access policy.
2. Set audit retention/rotation and failure handling, then decide the authenticated-fetch model for private contract sources.
3. Prioritize IdP synchronization, cloud secret managers, and large-file forwarding based on that team’s deployment needs.
4. Decide whether external `$ref` bundling is in scope and specify its integrity and SSRF constraints.
5. Validate workflow execution with the first team (retries, resumability, conditions) and Phase 4 AI foundations against the producer/consumer workflow and deterministic governance checks.

This sequencing is a recommendation, not a committed schedule. See [`vision-and-phases.md`](vision-and-phases.md) for phase scope.

## Resolved

- **Workflow execution** (December 6, 2026): `POST /workflows/{id}/runs` runs the steps for real through the proxy (see [`workflows.md`](workflows.md)).

- **Reliable proxy audit** (December 6, 2026): audit event written before the request leaves (`started`) and completed afterwards; fails closed (503) if the intent cannot be recorded, and a failed completion leaves an identifiable `started` event.

- **Persistent workflow catalog** (December 6, 2026): `/workflows` definitions moved from process memory to PostgreSQL (migration 0022) and belong to a team (0023); steps are still validated against existing API versions and operations on every write.

- **Example data in Try API** (December 5, 2026): the owner team saves named example sets per operation and environment (path params, query, headers, body; `{{KEY}}` allowed) with `GET/POST /apis/{slug}/example-sets` and `PUT/DELETE .../{id}`; anyone who can see the API loads them from the console with one click. Admins enable them per global environment (`allows_example_sets`, **off by default**: keep it off in production). Turning it off hides that environment's sets at once without deleting them. Credential headers (`Authorization`, `Cookie`, `X-Api-Key`…) are refused: credentials stay in the environment. Not available in the in-memory mock.
- **Consumer regression tests** (December 4, 2026): consumers submit sanitized fixtures (`POST /apis/{slug}/consumer-tests`), the owner team approves them, and the candidate's CI replays a random sample of up to 20 approved cases (`GET .../versions/{v}/consumer-tests/sample`) before publishing; `PUT .../test-results` must report every sampled case as passed. The portal tab explains the flow, flags tests waiting for the owner's review, and adds a test on one screen: pick an endpoint, edit the request and the expected response (prefilled from the contract's examples, validated as you type), or fill the response from a real call through the proxy. See [`ci-api-tests.md`](ci-api-tests.md).
- **Console from the contract, and richer docs** (November 29, 2026): the portal reads each operation's parameters, request body (with its media types) and responses from `GET .../docs`, so the console no longer guesses them: parameters come with their contract examples, and the body type starts as the contract declares it. Form, multipart (text parts and files, 256 KB total by default) and raw bodies can be sent. `{{KEY}}` now also expands in path parameters, query, header values, JSON body strings, form values and text parts (**plain variables only**: a secret variable in a request field is refused with 422, so a consumer cannot route a secret to wherever the API points; secrets stay usable in the base URL). Docs render a safe Markdown subset (contract text never becomes markup, in the portal and in `docs.html`), show a field table per schema (nested objects, arrays, `allOf`, constraints; `fields` in the docs JSON) and list every declared response. The portal's docs page has an inline "Try it" per operation. Code samples follow the chosen body type.

- **Working console and policies in the UI** (November 29, 2026): in API mode, the console sends requests through `/try` and `/try/stream` (proxy errors are translated: 403 `readonly`, 409 missing variable or credential, 429, 502/504…; the service audits, the UI only refreshes). `GET /lint-policies` (read-only) powers the policies page. `make dev` starts the backend with `MASON_PROXY_ENABLED`, `MASON_INSECURE_DEV`, and `MASON_PROXY_ALLOWED_NETWORKS=127.0.0.0/8` (local development only).

- **Variables and secrets per environment** (November 29, 2026): `GET/PUT/DELETE /variables` (global; only admins may write) and `/apis/{slug}/variables` (owner team). Each key exists in every environment (empty values are not stored; a new environment starts empty), and the API-level value takes precedence over the global one. A secret stores only its reference (`env://`, `vault://`), validated on save. `{{KEY}}` is resolved in the base URL on each proxy request: missing value → 409 without a network call, invalid resolved URL → 422, and resolved secrets are masked in the response, headers, URL, and audit. `GET /apis/{slug}/environments/{name}/resolved` provides a preview with secrets masked. Migration 0012 (`env_variable`, `env_variable_value`); deleting a global environment deletes its values. The UI in API mode now uses these endpoints and `/environments` (the seed loads data through the real API).

- **Global environments** (November 29, 2026): `GET/PUT/DELETE /environments` (description and console rule: `open`/`confirm`/`readonly`); writes and deletes are admin-only, reads are open to any authenticated user. An API environment whose name is not a global environment is **automatically adopted** (rule `open`), and migration 0010 groups existing environments by name. The database enforces this with an `ON DELETE RESTRICT` foreign key, and the API returns 409 if an environment is deleted while linked APIs use it. The proxy enforces `readonly` on the server: only GET/HEAD are allowed; other methods return 403 and are audited as `blocked` without calling upstream (`confirm` is UI-only). The per-API `environment` table remains unchanged (it is not renamed to `api_environment`).

- **Import from URL** (November 29, 2026): `contract_url` in `POST /apis/import` and preview in `POST /contracts/fetch`. Accepts a direct spec link (JSON/YAML) or a docs page (Swagger UI, Redoc, `/docs`) from which it extracts the spec; when there are no clues, tries common paths (up to 12 requests). Uses the SSRF-protected forwarder (redirects revalidated, HTTP/HTTPS only, 5 MB, 10 seconds) and shares `MASON_PROXY_ALLOWED_NETWORKS`, so internal APIs require adding their network. Authorization is checked before download. Both URL paths share a per-user rate limit. UI: “From URL” tab in Import; authenticated source fetching remains unsupported.

- **Deprecation with sunset** (November 28, 2026): deprecating a version requires `sunset` (future date) and `successor` (published version); it cannot be retired before sunset unless an admin uses `force`. Docs include `Deprecation`/`Sunset`/`Link` headers, and `GET /me/migrations` lists which of a user's API dependencies are being retired. There is no active notification channel (email/webhook).

- **Vault, binary data, and native SSE** (November 28, 2026): `vault://<mount>/<path>#<field>` (KV v2, only under `MASON_VAULT_PREFIX`, short cache, HTTPS except loopback; token is omitted from errors; tested against real Vault). `/try` returns `body_encoding: base64` for binary data and masks bytes before encoding. `/try/stream?format=raw` forwards the upstream body unchanged as `text/plain` or `text/event-stream` with `nosniff` and CSP `sandbox`. WebSocket is still unsupported.

- **Ranked search and linter `$ref` support** (November 28, 2026): relevance ordering (exact slug > prefix > contains > name > tags > description; for operations, exact path/operationId first), identical in memory and Postgres, with trigram indexes (migration 0008). The linter resolves local `$ref` references. Substring search semantics are retained (no `tsvector`) to preserve partial searches such as `/orders/{id}`.
- **Lint policies as code** (November 28, 2026): versioned rules per team, with configurable severity, enable/disable settings, and an optional threshold to block imports. See `docs/lint-policies.md`.

- **Metadata, repositories, and dependencies** (November 28, 2026): `PATCH /apis/{slug}` (name, description, tags, validated `repo_url`, visible in docs), `api_dependency` with `PUT/DELETE /apis/{slug}/dependencies/{target}`, `GET .../dependencies` and `.../dependents` (without filtering other teams' drafts).
- **Dependency graph inferred from traffic** (December 6, 2026): a successful workflow step that consumes `{{steps.<id>…}}` of another API records an `observed` `api_dependency` (`source`, `last_seen`); declared edges are never overwritten. Only workflow runs feed it: direct `/try` calls have no caller identity.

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
