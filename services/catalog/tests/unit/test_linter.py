from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.linter import lint, score
from tests.contracts import GOOD, SLOPPY


def test_clean_contract_has_no_findings() -> None:
    assert lint(GOOD) == []
    assert score([]) == 100


def test_sloppy_contract_triggers_expected_rules() -> None:
    findings = lint(SLOPPY)
    rules = {(f.rule, f.location) for f in findings}
    assert ("operation-summary", "GET /things") in rules
    assert ("operation-id", "GET /things") in rules  # List_Things no es camelCase
    assert ("error-responses", "GET /things") in rules
    assert ("pagination", "GET /things") in rules
    assert ("security", "POST /things") in rules
    assert ("request-example", "POST /things") in rules
    assert score(findings) == 100 - 5 * len(findings)


def test_hash_is_stable_regardless_of_key_order() -> None:
    assert contract_sha256({"a": 1, "b": 2}) == contract_sha256({"b": 2, "a": 1})
    assert contract_sha256({"a": 1}) != contract_sha256({"a": 2})


def _with_refs() -> dict:  # type: ignore[type-arg]
    return {
        "openapi": "3.1.0",
        "info": {"title": "T", "version": "1.0.0"},
        "security": [{"k": []}],
        "components": {
            "parameters": {
                "Limit": {"name": "limit", "in": "query", "schema": {"type": "integer"}}
            },
            "responses": {"Err": {"description": "error"}},
            "schemas": {"Things": {"type": "array", "items": {"type": "string"}}},
            "requestBodies": {
                "NewThing": {
                    "content": {"application/json": {"schema": {"type": "string"}, "example": "x"}}
                }
            },
        },
        "paths": {
            "/things": {
                "parameters": [{"$ref": "#/components/parameters/Limit"}],
                "get": {
                    "summary": "List",
                    "operationId": "listThings",
                    "responses": {
                        "200": {
                            "description": "ok",
                            "content": {
                                "application/json": {
                                    "schema": {"$ref": "#/components/schemas/Things"}
                                }
                            },
                        },
                        "default": {"$ref": "#/components/responses/Err"},
                    },
                },
                "post": {
                    "summary": "Create",
                    "operationId": "createThing",
                    "requestBody": {"$ref": "#/components/requestBodies/NewThing"},
                    "responses": {"500": {"$ref": "#/components/responses/Err"}},
                },
            }
        },
    }


def test_shared_components_are_seen_by_the_rules() -> None:
    assert lint(_with_refs()) == []  # pagination via $ref'd param, example via $ref'd body


def test_pagination_is_still_flagged_when_the_array_comes_from_a_ref() -> None:
    c = _with_refs()
    del c["paths"]["/things"]["parameters"]
    rules = [(f.rule, f.location) for f in lint(c)]
    assert rules == [("pagination", "GET /things")]  # the array type is only reachable via $ref


def test_missing_example_is_flagged_through_a_ref() -> None:
    c = _with_refs()
    del c["components"]["requestBodies"]["NewThing"]["content"]["application/json"]["example"]
    assert [(f.rule, f.location) for f in lint(c)] == [("request-example", "POST /things")]


def test_error_responses_through_a_ref_count() -> None:
    c = _with_refs()
    c["components"]["responses"]["Err"] = {"description": "x"}
    del c["paths"]["/things"]["get"]["responses"]["default"]
    assert [(f.rule, f.location) for f in lint(c)] == [("error-responses", "GET /things")]


def test_unresolved_and_circular_refs_do_not_crash_the_linter() -> None:
    c = _with_refs()
    c["components"]["schemas"]["Loop"] = {"$ref": "#/components/schemas/Loop"}
    c["paths"]["/things"]["post"]["requestBody"] = {"$ref": "#/components/requestBodies/Missing"}
    c["paths"]["/things"]["get"]["parameters"] = [{"$ref": "#/components/schemas/Loop"}]
    assert isinstance(lint(c), list)


def test_a_path_item_defined_by_ref_is_linted() -> None:
    c = _with_refs()
    c["components"]["pathItems"] = {"Things": c["paths"]["/things"]}
    c["paths"] = {"/things": {"$ref": "#/components/pathItems/Things"}}
    assert lint(c) == []
