from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests import auth_support as a
from tests.contracts import RICH


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container()))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine)))


@pytest.fixture(params=["memory", "sql"])
def secured(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container(auth=a.auth_wiring())))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine, auth=a.auth_wiring())))


def reg(c: TestClient, slug: str, headers: dict[str, str] | None = None, team: str = "t") -> None:
    r = c.post(
        "/apis",
        json={"slug": slug, "name": slug.title(), "owner_team_id": team, "tags": ["x"]},
        headers=headers,
    )
    assert r.status_code == 201, r.text


# ---------------- metadatos ----------------


def test_patch_changes_only_what_is_sent(c: TestClient) -> None:
    reg(c, "orders")
    r = c.patch("/apis/orders", json={"description": "Pedidos", "tags": ["b", "a", "a", " "]})
    assert r.status_code == 200
    body = r.json()
    assert (body["name"], body["description"], body["tags"]) == ("Orders", "Pedidos", ["a", "b"])
    assert c.get("/apis/orders").json()["tags"] == ["a", "b"]  # persisted
    assert c.get("/apis", params={"tag": "b"}).json()["total"] == 1  # searchable by new tag
    assert c.get("/apis", params={"tag": "x"}).json()["total"] == 0


def test_patch_name_and_slug_is_untouched(c: TestClient) -> None:
    reg(c, "orders")
    assert c.patch("/apis/orders", json={"name": "  Pedidos v2 "}).json()["name"] == "Pedidos v2"
    assert c.patch("/apis/orders", json={"name": "  "}).status_code == 422
    assert c.get("/apis/orders").json()["name"] == "Pedidos v2"


def test_patch_cannot_change_owner_or_lifecycle(c: TestClient) -> None:
    reg(c, "orders")
    c.patch("/apis/orders", json={"owner_team_id": "evil", "lifecycle": "retired", "slug": "x"})
    body = c.get("/apis/orders").json()
    assert (body["owner_team_id"], body["lifecycle"]) == ("t", "draft")


def test_repo_url_set_shown_in_docs_and_cleared(c: TestClient) -> None:
    c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": RICH})
    v = RICH["info"]["version"]
    url = "https://github.com/acme/orders"
    assert c.patch("/apis/orders", json={"repo_url": url}).json()["repo_url"] == url
    docs = c.get(f"/apis/orders/versions/{v}/docs").json()
    assert docs["repo_url"] == url
    assert url in c.get(f"/apis/orders/versions/{v}/docs.html").text
    assert c.patch("/apis/orders", json={"description": "x"}).json()["repo_url"] == url  # kept
    assert c.patch("/apis/orders", json={"repo_url": None}).json()["repo_url"] is None


@pytest.mark.parametrize(
    "bad",
    [
        "",
        "ftp://x.io/r",
        "javascript:alert(1)",
        "git@github.com:acme/orders.git",
        "https://user:pw@github.com/acme/orders",
        "https:///nohost",
        "https://x.io/" + "a" * 500,
    ],
)
def test_repo_url_must_be_a_safe_http_url(c: TestClient, bad: str) -> None:
    reg(c, "orders")
    assert c.patch("/apis/orders", json={"repo_url": bad}).status_code == 422
    assert c.get("/apis/orders").json()["repo_url"] is None


def test_repo_url_is_escaped_in_html(c: TestClient) -> None:
    c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": RICH})
    c.patch("/apis/orders", json={"repo_url": "https://x.io/a'><script>alert(1)</script>"})
    html = c.get(f"/apis/orders/versions/{RICH['info']['version']}/docs.html").text
    assert "<script>alert(1)" not in html


def test_patch_unknown_api_is_404(c: TestClient) -> None:
    assert c.patch("/apis/nope", json={"name": "x"}).status_code == 404


def test_only_the_owner_team_edits_metadata(secured: TestClient) -> None:
    c, alice, bob = secured, a.bearer("alice"), a.bearer("bob")
    c.post("/teams", json={"slug": "payments", "name": "P"}, headers=alice)
    reg(c, "orders", alice, "payments")
    c.post("/apis/orders/lifecycle", json={"target": "published"}, headers=alice)
    assert c.patch("/apis/orders", json={"name": "Hacked"}, headers=bob).status_code == 403
    assert c.patch("/apis/orders", json={"name": "Fine"}, headers=alice).status_code == 200


def test_a_hidden_draft_is_404_to_patch(secured: TestClient) -> None:
    c, alice, bob = secured, a.bearer("alice"), a.bearer("bob")
    c.post("/teams", json={"slug": "payments", "name": "P"}, headers=alice)
    reg(c, "orders", alice, "payments")
    assert c.patch("/apis/orders", json={"name": "x"}, headers=bob).status_code == 404


# ---------------- dependencias ----------------


def dep(c: TestClient, a_: str, b: str, note: str = "", headers: Any = None) -> Any:
    return c.put(f"/apis/{a_}/dependencies/{b}", json={"note": note}, headers=headers)


def test_dependencies_both_directions(c: TestClient) -> None:
    for s in ("orders", "payments", "users"):
        reg(c, s)
    assert dep(c, "orders", "payments", "cobra").status_code == 200
    assert dep(c, "orders", "users").status_code == 200
    assert dep(c, "payments", "users").status_code == 200
    got = c.get("/apis/orders/dependencies").json()
    assert [(d["depends_on_slug"], d["note"]) for d in got] == [
        ("payments", "cobra"),
        ("users", ""),
    ]
    assert [d["api_slug"] for d in c.get("/apis/users/dependents").json()] == ["orders", "payments"]
    assert c.get("/apis/orders/dependents").json() == []


def test_put_is_idempotent_and_updates_the_note(c: TestClient) -> None:
    reg(c, "orders")
    reg(c, "payments")
    dep(c, "orders", "payments", "v1")
    dep(c, "orders", "payments", "v2")
    got = c.get("/apis/orders/dependencies").json()
    assert len(got) == 1 and got[0]["note"] == "v2"


def test_delete_dependency(c: TestClient) -> None:
    reg(c, "orders")
    reg(c, "payments")
    dep(c, "orders", "payments")
    assert c.delete("/apis/orders/dependencies/payments").status_code == 204
    assert c.delete("/apis/orders/dependencies/payments").status_code == 404
    assert c.get("/apis/orders/dependencies").json() == []


def test_invalid_dependencies(c: TestClient) -> None:
    reg(c, "orders")
    assert dep(c, "orders", "orders").status_code == 422  # itself
    assert dep(c, "orders", "ghost").status_code == 404  # target missing
    assert dep(c, "ghost", "orders").status_code == 404  # source missing
    assert dep(c, "orders", "orders", "x" * 501).status_code == 422
    reg(c, "payments")
    assert dep(c, "orders", "payments", "x" * 501).status_code == 422


def test_mutual_dependencies_are_allowed(c: TestClient) -> None:
    reg(c, "a")
    reg(c, "b")
    assert dep(c, "a", "b").status_code == 200 and dep(c, "b", "a").status_code == 200


def test_only_the_dependent_apis_team_declares_it(secured: TestClient) -> None:
    c, alice, bob = secured, a.bearer("alice"), a.bearer("bob")
    c.post("/teams", json={"slug": "pay", "name": "P"}, headers=alice)
    c.post("/teams", json={"slug": "ord", "name": "O"}, headers=bob)
    reg(c, "payments", alice, "pay")
    reg(c, "orders", bob, "ord")
    for s, h in (("payments", alice), ("orders", bob)):
        c.post(f"/apis/{s}/lifecycle", json={"target": "published"}, headers=h)
    assert dep(c, "orders", "payments", headers=alice).status_code == 403  # alice != orders' team
    assert dep(c, "orders", "payments", headers=bob).status_code == 200  # bob may depend on it
    assert c.delete("/apis/orders/dependencies/payments", headers=alice).status_code == 403


def test_hidden_drafts_do_not_leak_through_dependencies(secured: TestClient) -> None:
    c, alice, bob = secured, a.bearer("alice"), a.bearer("bob")
    c.post("/teams", json={"slug": "pay", "name": "P"}, headers=alice)
    c.post("/teams", json={"slug": "ord", "name": "O"}, headers=bob)
    reg(c, "payments", alice, "pay")  # stays a draft
    reg(c, "orders", bob, "ord")
    c.post("/apis/orders/lifecycle", json={"target": "published"}, headers=bob)
    assert dep(c, "orders", "payments", headers=bob).status_code == 404  # bob cannot see it
    assert dep(c, "payments", "orders", headers=alice).status_code == 200  # alice can: it is hers
    # alice's draft depends on orders; bob sees orders' dependents without alice's draft
    assert c.get("/apis/orders/dependents", headers=bob).json() == []
    assert len(c.get("/apis/orders/dependents", headers=alice).json()) == 1
    assert c.get("/apis/payments/dependencies", headers=bob).status_code == 404
