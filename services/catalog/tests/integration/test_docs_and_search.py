from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.contracts import GOOD, RICH, evil, good
from tests.publishing import report_ci_success


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> Iterator[TestClient]:
    if request.param == "memory":
        yield TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        yield TestClient(create_app(build_sql_container(engine)))


def _import(c: TestClient, contract: dict, slug: str, team: str = "team-a") -> None:  # type: ignore[type-arg]
    r = c.post("/apis/import", json={"slug": slug, "owner_team_id": team, "contract": contract})
    assert r.status_code == 201, r.text


def _publish(c: TestClient, slug: str, version: str) -> None:
    report_ci_success(c, slug, version)
    r = c.post(f"/apis/{slug}/versions/{version}/lifecycle", json={"target": "published"})
    assert r.status_code == 200, r.text


# ---------------- documentación ----------------


def test_docs_json_for_a_specific_version(client: TestClient) -> None:
    _import(client, RICH, "orders")
    r = client.get("/apis/orders/versions/2.0.0/docs")
    assert r.status_code == 200
    body = r.json()
    assert body["title"] == "Orders" and body["owner_team_id"] == "team-a"
    assert body["version_lifecycle"] == "draft" and body["deprecated"] is False
    assert len(body["operations"]) == 4
    post = next(o for o in body["operations"] if o["operation_id"] == "createOrder")
    assert post["request_body"]["schema"]["properties"]["id"]["format"] == "uuid"  # $ref resuelto
    assert "curl -X POST" in post["curl"]


def test_latest_docs_picks_latest_published_version(client: TestClient) -> None:
    _import(client, good("1.0.0"), "payments")
    assert client.get("/apis/payments/docs").status_code == 404  # nada publicado aún
    _publish(client, "payments", "1.0.0")
    _import(client, good("1.1.0"), "payments")  # draft, no debe elegirse
    assert client.get("/apis/payments/docs").json()["version"] == "1.0.0"
    _publish(client, "payments", "1.1.0")
    assert client.get("/apis/payments/docs").json()["version"] == "1.1.0"


def test_docs_flag_deprecation_and_unknowns(client: TestClient) -> None:
    _import(client, GOOD, "payments")
    _publish(client, "payments", "1.0.0")
    client.post("/apis/payments/versions/1.0.0/lifecycle", json={"target": "deprecated"})
    assert client.get("/apis/payments/versions/1.0.0/docs").json()["deprecated"] is True
    assert "deprecada" in client.get("/apis/payments/versions/1.0.0/docs.html").text
    assert client.get("/apis/nope/docs").status_code == 404
    assert client.get("/apis/payments/versions/9.9.9/docs").status_code == 404


def test_html_docs_render_main_sections(client: TestClient) -> None:
    _import(client, RICH, "orders")
    r = client.get("/apis/orders/versions/2.0.0/docs.html")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    for expected in [
        "Autenticación",
        "Pedidos",
        "/orders/{id}",
        "generado",
        "Acceso público",
        "team-a",
    ]:
        assert expected in r.text, expected


def test_html_docs_escape_hostile_contract_content(client: TestClient) -> None:
    _import(client, evil(), "payments")
    r = client.get("/apis/payments/versions/1.0.0/docs.html")
    assert "<script>" not in r.text and "<img" not in r.text
    assert "&lt;script&gt;" in r.text and "&lt;img src=x" in r.text
    assert "default-src 'none'" in r.headers["content-security-policy"]


def _markdown_contract() -> dict:  # type: ignore[type-arg]
    import copy

    c = copy.deepcopy(GOOD)
    c["info"]["description"] = "Pay **safely**.\n\n- one\n- two\n\n[policy](javascript:alert(1))"
    op = c["paths"]["/payments"]["get"]
    op["description"] = (
        "Lists payments.\n\n```\nGET /payments?x=<b>\n```\nSee [docs](https://example.com/p)."
    )
    op["responses"]["200"]["content"]["application/json"]["schema"] = {
        "type": "array",
        "items": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string", "description": "The `payment` id."},
                "amount": {"type": "number", "minimum": 0},
            },
        },
    }
    return c


def test_docs_render_markdown_safely_and_show_field_tables(client: TestClient) -> None:
    _import(client, _markdown_contract(), "payments")
    html = client.get("/apis/payments/versions/1.0.0/docs.html").text
    assert "<strong>safely</strong>" in html and "<ul><li>one</li><li>two</li></ul>" in html
    assert "<pre><code>GET /payments?x=&lt;b&gt;</code></pre>" in html
    assert 'href="https://example.com/p" rel="noopener noreferrer nofollow"' in html
    assert "javascript:" not in html.replace(
        "javascript:alert(1))", ""
    )  # shown as text, never a link
    assert 'href="javascript' not in html
    assert "<code>[].id</code>" in html and "<code>payment</code> id" in html
    assert "min 0" in html

    ok = next(
        r
        for o in client.get("/apis/payments/versions/1.0.0/docs").json()["operations"]
        for r in o["responses"]
        if r["fields"]
    )
    assert [f["path"] for f in ok["fields"]] == ["[].id", "[].amount"]
    assert ok["fields"][0]["required"] is True and ok["fields"][1]["constraints"] == ["min 0"]


# ---------------- búsqueda ----------------


def test_import_derives_catalog_tags_from_contract_tags(client: TestClient) -> None:
    _import(client, RICH, "orders")
    assert client.get("/apis/orders").json()["tags"] == ["admin", "orders"]


def test_search_over_http(client: TestClient) -> None:
    _import(client, RICH, "orders", "team-b")
    _import(client, GOOD, "payments", "team-a")
    _publish(client, "payments", "1.0.0")
    client.post("/apis/payments/lifecycle", json={"target": "published"})

    def slugs(**params: object) -> list[str]:
        r = client.get("/apis", params=params)  # type: ignore[arg-type]
        assert r.status_code == 200
        return [a["slug"] for a in r.json()["items"]]

    assert slugs() == ["orders", "payments"]
    assert slugs(q="PEDIDOS") == ["orders"]  # descripción del contrato
    assert slugs(tag="admin") == ["orders"]
    assert slugs(owner_team_id="team-a") == ["payments"]
    assert slugs(lifecycle="published") == ["payments"]
    body = client.get("/apis", params={"limit": 1, "offset": 1}).json()
    assert [a["slug"] for a in body["items"]] == ["payments"]
    assert body["total"] == 2 and body["limit"] == 1 and body["offset"] == 1


def test_search_rejects_invalid_paging_and_lifecycle(client: TestClient) -> None:
    assert client.get("/apis", params={"limit": 0}).status_code == 422
    assert client.get("/apis", params={"limit": 101}).status_code == 422
    assert client.get("/apis", params={"offset": -1}).status_code == 422
    assert client.get("/apis", params={"lifecycle": "bogus"}).status_code == 422
