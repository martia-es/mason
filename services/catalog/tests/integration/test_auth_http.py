from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests import auth_support as a
from tests.contracts import RICH
from tests.proxy_support import CREDENTIALS, PROXY_CONTRACT, Upstream, running_upstream, wiring
from tests.publishing import publish_api as publish_with_version
from tests.publishing import report_ci_success

ADMIN = {"realm_access": {"roles": ["mason-admin"]}}


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container(auth=a.auth_wiring())))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine, auth=a.auth_wiring())))


def h(sub: str, **kw: Any) -> dict[str, str]:
    return a.bearer(sub, **kw)


def team(c: TestClient, sub: str, slug: str = "payments") -> None:
    r = c.post("/teams", json={"slug": slug, "name": slug.title()}, headers=h(sub))
    assert r.status_code == 201, r.text


def api(c: TestClient, sub: str, slug: str = "orders", team_slug: str = "payments") -> Any:
    return c.post(
        "/apis", json={"slug": slug, "name": "Orders", "owner_team_id": team_slug}, headers=h(sub)
    )


def publish_api(c: TestClient, sub: str, slug: str = "orders") -> None:
    r = publish_with_version(c, slug, h(sub))
    assert r.status_code == 200, r.text


# ---------------- autenticación ----------------


def test_health_is_public_everything_else_needs_a_token(c: TestClient) -> None:
    assert c.get("/health").status_code == 200
    for method, path in [
        ("get", "/apis"),
        ("get", "/teams"),
        ("get", "/me"),
        ("get", "/operations"),
    ]:
        r = getattr(c, method)(path)
        assert r.status_code == 401, path
        assert r.headers["www-authenticate"] == "Bearer"


@pytest.mark.parametrize(
    "headers",
    [
        {"Authorization": "Bearer garbage"},
        {"Authorization": "Basic YWxpY2U6cHc="},
        {"Authorization": "Bearer"},
        {"Authorization": "Bearer  "},
        {"Authorization": f"Bearer {a.token(exp_in=-100)}"},
        {"Authorization": f"Bearer {a.token(claims={'aud': 'x'})}"},
        {"Authorization": f"Bearer {a.token(key=a.OTHER_KEY)}"},
    ],
)
def test_bad_credentials_get_401(c: TestClient, headers: dict[str, str]) -> None:
    assert c.get("/apis", headers=headers).status_code == 401


def test_me_reports_the_identity(c: TestClient) -> None:
    body = c.get("/me", headers=h("alice")).json()
    assert body == {
        "subject": "alice",
        "email": "alice@example.com",
        "name": "Alice",
        "is_admin": False,
        "auth_enabled": True,
    }
    assert c.get("/me", headers=h("root", claims=ADMIN)).json()["is_admin"] is True


# ---------------- equipos ----------------


def test_creator_becomes_owner_and_duplicates_conflict(c: TestClient) -> None:
    team(c, "alice")
    members = c.get("/teams/payments/members", headers=h("alice")).json()
    assert [(m["subject"], m["role"]) for m in members] == [("alice", "owner")]
    r = c.post("/teams", json={"slug": "payments", "name": "X"}, headers=h("bob"))
    assert r.status_code == 409
    assert c.get("/teams/payments/members", headers=h("bob")).json()[0]["subject"] == "alice"


def test_team_slug_is_validated(c: TestClient) -> None:
    r = c.post("/teams", json={"slug": "Bad Slug!", "name": "x"}, headers=h("alice"))
    assert r.status_code == 422


def test_only_owners_manage_members_and_users_must_have_signed_in(c: TestClient) -> None:
    team(c, "alice")

    def put(who: str, sub: str, role: str = "member") -> Any:
        return c.put(f"/teams/payments/members/{sub}", json={"role": role}, headers=h(who))

    assert put("alice", "bob").status_code == 422  # bob never signed in
    c.get("/me", headers=h("bob"))  # bob signs in
    assert put("bob", "bob").status_code == 403  # not a member yet: cannot add himself
    assert put("alice", "bob").status_code == 204
    assert put("bob", "carol").status_code == 403  # members cannot add others
    c.get("/me", headers=h("carol"))
    assert put("alice", "bob", "owner").status_code == 204
    assert put("bob", "carol").status_code == 204  # now bob is an owner


def test_a_team_always_keeps_one_owner(c: TestClient) -> None:
    team(c, "alice")
    demote = c.put("/teams/payments/members/alice", json={"role": "member"}, headers=h("alice"))
    assert demote.status_code == 409
    leave = c.delete("/teams/payments/members/alice", headers=h("alice"))
    assert leave.status_code == 409
    c.get("/me", headers=h("bob"))
    c.put("/teams/payments/members/bob", json={"role": "owner"}, headers=h("alice"))
    assert c.delete("/teams/payments/members/alice", headers=h("alice")).status_code == 204


def test_members_can_leave_but_not_remove_others(c: TestClient) -> None:
    team(c, "alice")
    for u in ("bob", "carol"):
        c.get("/me", headers=h(u))
        c.put(f"/teams/payments/members/{u}", json={"role": "member"}, headers=h("alice"))
    assert c.delete("/teams/payments/members/carol", headers=h("bob")).status_code == 403
    assert c.delete("/teams/payments/members/bob", headers=h("bob")).status_code == 204
    assert c.delete("/teams/payments/members/bob", headers=h("alice")).status_code == 404


def test_unknown_team_is_404(c: TestClient) -> None:
    assert c.get("/teams/nope", headers=h("alice")).status_code == 404
    assert c.get("/teams/nope/members", headers=h("alice")).status_code == 404
    r = c.put("/teams/nope/members/x", json={"role": "member"}, headers=h("alice"))
    assert r.status_code == 404


# ---------------- autorización por equipo propietario ----------------


def test_registering_needs_an_existing_team_you_belong_to(c: TestClient) -> None:
    assert api(c, "alice").status_code == 422  # team does not exist
    team(c, "alice")
    assert api(c, "bob").status_code == 403  # not a member
    assert api(c, "alice").status_code == 201


def test_only_the_owner_team_can_change_an_api(c: TestClient) -> None:
    team(c, "alice")
    api(c, "alice")
    publish_api(c, "alice")  # visible to everyone, but only alice's team may change it
    c.get("/me", headers=h("bob"))
    imp = {"slug": "orders", "owner_team_id": "payments", "contract": RICH}
    assert c.post("/apis/import", json=imp, headers=h("bob")).status_code == 403
    assert c.post("/apis/import", json=imp, headers=h("alice")).status_code == 201

    life = {"target": "deprecated"}
    assert c.post("/apis/orders/lifecycle", json=life, headers=h("bob")).status_code == 403
    v = RICH["info"]["version"]
    report_ci_success(c, "orders", v, h("alice"))
    assert (
        c.post(f"/apis/orders/versions/{v}/lifecycle", json=life, headers=h("bob")).status_code
        == 403
    )
    env = {"base_url": "https://x.example.com", "credentials": {}}
    assert c.put("/apis/orders/environments/dev", json=env, headers=h("bob")).status_code == 403
    assert c.delete("/apis/orders/environments/dev", headers=h("bob")).status_code == 403

    life_v = {"target": "published"}
    assert (
        c.post(f"/apis/orders/versions/{v}/lifecycle", json=life_v, headers=h("alice")).status_code
        == 200
    )
    assert c.post("/apis/orders/lifecycle", json=life, headers=h("alice")).status_code == 200
    assert c.put("/apis/orders/environments/dev", json=env, headers=h("alice")).status_code == 200


def test_importing_ignores_a_spoofed_owner_team_on_an_existing_api(c: TestClient) -> None:
    """Bob owns his own team and claims it in the body, but the API belongs to alice's team."""
    team(c, "alice")
    team(c, "bob", "mine")
    api(c, "alice")
    publish_api(c, "alice")
    imp = {"slug": "orders", "owner_team_id": "mine", "contract": RICH}
    assert c.post("/apis/import", json=imp, headers=h("bob")).status_code == 403


def test_import_as_new_api_needs_membership_of_the_target_team(c: TestClient) -> None:
    team(c, "alice")
    imp = {"slug": "fresh", "owner_team_id": "payments", "contract": RICH}
    assert c.post("/apis/import", json=imp, headers=h("bob")).status_code == 403
    ghost = {**imp, "owner_team_id": "ghost"}
    assert c.post("/apis/import", json=ghost, headers=h("alice")).status_code == 422
    assert c.post("/apis/import", json=imp, headers=h("alice")).status_code == 201


def test_writes_on_unknown_api_are_404_not_403(c: TestClient) -> None:
    life = {"target": "published"}
    assert c.post("/apis/nope/lifecycle", json=life, headers=h("alice")).status_code == 404
    r = c.put("/apis/nope/environments/dev", json={"base_url": "https://x.io"}, headers=h("alice"))
    assert r.status_code == 404
    assert c.delete("/apis/nope/environments/dev", headers=h("alice")).status_code == 404
    assert (
        c.post("/apis/nope/versions/1/lifecycle", json=life, headers=h("alice")).status_code == 404
    )


def test_platform_admin_can_act_on_any_team(c: TestClient) -> None:
    team(c, "alice")
    api(c, "alice")
    root = h("root", claims=ADMIN)
    assert publish_with_version(c, "orders", root).status_code == 200
    c.get("/me", headers=h("bob"))
    r = c.put("/teams/payments/members/bob", json={"role": "member"}, headers=root)
    assert r.status_code == 204


def test_reading_published_apis_is_open_to_any_signed_in_user(c: TestClient) -> None:
    team(c, "alice")
    api(c, "alice")
    publish_api(c, "alice")
    assert c.get("/apis/orders", headers=h("bob")).status_code == 200
    assert c.get("/apis", headers=h("bob")).json()["total"] == 1


# ---------------- el proxy conoce al usuario ----------------


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


def test_proxy_audit_records_the_user_not_the_ip(upstream: Upstream) -> None:
    app = TestClient(
        create_app(build_memory_container(wiring(), auth=a.auth_wiring())),
        client=("203.0.113.9", 5000),
    )
    team(app, "alice")
    api(app, "alice")
    imp = {"slug": "orders", "owner_team_id": "payments", "contract": PROXY_CONTRACT}
    assert app.post("/apis/import", json=imp, headers=h("alice")).status_code == 201
    report_ci_success(app, "orders", "1.0.0", h("alice"))
    app.post(
        "/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"}, headers=h("alice")
    )
    app.post("/apis/orders/lifecycle", json={"target": "published"}, headers=h("alice"))
    env = {"base_url": upstream.base_url, "credentials": CREDENTIALS}
    assert app.put("/apis/orders/environments/dev", json=env, headers=h("alice")).status_code == 200
    call = {"environment": "dev", "method": "GET", "path": "/public"}
    r = app.post("/apis/orders/versions/1.0.0/try", json=call, headers=h("bob"))
    assert r.status_code == 200, r.text
    events = app.get("/audit-events?api=orders", headers=h("alice")).json()
    assert events[0]["actor"] == "bob"
    assert "203.0.113.9" not in {e["actor"] for e in events}


def test_proxy_rate_limit_is_per_user_not_per_address(upstream: Upstream) -> None:
    app = TestClient(
        create_app(
            build_memory_container(wiring(rate_per_client_per_minute=1), auth=a.auth_wiring())
        ),
        client=("203.0.113.9", 5000),  # everyone behind the same reverse proxy
    )
    team(app, "alice")
    api(app, "alice")
    imp = {"slug": "orders", "owner_team_id": "payments", "contract": PROXY_CONTRACT}
    app.post("/apis/import", json=imp, headers=h("alice"))
    report_ci_success(app, "orders", "1.0.0", h("alice"))
    app.post(
        "/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"}, headers=h("alice")
    )
    app.post("/apis/orders/lifecycle", json={"target": "published"}, headers=h("alice"))
    app.put(
        "/apis/orders/environments/dev",
        json={"base_url": upstream.base_url, "credentials": CREDENTIALS},
        headers=h("alice"),
    )
    call = {"environment": "dev", "method": "GET", "path": "/public"}
    url = "/apis/orders/versions/1.0.0/try"
    assert app.post(url, json=call, headers=h("bob")).status_code == 200
    assert app.post(url, json=call, headers=h("bob")).status_code == 429
    assert app.post(url, json=call, headers=h("carol")).status_code == 200


# ---------------- visibilidad: los borradores son de su equipo ----------------


def draft_api(c: TestClient) -> str:
    """alice's team has a draft API 'orders' with a draft version. Returns the version."""
    team(c, "alice")
    api(c, "alice")
    imp = {"slug": "orders", "owner_team_id": "payments", "contract": RICH}
    assert c.post("/apis/import", json=imp, headers=h("alice")).status_code == 201
    return str(RICH["info"]["version"])


def test_a_draft_api_is_invisible_to_other_teams(c: TestClient) -> None:
    v = draft_api(c)
    c.get("/me", headers=h("bob"))
    for path in [
        "/apis/orders",
        "/apis/orders/versions",
        f"/apis/orders/versions/{v}",
        "/apis/orders/docs",
        f"/apis/orders/versions/{v}/docs",
        f"/apis/orders/versions/{v}/docs.html",
        "/apis/orders/environments",
    ]:
        assert c.get(path, headers=h("bob")).status_code == 404, path
        assert c.get(path, headers=h("alice")).status_code in (200, 404), path  # team sees it
    assert c.get("/apis", headers=h("bob")).json()["total"] == 0
    assert c.get("/apis", headers=h("alice")).json()["total"] == 1
    # existence is not leaked by writes either: 404, not 403
    life = {"target": "published"}
    assert c.post("/apis/orders/lifecycle", json=life, headers=h("bob")).status_code == 404
    env = {"base_url": "https://x.example.com", "credentials": {}}
    assert c.put("/apis/orders/environments/dev", json=env, headers=h("bob")).status_code == 404


def test_environment_config_is_visible_only_to_owner_team_and_admin(c: TestClient) -> None:
    draft_api(c)
    env = {
        "base_url": "https://orders.internal.example",
        "credentials": {"bearer": "env://MASON_SECRET_ORDERS"},
    }
    assert c.put("/apis/orders/environments/dev", json=env, headers=h("alice")).status_code == 200
    assert c.get("/apis/orders/environments", headers=h("bob")).status_code == 404
    member_read = c.get("/apis/orders/environments", headers=h("alice"))
    admin_read = c.get("/apis/orders/environments", headers=h("root", claims=ADMIN))
    assert member_read.status_code == admin_read.status_code == 200
    assert "env://MASON_SECRET_ORDERS" in member_read.text
    assert admin_read.json()[0]["credentials"]["bearer"] == "env://MASON_SECRET_ORDERS"


def test_members_of_the_team_and_admins_see_drafts(c: TestClient) -> None:
    v = draft_api(c)
    c.get("/me", headers=h("bob"))
    c.put("/teams/payments/members/bob", json={"role": "member"}, headers=h("alice"))
    assert c.get("/apis/orders", headers=h("bob")).status_code == 200
    assert c.get(f"/apis/orders/versions/{v}", headers=h("bob")).status_code == 200
    root = h("root", claims=ADMIN)
    assert c.get("/apis/orders", headers=root).status_code == 200
    assert c.get("/apis", headers=root).json()["total"] == 1


def test_leaving_the_team_hides_the_drafts_again(c: TestClient) -> None:
    draft_api(c)
    c.get("/me", headers=h("bob"))
    c.put("/teams/payments/members/bob", json={"role": "member"}, headers=h("alice"))
    assert c.get("/apis/orders", headers=h("bob")).status_code == 200
    c.delete("/teams/payments/members/bob", headers=h("bob"))
    assert c.get("/apis/orders", headers=h("bob")).status_code == 404


def test_a_draft_version_of_a_published_api_is_hidden_from_other_teams(c: TestClient) -> None:
    first = draft_api(c)
    report_ci_success(c, "orders", first, h("alice"))
    c.post(
        f"/apis/orders/versions/{first}/lifecycle", json={"target": "published"}, headers=h("alice")
    )
    publish_api_lifecycle = c.post(
        "/apis/orders/lifecycle", json={"target": "published"}, headers=h("alice")
    )
    assert publish_api_lifecycle.status_code == 200
    v = "9.0.0"  # a new version of the now public API stays a draft
    contract = {**RICH, "info": {**RICH["info"], "version": v}}
    imp = {"slug": "orders", "owner_team_id": "payments", "contract": contract}
    assert c.post("/apis/import", json=imp, headers=h("alice")).status_code == 201
    report_ci_success(c, "orders", v, h("alice"))
    assert c.get("/apis/orders", headers=h("bob")).status_code == 200
    assert [x["version"] for x in c.get("/apis/orders/versions", headers=h("bob")).json()] == [
        first
    ]
    assert c.get(f"/apis/orders/versions/{v}", headers=h("bob")).status_code == 404
    assert c.get(f"/apis/orders/versions/{v}/docs", headers=h("bob")).status_code == 404
    assert len(c.get("/apis/orders/versions", headers=h("alice")).json()) == 2
    publish = {"target": "published"}
    c.post(f"/apis/orders/versions/{v}/lifecycle", json=publish, headers=h("alice"))
    assert c.get(f"/apis/orders/versions/{v}/docs", headers=h("bob")).status_code == 200
    assert len(c.get("/apis/orders/versions", headers=h("bob")).json()) == 2


def test_operation_search_skips_drafts_of_other_teams(c: TestClient) -> None:
    v = draft_api(c)
    report_ci_success(c, "orders", v, h("alice"))
    c.post(
        f"/apis/orders/versions/{v}/lifecycle", json={"target": "published"}, headers=h("alice")
    )  # version published, API still draft
    assert c.get("/operations", headers=h("bob")).json()["total"] == 0
    assert c.get("/operations", headers=h("alice")).json()["total"] > 0
    publish_api(c, "alice")
    assert c.get("/operations", headers=h("bob")).json()["total"] > 0


def test_cannot_try_a_draft_of_another_team(c: TestClient) -> None:
    v = draft_api(c)
    call = {"environment": "dev", "method": "GET", "path": "/x"}
    r = c.post(f"/apis/orders/versions/{v}/try", json=call, headers=h("bob"))
    assert r.status_code == 404


def test_audit_events_are_scoped_to_the_apis_team(c: TestClient) -> None:
    draft_api(c)
    publish_api(c, "alice")
    c.get("/me", headers=h("bob"))
    assert c.get("/audit-events", headers=h("bob")).status_code == 403  # all events: admin only
    assert c.get("/audit-events?api=orders", headers=h("bob")).status_code == 403
    assert c.get("/audit-events?api=orders", headers=h("alice")).status_code == 200
    assert c.get("/audit-events", headers=h("root", claims=ADMIN)).status_code == 200


def test_users_lists_people_who_signed_in_and_needs_auth(c: TestClient) -> None:
    assert c.get("/users").status_code == 401
    team(c, "alice")  # alice and bob become known by making any authenticated request
    team(c, "bob", "ops")
    users = c.get("/users", headers=h("alice")).json()
    assert {u["subject"] for u in users} == {"alice", "bob"}
    assert users[0] == {"subject": "alice", "email": "alice@example.com", "name": "Alice"}
    assert [u["subject"] for u in c.get("/users?q=bo", headers=h("alice")).json()] == ["bob"]
    assert c.get("/users?limit=0", headers=h("alice")).status_code == 422
    # A picked user can then be added to a team by their subject.
    assert (
        c.put(
            "/teams/payments/members/bob", json={"role": "member"}, headers=h("alice")
        ).status_code
        == 204
    )


def test_a_rejected_token_tells_the_client_nothing_but_the_log_says_why(
    c: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    """An expired token (often a clock skew between the identity provider and this service)."""
    expired = h("alice", exp_in=-600)
    with caplog.at_level("WARNING", logger="catalog.adapters.inbound.http.dependencies"):
        r = c.get("/me", headers=expired)
    assert r.status_code == 401 and r.json() == {"detail": "Invalid token"}
    assert any("token rejected" in m and "expired" in m.lower() for m in caplog.messages)
    assert (
        expired["Authorization"].split()[1] not in caplog.text
    )  # the token itself is never logged
