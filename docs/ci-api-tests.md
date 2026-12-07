# API publication tests from CI

Every API version must have a successful CI attestation before it can move from `draft` to
`published`. Mason does not run the tests: the API owner's CI runs them against the candidate
implementation and reports the result.

## Required checks

- `covered_operations` must exactly match every HTTP operation in the candidate OpenAPI contract,
  identified as `METHOD /path` (for example `GET /orders/{orderId}`).
- The owner suite must contain at least one test per operation and every owner test must pass.
- Every selected consumer replay must pass. Consumers upload cases from their own test suites;
  API owners approve them before CI can sample them. If none are approved yet, the consumer counters
  can be zero.
- `contract_sha256` must match the immutable candidate version. Evidence for an older contract
  cannot authorize a newer one.

## Imported candidate flow

1. Import the candidate with `POST /apis/import`; it is stored as a draft and the response includes
   `version.contract_sha256`.
2. Deploy that candidate to the team's test environment and run the owner suite and the selected
   consumer replay set in CI. CI obtains an approved random sample from
   `GET /apis/{slug}/versions/{version}/consumer-tests/sample` and runs every returned case.
3. If both suites pass, report the attestation with `PUT
   /apis/{slug}/versions/{version}/test-results`:

```json
{
  "contract_sha256": "<sha256 returned by Mason>",
  "covered_operations": ["GET /orders", "POST /orders", "GET /orders/{orderId}"],
  "owner_tests_total": 18,
  "owner_tests_passed": 18,
  "consumer_tests_total": 2,
  "consumer_tests_passed": 2,
  "consumer_test_ids_sampled": ["<case-id-1>", "<case-id-2>"],
  "consumer_test_ids_passed": ["<case-id-1>", "<case-id-2>"],
  "consumer_sample_id": "<sample-id>",
  "commit": "<git commit sha>",
  "run_url": "https://ci.example/runs/123"
}
```

4. Publish using `POST /apis/{slug}/versions/{version}/lifecycle` with
   `{"target":"published"}`. Mason returns `409` if evidence is missing or invalid.

The caller must authenticate as a writer for the API's owner team. `run_url` and the test summary
are retained on the version for audit. Retrying an attestation replaces the previous draft
attestation; once published, the version cannot be changed.

## Saved design drafts

For `POST /apis/{slug}/drafts/{draft_id}/publish`, include the same attestation fields in the
request body. Mason validates the evidence against the draft contract while creating and publishing
its immutable version. This keeps the publish action atomic.

## Registering consumer cases

Consumers upload fixtures maintained in their own test suites with `POST /apis/{slug}/consumer-tests`.
The body contains `method`, `path`, `path_params`, `query`, `body`, `expected_status`, and
`expected_body`. Mason does not capture production traffic. The API owner reviews the cases with
`GET /apis/{slug}/consumer-tests` and approves a case using
`POST /apis/{slug}/consumer-tests/{case_id}/approve`. Approved cases can be removed with
`DELETE /apis/{slug}/consumer-tests/{case_id}`.

Each submission notifies the owner team in the portal's bell (`kind: consumer_test`), except the
submitter. A member gets at most one unread reminder per API, however many cases arrive; once read,
the next submission reminds again. The notification opens the API's review queue.

Example fixture:

```json
{
  "method": "GET",
  "path": "/orders/{orderId}",
  "path_params": {"orderId": "fixture-order-7"},
  "query": {},
  "body": null,
  "expected_status": 200,
  "expected_body": {"id": "fixture-order-7", "status": "paid"}
}
```

The candidate CI fetches a random sample of up to 20 fixtures for its version, executes every
returned case, and reports the `sample_id` and case IDs. Mason checks that the sample was issued for
that exact API version, has not been used before, contains approved cases, and that every sampled
case passed.

Case requests intentionally have no headers or cookies field, so credentials are supplied by the
consumer CI environment and are not stored in Mason. Consumers should submit synthetic or sanitized
fixtures; Mason cannot infer whether values in arbitrary request/response bodies are personal data.
