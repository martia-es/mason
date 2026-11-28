# Mason — Modelo de datos del catálogo (fase 2)

> Borrador. Decisiones: self-hosted (Docker), solo REST/OpenAPI 3.1, Python + FastAPI + PostgreSQL, auth OIDC.

## Entidades

| Entidad | Campos clave | Notas |
|---|---|---|
| `team` | `id`, `name`, `contact_email`, `external_id` | Sincronizable con el directorio (SSO). |
| `user` | `id`, `oidc_sub`, `email`, `role` (`producer`/`consumer`/`admin`) | Rol global; permisos por equipo vía `team_member`. |
| `team_member` | `team_id`, `user_id`, `role` (`owner`/`member`) | |
| `api` | `id`, `slug` (único), `name`, `description`, `owner_team_id` (NOT NULL), `lifecycle` (`draft`/`published`/`deprecated`/`retired`), `repo_url`, `tags[]` | Responsable obligatorio. |
| `api_version` | `id`, `api_id`, `version` (semver), `contract` (JSONB), `contract_sha256`, `lifecycle`, `created_by`, `created_at` | Inmutable una vez `published`. Único `(api_id, version)`. |
| `environment` | `id`, `api_id`, `name` (`dev`/`staging`/`prod`/…), `base_url`, `credentials` (JSONB: esquema del contrato → referencia a secreto) | Implementado. Sustituye a `auth_scheme`. |
| ~~`auth_scheme`~~ | — | Descartada: los esquemas ya están en el contrato; el entorno solo guarda la referencia por esquema. |
| `api_dependency` | `api_id`, `depends_on_api_id` | Para análisis de impacto. |
| `lint_report` | `api_version_id`, `findings` (JSONB), `score` | Resultado del linter al importar. |
| `audit_event` | `id`, `at`, `action`, `outcome`, `actor` (IP hasta tener auth), `api_slug`, `version`, `environment`, `method`, `path` (plantilla), `status`, `duration_ms`, `detail` | Implementado para el proxy. Nunca guarda cuerpos ni secretos. |

## Reglas

1. Una `api` no existe sin `owner_team_id`.
2. Transiciones de `lifecycle`: `draft → published → deprecated → retired` (sin saltos atrás salvo `admin`).
3. Una `api_version` publicada no se modifica; un cambio crea otra versión.
4. Todo contrato se valida (OpenAPI 3.1) y se lintea antes de entrar al catálogo.
5. Ningún secreto se persiste; solo `secret_ref`.

## Estructura de código propuesta

```
mason/
├── services/catalog/        # FastAPI, hexagonal: domain / application / adapters / bootstrap
├── infra/docker-compose.yml # postgres + catalog + (OIDC dev: keycloak)
└── docs/
```

## Siguientes pasos

1. Scaffold del servicio `catalog` (pyproject con uv, estructura hexagonal, tests de arquitectura).
2. Migraciones (Alembic) con las entidades anteriores.
3. Endpoint de importación de OpenAPI (validar → lint → crear `api` + `api_version`).
