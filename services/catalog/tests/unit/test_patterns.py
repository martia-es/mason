import pytest

from catalog.domain.services.patterns import CrudSpec, FieldSpec, InvalidPattern, generate_crud


def _spec(**kw: object) -> CrudSpec:
    base: dict[str, object] = {
        "resource": "Shipping Label",
        "fields": (
            FieldSpec("carrier", required=True),
            FieldSpec("status", "enum", enum=("a", "b")),
        ),
    }
    return CrudSpec(**{**base, **kw})  # type: ignore[arg-type]


def test_crud_generates_all_paths_and_operation_ids() -> None:
    doc = generate_crud(_spec())
    assert doc["openapi"] == "3.1.0" and doc["info"]["title"] == "ShippingLabel API"
    assert set(doc["paths"]) == {"/shipping-label", "/shipping-label/{id}"}
    ids = {
        op["operationId"]
        for item in doc["paths"].values()
        for k, op in item.items()
        if k != "parameters"
    }
    assert ids == {
        "listShippingLabel",
        "createShippingLabel",
        "getShippingLabel",
        "updateShippingLabel",
        "deleteShippingLabel",
    }
    schema = doc["components"]["schemas"]["ShippingLabel"]
    assert schema["required"] == ["id", "carrier"]
    assert schema["properties"]["id"]["readOnly"] is True


def test_selected_operations_only() -> None:
    doc = generate_crud(_spec(operations=("list", "get")))
    assert set(doc["paths"]["/shipping-label"]) == {"get"}
    assert set(doc["paths"]["/shipping-label/{id}"]) == {"parameters", "get"}
    assert "ShippingLabelPage" in doc["components"]["schemas"]


def test_without_list_no_page_schema_and_no_collection_path_for_item_only() -> None:
    doc = generate_crud(_spec(operations=("get",)))
    assert "/shipping-label" not in doc["paths"]
    assert "ShippingLabelPage" not in doc["components"]["schemas"]


@pytest.mark.parametrize(
    ("resource", "segment"), [("Payments", "payments"), ("Category", "category")]
)
def test_resource_name_is_not_pluralized(resource: str, segment: str) -> None:
    doc = generate_crud(CrudSpec(resource=resource))
    assert f"/{segment}" in doc["paths"]
    assert doc["paths"][f"/{segment}"]["get"]["operationId"] == f"list{resource}"


@pytest.mark.parametrize(
    "kw",
    [
        {"resource": "  "},
        {"operations": ()},
        {"fields": (FieldSpec("id"),)},
        {"fields": (FieldSpec("a"), FieldSpec("a"))},
        {"fields": (FieldSpec("bad name"),)},
        {"fields": (FieldSpec("kind", "enum"),)},
    ],
)
def test_invalid_specs_rejected(kw: dict[str, object]) -> None:
    with pytest.raises(InvalidPattern):
        generate_crud(_spec(**kw))


def test_async_job_submit_poll_cancel() -> None:
    from catalog.domain.services.patterns import AsyncJobSpec, generate_async_job

    doc = generate_async_job(
        AsyncJobSpec("Label Export", (FieldSpec("format", required=True),), (FieldSpec("url"),))
    )
    post = doc["paths"]["/label-export"]["post"]
    assert "202" in post["responses"] and "Location" in post["responses"]["202"]["headers"]
    item = doc["paths"]["/label-export/{id}"]
    assert set(item) == {"parameters", "get", "delete"}
    status = doc["components"]["schemas"]["LabelExport"]["properties"]["status"]["enum"]
    assert status == ["pending", "running", "done", "failed", "cancelled"]


def test_async_job_not_cancellable() -> None:
    from catalog.domain.services.patterns import AsyncJobSpec, generate_async_job

    doc = generate_async_job(AsyncJobSpec("Export", cancellable=False))
    assert "delete" not in doc["paths"]["/export/{id}"]
    assert "requestBody" not in doc["paths"]["/export"]["post"]


def test_action_path_and_responses() -> None:
    from catalog.domain.services.patterns import ActionSpec, generate_action

    doc = generate_action(ActionSpec("Shipping Label", "mark as shipped"))
    path = "/shipping-label/{id}:mark-as-shipped"
    assert path in doc["paths"]
    op = doc["paths"][path]["post"]
    assert op["operationId"] == "markAsShippedShippingLabel" and "204" in op["responses"]


def test_action_invalid_verb() -> None:
    from catalog.domain.services.patterns import ActionSpec, generate_action

    with pytest.raises(InvalidPattern):
        generate_action(ActionSpec("Label", "a/b"))
