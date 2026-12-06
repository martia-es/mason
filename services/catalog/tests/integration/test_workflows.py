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
    return {"name": "Checkout", "description": "d", "steps": [step], **kw}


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
