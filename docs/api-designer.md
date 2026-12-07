# Mason — Guided API designer

> Status: v1 implemented (CRUD, async job, action) in `POST /designer/generate` and the UI "Guided" tab (only with the catalog service; the in-memory mock keeps the advanced editor). Pattern-aware lint findings are still pending.
>
> Draft for discussion. Replaces the blank "New API" form (requests / params / body / responses / models) with a pattern-driven flow.

## Problem

The current "Design it here" screen requires knowing OpenAPI vocabulary up front, nests three levels (requests → Params/Body/Responses, models apart) and shows feedback (findings, score) below the fold. It scores a design after the fact instead of guiding it.

## Proposal

1. **Pick a pattern** (what do you want to expose?).
2. **Fill the pattern's parameters** (resource name, fields, operations…). Pasting a JSON example infers the model.
3. **Live preview pinned on the right**: OpenAPI, docs and findings recomputed on every edit.
4. **Advanced mode**: the current request/model editor, for anything the patterns do not cover.

```
┌─ Pattern + parameters ─┬─ Live preview ──────────────┐
│ Resource: Shipping Label│ Score 92                    │
│ Fields: id, carrier,…   │ ✓ Pagination on lists       │
│ [x] List [x] Create     │ ⚠ Missing 404 on GET /{id}  │
│ [Advanced ▸]            │ [OpenAPI] [Docs] [Findings] │
└─────────────────────────┴─────────────────────────────┘
```

## Patterns (v1)

| Pattern | Generated contract |
|---|---|
| **CRUD** | Collection + item paths, selectable operations, pagination on list, `404`, standard error model. |
| **Async job** | `POST /jobs` → `202` + `Location`; `GET /jobs/{id}` → state (`pending/running/done/failed`) and result; optional `DELETE` to cancel. |
| **Action** | `POST /{resource}/{id}:{verb}` for operations that are not resource CRUD. |

Patterns can be combined (e.g. a CRUD resource with an async action).

Later: polling (`ETag`/`304`, `?since=`), webhooks (OpenAPI 3.1 `callbacks`), bulk (`207`).

## Design notes

- **Decision:** the generator lives in the catalog (`services/catalog`), exposed as an endpoint: the UI sends `{pattern, parameters}` and receives the OpenAPI document. One place for generation and lint policies; the UI, AI and import reuse it.
- A pattern is a declarative template: `(pattern, parameters) → OpenAPI fragment`. Extensible per organization.
- Reuse the existing findings endpoint (recomputed on each edit); no new scoring path.
- Lint policies become pattern-aware: e.g. an async job without a status endpoint or without `202` is a finding.
- AI (later): natural-language description → proposed pattern + parameters, reviewed by the user before saving (principle 5: never silently change a contract).

## Open questions

- Round-tripping: can an API created with patterns be re-opened in the guided flow, or only in Advanced mode?
- Naming/pluralization rules and error-model defaults: taken from lint policies or fixed?
