from fastapi.testclient import TestClient

from tests.integration.test_deprecation import c, publish  # noqa: F401  (c: memory + sql)


def _import_draft(c: TestClient, slug: str = "orders") -> None:  # noqa: F811
    from tests.integration.test_deprecation import BASE  # local: avoids a second fixture copy

    r = c.post("/apis/import", json={"slug": slug, "owner_team_id": "t", "contract": BASE})
    assert r.status_code == 201, r.text


def test_delete_hides_everywhere_and_is_audited(c: TestClient) -> None:  # noqa: F811
    _import_draft(c)
    r = c.delete("/apis/orders")
    assert r.status_code == 200 and r.json()["deleted_at"] and r.json()["deleted_by"]
    assert c.get("/apis/orders").status_code == 404
    assert c.get("/apis/orders/versions").status_code == 404
    assert c.get("/apis").json()["total"] == 0
    assert c.get("/apis?deleted=true").json()["total"] == 1  # the trash
    actions = [e["action"] for e in c.get("/audit-events?api=orders").json()]
    assert "api.delete" in actions


def test_restore_brings_everything_back(c: TestClient) -> None:  # noqa: F811
    _import_draft(c)
    c.delete("/apis/orders")
    assert c.post("/apis/orders/restore").status_code == 200
    assert c.get("/apis/orders").json()["deleted_at"] is None
    assert len(c.get("/apis/orders/versions").json()) == 1
    assert "api.restore" in [e["action"] for e in c.get("/audit-events?api=orders").json()]


def test_deleted_slug_stays_reserved(c: TestClient) -> None:  # noqa: F811
    _import_draft(c)
    c.delete("/apis/orders")
    r = c.post("/apis", json={"slug": "orders", "name": "x", "owner_team_id": "t"})
    assert r.status_code == 409


def test_published_api_cannot_be_deleted(c: TestClient) -> None:  # noqa: F811
    publish(c, "orders", "1.0.0")
    c.post("/apis/orders/lifecycle", json={"target": "published"})
    assert c.delete("/apis/orders").status_code == 409


def test_restore_of_a_live_or_unknown_api_is_404(c: TestClient) -> None:  # noqa: F811
    _import_draft(c)
    assert c.post("/apis/orders/restore").status_code == 404
    assert c.post("/apis/nope/restore").status_code == 404
