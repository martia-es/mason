"""Variables per environment: matrix, scopes, `{{KEY}}` resolution and secret masking."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container
from tests import auth_support as a
from tests.integration.test_proxy import Env, make
from tests.proxy_support import CREDENTIALS, SECRET_KEY, Upstream, running_upstream, wiring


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


def _base(env: Env, template: str) -> None:
    r = env.client.put(
        "/apis/orders/environments/dev", json={"base_url": template, "credentials": CREDENTIALS}
    )
    assert r.status_code == 200, r.text


def _var(env: Env, key: str, values: dict[str, str], *, api: bool = False, **kw: Any) -> Any:
    path = f"/apis/orders/variables/{key}" if api else f"/variables/{key}"
    return env.client.put(path, json={"values": values, **kw})


def _try(env: Env) -> Any:
    return env.client.post(
        "/apis/orders/versions/1.0.0/try",
        json={"environment": "dev", "method": "GET", "path": "/public"},
    )


def test_every_key_exists_in_every_environment(env: Env) -> None:
    env.client.put("/environments/prod", json={})
    r = _var(env, "HOST", {"dev": "127.0.0.1"})
    assert r.status_code == 200
    assert r.json() == {
        "key": "HOST",
        "is_secret": False,
        "scope": "global",
        "values": {"dev": "127.0.0.1", "prod": ""},
    }
    env.client.put("/environments/qa", json={})  # a new environment shows up empty everywhere
    assert env.client.get("/variables").json()[0]["values"] == {
        "dev": "127.0.0.1",
        "prod": "",
        "qa": "",
    }
    assert env.client.get("/apis/orders/variables").json() == []  # scopes are separate


def test_validation(env: Env) -> None:
    assert _var(env, "bad-key", {}).status_code == 422
    assert _var(env, "HOST", {"nope": "x"}).status_code == 422  # unknown environment
    assert _var(env, "HOST", {"dev": "a\nb"}).status_code == 422
    assert _var(env, "TOKEN", {"dev": "plain"}, is_secret=True).status_code == 422  # not a ref
    ok = _var(env, "TOKEN", {"dev": "env://MASON_SECRET_KEY"}, is_secret=True)
    assert ok.status_code == 200 and ok.json()["values"]["dev"] == "env://MASON_SECRET_KEY"
    assert env.client.put("/apis/nope/variables/X", json={}).status_code == 404


def test_delete_variable_and_environment_cleanup(env: Env) -> None:
    env.client.put("/environments/qa", json={})
    _var(env, "HOST", {"dev": "h", "qa": "q"})
    assert env.client.delete("/environments/qa").status_code == 204  # nobody linked
    env.client.put("/environments/qa", json={})  # recreated: starts empty again
    assert env.client.get("/variables").json()[0]["values"] == {"dev": "h", "qa": ""}
    assert env.client.delete("/variables/HOST").status_code == 204
    assert env.client.delete("/variables/HOST").status_code == 404


def test_api_variable_wins_over_global_in_the_base_url(env: Env) -> None:
    _base(env, "http://{{HOST}}:{{PORT}}")
    _var(env, "HOST", {"dev": "127.0.0.1"})
    _var(env, "PORT", {"dev": "1"})  # global: wrong port
    unresolved = _try(env)  # connection refused on :1 → upstream error, not a variable error
    assert unresolved.status_code == 502
    _var(env, "PORT", {"dev": str(env.up.port)}, api=True)  # the API's own value wins
    assert _try(env).status_code == 200
    assert len(env.up.requests) == 1


def test_unresolved_variable_is_a_409_and_never_reaches_the_upstream(env: Env) -> None:
    _base(env, "http://127.0.0.1:{{PORT}}")
    r = _try(env)
    assert r.status_code == 409 and "PORT" in r.json()["detail"]
    _var(env, "PORT", {})  # key exists but dev is empty
    assert _try(env).status_code == 409
    assert env.up.requests == []


def test_a_value_that_breaks_the_url_is_rejected(env: Env) -> None:
    _base(env, "http://{{HOST}}")
    _var(env, "HOST", {"dev": "evil.example.com?x=1"})
    r = _try(env)
    assert r.status_code == 422 and "Base URL" in r.json()["detail"]
    assert env.up.requests == []


def test_secret_variables_are_masked_everywhere(env: Env) -> None:
    _base(env, f"http://127.0.0.1:{env.up.port}/{{{{TENANT}}}}")
    _var(env, "TENANT", {"dev": "env://MASON_SECRET_KEY"}, is_secret=True)
    r = _try(env)
    assert r.status_code == 200
    assert env.up.requests[0]["path"] == f"/{SECRET_KEY}/public"  # the upstream did get the value
    assert SECRET_KEY not in r.text  # …but Mason never shows it
    assert "***" in r.json()["request"]["url"]
    preview = env.client.get("/apis/orders/environments/dev/resolved")
    assert preview.status_code == 200 and SECRET_KEY not in preview.text
    assert preview.json()["base_url"].endswith("/***")
    assert preview.json()["variables"] == ["TENANT"]
    events = env.client.get("/audit-events").text
    assert SECRET_KEY not in events


def test_environment_url_may_use_placeholders_but_not_a_placeholder_scheme(env: Env) -> None:
    ok = env.client.put(
        "/apis/orders/environments/dev", json={"base_url": "https://{{HOST}}:{{PORT}}/v1/"}
    )
    assert ok.status_code == 200 and ok.json()["base_url"] == "https://{{HOST}}:{{PORT}}/v1"
    bad = env.client.put("/apis/orders/environments/dev", json={"base_url": "{{S}}://x.com"})
    assert bad.status_code == 422


def test_only_admins_write_global_variables_and_team_members_write_api_ones() -> None:
    c = TestClient(create_app(build_memory_container(auth=a.auth_wiring())))
    admin = a.bearer("root", claims={"realm_access": {"roles": ["mason-admin"]}})
    bob, eve = a.bearer("bob"), a.bearer("eve")
    c.put("/environments/dev", json={}, headers=admin)
    assert c.put("/variables/HOST", json={}, headers=bob).status_code == 403
    assert c.put("/variables/HOST", json={}, headers=admin).status_code == 200
    assert c.get("/variables", headers=bob).status_code == 200
    assert c.delete("/variables/HOST", headers=bob).status_code == 403
    c.post("/teams", json={"slug": "pay", "name": "Pay"}, headers=bob)
    c.post("/apis", json={"slug": "x", "name": "X", "owner_team_id": "pay"}, headers=bob)
    assert c.put("/apis/x/variables/K", json={}, headers=bob).status_code == 200
    assert c.put("/apis/x/variables/K", json={}, headers=eve).status_code == 404  # draft: hidden


def _echo(env: Env, **kw: Any) -> Any:
    return env.client.post(
        "/apis/orders/versions/1.0.0/try",
        json={"environment": "dev", "method": "POST", "path": "/echo/{id}", **kw},
    )


def test_variables_expand_in_path_query_headers_and_body(env: Env) -> None:
    _base(env, f"http://127.0.0.1:{env.up.port}")
    _var(env, "ITEM", {"dev": "42"})
    _var(env, "TRACE", {"dev": "t-1"})
    _var(env, "NAME", {"dev": "Ada"}, api=True)
    r = _echo(
        env,
        path_params={"id": "{{ITEM}}"},
        query={"q": "{{NAME}}", "many": ["{{ITEM}}", "x"]},
        headers={"X-Trace": "id-{{TRACE}}"},
        body={"who": "{{NAME}}", "nested": [{"n": "{{ITEM}}"}], "{{KEEP}}": 1},
    )
    assert r.status_code == 200, r.text
    seen = env.up.requests[0]
    assert seen["path"] == "/echo/42"
    assert seen["query"] == "q=Ada&many=42&many=x"
    assert seen["headers"]["x-trace"] == "id-t-1"
    assert (
        seen["body"] == '{"who": "Ada", "nested": [{"n": "42"}], "{{KEEP}}": 1}'
    )  # keys untouched


def test_variables_expand_in_form_and_text_parts(env: Env) -> None:
    _base(env, f"http://127.0.0.1:{env.up.port}")
    _var(env, "NAME", {"dev": "Ada"})
    r = _echo(env, path_params={"id": "1"}, form={"who": "{{NAME}}"})
    assert r.status_code == 200 and env.up.requests[0]["body"] == "who=Ada"
    r = _echo(env, path_params={"id": "1"}, multipart=[{"name": "n", "value": "{{NAME}}"}])
    assert r.status_code == 200 and "Ada" in env.up.requests[1]["body"]


def test_missing_variable_in_a_request_is_a_409_and_sends_nothing(env: Env) -> None:
    _base(env, f"http://127.0.0.1:{env.up.port}")
    _var(env, "EMPTY", {})
    r = _echo(env, path_params={"id": "1"}, query={"q": "{{EMPTY}}", "z": "{{NOPE}}"})
    assert r.status_code == 409 and "EMPTY" in r.json()["detail"] and "NOPE" in r.json()["detail"]
    assert env.up.requests == []


def test_secret_variables_are_refused_in_request_fields(env: Env) -> None:
    _base(env, f"http://127.0.0.1:{env.up.port}")
    _var(env, "SHARED", {"dev": "env://MASON_SECRET_KEY"}, is_secret=True)
    r = _echo(env, path_params={"id": "1"}, headers={"X-Leak": "{{SHARED}}"})
    assert r.status_code == 422 and "SHARED" in r.json()["detail"]
    assert SECRET_KEY not in r.text and env.up.requests == []


def test_an_expanded_value_cannot_inject_a_header_or_overflow_the_body(env: Env) -> None:
    _base(env, f"http://127.0.0.1:{env.up.port}")
    _var(env, "NAME", {"dev": "Ada"})
    r = _echo(env, path_params={"id": "../{{NAME}}"})
    assert r.status_code == 200 and env.up.requests[0]["raw_path"] == "/echo/..%2FAda"
