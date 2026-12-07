# Mason — Test console (proxy)

Lets a consumer test an operation from a catalog API **through Mason**: it handles CORS, injects credentials from secret
references, and records an audit event.

> **Disabled by default.** Without authentication, anyone could register an environment pointing at their own server and
> make Mason send it credentials. Do not enable it outside local/development environments without authentication
> (see `docs/pending.md`).

## Usage

1. Register an environment: `PUT /apis/{slug}/environments/{name}`
   `{"base_url": "https://api.internal", "credentials": {"<contract-scheme>": "env://MASON_SECRET_X"}}`
2. Test: `POST /apis/{slug}/versions/{version}/try`
   `{"environment": "dev", "method": "GET", "path": "/orders/{id}", "path_params": {"id": "42"}, "query": {}, "headers": {}, "body": null}`
   - `path` is the **contract template**, not the concrete URL.
   - Response: `status`, `headers`, `body` (text), `truncated`, `duration_ms`, and an echoed request with secrets replaced by `***`.
3. Streaming: `POST /apis/{slug}/versions/{version}/try/stream` (same body as `/try`). See below.
4. Audit events: `GET /audit-events?api=&limit=`.

### Request bodies (`/try` and `/try/stream`)

Use only one of these fields per request:

| Field | Sent as | Notes |
|---|---|---|
| `body` | JSON (if an object/list/number) or plain text (if a string) | Default `Content-Type`; a caller-provided value is respected. |
| `form` | `application/x-www-form-urlencoded` | `{"q": "a b", "tag": ["x", "y"]}` |
| `multipart` | `multipart/form-data` | List of parts: `{"name", "value"}` (text) or `{"name", "content_base64", "filename", "content_type"}` (file). The caller's `Content-Type` is discarded (Mason generates the *boundary*). |

Files are sent as base64 inside JSON, so **their total size is limited by `MASON_PROXY_MAX_REQUEST_BYTES`** (256 KB by default; increase it if you need larger files).

### Variables in a request

`{{KEY}}` is expanded in **path parameter values, query values, header values, string values inside `body`, `form` values and text
`multipart` parts** (never in names or keys), using the environment's variables (an API variable wins over a global one).

- Only **plain** variables: a secret variable there is refused (422), because any consumer can type that field.
  Secrets remain usable in the environment base URL and as credentials.
- A key without a value in that environment is a 409 and nothing is sent.
- The result is validated like any other input (header values, body size limit, path encoding).

### Streaming (`/try/stream`)

For responses that arrive incrementally (SSE, *chunked*, LLM tokens). Errors before the first byte (404, 422, 403, 429…) are
normal HTTP errors. Afterward, the response is `text/event-stream` with Mason events:

```
event: start   data: {"status": 200, "headers": {...}, "request": {"method", "url", "headers"}}
event: chunk   data: {"text": "..."}            (one event per chunk)
event: end     data: {"truncated": false, "reason": null, "duration_ms": 123, "bytes": 456}
event: error   data: {"message": "upstream timed out"}   (sent instead of `end` if the upstream fails)
```

A truncated `end` uses the reason `max_bytes` or `max_seconds`. Data is single-line JSON: newlines in the content are escaped.
The body is delivered as UTF-8 text (binary data appears with replacement characters).

## Configuration (environment variables validated at startup)

| Variable | Default | Purpose |
|---|---|---|
| `MASON_PROXY_ENABLED` | `false` | Enables the proxy. |
| `MASON_PROXY_ALLOWED_NETWORKS` | empty | CIDRs allowed in addition to public IPs, e.g. `10.0.0.0/8,127.0.0.1`. Required for internal APIs. |
| `MASON_PROXY_RATE_PER_CLIENT` | `30` | Requests/minute per authenticated user (or development client when auth is off). |
| `MASON_PROXY_RATE_PER_API` | `60` | Requests/minute per API. |
| `MASON_CONTRACT_FETCH_RATE_PER_MINUTE` | `10` | Contract URL fetches per authenticated user per minute, across preview and import (`POST /contracts/fetch` and URL-based `POST /apis/import`). |
| `MASON_PROXY_TIMEOUT_S` | `10` | Total request timeout. |
| `MASON_PROXY_MAX_RESPONSE_BYTES` | `1048576` | Responses are truncated (`truncated: true`). |
| `MASON_PROXY_MAX_REQUEST_BYTES` | `262144` | Maximum forwarded body size (includes decoded multipart files). |
| `MASON_AUDIT_RETENTION_DAYS` | empty (disabled) | Retention window for audit queries and purge. When set to a positive number, schedule `python -m catalog.bootstrap.audit_retention` periodically with `DATABASE_URL` configured. |
| `MASON_PROXY_STREAM_MAX_SECONDS` | `60` | Maximum total duration of a streamed response. |
| `MASON_PROXY_STREAM_MAX_BYTES` | `10485760` | Maximum bytes in a streamed response. |
| `MASON_REDIS_URL` | empty | `redis://host:6379/0`. If set, rate limits are **shared across replicas** (see below). Empty means an in-memory counter for a single process. |
| `MASON_SECRET_<NAME>` | — | Secret value, referenced as `env://MASON_SECRET_<NAME>`. |

## Guarantees (each covered by tests and deliberately challenged)

- **Contract operations only**, and only to the environment's `base_url`. Encoded path parameters cannot escape with `../`.
- **SSRF:** public IPs only by default. Loopback/private addresses are allowed only if in `ALLOWED_NETWORKS`. Link-local and cloud metadata
  addresses (`169.254.0.0/16`, `fd00:ec2::/32`, `100.100.100.200`…) are **always blocked**. DNS is resolved once, **all**
  addresses must be valid, and the connection uses that IP (anti DNS-rebinding). HTTPS verifies the certificate against the actual hostname.
  **Redirects are not followed.**
- **Secrets:** Mason stores references only. Only `MASON_SECRET_*` variables can be referenced (never `DATABASE_URL`
  or other variables). Secrets are masked in the echoed request, response headers, and body (including base64 and URL-encoded data).
  Callers cannot override an injected credential, even with different header casing.
- **Audit is two-phase:** before a request leaves, Mason writes an event with outcome `started`; when the call ends it fills in the outcome, status and duration. If the `started` write fails, the request is **not sent** (503 `Audit trail unavailable`). If the completion write fails after the call, the caller still gets the response and the event stays at `started`, which means "result unknown"; an event stuck at `started` is what to look for. Requests rejected before reaching the network (validation, rate limit, blocked destination) get a single final record.
- **Auditing:** method, route template, environment, status, duration, and outcome. **Never** request or response bodies, headers,
  query/path values, or secrets.
- **Limits:** per client and per API (429 + `Retry-After`), total time, and request and response sizes.
- **Shared rate limit:** with `MASON_REDIS_URL`, the counter is stored in Redis (sliding window, atomic script, Redis server clock),
  so all Mason replicas apply **one shared** limit. **If Redis is unavailable, the proxy returns 503 and does not call the destination**:
  this is a security control and fails closed.
- **Streaming and secrets:** a secret may be split across two network chunks or cut off by a limit. Text that could be the start of a secret
  is held until it can be checked; if the stream ends with a partial secret (≥ 4 characters), it is masked instead of returned. The same
  applies to `/try` when a response is truncated. Overlapping secrets are masked as a single block.
- **Streaming and resources:** maximum bytes and total response time; multibyte characters are never split; **if a consumer disconnects,
  Mason immediately closes the upstream connection** and records `aborted` (once only). This was verified with a real server: Starlette's
  automatic cleanup depended on garbage collection and left the connection open, so `/try/stream` uses its own ASGI response
  (`adapters/inbound/http/sse.py`).
- **Multipart:** names, filenames, and content types containing newlines or control characters are rejected (a header cannot be injected into
  a part); quotes are encoded as `%22`; the *boundary* is regenerated if it appears in the data.

## Binary data, native SSE, and Vault secrets

- **Binary data (`/try`)**: if the response `Content-Type` is not textual (`text/*`, JSON, XML, JS, YAML, CSV,
  `+json`/`+xml`, event-stream), the body is returned as base64 in `body` and `body_encoding` is set to `"base64"`.
  Secrets are masked in the bytes **before** encoding. `/try/stream` remains text-only.
- **Native SSE (`/try/stream?format=raw`)**: forwards the upstream body without wrapping it in Mason events (after masking).
  It is always served as `text/event-stream` (if the upstream uses that type) or `text/plain`, never HTML,
  with `X-Content-Type-Options: nosniff` and CSP `default-src 'none'; sandbox`: the content comes from the upstream and is served
  from Mason's origin. If the stream is cut off by a limit, an SSE comment is added (`: mason stopped the stream
  (max_bytes)`); if it fails mid-stream, a `mason-error` event is sent. The HTTP status is the upstream status.
- **Vault**: `MASON_VAULT_ADDR`, `MASON_VAULT_TOKEN` (or `MASON_VAULT_TOKEN_FILE`), and `MASON_VAULT_PREFIX`
  (e.g. `secret/mason`). References look like `vault://secret/mason/payments#api_key`. Only paths under the prefix may be referenced
  (Mason's token may have broader access than Mason needs). Responses are cached for 60 seconds.
