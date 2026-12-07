"""Global environments: admin-managed catalogue, link guard and the server-side `readonly` rule."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container
from tests import auth_support as a
from tests.integration.test_proxy import Env, make
from tests.proxy_support import Upstream, running_upstream, wiring


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


@pytest.fixture(autouse=True)
def _clear(upstream: Upstream) -> None:
    upstream.requests.clear()


@pytest.fixture(params=["memory", "sql"])
def env(request: pytest.FixtureRequest, upstream: Upstream) -> Env:
    return make(request.param, request, upstream, wiring())


def test_crud_and_validation(env: Env) -> None:
    c = env.client
    # "dev" was adopted when the API environment was created
    assert c.get("/environments").json() == [
        {
            "name": "dev",
            "description": "",
            "console_rule": "open",
            "requires_published": False,
            "requires_deployed_in": None,
            "allows_example_sets": False,
        }
    ]
    r = c.put("/environments/prod", json={"description": "Producción", "console_rule": "readonly"})
    assert r.status_code == 200 and r.json()["console_rule"] == "readonly"
    c.put("/environments/prod", json={"console_rule": "confirm"})  # upsert
    prod = next(e for e in c.get("/environments").json() if e["name"] == "prod")
    assert prod == {
        "name": "prod",
        "description": "",
        "console_rule": "confirm",
        "requires_published": False,
        "requires_deployed_in": None,
        "allows_example_sets": False,
    }
    assert c.put("/environments/prod", json={"console_rule": "nope"}).status_code == 422
    assert c.put("/environments/Bad_Name", json={}).status_code == 422
    assert c.put("/environments/x", json={"description": "d" * 501}).status_code == 422


def test_delete_is_refused_while_apis_are_linked(env: Env) -> None:
    c = env.client
    c.put("/environments/prod", json={})
    assert c.delete("/environments/prod").status_code == 204  # nobody linked
    assert c.delete("/environments/prod").status_code == 404
    r = c.delete("/environments/dev")  # orders is linked to dev
    assert r.status_code == 409 and "1 API" in r.json()["detail"]
    c.delete("/apis/orders/environments/dev")
    assert c.delete("/environments/dev").status_code == 204


def _try(env: Env, method: str) -> Any:
    return env.client.post(
        "/apis/orders/versions/1.0.0/try",
        json={
            "environment": "dev",
            "method": method,
            "path": "/public" if method == "GET" else "/echo/{id}",
            "path_params": {"id": "7"},
        },
    )


def test_readonly_blocks_mutating_methods_but_not_reads(env: Env) -> None:
    env.client.put("/environments/dev", json={"console_rule": "readonly"})
    blocked = _try(env, "POST")
    assert blocked.status_code == 403 and "read-only" in blocked.json()["detail"]
    assert env.up.requests == []  # never reached the upstream
    assert env.client.get("/audit-events").json()[0]["outcome"] == "blocked"
    assert _try(env, "GET").status_code == 200
    assert len(env.up.requests) == 1


def test_confirm_and_open_do_not_restrict_the_proxy(env: Env) -> None:
    for rule in ("open", "confirm"):
        env.client.put("/environments/dev", json={"console_rule": rule})
        assert _try(env, "POST").status_code == 200


def test_only_admins_write_global_environments() -> None:
    c = TestClient(create_app(build_memory_container(auth=a.auth_wiring())))
    admin = a.bearer("root", claims={"realm_access": {"roles": ["mason-admin"]}})
    user = a.bearer("bob")
    assert c.put("/environments/qa", json={}, headers=admin).status_code == 200
    assert c.put("/environments/qa", json={}, headers=user).status_code == 403
    assert c.delete("/environments/qa", headers=user).status_code == 403
    assert c.get("/environments", headers=user).status_code == 200
    assert c.get("/environments").status_code == 401
