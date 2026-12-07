from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.contracts import good
from tests.publishing import report_ci_success


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container()))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine)))


def api(
    c: TestClient, slug: str, name: str, description: str = "", tags: list[str] | None = None
) -> None:
    r = c.post(
        "/apis",
        json={
            "slug": slug,
            "name": name,
            "owner_team_id": "t",
            "description": description,
            "tags": tags or [],
        },
    )
    assert r.status_code == 201, r.text


def slugs(c: TestClient, q: str) -> list[str]:
    return [a["slug"] for a in c.get("/apis", params={"q": q}).json()["items"]]


def test_identifier_matches_outrank_prose_matches(c: TestClient) -> None:
    api(c, "alpha", "Alpha", description="handles payments for everyone")  # description
    api(c, "beta", "Payments gateway")  # name
    api(c, "gamma", "Gamma", tags=["payments"])  # tag
    api(c, "my-payments-api", "Mine")  # slug contains
    api(c, "payments-core", "Core")  # slug prefix
    api(c, "payments", "Payments")  # exact slug
    assert slugs(c, "payments") == [
        "payments",
        "payments-core",
        "my-payments-api",
        "beta",
        "gamma",
        "alpha",
    ]


def test_ties_are_broken_by_slug_and_case_is_ignored(c: TestClient) -> None:
    for s in ("zeta-pay", "alpha-pay", "mid-pay"):
        api(c, s, s)
    assert slugs(c, "PAY") == ["alpha-pay", "mid-pay", "zeta-pay"]


def test_without_a_query_the_order_is_still_by_slug(c: TestClient) -> None:
    for s in ("b", "c", "a"):
        api(c, s, s)
    assert [a["slug"] for a in c.get("/apis").json()["items"]] == ["a", "b", "c"]


def test_ranking_is_applied_before_pagination(c: TestClient) -> None:
    for i in range(5):
        api(c, f"a{i}", "x", description="needle")
    api(c, "needle", "Needle")  # sorts last by slug, but must come first
    page = c.get("/apis", params={"q": "needle", "limit": 2}).json()
    assert [a["slug"] for a in page["items"]] == ["needle", "a0"] and page["total"] == 6


def test_like_wildcards_in_the_query_are_literal(c: TestClient) -> None:
    api(c, "a-b", "x")
    assert slugs(c, "%") == [] and slugs(c, "_") == []


def contract(version: str, paths: dict[str, Any]) -> dict[str, Any]:
    out = good(version)
    out["paths"] = paths
    return out


def op(
    summary: str = "", opid: str | None = None, desc: str = "", tags: list[str] | None = None
) -> dict[str, Any]:
    o: dict[str, Any] = {
        "summary": summary,
        "description": desc,
        "tags": tags or [],
        "responses": {"200": {"description": "ok"}},
    }
    if opid:
        o["operationId"] = opid
    return {"get": o}


def test_operation_ranking_tiers(c: TestClient) -> None:
    paths = {
        "/orders": op("list"),  # exact path
        "/orders/{id}": {
            "parameters": [
                {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
            ],
            **op("get one"),
        },  # path contains
        "/misc": op(opid="orders"),  # exact operationId (lowercase 'orders')
        "/a": op(opid="listOrdersNow"),  # operationId contains
        "/b": op(summary="All orders here"),  # summary
        "/c": op(tags=["orders"]),  # tags
        "/d": op(desc="returns orders"),  # description
    }
    r = c.post(
        "/apis/import",
        json={"slug": "shop", "owner_team_id": "t", "contract": contract("1.0.0", paths)},
    )
    assert r.status_code == 201, r.text
    report_ci_success(c, "shop", "1.0.0")
    c.post("/apis/shop/versions/1.0.0/lifecycle", json={"target": "published"})
    hits = c.get("/operations", params={"q": "orders"}).json()["items"]
    # exact operationId > path contains (ties by path) > operationId contains > summary > tags > description
    assert [h["path"] for h in hits] == ["/misc", "/orders", "/orders/{id}", "/a", "/b", "/c", "/d"]
    exact = c.get("/operations", params={"q": "/orders"}).json()["items"]
    assert [h["path"] for h in exact][:2] == ["/orders", "/orders/{id}"]  # exact path first


def test_pg_trgm_indexes_are_used_for_substring_search(pg_engine: Engine) -> None:
    with pg_engine.begin() as conn:
        conn.execute(text("TRUNCATE api CASCADE"))
        conn.execute(
            text(
                "INSERT INTO api (id, slug, name, description, owner_team_id, lifecycle, tags) "
                "SELECT gen_random_uuid(), 'api-' || g, 'Name ' || g, 'desc ' || g, 't', 'draft', '{}' "
                "FROM generate_series(1, 3000) g"
            )
        )
        conn.execute(text("ANALYZE api"))
        conn.execute(text("SET LOCAL enable_seqscan = off"))
        plan = "\n".join(
            r[0] for r in conn.execute(text("EXPLAIN SELECT * FROM api WHERE slug ILIKE '%pi-12%'"))
        )
    assert "ix_api_slug_trgm" in plan, plan
