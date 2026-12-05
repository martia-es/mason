# Mason UI

Mason's web portal: Vite + React 19 + TypeScript. It replaces the static mock (`../ui-mock`) and retains the same design.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # vitest (domain, repository, and UI flows)
npm run typecheck && npm run lint && npm run build
```

## How it is structured

| Layer | Location | Purpose |
|---|---|---|
| Routes | `src/router.tsx` | Nested layouts: `AppShell` (menu + breadcrumb) and `ApiLayout` (API header and tabs). Less frequently used screens are loaded on demand. |
| Data | `src/data/` | `Repository` interface with an in-memory implementation seeded from mock data. TanStack Query consumes it: caching, optimistic updates with rollback, and refetching to confirm. |
| Domain | `src/domain/` | Pure rules without React: linting, environments and variables, OpenAPI parser, code examples. This area has the most test coverage. |
| Features | `src/features/` | `console/` (Try API) and `environments/` (environment, variable, and secret manager). |
| Pages | `src/pages/` | One per screen. |

Key decisions:

- **All tabs for an API share a layout.** `ApiLayout` provides the header, side menu (always “Catalog”), and breadcrumb; only the content changes. Try API is the only page that uses the full width (`handle.raw`).
- **Shareable state lives in the URL:** catalog search (`?q=`), selected endpoint (`?sel=slug:index`), version (`?v=`), and environment (`?env=`).
- **Environments have two levels.** Global (`/environments`: description and console protection) and per-API (base URL and credentials). Variables and secrets form a key × environment matrix: adding a key creates it in every environment; adding an environment creates it for every key. A secret stores only a reference (`env://MASON_SECRET_…`).

## Connect to the backend

Two modes, with the same UI:

```bash
npm run dev        # in-memory data (from the mock); reloading resets everything

# 1. Start the catalog (without DATABASE_URL it uses memory and starts empty)
cd ../services/catalog && uv run uvicorn catalog.main:app --port 8000
# 2. Seed demo data through its real API (once per start)
cd ../../ui && MASON_API_URL=http://localhost:8000 node scripts/seed-backend.ts
# 3. Run the UI against the service
MASON_API_URL=http://localhost:8000 npm run dev:api
```

`MASON_API_URL` is where the service listens (default: `http://localhost:8000`, as in `infra/docker-compose.yml`); Vite forwards `/api/*` there.

**What goes to the service:** APIs and their lifecycle, versions (with the successor as a version of the same API), contract imports (the server validates them and displays errors), global environments (and their console rule) and per-API environments (base URL with `{{KEY}}` and secret references), variables and secrets, teams, dependencies, and audit events.

**What remains in the browser** (`localStorage`): only the log of simulated requests, and only with in-memory data. In API mode, everything goes to the service.

The console sends requests through the service proxy (`/try`, `/try/stream`), which enforces the `readonly` rule, injects credentials, and audits; with in-memory data, requests are still simulated. Lint policies are not shown in the UI: they are configuration (`lint-policies.yaml`) and only drive import scoring. Limits: the console only sends JSON bodies; in teams, the “name” entered when adding someone is their *username* (subject), and that person must have signed in before. The base URL is stored with its `{{KEY}}` variables, which the service fills in for each request.

The code lives in `src/data/http/` (`client`, `mappers`, `repository`); the implementation is selected in `src/data/select.ts` according to `VITE_DATA`.
