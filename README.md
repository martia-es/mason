# Mason

**Mason is an AI-powered internal API governance portal.** It helps teams build and evolve APIs in a structured way, and helps the entire organization discover, understand, and test them without having to ask around.

Vision, principles, and phases: [`docs/vision-and-phases.md`](docs/vision-and-phases.md) (the reference document).
`docs/product-spec.md` is the earlier, broader specification, retained for historical reference only.

## Status

Work is based on **Phase 2: catalog and consumer portal**, with substantial Phase 3 governance and early Phase 4 foundations implemented. `services/catalog` is a hexagonal FastAPI + PostgreSQL service with OIDC authentication, teams and authorization, OpenAPI 3.1 import and linting, editable draft versions, immutable published contracts, lifecycle and deprecation, compatibility checks, catalog and endpoint search, generated documentation, environments and secret references, audit, and a test proxy. The current workspace also has contract drafts with validation/lint/diff analysis, guided design, deployment records, discussions, notifications, and an initial workflow catalog. Those newer features need product-level validation and, in places, production persistence/integration before they count as complete roadmap capabilities. See [`docs/pending.md`](docs/pending.md) for verified gaps and [`docs/vision-and-phases.md`](docs/vision-and-phases.md) for the product roadmap.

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

## Recommended next steps

1. **Validate the end-to-end producer/consumer workflow with the first adopting team.** Confirm which current features are useful and identify operational requirements before widening scope.
2. **Validate the recently closed portal gaps:** operation search now includes deprecated APIs, the console can send cookie parameters, and environment configuration is limited to owner-team members/admins.
3. **Harden operational behavior:** define audit failure handling and decide how authenticated contract sources should work. Contract URL preview already has a configurable per-user rate limit.
4. **Make adoption priorities with the target team:** IdP group synchronization, cloud secret managers, and large-file proxying depend on their deployment needs.
5. **Settle contract integrity policy:** decide whether external OpenAPI `$ref` bundling is in scope, with explicit SSRF and source-hash rules. Then validate the early AI/workflow foundations against deterministic governance checks before calling Phase 4 ready.

This is a suggested order, not a committed delivery schedule. See [`docs/pending.md`](docs/pending.md) for details and open product decisions.

## Outstanding items

See [`docs/pending.md`](docs/pending.md): known limitations and remaining work.

## Decisions made

- Decided: self-hosted on Docker first, and REST/OpenAPI only at the start.

## License

[MIT](LICENSE) © 2026 Martia
