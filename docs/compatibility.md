# Compatibility checks

When a version is imported, Mason compares it with its **predecessor**: the highest semver version lower than the new one
whose status is `published` or `deprecated` (no one depends on a draft). If there is no predecessor, no comparison is made.

## Policy

- `info.version` must be semver (`MAJOR.MINOR.PATCH[-pre][+build]`); otherwise, the import returns 422.
- If a change is **breaking** and the new version is not allowed to break compatibility, the import is rejected with **409** and nothing is saved:
  - from 1.0.0 onward, only a new **major** version may break compatibility;
  - for 0.x versions, a new **minor** version is sufficient (the API is inherently unstable).
- `warning` changes do not block the import; they are reported for human review. They are: changes in `oneOf/anyOf/allOf`
  or in a `discriminator`; two different `pattern`/`format`/`multipleOf` values (Mason cannot tell which is stricter);
  a response constraint that becomes looser or is removed (clients may rely on it); `additionalProperties` restricted to a
  schema in a request.
- A successful import response includes `compatibility` (the compared version and the changes).
- `GET /apis/{slug}/diff?from=1.0.0&to=2.0.0` compares any two versions.

## What counts as a breaking change

For each rule, ask: *Will a client written against the old version continue to work with the new one?*
Requests can become more permissive, not stricter; responses can provide more information, not less or broader types.

| Breaking | Compatible |
|---|---|
| Remove an operation or route | Add an operation |
| Add a required parameter, make an existing one required, or remove a parameter | Add an optional parameter |
| Add a required request body or make it required; remove an accepted content type | Add an optional request body |
| Request: add a required property or make one required, use a stricter type, remove `enum` values, or add an `enum` | Request: add an optional property, use a broader type, add `enum` values |
| Response: remove a status code, content type, or property; make a required property optional; change to a type not covered by the previous type | Response: add status codes or properties; use a narrower type |
| Response: add `enum` values (the client may not know them) or remove the `enum` | Response: use an `enum` with fewer values |
| Add authentication to a public operation; remove an authentication option | Remove authentication; add authentication options |
| Request: tighten a bound (`minLength`, `maxLength`, `minimum`, `maximum`, `exclusive*`, `minItems`, `maxItems`, `minProperties`, `maxProperties`); add a `pattern` or `format`; close `additionalProperties` (`false`) | Request: relax or remove a bound; remove a `pattern` or `format`; open `additionalProperties` |
| Response: remove a header, or make a required header optional | Response: add a header; tighten a response bound |

Local `$ref` references are resolved (a change to a shared schema affects all its usages); cycles do not stall analysis.

## Limits

- Checks cover type constraints, `enum`, `required`, `properties`, `items`, numeric/length/size bounds, `pattern`,
  `format`, `multipleOf`, `additionalProperties`, `discriminator`, parameters, request bodies, responses, response
  headers and security.
- Two `pattern` or `format` values are never ranked, only reported as a warning. Adding one to a request is breaking
  because any value a client sent may now be rejected.
- `additionalProperties` as a schema is compared like any map value; `false` is judged only for requests (a response that
  promises fewer properties does not break a client).
- Header names are compared case-insensitively; `Content-Type` is described by `content` and ignored here.
- Not compared: `default`, `readOnly`/`writeOnly`, `nullable` outside `type`, `uniqueItems`, `dependentRequired`, `not`,
  `if/then/else`, `x-` extensions, links and callbacks.
- External `$ref` references are not resolved.
