"""Browser sign-in end to end: the cookie is all the browser ever holds."""

from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests import auth_support as a

CSRF = {"X-Mason-CSRF": "1"}


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        app = create_app(build_memory_container(auth=a.browser_wiring()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        with engine.begin() as conn:
            conn.execute(text("TRUNCATE web_session, login_attempt"))
        app = create_app(build_sql_container(engine, auth=a.browser_wiring()))
    return TestClient(app, base_url="http://localhost", follow_redirects=False)


def sign_in(c: TestClient, return_to: str = "/apis/orders") -> None:
    r = c.get("/auth/login", params={"return_to": return_to})
    assert r.status_code == 302
    q = parse_qs(urlparse(r.headers["location"]).query)
    assert "mason_login" in c.cookies
    r = c.get("/auth/callback", params={"code": q["code"][0], "state": q["state"][0]})
    assert r.status_code == 303, r.text
    assert r.headers["location"] == return_to


def test_sign_in_sets_an_httponly_session_cookie_and_no_token(c: TestClient) -> None:
    r = c.get("/auth/login")
    q = parse_qs(urlparse(r.headers["location"]).query)
    r = c.get("/auth/callback", params={"code": q["code"][0], "state": q["state"][0]})
    cookie = r.headers["set-cookie"]
    assert "mason_session=" in cookie and "HttpOnly" in cookie and "SameSite=lax" in cookie
    assert "eyJ" not in r.text + cookie  # no JWT goes to the browser
    me = c.get("/me")
    assert me.status_code == 200 and me.json()["subject"] == "alice"


def test_without_a_session_the_api_answers_401(c: TestClient) -> None:
    assert c.get("/me").status_code == 401
    c.cookies.set("mason_session", "made-up")
    assert c.get("/me").status_code == 401


def test_writes_with_the_cookie_need_the_csrf_header(c: TestClient) -> None:
    sign_in(c)
    body = {"slug": "payments", "name": "Payments"}
    r = c.post("/teams", json=body)
    assert r.status_code == 403 and "CSRF" in r.json()["detail"]
    assert c.post("/teams", json=body, headers=CSRF).status_code == 201


def test_bearer_tokens_still_work_for_scripts(c: TestClient) -> None:
    assert c.get("/me", headers=a.bearer("ci-bot")).json()["subject"] == "ci-bot"


def test_callback_with_a_wrong_state_or_an_idp_error_fails_cleanly(c: TestClient) -> None:
    c.get("/auth/login")
    r = c.get("/auth/callback", params={"code": "code-0", "state": "forged"})
    assert r.status_code == 303 and r.headers["location"] == "/?auth_error=sign_in_failed"
    r = c.get("/auth/callback", params={"error": "access_denied"})
    assert r.headers["location"] == "/?auth_error=sign_in_failed"
    assert c.get("/me").status_code == 401


def test_return_to_cannot_leave_mason(c: TestClient) -> None:
    sign_in(c, return_to="/")
    c.cookies.clear()
    r = c.get("/auth/login", params={"return_to": "https://evil.example.com"})
    q = parse_qs(urlparse(r.headers["location"]).query)
    r = c.get("/auth/callback", params={"code": q["code"][0], "state": q["state"][0]})
    assert r.headers["location"] == "/"


def test_logout_ends_the_session_and_points_at_the_idp(c: TestClient) -> None:
    sign_in(c)
    assert c.post("/auth/logout").status_code == 403  # CSRF applies here too
    r = c.post("/auth/logout", headers=CSRF)
    assert r.json() == {"logout_url": "https://idp.example.com/logout"}
    assert c.get("/me").status_code == 401


def test_browser_sign_in_is_404_when_not_configured() -> None:
    c = TestClient(create_app(build_memory_container(auth=a.auth_wiring())), follow_redirects=False)
    assert c.get("/auth/login").status_code == 404
