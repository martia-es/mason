# Mason — Catalog data model (Phase 2)

> Draft. Decisions: self-hosted (Docker), REST/OpenAPI 3.1 only, Python + FastAPI + PostgreSQL, OIDC authentication.

## Entities

| Entity | Key fields | Notes |
|---|---|---|
| `team` | `id`, `name`, `contact_email`, `external_id` | Can be synchronized with the directory (SSO). |
| `user` | `id`, `oidc_sub`, `email`, `role` (`producer`/`consumer`/`admin`) | Global role; team permissions via `team_member`. |
| `team_member` | `team_id`, `user_id`, `role` (`owner`/`member`) | |
| `api` | `id`, `slug` (unique), `name`, `description`, `owner_team_id` (NOT NULL), `lifecycle` (`draft`/`published`/`deprecated`/`retired`), `repo_url`, `tags[]` | Owner is required. |
| `api_version` | `id`, `api_id`, `version` (semver), `contract` (JSONB), `contract_sha256`, `lifecycle`, `created_by`, `created_at` | Immutable once `published`. Unique `(api_id, version)`. |
| `environment` | `id`, `api_id`, `name` (`dev`/`staging`/`prod`/…), `base_url`, `credentials` (JSONB: contract scheme → secret reference) | Implemented. Replaces `auth_scheme`. |
| ~~`auth_scheme`~~ | — | Dropped: schemes are already in the contract; the environment stores only the reference for each scheme. |
| `api_dependency` | `api_id`, `depends_on_api_id`, `source`, `last_seen` | For impact analysis. `source` is `declared` (by hand) or `observed` (inferred when a workflow step consumes another API's output; never overwrites a declared edge). |
| `lint_report` | `api_version_id`, `findings` (JSONB), `score` | Linter results on import. |
| `audit_event` | `id`, `at`, `action`, `outcome`, `actor` (IP until authentication is enabled), `api_slug`, `version`, `environment`, `method`, `path` (template), `status`, `duration_ms`, `detail` | Implemented for the proxy. Never stores bodies or secrets. |

## Rules

1. An `api` cannot exist without `owner_team_id`.
2. `lifecycle` transitions: `draft → published → deprecated → retired` (no backward transitions except for `admin`).
3. A published `api_version` cannot be modified; a change creates another version.
4. Every contract is validated (OpenAPI 3.1) and linted before entering the catalog.
5. No secret is persisted; only `secret_ref` is stored.

## Proposed code structure

```
mason/
├── services/catalog/        # FastAPI, hexagonal: domain / application / adapters / bootstrap
├── infra/docker-compose.yml # postgres + catalog + (OIDC dev: keycloak)
└── docs/
```

## Next steps

1. Scaffold the `catalog` service (`pyproject` with uv, hexagonal structure, architecture tests).
2. Add migrations (Alembic) for the entities above.
3. Add an OpenAPI import endpoint (validate → lint → create `api` + `api_version`).
