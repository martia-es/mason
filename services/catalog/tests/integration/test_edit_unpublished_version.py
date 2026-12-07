import copy
import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests import auth_support
from tests.contracts import GOOD
from tests.publishing import report_ci_success


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container()))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine)))


def start(client: TestClient) -> dict[str, Any]:
    response = client.post(
        "/apis/import", json={"slug": "payments", "owner_team_id": "t", "contract": GOOD}
    )
    assert response.status_code == 201, response.text
    return client.get("/apis/payments/versions/1.0.0").json()


def update(client: TestClient, contract: dict[str, Any], hash: str):
    return client.put(
        "/apis/payments/versions/1.0.0/contract",
        json={"contract_yaml": json.dumps(contract), "expected_sha256": hash},
    )


def test_edits_unpublished_contract_and_clears_previous_ci(client: TestClient) -> None:
    before = start(client)
    report_ci_success(client, "payments", "1.0.0")
    edited = copy.deepcopy(GOOD)
    edited["info"]["title"] = "Bank payments"
    edited["paths"]["/transfers"] = edited["paths"].pop("/payments")
    response = update(client, edited, before["contract_sha256"])
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["contract"] == edited
    assert saved["version"] == "1.0.0" and saved["lifecycle"] == "draft"
    assert saved["contract_sha256"] != before["contract_sha256"]
    assert saved["test_evidence"] is None
    assert len(client.get("/apis/payments/versions").json()) == 1
    assert client.get("/apis/payments").json()["name"] == "Bank payments"
    assert (
        client.post(
            "/apis/payments/versions/1.0.0/lifecycle", json={"target": "published"}
        ).status_code
        == 409
    )
    # The operation search index follows the edited contract after publication.
    report_ci_success(client, "payments", "1.0.0")
    assert (
        client.post(
            "/apis/payments/versions/1.0.0/lifecycle", json={"target": "published"}
        ).status_code
        == 200
    )
    assert client.post("/apis/payments/lifecycle", json={"target": "published"}).status_code == 200
    body = client.get("/operations").json()
    assert "/transfers" in json.dumps(body) and '"/payments"' not in json.dumps(body)


def test_rejects_stale_save_without_overwriting(client: TestClient) -> None:
    before = start(client)
    edited = copy.deepcopy(GOOD)
    edited["info"]["description"] = "First editor"
    assert update(client, edited, before["contract_sha256"]).status_code == 200
    assert update(client, GOOD, before["contract_sha256"]).status_code == 409
    assert client.get("/apis/payments/versions/1.0.0").json()["contract"] == edited


def test_published_contract_is_immutable(client: TestClient) -> None:
    before = start(client)
    report_ci_success(client, "payments", "1.0.0")
    assert (
        client.post(
            "/apis/payments/versions/1.0.0/lifecycle", json={"target": "published"}
        ).status_code
        == 200
    )
    assert update(client, GOOD, before["contract_sha256"]).status_code == 409


@pytest.mark.parametrize("bad", ["invalid", "version"])
def test_rejected_edits_leave_contract_and_ci_unchanged(client: TestClient, bad: str) -> None:
    start(client)
    report_ci_success(client, "payments", "1.0.0")
    before = client.get("/apis/payments/versions/1.0.0").json()
    edited = copy.deepcopy(GOOD)
    if bad == "invalid":
        edited["openapi"] = "2.0"
    else:
        edited["info"]["version"] = "1.1.0"
    assert update(client, edited, before["contract_sha256"]).status_code in (409, 422)
    assert client.get("/apis/payments/versions/1.0.0").json() == before


def test_only_owner_team_can_edit() -> None:
    client = TestClient(create_app(build_memory_container(auth=auth_support.auth_wiring())))
    alice, bob = auth_support.bearer("alice"), auth_support.bearer("bob")
    assert (
        client.post("/teams", json={"slug": "t", "name": "Team"}, headers=alice).status_code == 201
    )
    assert (
        client.post(
            "/apis/import",
            json={"slug": "payments", "owner_team_id": "t", "contract": GOOD},
            headers=alice,
        ).status_code
        == 201
    )
    before = client.get("/apis/payments/versions/1.0.0", headers=alice).json()
    response = client.put(
        "/apis/payments/versions/1.0.0/contract",
        json={"contract_yaml": json.dumps(GOOD), "expected_sha256": before["contract_sha256"]},
        headers=bob,
    )
    assert response.status_code in (403, 404)
    assert client.get("/apis/payments/versions/1.0.0", headers=alice).json() == before
