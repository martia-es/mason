import copy
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.publishing import report_ci_success
from tests.unit.test_compat import BASE


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        client = TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        client = TestClient(create_app(build_sql_container(engine)))
    for v, publish in (("1.0.0", True), ("1.1.0", True), ("2.0.0-rc.1", False)):
        body: dict[str, Any] = copy.deepcopy(BASE)
        body["info"]["version"] = v
        r = client.post(
            "/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": body}
        )
        assert r.status_code == 201, r.text
        if publish:
            report_ci_success(client, "orders", v)
            lifecycle = {"target": "published"}
            assert (
                client.post(f"/apis/orders/versions/{v}/lifecycle", json=lifecycle).status_code
                == 200
            )
    for name in ("dev", "staging", "prod"):
        assert client.put(f"/environments/{name}", json={}).status_code == 200
    return client


def promote(c: TestClient, env: str, version: str) -> Any:
    return c.post(f"/apis/orders/environments/{env}/deployments", json={"version": version})


def test_promoting_records_what_is_in_force(c: TestClient) -> None:
    r = promote(c, "dev", "1.0.0")
    assert r.status_code == 201, r.text
    assert r.json()["changed"] is True and r.json()["previous"] is None
    r = promote(c, "dev", "1.1.0")
    assert r.status_code == 201 and r.json()["previous"] == "1.0.0"
    promote(c, "staging", "1.0.0")
    current = c.get("/apis/orders/deployments").json()
    assert [(d["environment"], d["version"]) for d in current] == [
        ("dev", "1.1.0"),
        ("staging", "1.0.0"),
    ]
    history = c.get("/apis/orders/environments/dev/deployments").json()
    assert [d["version"] for d in history] == ["1.1.0", "1.0.0"]


def test_promoting_what_is_already_in_force_changes_nothing(c: TestClient) -> None:
    promote(c, "dev", "1.0.0")
    r = promote(c, "dev", "1.0.0")
    assert r.status_code == 200 and r.json()["changed"] is False
    assert len(c.get("/apis/orders/environments/dev/deployments").json()) == 1


def test_going_back_is_a_promotion(c: TestClient) -> None:
    promote(c, "dev", "1.1.0")
    assert promote(c, "dev", "1.0.0").status_code == 201
    assert c.get("/apis/orders/deployments").json()[0]["version"] == "1.0.0"


def test_unknown_things_are_404(c: TestClient) -> None:
    assert promote(c, "dev", "9.9.9").status_code == 404
    assert promote(c, "nope", "1.0.0").status_code == 404
    r = c.post("/apis/nope/environments/dev/deployments", json={"version": "1.0.0"})
    assert r.status_code == 404
    assert c.get("/apis/nope/deployments").status_code == 404


def test_a_retired_version_cannot_be_deployed(c: TestClient) -> None:
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "deprecated"})
    assert promote(c, "dev", "1.0.0").status_code == 201  # deprecated can (rollbacks)
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "retired", "force": True})
    r = promote(c, "staging", "1.0.0")
    assert r.status_code == 409 and "retired" in r.text


def test_an_environment_can_require_published_versions(c: TestClient) -> None:
    assert promote(c, "dev", "2.0.0-rc.1").status_code == 201  # dev accepts anything
    c.put("/environments/staging", json={"requires_published": True})
    r = promote(c, "staging", "2.0.0-rc.1")
    assert r.status_code == 409 and "published" in r.text


def test_an_environment_can_require_a_previous_one(c: TestClient) -> None:
    c.put("/environments/prod", json={"requires_deployed_in": "staging"})
    r = promote(c, "prod", "1.0.0")
    assert r.status_code == 409 and "staging" in r.text
    promote(c, "staging", "1.0.0")
    assert promote(c, "prod", "1.0.0").status_code == 201
    promote(c, "staging", "1.1.0")  # staging moved on: rolling back prod is still fine
    assert promote(c, "prod", "1.0.0").status_code == 200
    assert promote(c, "prod", "1.1.0").status_code == 201


def test_rules_are_validated(c: TestClient) -> None:
    assert c.put("/environments/prod", json={"requires_deployed_in": "prod"}).status_code == 422
    assert c.put("/environments/prod", json={"requires_deployed_in": "Bad Name"}).status_code == 422
    r = c.put(
        "/environments/prod", json={"requires_published": True, "requires_deployed_in": "staging"}
    )
    assert r.json()["requires_published"] is True and r.json()["requires_deployed_in"] == "staging"


def test_promotions_are_audited(c: TestClient) -> None:
    promote(c, "dev", "1.0.0")
    promote(c, "dev", "1.0.0")  # nothing changed: nothing recorded
    events = c.get("/audit-events?api=orders").json()
    promoted = [e for e in events if e["action"] == "deployment.promote"]
    assert len(promoted) == 1
    assert promoted[0]["environment"] == "dev" and promoted[0]["version"] == "1.0.0"
