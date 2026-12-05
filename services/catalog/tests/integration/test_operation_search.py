import copy
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from catalog.domain.services.hashing import contract_sha256
from tests.contracts import GOOD, RICH, good


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> Iterator[TestClient]:
    if request.param == "memory":
        yield TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        yield TestClient(create_app(build_sql_container(engine)))


def _import(c: TestClient, contract: dict[str, Any], slug: str, publish: bool = True) -> None:
    r = c.post("/apis/import", json={"slug": slug, "owner_team_id": "t", "contract": contract})
    assert r.status_code == 201, r.text
    if publish:
        version = contract["info"]["version"]
        imported = r.json()["version"]
        operations = [
            f"{method.upper()} {path}"
            for path, path_item in contract["paths"].items()
            for method in ("get", "put", "post", "delete", "options", "head", "patch", "trace")
            if method in path_item
        ]
        evidence = c.put(
            f"/apis/{slug}/versions/{version}/test-results",
            json={
                "contract_sha256": contract_sha256(contract),
                "covered_operations": operations,
                "owner_tests_total": len(operations),
                "owner_tests_passed": len(operations),
            },
        )
        assert evidence.status_code == 200, evidence.text
        r = c.post(f"/apis/{slug}/versions/{version}/lifecycle", json={"target": "published"})
        assert r.status_code == 200, r.text


def _hits(c: TestClient, **params: object) -> list[tuple[str, str, str]]:
    r = c.get("/operations", params=params)  # type: ignore[arg-type]
    assert r.status_code == 200, r.text
    return [(h["api_slug"], h["method"], h["path"]) for h in r.json()["items"]]


def _record_evidence(c: TestClient, slug: str, contract: dict[str, Any]) -> None:
    version = contract["info"]["version"]
    operations = [
        f"{method.upper()} {path}"
        for path, path_item in contract["paths"].items()
        for method in ("get", "put", "post", "delete", "options", "head", "patch", "trace")
        if method in path_item
    ]
    response = c.put(
        f"/apis/{slug}/versions/{version}/test-results",
        json={
            "contract_sha256": contract_sha256(contract),
            "covered_operations": operations,
            "owner_tests_total": len(operations),
            "owner_tests_passed": len(operations),
        },
    )
    assert response.status_code == 200, response.text


def test_only_published_versions_are_searchable(client: TestClient) -> None:
    _import(client, RICH, "orders", publish=False)
    assert _hits(client) == []
    _record_evidence(client, "orders", RICH)
    client.post("/apis/orders/versions/2.0.0/lifecycle", json={"target": "published"})
    assert len(_hits(client)) == 4


def test_only_latest_published_version_of_each_api_is_searched(client: TestClient) -> None:
    _import(client, good("1.0.0"), "payments")
    v11 = good("1.1.0")
    v11["paths"]["/refunds"] = {
        "post": {"summary": "Refund a payment", "responses": {"200": {"description": "ok"}}}
    }
    _import(client, v11, "payments")
    v12 = good("1.2.0")
    v12["paths"]["/refunds"] = v11["paths"]["/refunds"]  # a minor must not drop operations
    v12["paths"]["/chargebacks"] = {"get": {"responses": {"200": {"description": "ok"}}}}
    _import(client, v12, "payments", publish=False)  # draft: no se indexa para búsqueda pública

    assert _hits(client, q="refund") == [("payments", "POST", "/refunds")]
    assert _hits(client, q="chargeback") == []
    # la 1.0.0 no aparece duplicada: solo cuenta la última publicada
    body = client.get("/operations", params={"q": "payments"}).json()
    assert body["total"] == 1 and body["items"][0]["version"] == "1.1.0"


def test_latest_deprecated_version_remains_searchable(client: TestClient) -> None:
    contract = good("1.0.0")
    contract["paths"]["/payments"]["get"]["summary"] = "Find current payments"
    _import(client, contract, "payments")
    c = good("1.1.0")
    c["paths"]["/payments"]["get"]["summary"] = "Find current payments"
    _import(client, c, "payments")
    r = client.post(
        "/apis/payments/versions/1.1.0/lifecycle",
        json={"target": "deprecated", "sunset": "2027-01-15", "successor": "1.0.0"},
    )
    assert r.status_code == 200, r.text
    found = _hits(client, q="current payments")
    assert found == [("payments", "GET", "/payments")]
    item = client.get("/operations", params={"q": "current payments"}).json()["items"][0]
    assert item["version"] == "1.1.0" and item["deprecated"] is True


def test_text_matches_path_operation_id_summary_description_and_tags(client: TestClient) -> None:
    _import(client, RICH, "orders")
    assert _hits(client, q="/ORDERS/{id}") == [
        ("orders", "DELETE", "/orders/{id}"),
        ("orders", "GET", "/orders/{id}"),
    ]
    assert _hits(client, q="createorder") == [("orders", "POST", "/orders")]  # operationId
    assert _hits(client, q="public list") == [("orders", "GET", "/orders")]  # summary
    assert _hits(client, q="admin") == [("orders", "DELETE", "/orders/{id}")]  # etiqueta
    assert _hits(client, q="zzz") == []


def test_filters_combine_and_method_is_case_insensitive(client: TestClient) -> None:
    _import(client, RICH, "orders")
    _import(client, GOOD, "payments")
    assert _hits(client, method="get") == [
        ("orders", "GET", "/orders"),
        ("orders", "GET", "/orders/{id}"),
        ("payments", "GET", "/payments"),
    ]
    assert _hits(client, method="GET", api="payments") == [("payments", "GET", "/payments")]
    assert _hits(client, tag="orders") == [  # orden: slug, ruta, método
        ("orders", "POST", "/orders"),
        ("orders", "GET", "/orders/{id}"),
    ]
    assert _hits(client, tag="orders", method="POST", q="create") == [("orders", "POST", "/orders")]
    assert _hits(client, api="nope") == []


def test_wildcards_are_literal(client: TestClient) -> None:
    contract = copy.deepcopy(GOOD)
    contract["paths"]["/payments"]["get"]["operationId"] = "list_payments_100%"
    _import(client, contract, "payments")
    assert len(_hits(client, q="100%")) == 1
    assert len(_hits(client, q="list_pay")) == 1
    assert _hits(client, q="%") != [] and _hits(client, q="listXpay") == []


def test_ordering_pagination_and_total(client: TestClient) -> None:
    _import(client, RICH, "orders")
    _import(client, GOOD, "payments")
    page = client.get("/operations", params={"limit": 2, "offset": 3}).json()
    assert page["total"] == 5 and page["limit"] == 2 and page["offset"] == 3
    assert [(h["api_slug"], h["method"], h["path"]) for h in page["items"]] == [
        ("orders", "GET", "/orders/{id}"),
        ("payments", "GET", "/payments"),
    ]
    assert client.get("/operations", params={"offset": 99}).json()["items"] == []


def test_deprecated_flag_and_fields(client: TestClient) -> None:
    _import(client, RICH, "orders")
    hit = client.get("/operations", params={"method": "DELETE"}).json()["items"][0]
    assert hit["deprecated"] is True and hit["operation_id"] == "deleteOrder"
    assert hit["api_name"] == "Orders" and hit["version"] == "2.0.0" and hit["tags"] == ["admin"]


def test_invalid_parameters_are_rejected(client: TestClient) -> None:
    assert client.get("/operations", params={"method": "FETCH"}).status_code == 422
    assert client.get("/operations", params={"limit": 0}).status_code == 422
    assert client.get("/operations", params={"offset": -1}).status_code == 422
