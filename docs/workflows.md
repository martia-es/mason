# Workflows

A workflow is an ordered list of API operations from the catalog. Mason **executes** it: each step is
called through the same proxy as the test console (`TryOperation`), so every protection applies: contract-only
operations, SSRF-protected forwarding, secret references masked everywhere, rate limits, and one audit event per call.

## Definition

`POST /workflows` (team members only) with `name`, `owner_team_id` and `steps`. Each step:

| Field | Meaning |
|---|---|
| `id` | Letters, digits, `-`, `_` (no dots). Referenced as `steps.<id>`. |
| `api_slug`, `operation_id`, `version` | The operation to call. No `version`: the latest **published** one, resolved when the run starts. |
| `input_mapping` | `path_params`, `query`, `headers`, `body`. Values may contain references (below). |
| `on_error` | `fail` (default): stop, mark the rest `skipped`. `continue`: record the failure and go on. `compensate`: stop and undo. |
| `compensation` | Optional `{api_slug, operation_id, version?, input_mapping}`: what undoes this step. |

Saving validates that every API, version and operation exists, that `input_mapping` only uses the keys above, and that a step only
reads the output of steps **before** it (a compensation may also read its own step).

## References

- `{{input.name}}`: a value given when the run starts.
- `{{steps.<id>.status}}`, `{{steps.<id>.headers.location}}` (lower-case), `{{steps.<id>.body.items[0].id}}`: an earlier response.
  The body is parsed as JSON when it is JSON, otherwise it is text.

A string that is **exactly** one reference keeps the value's type (`"{{input.n}}"` → `7`); inside a longer string it becomes text.
A reference that cannot be resolved fails that step **before** anything is sent. Any other `{{KEY}}` is an environment variable
and is expanded by the proxy as usual (secret variables are still refused in request fields).

## Running

`POST /workflows/{id}/runs` with `{"environment": "dev", "inputs": {...}}` returns **202** with the run; poll
`GET /workflows/{id}/runs/{run_id}` until `status` is not `running`. `GET /workflows/{id}/runs` lists the latest.

- **Who:** members of the owning team and platform admins. A run uses the environments' credentials, so it counts as a write.
  The starter must also be able to see every API involved.
- **Needs:** the proxy enabled (409 otherwise), a known global environment (422), and every step/compensation resolvable (422).
- **Success of a step:** the call completed with an HTTP status below 400. Redirects are not followed.
- **Final status:** `succeeded`; `failed` (stopped); `partial` (something failed under `continue`); `compensated` (failed, then every undo
  ran fine; with nothing to undo it is just `failed`); `interrupted` (see below).
- **Limits:** at most 20 runs in progress, 4 executing at once, 5 minutes per run (the remaining steps are `skipped`).

## What is stored

Per step: status, HTTP status, duration, error text, API/version/operation. Never request or response bodies, and only the **names** of
the inputs (values may be sensitive). Calls themselves are audited like any proxy request.

## Limits of this version

- A run lives in the process that started it. If that process dies, the run stops being updated and is reported `interrupted` after
  2 minutes without progress; it is **not** resumed, and there is no automatic retry.
- No conditions, loops, parallel steps or scheduling; each step is one operation.
- No retention policy for runs yet.
