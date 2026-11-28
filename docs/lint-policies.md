# Lint policies

The catalog loads versioned OpenAPI lint policies from `services/catalog/lint-policies.yaml` at
startup. In the container image this file is installed at `/app/lint-policies.yaml`. Set
`CATALOG_LINT_POLICIES_FILE` to use another version-controlled file.

Policies are keyed by owner team slug (`api.owner_team_id`). Teams without an explicit entry use
`default`. Rules omitted from a policy keep the built-in behavior. The supported rules are
`operation-summary`, `operation-id`, `error-responses`, `security`, `pagination`, and
`request-example`.

```yaml
version: 1
default:
  block_below: null
  rules: {}
organizations:
  payments:
    block_below: 85
    rules:
      operation-id:
        enabled: true
        severity: error
      request-example:
        enabled: false
```

Rule severity is `error`, `warning`, or `info`. Each error finding costs 15 score points, each
warning costs 5, and info findings are reported without reducing the score. The score is clamped
to 0–100. If `block_below` is set, an import is rejected when its score is lower than the
threshold; equality passes. Invalid configuration fails application startup so a typo cannot
silently disable governance.
