"""Example data sets: owner-written, viewer-read, and never in environments that don't allow them."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests import auth_support as a
from tests.unit.test_compat import BASE

OPS = [
    (m.upper(), p)
    for p, item in BASE["paths"].items()
    for m, op in item.items()
    if m in {"get", "post", "put", "patch", "delete"} and isinstance(op, dict)
]
METHOD, PATH = OPS[0]


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        c = TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        c = TestClient(create_app(build_sql_container(engine)))
    r = c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": BASE})
    assert r.status_code == 201, r.text
    c.put("/environments/dev", json={"allows_example_sets": True})
    c.put("/environments/pro", json={"console_rule": "readonly"})
    return c


def _set(**kw: Any) -> dict[str, Any]:
    return {
        "environment": "dev",
        "method": METHOD,
        "path": PATH,
        "name": "Existing order",
        "path_params": {"id": "42"},
        "query": {"expand": "items"},
        "headers": {"X-Tenant": "acme"},
        "body": {"note": "{{NOTE}}"},
        **kw,
    }


def test_crud_and_filters(client: TestClient) -> None:
    c = client
    assert c.get("/environments").json()[0]["allows_example_sets"] is True
    r = c.post("/apis/orders/example-sets", json=_set(method=METHOD.lower()))
    assert r.status_code == 201, r.text
    created = r.json()
    assert created["method"] == METHOD and created["path_params"] == {"id": "42"}
    assert created["body"] == {"note": "{{NOTE}}"} and created["updated_by"]
    c.post("/apis/orders/example-sets", json=_set(name="Cancelled order"))

    listed = c.get("/apis/orders/example-sets", params={"method": METHOD, "path": PATH})
    assert [s["name"] for s in listed.json()] == ["Cancelled order", "Existing order"]
    assert c.get("/apis/orders/example-sets", params={"environment": "pro"}).json() == []

    u = c.put(
        f"/apis/orders/example-sets/{created['id']}", json=_set(name="Paid order", body="raw")
    )
    assert u.status_code == 200 and u.json()["body"] == "raw"
    assert c.delete(f"/apis/orders/example-sets/{created['id']}").status_code == 204
    assert c.delete(f"/apis/orders/example-sets/{created['id']}").status_code == 404
    assert len(c.get("/apis/orders/example-sets").json()) == 1


def test_validation(client: TestClient) -> None:
    c = client
    post = lambda **kw: c.post("/apis/orders/example-sets", json=_set(**kw))
    assert post(method="GET", path="/nope").status_code == 422
    assert post(name="  ").status_code == 422
    assert post(headers={"Authorization": "Bearer x"}).status_code == 422
    assert post(headers={"cookie": "s=1"}).status_code == 422
    assert post(query={"q": "a\nb"}).status_code == 422
    assert post(body="x" * 70_000).status_code == 422
    assert post().status_code == 201
    assert post(name="existing ORDER").status_code == 409  # same op, env and name
    assert post(name="existing order", environment="qa").status_code == 409  # qa doesn't allow
    assert c.get("/apis/nope/example-sets").status_code == 404


def test_production_never_holds_example_data(client: TestClient) -> None:
    c = client
    r = c.post("/apis/orders/example-sets", json=_set(environment="pro"))
    assert r.status_code == 409 and "does not allow" in r.json()["detail"]
    # Switching an environment off hides its sets at once; switching it on brings them back.
    assert c.post("/apis/orders/example-sets", json=_set()).status_code == 201
    c.put("/environments/dev", json={"allows_example_sets": False})
    assert c.get("/apis/orders/example-sets").json() == []
    c.put("/environments/dev", json={"allows_example_sets": True})
    assert len(c.get("/apis/orders/example-sets").json()) == 1


def test_only_the_owner_team_writes_and_viewers_read() -> None:
    c = TestClient(create_app(build_memory_container(auth=a.auth_wiring())))
    admin = a.bearer("root", claims={"realm_access": {"roles": ["mason-admin"]}})
    bob, eve = a.bearer("bob"), a.bearer("eve")
    assert (
        c.put("/environments/dev", json={"allows_example_sets": True}, headers=bob).status_code
        == 403
    )
    c.put("/environments/dev", json={"allows_example_sets": True}, headers=admin)
    c.post("/teams", json={"slug": "pay", "name": "Pay"}, headers=bob)
    r = c.post(
        "/apis/import",
        json={"slug": "orders", "owner_team_id": "pay", "contract": BASE},
        headers=bob,
    )
    assert r.status_code == 201, r.text
    created = c.post("/apis/orders/example-sets", json=_set(), headers=bob)
    assert created.status_code == 201, created.text
    sid = created.json()["id"]
    # eve is not in the owner team: the draft API is hidden from her altogether
    assert c.post("/apis/orders/example-sets", json=_set(name="x"), headers=eve).status_code == 404
    assert c.delete(f"/apis/orders/example-sets/{sid}", headers=eve).status_code == 404
    assert c.get("/apis/orders/example-sets", headers=bob).status_code == 200
