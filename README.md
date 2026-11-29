# Mason

**Mason is an AI-powered internal API governance portal.** It helps teams build and evolve APIs in a structured way, and helps the entire organization discover, understand, and test them without having to ask around.

Vision, principles, and phases: [`docs/vision-and-phases.md`](docs/vision-and-phases.md) (the reference document).
`docs/product-spec.md` is the earlier, broader specification, retained for historical reference only.

## Status

Restarted from scratch (November 27, 2026). The previous codebase (local Studio and contract-first engine) was removed.
Work is based on **Phase 2: catalog and consumer portal**. `services/catalog` already exists (hexagonal FastAPI + PostgreSQL): API registration, OpenAPI 3.1 import with linting, immutable versions, lifecycle management, search (APIs and endpoints), generated documentation (JSON/HTML), and a test console with a proxy (`docs/proxy.md`).

## Run it

```bash
make dev    # backend + demo data + UI against the backend → http://localhost:5173 (Ctrl+C stops everything)
make mock   # UI only, with in-memory data
make help   # other commands: test, check, build, stop…
```

Requires `node` and `uv`. Ports are configurable: `make dev API_PORT=9000 UI_PORT=3000`.

## Interface

- [`ui/`](ui/README.md): the production web portal (Vite + React + TypeScript). It runs with in-memory data until connected to `services/catalog`.
- `ui-mock/`: the original static mock, retained as a design reference.

## Immediate plan

1. Catalog data model (API, version, owner, lifecycle status, environment, repository).
2. Multi-user backend with persistence and OIDC/SSO authentication.
3. Import OpenAPI 3.1 into the catalog (adoption path, with validation and linting).
4. ~~Generated documentation and search.~~ (done)
5. ~~Proxy-based test console~~ (done, disabled by default: see `docs/proxy.md`).
6. ~~OIDC/SSO authentication and `team`/`user` entities~~ (done, see `docs/auth.md`).

## Outstanding items

See [`docs/pending.md`](docs/pending.md): known limitations and remaining work.

## Decisions made

- Decided: self-hosted on Docker first, and REST/OpenAPI only at the start.
