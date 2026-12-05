# Mason — Vision and phases

> Draft for discussion. Complements `docs/product-spec.md` (the broader specification) and `README.md` (current status).

## 1. What Mason is

**Mason is an AI-powered internal API governance portal.** It helps teams build and evolve APIs in a structured way, and helps
the entire organization discover, understand, and test them without having to ask around.

It is not an API client (like Postman). Testing, mocking, and code generation support the catalog and API lifecycle; they are
not the product itself.

### The problem

In large organizations, creating an API and making it usable across the company is difficult:

- Every team designs differently: inconsistent contracts and uneven engineering practices.
- Evolving an API without breaking consumers requires discipline that no one can monitor manually.
- Consumers do not know which APIs exist, who maintains them, or how to use them (authentication, examples, limits).
- Every API is “its own world”: it has its own authentication, secrets, and quirks.

### Principles

1. **The contract is the source of truth** (OpenAPI 3.1); code, mocks, tests, and documentation are derived from it.
2. **Git is the source of truth for the work**: every API has an associated repository. Mason does not replace the developer's IDE.
3. **Self-documenting**: every API publishes what is needed to use it without contacting anyone. The owner is the last resort.
4. **Evolution without breaking changes**: no change enters the catalog without passing compatibility checks.
5. **AI with graduated autonomy**: it acts independently on reversible, low-risk work; it proposes diffs/PRs for everything else. It never
   silently changes a contract.
6. **Secrets stay outside Mason**: references point to an external secrets manager; Mason does not store secrets.

## 2. Users

| Role | Needs |
|---|---|
| **Producer** (team that builds the API) | Create/adopt an API using good practices, evolve it without breaking consumers, and publish it. |
| **Consumer** (any team in the organization) | Discover APIs, understand how to use them, test them with valid credentials, and know whom to contact. |
| **Platform / governance** | Define policies, see catalog status, and ensure consistency. |

## 3. Two ways in

- **New APIs:** designed in Mason (forms, AI, or contract editor), using a template and hexagonal code generation.
- **Existing APIs:** *adopted*. Their OpenAPI contract is imported into the catalog; if they have no contract, AI proposes one inferred
  from code or traffic for the team to review. Once adopted, they follow the same policies and lifecycle as new APIs.

## 4. Platform capabilities

### 4.1 Catalog
A single API registry with owner (team and contact), description, version, lifecycle status
(`draft → published → deprecated → retired`), tags, dependencies, and associated repository. Search and discovery.

### 4.2 Governance
- Design linting and policies as code, configurable by organization.
- **Breaking-change checks** for every contract change (semantic diff between versions).
- Versioning and deprecation policy, with notice to consumers.
- Every API must have an owner, synchronizable with the corporate directory (SSO).

### 4.3 Consumer portal
- Generated contract documentation with examples and authentication guides.
- **Test console** through the **Mason proxy**: handles CORS, injects credentials from the secrets manager, and records usage for audit.
- A mock is available to integrate against before an API is deployed.
- The owner's contact details are visible as a fallback.

### 4.4 Producer development lifecycle
- Git repository associated with each API (contract, code, Mason configuration).
- CI with governance checks (lint, breaking changes, contract tests).
- Lightweight web-based contract editor; code is developed in the usual IDE.
- Contract changes through PRs, created manually or by AI.

### 4.5 Authentication and secrets
- Authentication schemes declared per API (API key, OAuth2, mTLS, etc.).
- Integration with external secret managers (Vault, cloud secrets). Mason stores references only.
- Per-API environments (dev/staging/prod), with their own credentials and URLs.

### 4.6 Differentiators

What sets Mason apart from catalogs (Backstage), linters/diff tools (Spectral, Optic), and API clients (Postman):

- **Real dependency graph.** Consumers are inferred from traffic through the Mason proxy (and OpenTelemetry traces later), not
  only declared by hand. This makes "this change breaks N consumers" trustworthy.
- **Contract drift from real traffic.** Compare observed requests/responses with the contract: undocumented fields, new error
  codes, and use of deprecated endpoints. It also shows which consumers are actually blocking a sunset.
- **Agents/MCP as first-class citizens.** Each API can be published as an MCP server generated from its contract, with
  permissions and audit through the proxy. Governs which APIs agents may use. *(Moved earlier than the original Phase 5.)*
- **AI with deterministic verification.** Every AI proposal passes the linter, the compatibility diff, and the consumer graph
  before being shown. The promise is "AI never proposes something that breaks a consumer".
- **Assisted migration for consumers.** On deprecation, AI opens PRs in consumer repositories to move them to the successor
  version, closing the loop that today only notifies.

### 4.7 AI across the lifecycle

| Stage | What AI does | Autonomy |
|---|---|---|
| Design | Turns natural language into a contract; suggests design improvements. | Proposes a diff |
| Adoption | Infers contracts for existing APIs. | Proposes; the team reviews |
| Evolution | Suggests compatible changes; if they are not possible, proposes a new major version and migration plan. | Proposes a PR |
| Maintenance | Detects drift between contract and implementation; keeps docs, examples, and tests current. | Acts on docs/tests only; proposes other changes |
| Consumption | Helps consumers write integrations and answers API questions using its documentation. | Autonomous (read-only) |

## 5. Phases

### Phase 1 — Foundations *(largely complete)*
OpenAPI 3.1 contract, validation, deterministic mock, hexagonal generator, contract tests, design linter, local Studio.
**Current limit:** single user, local, no catalog or lifecycle, no operational AI.

### Phase 2 — Catalog and consumer portal
Multi-user service with SSO. Catalog with owner, versions, and status. Documentation and test console with a
proxy. Import existing APIs (adoption path, no AI yet).
**Outcome:** an organization can publish APIs for other teams to discover and test.

### Phase 3 — Governance and safe evolution
Git repository per API and Mason CI. Policies as code. Breaking-change checks. Lifecycle and deprecation with
consumer notifications. Integration with secret managers. **Real dependency graph inferred from proxy traffic** and
**contract drift detection from real traffic** (§4.6).
**Outcome:** APIs evolve under shared rules without breaking consumers.

### Phase 4 — Operational AI
Design and evolution assistant (diffs/PRs) **with deterministic verification** (linter + diff + consumer graph).
Contract inference for adoption. Consumer assistant. **Assisted migration PRs** in consumer repositories on deprecation.
**MCP servers generated from contracts** (first slice of Phase 5, moved earlier).
**Outcome:** faster development while retaining good engineering practices.

### Phase 5 — Agents and AI ecosystem
Agents and MCP servers as first-class catalog resources. Multi-model playground, evaluations, and traces
(OpenTelemetry). Usage and cost analytics.

> The order of phases 4 and 5 is open to discussion; AI can move earlier if it adds value before governance is complete.

## 6. What changes from the current product

| Today | Goal |
|---|---|
| Local, single user | Team service with SSO and central catalog |
| Project is a folder | Project is a Git repository connected to the catalog |
| Testing = mock/standalone service | Testing through a proxy, with managed authentication and secrets |
| Studio as the product | Studio as a portal client |
| No lifecycle | Versions, statuses, deprecation, and ownership |
| AI only on the roadmap | AI integrated at every stage, with graduated autonomy |

## 7. Open questions

1. **Entry point:** which organization and team should adopt first? (Affects which Phase 2 capabilities we build.)
2. **Deployment model:** hosted, self-hosted, or both? With the proxy and secrets involved, self-hosted is probably best
   first for large organizations.
3. **Proxy:** audit scope, usage limits, and abuse prevention.
4. **API scope:** REST/OpenAPI only at first, or also async (AsyncAPI), gRPC, and GraphQL?
5. **Integration with existing tools:** coexist with gateways (Kong, Apigee…) and portals (Backstage), or replace them?
6. **What to do with generated code** for adopted APIs: contract and governance only, or scaffolding too?
7. **Commercial model** and which parts are open source.
