import copy
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests import auth_support as a
from tests.publishing import report_ci_success
from tests.unit.test_compat import BASE

TODAY = datetime.now(UTC).date()
SOON = (TODAY + timedelta(days=30)).isoformat()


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


def publish(c: TestClient, slug: str, version: str, headers: Any = None, team: str = "t") -> None:
    body = copy.deepcopy(BASE)
    body["info"]["version"] = version
    r = c.post(
        "/apis/import",
        json={"slug": slug, "owner_team_id": team, "contract": body},
        headers=headers,
    )
    assert r.status_code == 201, r.text
    report_ci_success(c, slug, version, headers)
    r = c.post(
        f"/apis/{slug}/versions/{version}/lifecycle", json={"target": "published"}, headers=headers
    )
    assert r.status_code == 200, r.text


def lifecycle(c: TestClient, slug: str, version: str, headers: Any = None, **body: Any) -> Any:
    return c.post(f"/apis/{slug}/versions/{version}/lifecycle", json=body, headers=headers)


def test_deprecate_with_sunset_and_successor(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    publish(c, "orders", "2.0.0")
    r = lifecycle(c, "orders", "1.0.0", target="deprecated", sunset=SOON, successor="2.0.0")
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["lifecycle"], body["sunset"], body["successor"]) == ("deprecated", SOON, "2.0.0")
    assert body["deprecated_at"] is not None
    stored = c.get("/apis/orders/versions/1.0.0").json()
    assert (stored["sunset"], stored["successor"]) == (SOON, "2.0.0")  # persisted


def test_sunset_must_be_in_the_future(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    for bad in (TODAY.isoformat(), (TODAY - timedelta(days=1)).isoformat()):
        assert lifecycle(c, "orders", "1.0.0", target="deprecated", sunset=bad).status_code == 422
    assert c.get("/apis/orders/versions/1.0.0").json()["lifecycle"] == "published"  # unchanged


@pytest.mark.parametrize("successor", ["1.0.0", "9.9.9"])
def test_successor_must_be_another_existing_version(c: TestClient, successor: str) -> None:
    publish(c, "orders", "1.0.0")
    r = lifecycle(c, "orders", "1.0.0", target="deprecated", successor=successor)
    assert r.status_code == 422


def test_successor_must_be_published(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    body = copy.deepcopy(BASE)
    body["info"]["version"] = "2.0.0"
    c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": body})
    r = lifecycle(c, "orders", "1.0.0", target="deprecated", successor="2.0.0")  # still a draft
    assert r.status_code == 422 and "not published" in r.json()["detail"]


def test_sunset_and_successor_only_apply_when_deprecating(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    assert lifecycle(c, "orders", "1.0.0", target="deprecated").status_code == 200
    assert lifecycle(c, "orders", "1.0.0", target="retired", sunset=SOON).status_code == 422
    assert lifecycle(c, "orders", "1.0.0", target="retired", successor="2.0.0").status_code == 422


def test_cannot_retire_before_the_sunset_date(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    lifecycle(c, "orders", "1.0.0", target="deprecated", sunset=SOON)
    r = lifecycle(c, "orders", "1.0.0", target="retired")
    assert r.status_code == 409 and SOON in r.json()["detail"]
    assert c.get("/apis/orders/versions/1.0.0").json()["lifecycle"] == "deprecated"


def test_retire_without_a_sunset_or_with_force_is_allowed(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    lifecycle(c, "orders", "1.0.0", target="deprecated")  # no promise made
    assert lifecycle(c, "orders", "1.0.0", target="retired").status_code == 200
    publish(c, "pay", "1.0.0")
    lifecycle(c, "pay", "1.0.0", target="deprecated", sunset=SOON)
    assert lifecycle(c, "pay", "1.0.0", target="retired", force=True).status_code == 200


def test_force_is_only_for_platform_admins(secured: TestClient) -> None:
    c, alice = secured, a.bearer("alice")
    c.post("/teams", json={"slug": "pay", "name": "P"}, headers=alice)
    c.post("/apis", json={"slug": "orders", "name": "O", "owner_team_id": "pay"}, headers=alice)
    publish(c, "orders", "1.0.0", alice, "pay")
    lifecycle(c, "orders", "1.0.0", alice, target="deprecated", sunset=SOON)
    r = lifecycle(c, "orders", "1.0.0", alice, target="retired", force=True)
    assert r.status_code == 403
    admin = a.bearer("root", claims={"realm_access": {"roles": ["mason-admin"]}})
    assert lifecycle(c, "orders", "1.0.0", admin, target="retired", force=True).status_code == 200


def test_docs_announce_the_deprecation_in_headers_json_and_html(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    publish(c, "orders", "2.0.0")
    lifecycle(c, "orders", "1.0.0", target="deprecated", sunset="2099-03-04", successor="2.0.0")
    r = c.get("/apis/orders/versions/1.0.0/docs")
    assert r.headers["deprecation"].startswith("@")
    assert r.headers["sunset"] == "Wed, 04 Mar 2099 23:59:59 GMT"
    assert r.headers["link"] == '</apis/orders/versions/2.0.0/docs>; rel="successor-version"'
    assert (r.json()["sunset"], r.json()["successor"]) == ("2099-03-04", "2.0.0")
    html = c.get("/apis/orders/versions/1.0.0/docs.html")
    assert "2099-03-04" in html.text and "/apis/orders/versions/2.0.0/docs.html" in html.text
    assert "sunset" in {k.lower() for k in html.headers}


def test_healthy_versions_carry_no_deprecation_headers(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    r = c.get("/apis/orders/docs")
    assert not {"deprecation", "sunset", "link"} & {k.lower() for k in r.headers}


# ---------------- /me/migrations ----------------


def test_migrations_lists_what_my_apis_depend_on_that_is_being_phased_out(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    publish(c, "payments", "1.0.0")
    publish(c, "payments", "2.0.0")
    publish(c, "users", "1.0.0")
    for dependent, target in (("orders", "payments"), ("orders", "users")):
        c.put(f"/apis/{dependent}/dependencies/{target}", json={})
    lifecycle(c, "payments", "1.0.0", target="deprecated", sunset=SOON, successor="2.0.0")
    items = c.get("/me/migrations").json()
    assert items == [
        {
            "api_slug": "orders",
            "depends_on_slug": "payments",
            "version": "1.0.0",
            "status": "deprecated",
            "sunset": SOON,
            "successor": "2.0.0",
        }
    ]  # users is healthy; payments 2.0.0 is healthy


def test_migrations_is_empty_when_nothing_is_being_phased_out(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    publish(c, "payments", "1.0.0")
    c.put("/apis/orders/dependencies/payments", json={})
    assert c.get("/me/migrations").json() == []


def test_a_deprecated_whole_api_is_reported_without_a_version(c: TestClient) -> None:
    publish(c, "orders", "1.0.0")
    publish(c, "payments", "1.0.0")
    c.put("/apis/orders/dependencies/payments", json={})
    c.post("/apis/payments/lifecycle", json={"target": "published"})
    assert c.post("/apis/payments/lifecycle", json={"target": "deprecated"}).status_code == 200
    items = c.get("/me/migrations").json()
    assert [(i["depends_on_slug"], i["version"], i["status"]) for i in items] == [
        ("payments", None, "deprecated")
    ]


def test_migrations_are_ordered_by_earliest_sunset(c: TestClient) -> None:
    for s in ("orders", "a", "b"):
        publish(c, s, "1.0.0")
    c.put("/apis/orders/dependencies/a", json={})
    c.put("/apis/orders/dependencies/b", json={})
    later = (TODAY + timedelta(days=90)).isoformat()
    lifecycle(c, "a", "1.0.0", target="deprecated", sunset=later)
    lifecycle(c, "b", "1.0.0", target="deprecated", sunset=SOON)
    assert [i["depends_on_slug"] for i in c.get("/me/migrations").json()] == ["b", "a"]


def test_each_team_sees_only_its_own_migrations(secured: TestClient) -> None:
    c, alice, bob = secured, a.bearer("alice"), a.bearer("bob")
    c.post("/teams", json={"slug": "ta", "name": "A"}, headers=alice)
    c.post("/teams", json={"slug": "tb", "name": "B"}, headers=bob)
    for slug, team, h in (("orders", "ta", alice), ("payments", "tb", bob)):
        c.post("/apis", json={"slug": slug, "name": slug, "owner_team_id": team}, headers=h)
        publish(c, slug, "1.0.0", h, team)
        c.post(f"/apis/{slug}/lifecycle", json={"target": "published"}, headers=h)
    c.put("/apis/orders/dependencies/payments", json={}, headers=alice)
    lifecycle(c, "payments", "1.0.0", bob, target="deprecated", sunset=SOON)
    assert len(c.get("/me/migrations", headers=alice).json()) == 1
    assert c.get("/me/migrations", headers=bob).json() == []  # bob's API depends on nothing
