import time
from typing import Any

from catalog.domain.services.docs import build_docs
from catalog.domain.services.schema_tools import describe_schema, example_for, resolve_refs
from tests.contracts import RICH


def test_refs_are_inlined_and_siblings_override() -> None:
    contract = {"components": {"schemas": {"A": {"type": "string", "description": "orig"}}}}
    out = resolve_refs(contract, {"$ref": "#/components/schemas/A", "description": "mine"})
    assert out == {"type": "string", "description": "mine"}


def test_circular_and_unresolved_refs_do_not_explode() -> None:
    out = resolve_refs(RICH, {"$ref": "#/components/schemas/Node"})
    assert "circular" in str(out)
    assert "no resuelta" in str(resolve_refs({}, {"$ref": "#/nope/x"}))
    assert resolve_refs({}, {"$ref": "https://other/x.json"}) == {"$ref": "https://other/x.json"}


def test_exponential_ref_expansion_is_bounded() -> None:
    schemas: dict[str, Any] = {"S0": {"type": "string"}}
    for i in range(1, 40):
        schemas[f"S{i}"] = {
            "type": "object",
            "properties": {
                "a": {"$ref": f"#/components/schemas/S{i - 1}"},
                "b": {"$ref": f"#/components/schemas/S{i - 1}"},
            },
        }
    start = time.monotonic()
    out = resolve_refs({"components": {"schemas": schemas}}, {"$ref": "#/components/schemas/S39"})
    assert time.monotonic() - start < 2 and "demasiado grande" in str(out)


def test_example_for_is_deterministic_and_prefers_explicit_values() -> None:
    order = resolve_refs(RICH, {"$ref": "#/components/schemas/Order"})
    assert example_for(order) == {
        "id": "00000000-0000-0000-0000-000000000000",
        "total": 0.0,
        "status": "new",
        "created": "2026-01-01T00:00:00Z",
        "items": [{"sku": "string", "qty": 0}],
    }
    assert example_for({"type": "string", "example": "hola"}) == "hola"
    assert example_for({"type": ["null", "integer"]}) == 0
    assert example_for({"oneOf": [{"type": "boolean"}, {"type": "string"}]}) is True
    assert example_for(
        {
            "allOf": [
                {"type": "object", "properties": {"a": {"type": "integer"}}},
                {"type": "object", "properties": {"b": {"type": "string"}}},
            ]
        }
    ) == {"a": 0, "b": "string"}


def test_describe_schema() -> None:
    assert (
        describe_schema({"type": "array", "items": {"type": "integer", "format": "int32"}})
        == "array<integer (int32)>"
    )
    assert describe_schema({"enum": ["a", "b"]}) == "enum(a, b)"
    assert describe_schema(None) == "any"


def test_docs_structure_ordering_and_security() -> None:
    d = build_docs(RICH)
    assert d.title == "Orders" and d.base_url == "https://api.example.com/orders/"
    assert [(o.method, o.path) for o in d.operations] == [
        ("GET", "/orders"),
        ("POST", "/orders"),
        ("GET", "/orders/{id}"),
        ("DELETE", "/orders/{id}"),
    ]
    by_id = {o.operation_id: o for o in d.operations}
    assert by_id["listOrders"].public and by_id["listOrders"].security == []
    assert by_id["getOrder"].security == [["bearer"]]  # hereda la global
    assert by_id["createOrder"].security == [["key"], ["oauth"]]
    assert by_id["deleteOrder"].deprecated
    assert [t.name for t in d.tags] == ["orders", "admin"]
    kinds = {a.name: a for a in d.auth_schemes}
    assert "api_key" in kinds["key"].how_to and "orders:write" in kinds["oauth"].how_to
    assert "Bearer" in kinds["bearer"].how_to and "Basic" in kinds["basic"].how_to


def test_path_level_parameters_are_inherited_and_examples_flagged() -> None:
    d = build_docs(RICH)
    get = next(o for o in d.operations if o.operation_id == "getOrder")
    assert [(p.name, p.location, p.required) for p in get.parameters] == [("id", "path", True)]
    assert get.responses[0].example_source == "generated" and get.responses[1].media_type is None
    create = next(o for o in d.operations if o.operation_id == "createOrder")
    assert create.request_body is not None and create.request_body.example_source == "contract"


def test_curl_uses_placeholders_never_real_secrets_and_quotes_safely() -> None:
    d = build_docs(RICH)
    by_id = {o.operation_id: o for o in d.operations}
    create = by_id["createOrder"].curl
    assert (
        'curl -X POST "https://api.example.com/orders/orders?dry_run=true&api_key=$API_KEY"'
        in create
    )
    assert "-H 'Content-Type: application/json'" in create
    assert "o'\\''brien" in create  # comilla simple escapada para el shell
    assert "Authorization: Bearer $ACCESS_TOKEN" in by_id["getOrder"].curl
    assert '-u "$USERNAME:$PASSWORD"' in by_id["deleteOrder"].curl
    assert "Authorization" not in by_id["listOrders"].curl  # pública


def test_schema_fields_flatten_nested_arrays_allof_and_constraints() -> None:
    from catalog.domain.services.schema_tools import schema_fields

    schema = {
        "type": "object",
        "required": ["id", "items"],
        "properties": {
            "id": {"type": "string", "format": "uuid", "description": "The **id**."},
            "qty": {"type": "integer", "minimum": 1, "maximum": 9, "default": 1},
            "address": {
                "allOf": [
                    {"type": "object", "properties": {"city": {"type": "string"}}},
                    {"required": ["city"], "properties": {"zip": {"type": ["string", "null"]}}},
                ]
            },
            "items": {
                "type": "array",
                "items": {"type": "object", "properties": {"sku": {"type": "string"}}},
            },
        },
    }
    rows = {r.path: r for r in schema_fields(schema)}
    assert list(rows) == [
        "id",
        "qty",
        "address",
        "address.city",
        "address.zip",
        "items",
        "items[].sku",
    ]
    assert rows["id"].required and rows["id"].type == "string (uuid)"
    assert rows["qty"].constraints == ["min 1", "max 9", "default 1"]
    assert rows["address.city"].required and "nullable" in rows["address.zip"].constraints
    assert rows["items"].type == "array<object>"


def test_schema_fields_are_bounded() -> None:
    from catalog.domain.services.schema_tools import MAX_FIELDS, schema_fields

    wide = {"type": "object", "properties": {f"f{i}": {"type": "string"} for i in range(500)}}
    assert len(schema_fields(wide)) == MAX_FIELDS
    deep: dict = {"type": "string"}
    for _ in range(30):
        deep = {"type": "object", "properties": {"n": deep}}
    assert len(schema_fields(deep)) <= 6
    assert schema_fields(None) == [] and schema_fields("x") == []
