# Mason — Contract evolution (design)

> Draft. Describes the contract-first editing flow, how contracts relate to code, and how a version is promoted
> across environments. Section 5 compares it with what the codebase does today.

## 1. Goal

Let a team **evolve an API contract inside Mason** and know, before publishing, what the change does to existing
consumers. Mason is the source of truth for the contract (contract-first); implementations are verified against it.

## 2. Key concepts

Two things that are easy to confuse are kept apart:

| Concept | Meaning | Mutable? |
|---|---|---|
| **Publish** | Freeze a contract version (`1.3.0`): validated, linted, compatibility-checked, with changelog. Says "this contract is approved". Not tied to any environment. | No. Immutable after publishing. |
| **Promote** | Make an environment (dev / staging / prod) serve a published version. It moves a pointer: `prod → 1.2.0`, `staging → 1.3.0`. Mason does not deploy code. | Yes. |

Lifecycle of a version stays `draft → published → deprecated → retired`.

## 3. Editing flow

1. **Draft.** Editing opens a mutable working copy based on a published version. A version in `draft` is not a
   dependency for anyone.
2. **Live semantic diff.** Every edit is compared with the base version using the existing `compat.diff`, and each
   change is classified `breaking` / `warning` / `non_breaking`. The diff drives the suggested semver bump.
3. **Impact.** The diff is crossed with real usage (audit events from the proxy, declared dependencies) to answer
   "who breaks, and how much traffic is affected".
4. **Review.** Owner team approves; affected consumer teams are notified for breaking changes.
5. **Publish.** The draft becomes an immutable version. The semver policy applies: from 1.0.0 only a new major may
   break compatibility (0.x: a minor is enough).
6. **Promote** through environments (section 4).
7. **Deprecate / retire** the old version with `sunset` and `successor`, as today.

AI assists at step 1 (natural language → proposed diff). Its output passes the same deterministic checks
(linter, `compat.diff`, consumer impact) before being shown.

## 4. Promotion across environments

An environment holds a pointer to a published version.

| Move | Requirements |
|---|---|
| draft → dev | None. May use a snapshot/pre-release version and the mock. |
| dev → staging | Published version; contract tests pass against the staging backend; no unapproved breaking changes. |
| staging → prod | Affected consumer teams approved; the prod implementation already satisfies the contract (verified by the proxy / contract tests). |

Mason **records which contract rules each environment** and blocks inconsistent promotions (for example, promoting to
prod a version whose backend is not deployed). Promotions are audited.

## 5. Tying the contract to code

Contract-first by default; code-first is an adoption path.

- **Contract-first (target).** The published contract generates typed clients, server stubs and mocks. CI fails if
  generated code differs from what is committed.
- **Adoption (code-first).** An existing API imports its spec. A CI job exports the spec from the repo and compares it
  with the published one; drift fails the build or opens a draft in Mason.
- **PR gate.** A CI step runs the breaking-change check on the spec diff and comments on the PR.
- **Contract tests.** Schemathesis/Dredd in CI; the proxy detects drift at runtime from real traffic.
- **Link.** `api.repo_url` identifies the repo; Mason can later open PRs there with the updated spec.

Contracts do not cover scalability, rate limits or SLAs; these can be added as contract metadata (`x-` extensions)
and enforced in the proxy.

## 6. Fit with the current model

What already exists and fits:

| Piece | Where | Status |
|---|---|---|
| Immutable versions with lifecycle `draft → published → deprecated → retired` | `domain/entities/api_version.py`, `api.py` | Fits. Matches "publish = freeze". |
| Deprecation with `sunset` and `successor`, retire guarded by sunset date | `ApiVersion.deprecate/retire` | Fits. |
| Semantic diff + breaking classification + semver policy (409 on import) | `domain/services/compat.py`, `docs/compatibility.md` | Fits. Reusable as the live diff. |
| Predecessor = highest published/deprecated version | `use_cases/versions.py` | Fits. |
| Environments per API (`base_url`, credential references) and global environments (`console_rule`) | `entities/environment.py`, `global_environment.py` | Partially fits (see gap 2). |
| Per-call audit with API, version, environment, route | `entities/audit_event.py` | Base for consumer impact. |
| `repo_url` on the API | `entities/api.py` | Metadata only. |

Gaps:

1. **No mutable draft.** `ApiVersion` states that its contract "is never modified after creation", including in
   `draft`; versions only enter through `ImportOpenApi`. The editor needs a working copy that can change until
   published (either relax immutability for `draft` only, or add a separate `ContractDraft` entity; the second keeps
   the invariant "a version row never changes").
2. **No environment ↔ version link.** `Environment` has `base_url` and credentials but not "which version runs here".
   Promotion needs a `deployment` (`api_slug`, `environment`, `version`, `at`, `by`). Without it, `dev/staging/prod`
   are just URLs.
3. **Consumer identity.** Audit events record the actor as an IP, so "N consumers break" cannot be computed yet.
   This depends on authentication and on the dependency graph from proxy traffic (Phase 3 in
   `vision-and-phases.md`).
4. **Diff coverage.** `compat` ignores `minLength/maxLength/pattern/format`, `additionalProperties`,
   `discriminator` and response headers (see `docs/compatibility.md`).
5. **No approval flow.** Publishing is a direct transition; there is no review step or consumer sign-off.
6. **No CI/repo integration.** Nothing yet exports/compares specs from a repo or comments on PRs.

## 7. Suggested order

1. Draft entity + edit endpoints + live diff (reuses `compat`) — gap 1.
2. `deployment` entity and promotion rules — gap 2.
3. Consumer impact from traffic — gap 3 (needs authentication).
4. CI gate and drift check — gap 6.
5. Approval flow — gap 5.
6. AI-assisted draft proposals, verified by the checks above.

## 8. Proposal to close the gaps

| Gap | Proposal |
|---|---|
| 1. No mutable draft | New `ContractDraft` entity (`api_slug`, `base_version`, `contract`, `author`, timestamps) kept apart from `ApiVersion`, so a version row never changes. Every save validates, lints and runs `compat.diff` against `base_version`, and returns the suggested semver. Publishing goes through `ImportOpenApi`. **Implemented, section 9.** |
| 2. No environment ↔ version link | **Implemented, section 10.** `deployment` table (`api_slug`, `environment`, `version`, `at`, `by`) and a `PromoteVersion` use case. Per-environment rules on `GlobalEnvironment` (`requires_published`, `requires_approval`, `requires_contract_tests`). The proxy resolves the active version of an environment. |
| 3. Consumer identity | Identify callers with a per-consumer API key or token (team and app) and store it in `audit_event`. An aggregate query (`api`, `route`, `consumer`, `calls/7d`) feeds the impact of a diff. Depends on authentication. |
| 4. Diff coverage | **Implemented, section 11.** Extend `compat` with `minLength/maxLength/pattern/format`, `additionalProperties`, `discriminator` and headers, with table-driven tests per rule. |
| 5. No approval flow | `approval` per draft (owner team, plus affected consumers on breaking changes); publishing requires them. |
| 6. No CI / repo integration | **Implemented, section 12.** `mason check` CLI (diff + lint against the published version) for a GitHub Action that comments on the PR, and `mason drift` to compare the exported spec with the published one. |

Order: 1 → 2 → 4 (no external dependencies), then 5 → 6, and 3 last, once authentication exists.

## 9. Implemented: contract drafts (gap 1)

Endpoints (all require write access to the API's owner team):

| Method and path | What it does |
|---|---|
| `POST /apis/{slug}/drafts` `{"base_version"}` | Open a working copy of a `published` or `deprecated` version (409 otherwise). |
| `GET /apis/{slug}/drafts` | List drafts, most recently edited first. |
| `GET /apis/{slug}/drafts/{id}` | The draft plus its `analysis`. |
| `PUT /apis/{slug}/drafts/{id}` `{"contract"}` or `{"contract_yaml"}` | Replace the contract. It is saved **even if invalid**; `analysis.errors` says why. |
| `DELETE /apis/{slug}/drafts/{id}` | Discard. |
| `POST /apis/{slug}/drafts/{id}/publish` | Create the version from the draft, move it to `published` and discard the draft. |

`analysis` contains `modified` (the contract differs from the base at all, even in documentation that the diff ignores), `errors` (OpenAPI validation), `lint_score` and `lint_findings` (with the team's lint policy),
`changes` / `breaking` / `warnings` (diff against the base version) and `suggested_version`. While `errors` is not
empty, lint and diff are skipped (they assume a valid document).

Suggested version: any breaking change → next major (next minor below 1.0.0); a warning or a compatible change → next
minor; nothing the diff can see → next patch.

Publishing reuses `ImportOpenApi`, so it keeps every import rule: validation, lint threshold, `info.version` must be
new, and breaking changes need a major bump (409 with the changes). A failed publish keeps the draft.
Storage: table `contract_draft` (migration `0013`).

## 10. Implemented: deployments and promotion (gap 2)

A **deployment** records that a version became the contract in force in an environment. They are append-only; the
current one of an environment is the latest, and going back to an older version is just another promotion.

| Method and path | What it does |
|---|---|
| `POST /apis/{slug}/environments/{env}/deployments` `{"version"}` | Promote. 201 when it changes, 200 when that version was already in force. 409 if the rules refuse it. |
| `GET /apis/{slug}/deployments` | The version in force in each environment. |
| `GET /apis/{slug}/environments/{env}/deployments` | History of one environment, newest first. |

Rules live on the global environment (`PUT /environments/{name}`, admins):

| Field | Meaning |
|---|---|
| `requires_published` | Only `published` or `deprecated` versions can be deployed here (e.g. staging, prod). |
| `requires_deployed_in` | The version must have been deployed in that environment first (e.g. `prod` requires `staging`). History counts, so rolling prod back is allowed even after staging moved on. |

A retired version is never deployable. The environment must exist as a global environment. Each change is audited as
`deployment.promote` (visible in `GET /audit-events`). Storage: table `deployment` and two columns on
`global_environment` (migration `0014`).

Not done yet: approvals and contract tests as promotion requirements (gaps 5 and 6), and the proxy using the active
version of an environment instead of the one named in each request.

## 11. Implemented: wider diff coverage (gap 4)

`compat.diff` now also classifies, in both drafts and imports:

- numeric, length and size bounds (`minLength`, `maxLength`, `minimum`, `maximum`, `exclusive*`, `minItems`, `maxItems`,
  `minProperties`, `maxProperties`), `pattern`, `format` and `multipleOf`;
- `additionalProperties` (closing it breaks requests; a schema value is compared like a map);
- `discriminator`, even when the `oneOf` it belongs to is unchanged;
- response headers (removed, became optional, schema changed; names are case-insensitive).

The rule of thumb is who validates the data: for requests the server does, so a stricter schema is breaking; for
responses the client relies on the promise, so a looser one is a warning and a stricter one is compatible. Full table in
`docs/compatibility.md`. Because the draft analysis and the import share `compat.diff`, existing contracts may now show
new changes (and a few new 409s on import) that were previously invisible.

## 12. Implemented: CI gate and drift check (gap 6)

The logic stays in the server (one source of truth, including the team's lint policy); the CLI is a thin client.

**Endpoint** `POST /apis/{slug}/check` with `{"contract" | "contract_yaml", "against"?}`. A dry run of an import: nothing is
saved. It returns `blockers` (why an import would be refused; empty = accepted), `errors`, lint, `changes` /
`breaking` / `warnings`, `suggested_version`, `against` (what it compared with) and `identical` (the declared version
exists with exactly this contract). Blockers: invalid OpenAPI, non-semver `info.version`, the same version already exists
with a *different* contract (versions are immutable), a breaking change without a major bump, and a lint score below the
team's threshold. The base to compare with is `against` if given, else the same version if it exists (drift), else the
highest published version below it (what an import would use).

**CLI** `mason` (`services/catalog`, entry point `catalog.adapters.inbound.cli.mason:main`; the file only uses the
standard library, so it can also be vendored and run as `python mason.py`). Configuration: `MASON_URL`, `MASON_TOKEN`.

```
mason check openapi.yaml --api orders [--against 1.2.0] [--format text|markdown|json]
mason drift openapi.yaml --api orders --env prod       # compares with the version in force in prod
```

Exit code: `0` fine, `1` blockers (check) or any difference (drift), `2` usage, unreadable file, unknown API or
connection error. `--format markdown` produces a pull-request comment.

`docs/examples/mason-check.yml` is a GitHub Action that runs `check` on pull requests (comment + failing status) and
`drift` against production on `main`.

Not done: opening PRs in the repository with the updated spec when a version is published, and a Mason-hosted GitHub App.

## 13. Implemented: UI for drafts and promotion

Only with the catalog service (`make dev`); the in-memory mock has neither drafts nor deployments, so the UI hides them.

- **Versions tab → "Edit contract…"** on a published or deprecated version opens a draft and goes to the editor.
- **Editor** (`/apis/{slug}/drafts/{id}`, `pages/api/DraftEditor.tsx`), two ways to edit the same document:
  - **Visual** (default, `features/evolution/VisualEditor.tsx`): endpoints on the left, each with a badge counting the
    breaking / to-review / compatible changes it has. Picking one edits its summary, description, `operationId`,
    deprecation, parameters, request body and each response, down to the fields of their schemas (type, required,
    description, format, allowed values, pattern and length/number limits). Shared schemas say so, since changing them
    changes every endpoint that uses them. Adding or removing an endpoint, body or response is one click (removals ask
    first). Structures it does not model (unions, nested objects, shared parameters) are shown read-only and changed in Code.
  - **Code**: the contract as text (JSON or YAML). The visual editor needs JSON; with YAML it asks you to use Code.
  - Edits go through `domain/contractEdit.ts`, which changes only what you touched: extensions, examples and anything else
    in the document survive. Text fields apply when you leave them, so a half-typed name never rewrites the contract.
  - Every pause of 600 ms saves the draft and the right side shows, from the service's analysis, validation errors, the
    changes against the base version, the lint score and the version semver calls for. If `info.version` is the base one or
    too low, a button writes the suggested version into the contract. Publishing asks for confirmation, creates the version
    and opens it. An invalid contract is saved anyway and its errors are shown.
- **Versions tab → "Open drafts"** lists unfinished drafts so work in progress is not lost.
- **Versions tab → "In force per environment"** shows the version each environment serves and deploys another one. When the
  environment's rules refuse it (e.g. `prod` needs `staging` first) the service's reason is shown.
- **Environments page → "Promotion rules"** sets `requires_published` and `requires_deployed_in` per environment.
  Editing any other setting of an environment keeps its rules (the service replaces the whole environment on a PUT).

Still on mock data: the *Compare* page (`pages/api/Compare.tsx`) shows fixed example changes. The service already has
`GET /apis/{slug}/diff`; wiring it would give a real comparison between any two versions.

**When Publish turns on.** The "Publish this draft as a new version" card at the top of the right column is a checklist, with the
button inside it: the draft is saved, the contract is valid, and `info.version` is a number other than the base's (versions are
immutable) that fits the changes (a breaking change needs a new major, 0.x a new minor). That includes edits that only touch
documentation. `info.version` is an input in the card, with a "Use X" button for the number semver calls for, and a line says
which condition is missing.
