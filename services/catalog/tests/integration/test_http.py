from fastapi.testclient import TestClient

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container
from tests.publishing import publish_api as publish_with_version

BODY = {"slug": "payments", "name": "Payments", "owner_team_id": "team-a"}


def client() -> TestClient:
    return TestClient(create_app(build_memory_container()))


def test_register_get_and_duplicate() -> None:
    c = client()
    assert c.post("/apis", json=BODY).status_code == 201
    assert c.get("/apis/payments").json()["lifecycle"] == "draft"
    assert c.post("/apis", json=BODY).status_code == 409


def test_owner_is_mandatory() -> None:
    assert client().post("/apis", json={**BODY, "owner_team_id": ""}).status_code == 422


def test_lifecycle_transitions() -> None:
    c = client()
    c.post("/apis", json=BODY)
    early = c.post("/apis/payments/lifecycle", json={"target": "published"})
    assert early.status_code == 409  # no published version yet
    ok = publish_with_version(c, "payments")
    assert ok.status_code == 200
    bad = c.post("/apis/payments/lifecycle", json={"target": "retired"})
    assert bad.status_code == 409


def test_not_found() -> None:
    assert client().get("/apis/nope").status_code == 404
