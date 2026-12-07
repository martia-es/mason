"""Workflow definitions: validated against the catalog, and they survive a restart."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.contracts import GOOD as BASE

OPERATION_ID = "listPayments"


def _body(**kw: Any) -> dict[str, Any]:
    step = {"id": "s1", "api_slug": "orders", "operation_id": OPERATION_ID, "name": "First"}
    return {"name": "Checkout", "description": "d", "steps": [step], "owner_team_id": "t", **kw}


def _seed(c: TestClient) -> None:
    r = c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": BASE})
    assert r.status_code == 201, r.text


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        c = TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        c = TestClient(create_app(build_sql_container(engine)))
    _seed(c)
    return c


def test_crud_roundtrip(client: TestClient) -> None:
    created = client.post("/workflows", json=_body())
    assert created.status_code == 201, created.text
    wid = created.json()["id"]
    assert created.json()["steps"][0]["on_error"] == "fail"
    assert [w["id"] for w in client.get("/workflows").json()] == [wid]

    updated = client.put(f"/workflows/{wid}", json=_body(name="Renamed"))
    assert updated.status_code == 200 and updated.json()["name"] == "Renamed"
    assert client.get("/workflows").json()[0]["name"] == "Renamed"

    assert client.delete(f"/workflows/{wid}").status_code == 204
    assert client.get("/workflows").json() == []
    assert client.delete(f"/workflows/{wid}").status_code == 404
    assert client.put(f"/workflows/{wid}", json=_body()).status_code == 404


def test_rejects_unknown_operation_and_duplicate_step_ids(client: TestClient) -> None:
    bad = _body()
    bad["steps"][0]["operation_id"] = "nope"
    assert client.post("/workflows", json=bad).status_code == 422
    dup = _body()
    dup["steps"].append(dict(dup["steps"][0]))
    assert client.post("/workflows", json=dup).status_code == 422
    assert client.get("/workflows").json() == []


def test_survives_restart(clean_pg: Engine) -> None:
    first = TestClient(create_app(build_sql_container(clean_pg)))
    _seed(first)
    wid = first.post("/workflows", json=_body()).json()["id"]
    second = TestClient(create_app(build_sql_container(clean_pg)))
    assert [w["id"] for w in second.get("/workflows").json()] == [wid]


def test_only_team_members_and_admins_change_a_workflow() -> None:
    from tests import auth_support as a

    c = TestClient(create_app(build_memory_container(auth=a.auth_wiring())))
    admin = a.bearer("root", claims={"realm_access": {"roles": ["mason-admin"]}})
    bob, eve = a.bearer("bob"), a.bearer("eve")
    c.post("/teams", json={"slug": "pay", "name": "Pay"}, headers=bob)
    c.post("/teams", json={"slug": "ops", "name": "Ops"}, headers=eve)
    r = c.post(
        "/apis/import",
        json={"slug": "orders", "owner_team_id": "pay", "contract": BASE},
        headers=bob,
    )
    assert r.status_code == 201, r.text

    # nobody creates a workflow for a team they are not in, or for a team that does not exist
    assert c.post("/workflows", json=_body(owner_team_id="pay"), headers=eve).status_code == 403
    assert c.post("/workflows", json=_body(owner_team_id="nope"), headers=bob).status_code == 404

    created = c.post("/workflows", json=_body(owner_team_id="pay"), headers=bob)
    assert created.status_code == 201, created.text
    wid = created.json()["id"]
    assert created.json()["owner_team_id"] == "pay" and created.json()["can_edit"] is True

    # everyone reads it; only the team writes it
    as_eve = c.get("/workflows", headers=eve).json()
    assert [(w["id"], w["can_edit"]) for w in as_eve] == [(wid, False)]
    assert c.put(f"/workflows/{wid}", json=_body(name="x"), headers=eve).status_code == 403
    assert c.delete(f"/workflows/{wid}", headers=eve).status_code == 403
    assert c.put(f"/workflows/{wid}", json=_body(name="ok"), headers=bob).status_code == 200
    # the team cannot be changed by an update
    assert c.get("/workflows", headers=bob).json()[0]["owner_team_id"] == "pay"
    assert c.delete(f"/workflows/{wid}", headers=admin).status_code == 204
