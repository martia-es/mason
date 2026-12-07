import copy
from collections.abc import Callable
from typing import Any

import pytest

from catalog.domain.services.compat import Severity, breaking, diff

Mutation = Callable[[dict[str, Any]], None]

BASE: dict[str, Any] = {
    "openapi": "3.1.0",
    "info": {"title": "Orders", "version": "1.0.0"},
    "components": {
        "securitySchemes": {"key": {"type": "apiKey", "in": "header", "name": "X-Key"}},
        "schemas": {
            "Order": {
                "type": "object",
                "required": ["id", "status"],
                "properties": {
                    "id": {"type": "string"},
                    "status": {"type": "string", "enum": ["open", "closed"]},
                    "total": {"type": "number"},
                    "lines": {
                        "type": "array",
                        "items": {"type": "object", "properties": {"sku": {"type": "string"}}},
                    },
                },
            },
            "NewOrder": {
                "type": "object",
                "required": ["sku"],
                "properties": {
                    "sku": {"type": "string"},
                    "qty": {"type": "integer"},
                    "kind": {"type": "string", "enum": ["a", "b"]},
                },
            },
        },
    },
    "paths": {
        "/orders": {
            "get": {
                "security": [{"key": []}],
                "parameters": [{"name": "limit", "in": "query", "schema": {"type": "integer"}}],
                "responses": {
                    "200": {
                        "description": "ok",
                        "content": {
                            "application/json": {
                                "schema": {
                                    "type": "array",
                                    "items": {"$ref": "#/components/schemas/Order"},
                                }
                            }
                        },
                    },
                    "404": {"description": "nope"},
                },
            },
            "post": {
                "security": [{"key": []}],
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {"schema": {"$ref": "#/components/schemas/NewOrder"}}
                    },
                },
                "responses": {"201": {"description": "created"}},
            },
        },
        "/orders/{id}": {
            "parameters": [
                {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
            ],
            "get": {"security": [{"key": []}], "responses": {"200": {"description": "ok"}}},
        },
    },
}


def get_op(c: dict[str, Any]) -> dict[str, Any]:
    return c["paths"]["/orders"]["get"]  # type: ignore[no-any-return]


def post_op(c: dict[str, Any]) -> dict[str, Any]:
    return c["paths"]["/orders"]["post"]  # type: ignore[no-any-return]


def schemas(c: dict[str, Any]) -> dict[str, Any]:
    return c["components"]["schemas"]  # type: ignore[no-any-return]


def ok200(c: dict[str, Any]) -> dict[str, Any]:
    return get_op(c)["responses"]["200"]["content"]["application/json"]  # type: ignore[no-any-return]


# (id, mutation, expected rule, expected severity)
CASES: list[tuple[str, Mutation, str, Severity]] = [
    (
        "operation removed",
        lambda c: c["paths"]["/orders"].pop("post"),
        "operation-removed",
        Severity.BREAKING,
    ),
    (
        "path removed",
        lambda c: c["paths"].pop("/orders/{id}"),
        "operation-removed",
        Severity.BREAKING,
    ),
    (
        "operation added",
        lambda c: c["paths"]["/orders"].update(delete={"responses": {"204": {"description": "x"}}}),
        "operation-added",
        Severity.NON_BREAKING,
    ),
    (
        "optional param added",
        lambda c: get_op(c)["parameters"].append(
            {"name": "q", "in": "query", "schema": {"type": "string"}}
        ),
        "param-added-optional",
        Severity.NON_BREAKING,
    ),
    (
        "required param added",
        lambda c: get_op(c)["parameters"].append(
            {"name": "q", "in": "query", "required": True, "schema": {"type": "string"}}
        ),
        "param-added-required",
        Severity.BREAKING,
    ),
    (
        "param removed",
        lambda c: get_op(c)["parameters"].clear(),
        "param-removed",
        Severity.BREAKING,
    ),
    (
        "param became required",
        lambda c: get_op(c)["parameters"][0].update(required=True),
        "param-became-required",
        Severity.BREAKING,
    ),
    (
        "param type narrowed",
        lambda c: get_op(c)["parameters"][0].update(schema={"type": "boolean"}),
        "type-changed",
        Severity.BREAKING,
    ),
    (
        "request type widened is safe",
        lambda c: schemas(c)["NewOrder"]["properties"]["qty"].update(type="number"),
        "type-widened",
        Severity.NON_BREAKING,
    ),
    (
        "request type narrowed",
        lambda c: schemas(c)["NewOrder"]["properties"]["qty"].update(type="string"),
        "type-changed",
        Severity.BREAKING,
    ),
    (
        "request prop added required",
        lambda c: (
            schemas(c)["NewOrder"]["properties"].update(cur={"type": "string"}),
            schemas(c)["NewOrder"]["required"].append("cur"),
        ),
        "request-prop-added-required",
        Severity.BREAKING,
    ),
    (
        "request prop added optional",
        lambda c: schemas(c)["NewOrder"]["properties"].update(note={"type": "string"}),
        "request-prop-added",
        Severity.NON_BREAKING,
    ),
    (
        "request prop became required",
        lambda c: schemas(c)["NewOrder"]["required"].append("qty"),
        "request-prop-became-required",
        Severity.BREAKING,
    ),
    (
        "request prop removed",
        lambda c: schemas(c)["NewOrder"]["properties"].pop("qty"),
        "request-prop-removed",
        Severity.WARNING,
    ),
    (
        "request enum value removed",
        lambda c: schemas(c)["NewOrder"]["properties"]["kind"].update(enum=["a"]),
        "request-enum-value-removed",
        Severity.BREAKING,
    ),
    (
        "request enum value added is safe",
        lambda c: schemas(c)["NewOrder"]["properties"]["kind"].update(enum=["a", "b", "c"]),
        "request-enum-value-added",
        Severity.NON_BREAKING,
    ),
    (
        "request enum introduced",
        lambda c: schemas(c)["NewOrder"]["properties"]["qty"].update(enum=[1, 2]),
        "enum-added",
        Severity.BREAKING,
    ),
    (
        "request media type removed",
        lambda c: post_op(c)["requestBody"]["content"].clear(),
        "request-media-type-removed",
        Severity.BREAKING,
    ),
    (
        "response removed",
        lambda c: get_op(c)["responses"].pop("404"),
        "response-removed",
        Severity.BREAKING,
    ),
    (
        "response added",
        lambda c: get_op(c)["responses"].update({"429": {"description": "slow"}}),
        "response-added",
        Severity.NON_BREAKING,
    ),
    (
        "response media type removed",
        lambda c: get_op(c)["responses"]["200"]["content"].clear(),
        "response-media-type-removed",
        Severity.BREAKING,
    ),
    (
        "response prop removed",
        lambda c: schemas(c)["Order"]["properties"].pop("total"),
        "response-prop-removed",
        Severity.BREAKING,
    ),
    (
        "response prop added",
        lambda c: schemas(c)["Order"]["properties"].update(extra={"type": "string"}),
        "response-prop-added",
        Severity.NON_BREAKING,
    ),
    (
        "response prop became optional",
        lambda c: schemas(c)["Order"]["required"].remove("id"),
        "response-prop-became-optional",
        Severity.BREAKING,
    ),
    (
        "response type changed",
        lambda c: schemas(c)["Order"]["properties"]["total"].update(type="string"),
        "type-changed",
        Severity.BREAKING,
    ),
    (
        "response type narrowed is safe",
        lambda c: schemas(c)["Order"]["properties"]["total"].update(type="integer"),
        "type-narrowed",
        Severity.NON_BREAKING,
    ),
    (
        "response enum value added",
        lambda c: schemas(c)["Order"]["properties"]["status"].update(
            enum=["open", "closed", "void"]
        ),
        "response-enum-value-added",
        Severity.BREAKING,
    ),
    (
        "response enum value removed is safe",
        lambda c: schemas(c)["Order"]["properties"]["status"].update(enum=["open"]),
        "response-enum-value-removed",
        Severity.NON_BREAKING,
    ),
    (
        "response enum dropped",
        lambda c: schemas(c)["Order"]["properties"]["status"].pop("enum"),
        "response-enum-removed",
        Severity.BREAKING,
    ),
    (
        "nested array item prop removed",
        lambda c: schemas(c)["Order"]["properties"]["lines"]["items"]["properties"].pop("sku"),
        "response-prop-removed",
        Severity.BREAKING,
    ),
    (
        "auth removed is safe",
        lambda c: get_op(c).update(security=[]),
        "security-removed",
        Severity.NON_BREAKING,
    ),
    (
        "operation deprecated",
        lambda c: get_op(c).update(deprecated=True),
        "operation-deprecated",
        Severity.NON_BREAKING,
    ),
    (
        "composition changed",
        lambda c: schemas(c)["Order"]["properties"].update(total={"oneOf": [{"type": "string"}]}),
        "schema-composition-changed",
        Severity.WARNING,
    ),
    (
        "request minLength tightened",
        lambda c: schemas(c)["NewOrder"]["properties"]["sku"].update(minLength=3),
        "request-constraint-tightened",
        Severity.BREAKING,
    ),
    (
        "request maximum lowered",
        lambda c: schemas(c)["NewOrder"]["properties"]["qty"].update(maximum=10),
        "request-constraint-tightened",
        Severity.BREAKING,
    ),
    (
        "request pattern added",
        lambda c: schemas(c)["NewOrder"]["properties"]["sku"].update(pattern="^[A-Z]+$"),
        "request-pattern-added",
        Severity.BREAKING,
    ),
    (
        "request format added",
        lambda c: schemas(c)["NewOrder"]["properties"]["sku"].update(format="uuid"),
        "request-format-added",
        Severity.BREAKING,
    ),
    (
        "request body closed to extra properties",
        lambda c: schemas(c)["NewOrder"].update(additionalProperties=False),
        "request-additional-properties-closed",
        Severity.BREAKING,
    ),
    (
        "request extra properties restricted to a schema",
        lambda c: schemas(c)["NewOrder"].update(additionalProperties={"type": "string"}),
        "request-additional-properties-restricted",
        Severity.WARNING,
    ),
    (
        "response maxLength added",
        lambda c: schemas(c)["Order"]["properties"]["id"].update(maxLength=20),
        "response-constraint-tightened",
        Severity.NON_BREAKING,
    ),
    (
        "response format added",
        lambda c: schemas(c)["Order"]["properties"]["id"].update(format="uuid"),
        "response-format-added",
        Severity.NON_BREAKING,
    ),
    (
        "discriminator changed",
        lambda c: schemas(c)["Order"].update(discriminator={"propertyName": "status"}),
        "discriminator-changed",
        Severity.WARNING,
    ),
    (
        "response header added",
        lambda c: get_op(c)["responses"]["200"].update(
            headers={"X-Total": {"schema": {"type": "integer"}}}
        ),
        "response-header-added",
        Severity.NON_BREAKING,
    ),
]


def mutated(mutation: Mutation) -> dict[str, Any]:
    c = copy.deepcopy(BASE)
    mutation(c)
    return c


@pytest.mark.parametrize(("name", "mutation", "rule", "severity"), CASES, ids=[c[0] for c in CASES])
def test_classification(name: str, mutation: Mutation, rule: str, severity: Severity) -> None:
    got = {(c.rule, c.severity) for c in diff(BASE, mutated(mutation))}
    assert (rule, severity) in got, got


def test_identical_contracts_have_no_changes() -> None:
    assert diff(BASE, copy.deepcopy(BASE)) == []


def test_description_only_changes_are_invisible() -> None:
    c = mutated(lambda c: get_op(c).update(summary="Now with a summary", description="docs"))
    assert diff(BASE, c) == []


def test_body_that_becomes_required_is_breaking() -> None:
    old = copy.deepcopy(BASE)
    post_op(old)["requestBody"]["required"] = False
    assert [c.rule for c in breaking(diff(old, BASE))] == ["request-body-became-required"]


def test_new_required_body_is_breaking_and_new_optional_body_is_not() -> None:
    old = copy.deepcopy(BASE)
    del post_op(old)["requestBody"]
    assert [c.rule for c in diff(old, BASE)] == ["request-body-added-required"]
    optional = copy.deepcopy(BASE)
    post_op(optional)["requestBody"]["required"] = False
    assert [c.rule for c in diff(old, optional)] == ["request-body-added"]


def test_response_integer_to_number_widening_breaks_clients() -> None:
    old, new = copy.deepcopy(BASE), copy.deepcopy(BASE)
    schemas(old)["Order"]["properties"]["total"]["type"] = "integer"
    assert [c.rule for c in breaking(diff(old, new))] == ["type-changed"]


def test_request_integer_to_number_widening_is_safe() -> None:
    old, new = copy.deepcopy(BASE), copy.deepcopy(BASE)
    schemas(new)["NewOrder"]["properties"]["qty"]["type"] = "number"
    assert breaking(diff(old, new)) == []


def test_adding_auth_to_a_public_operation_is_breaking() -> None:
    old = copy.deepcopy(BASE)
    old["paths"]["/orders/{id}"]["get"]["security"] = []
    assert [c.rule for c in breaking(diff(old, BASE))] == ["security-added"]


def test_dropping_an_auth_alternative_is_breaking() -> None:
    old = copy.deepcopy(BASE)
    old["paths"]["/orders/{id}"]["get"]["security"] = [{"key": []}, {"oauth": []}]
    assert [c.rule for c in breaking(diff(old, BASE))] == ["security-alternative-removed"]


def test_global_security_is_inherited_by_operations() -> None:
    old, new = copy.deepcopy(BASE), copy.deepcopy(BASE)
    del old["paths"]["/orders/{id}"]["get"]["security"]
    del new["paths"]["/orders/{id}"]["get"]["security"]
    new["security"] = [{"key": []}]
    assert "security-added" in [c.rule for c in breaking(diff(old, new))]


def test_path_level_parameters_are_compared() -> None:
    new = copy.deepcopy(BASE)
    new["paths"]["/orders/{id}"]["parameters"].append(
        {"name": "x", "in": "header", "required": True, "schema": {"type": "string"}}
    )
    assert [c.rule for c in breaking(diff(BASE, new))] == ["param-added-required"]


def test_refs_are_resolved_so_a_change_in_a_shared_schema_hits_every_use() -> None:
    new = mutated(lambda c: schemas(c)["Order"]["properties"].pop("total"))
    new["paths"]["/orders/{id}"]["get"]["responses"]["200"] = {
        "description": "ok",
        "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Order"}}},
    }
    old = copy.deepcopy(BASE)
    old["paths"]["/orders/{id}"]["get"]["responses"]["200"] = copy.deepcopy(
        new["paths"]["/orders/{id}"]["get"]["responses"]["200"]
    )
    locations = {c.location for c in breaking(diff(old, new))}
    assert any("GET /orders " in loc for loc in locations)
    assert any("GET /orders/{id}" in loc for loc in locations)


def test_recursive_schemas_do_not_hang_or_crash() -> None:
    node = {"type": "object", "properties": {"child": {"$ref": "#/components/schemas/Node"}}}
    contract = {
        "openapi": "3.1.0",
        "info": {"title": "T", "version": "1.0.0"},
        "components": {"schemas": {"Node": node}},
        "paths": {
            "/n": {
                "get": {
                    "responses": {
                        "200": {
                            "description": "ok",
                            "content": {
                                "application/json": {
                                    "schema": {"$ref": "#/components/schemas/Node"}
                                }
                            },
                        }
                    }
                }
            }
        },
    }
    assert diff(contract, copy.deepcopy(contract)) == []


def test_breaking_changes_are_listed_first() -> None:
    new = mutated(
        lambda c: (
            get_op(c)["responses"].pop("404"),
            get_op(c)["responses"].update({"429": {"description": "x"}}),
        )
    )
    severities = [c.severity for c in diff(BASE, new)]
    assert severities == sorted(
        severities, key=lambda s: {"breaking": 0, "warning": 1, "non_breaking": 2}[s]
    )
    assert severities[0] is Severity.BREAKING


def test_empty_or_odd_contracts_do_not_crash() -> None:
    assert diff({}, {}) == []
    assert diff({"paths": None}, {"paths": {"/x": "not a dict"}}) == []


def with_bounds(**bounds: Any) -> dict[str, Any]:
    c = copy.deepcopy(BASE)
    schemas(c)["NewOrder"]["properties"]["sku"].update(bounds)
    schemas(c)["Order"]["properties"]["id"].update(bounds)
    return c


def rules(old: dict[str, Any], new: dict[str, Any]) -> set[tuple[str, Severity]]:
    return {(c.rule, c.severity) for c in diff(old, new)}


def test_bounds_are_judged_by_direction_and_by_which_way_they_move() -> None:
    tight, loose = with_bounds(maxLength=10), with_bounds(maxLength=20)
    # request: the server validates, so a lower maximum rejects what clients used to send
    assert ("request-constraint-tightened", Severity.BREAKING) in rules(loose, tight)
    assert ("request-constraint-relaxed", Severity.NON_BREAKING) in rules(tight, loose)
    # response: the client relies on the promise, so a looser one deserves a human look
    assert ("response-constraint-relaxed", Severity.WARNING) in rules(tight, loose)
    assert ("response-constraint-tightened", Severity.NON_BREAKING) in rules(loose, tight)
    # a lower bound moves the other way
    assert ("request-constraint-tightened", Severity.BREAKING) in rules(
        with_bounds(minLength=1), with_bounds(minLength=5)
    )
    assert ("request-constraint-relaxed", Severity.NON_BREAKING) in rules(
        with_bounds(minLength=5), with_bounds(minLength=1)
    )


def test_removing_a_bound_relaxes_it_and_adding_one_tightens_it() -> None:
    assert ("request-constraint-tightened", Severity.BREAKING) in rules(
        BASE, with_bounds(maxLength=10)
    )
    assert ("request-constraint-relaxed", Severity.NON_BREAKING) in rules(
        with_bounds(maxLength=10), BASE
    )


def test_two_different_patterns_cannot_be_ranked_so_they_are_a_warning() -> None:
    a, b = with_bounds(pattern="^a"), with_bounds(pattern="^b")
    assert ("request-pattern-changed", Severity.WARNING) in rules(a, b)
    assert ("response-pattern-changed", Severity.WARNING) in rules(a, b)
    assert ("request-pattern-removed", Severity.NON_BREAKING) in rules(a, BASE)
    assert ("response-pattern-removed", Severity.WARNING) in rules(a, BASE)


def test_non_numeric_bounds_are_ignored_rather_than_crashing() -> None:
    assert diff(with_bounds(maxLength="ten"), with_bounds(maxLength=True)) == []


def test_additional_properties_closing_is_breaking_only_for_requests() -> None:
    def closed(schema: str) -> dict[str, Any]:
        c = copy.deepcopy(BASE)
        schemas(c)[schema]["additionalProperties"] = False
        return c

    assert ("request-additional-properties-closed", Severity.BREAKING) in rules(
        BASE, closed("NewOrder")
    )
    assert ("request-additional-properties-opened", Severity.NON_BREAKING) in rules(
        closed("NewOrder"), BASE
    )
    assert rules(BASE, closed("Order")) == set()  # a response that promises less is not breaking


def test_a_map_value_schema_is_compared() -> None:
    def tags(value_type: str) -> dict[str, Any]:
        c = copy.deepcopy(BASE)
        schemas(c)["Order"]["properties"]["tags"] = {
            "type": "object",
            "additionalProperties": {"type": value_type},
        }
        return c

    assert ("type-changed", Severity.BREAKING) in rules(tags("string"), tags("number"))


def _with_headers(headers: dict[str, Any]) -> dict[str, Any]:
    c = copy.deepcopy(BASE)
    get_op(c)["responses"]["200"]["headers"] = headers
    return c


def test_response_headers_are_compared_case_insensitively() -> None:
    total = {"X-Total": {"required": True, "schema": {"type": "integer"}}}
    lowered = {"x-total": {"required": True, "schema": {"type": "integer"}}}
    assert diff(_with_headers(total), _with_headers(lowered)) == []
    assert ("response-header-removed", Severity.BREAKING) in rules(_with_headers(total), BASE)
    assert ("response-header-added", Severity.NON_BREAKING) in rules(BASE, _with_headers(total))
    optional = {"X-Total": {"schema": {"type": "integer"}}}
    assert ("response-header-became-optional", Severity.BREAKING) in rules(
        _with_headers(total), _with_headers(optional)
    )
    retyped = {"X-Total": {"required": True, "schema": {"type": "string"}}}
    assert ("type-changed", Severity.BREAKING) in rules(
        _with_headers(total), _with_headers(retyped)
    )


def test_content_type_is_not_a_header_to_compare() -> None:
    with_ct = _with_headers({"Content-Type": {"schema": {"type": "string"}}})
    assert diff(with_ct, BASE) == []


def test_discriminator_is_compared_even_when_the_composition_is_unchanged() -> None:
    def pets(mapping: dict[str, str]) -> dict[str, Any]:
        c = copy.deepcopy(BASE)
        schemas(c)["Order"]["properties"]["pet"] = {
            "oneOf": [{"type": "object"}],
            "discriminator": {"propertyName": "kind", "mapping": mapping},
        }
        return c

    assert rules(pets({"a": "#/A"}), pets({"a": "#/B"})) == {
        ("discriminator-changed", Severity.WARNING)
    }
