import copy
from collections.abc import Iterator

import pytest
import yaml
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.contracts import GOOD, SLOPPY, good


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> Iterator[TestClient]:
    if request.param == "memory":
        yield TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        yield TestClient(create_app(build_sql_container(engine)))


def _import(c: TestClient, contract: dict, slug: str = "payments"):  # type: ignore[type-arg]
    return c.post(
        "/apis/import", json={"slug": slug, "owner_team_id": "team-a", "contract": contract}
    )


def test_import_creates_api_and_draft_version(client: TestClient) -> None:
    r = _import(client, GOOD)
    assert r.status_code == 201
    body = r.json()
    assert body["api_created"] is True
    assert body["api"]["name"] == "Payments" and body["api"]["owner_team_id"] == "team-a"
    assert body["version"]["version"] == "1.0.0" and body["version"]["lifecycle"] == "draft"
    assert body["version"]["lint_score"] == 100 and len(body["version"]["contract_sha256"]) == 64


def test_lint_findings_are_reported_and_persisted(client: TestClient) -> None:
    assert _import(client, SLOPPY, "sloppy").status_code == 201
    stored = client.get("/apis/sloppy/versions/0.1.0").json()
    assert stored["lint_score"] < 100
    assert {f["rule"] for f in stored["lint_findings"]} >= {"operation-id", "pagination"}


def test_invalid_openapi_is_rejected_and_nothing_is_created(client: TestClient) -> None:
    broken = copy.deepcopy(GOOD)
    broken["paths"]["/payments"]["get"]["responses"] = {}  # responses es obligatorio
    r = _import(client, broken)
    assert r.status_code == 422 and r.json()["detail"]["errors"]
    assert client.get("/apis/payments").status_code == 404


def test_openapi_30_is_rejected(client: TestClient) -> None:
    old = {**good(), "openapi": "3.0.3"}
    r = _import(client, old)
    assert r.status_code == 422
    assert "3.1" in r.json()["detail"]["errors"][0]


def test_second_version_reuses_api_and_duplicate_conflicts(client: TestClient) -> None:
    assert _import(client, good("1.0.0")).status_code == 201
    r2 = _import(client, good("1.1.0"))
    assert r2.status_code == 201 and r2.json()["api_created"] is False
    assert _import(client, good("1.1.0")).status_code == 409
    versions = client.get("/apis/payments/versions").json()
    assert [v["version"] for v in versions] == ["1.0.0", "1.1.0"]


def test_yaml_import_and_contract_roundtrip(client: TestClient) -> None:
    r = client.post(
        "/apis/import",
        json={"slug": "payments", "owner_team_id": "t", "contract_yaml": yaml.safe_dump(GOOD)},
    )
    assert r.status_code == 201
    detail = client.get("/apis/payments/versions/1.0.0").json()
    assert detail["contract"] == GOOD


def test_request_needs_exactly_one_contract_source(client: TestClient) -> None:
    both = {"slug": "x", "owner_team_id": "t", "contract": GOOD, "contract_yaml": "a: 1"}
    assert client.post("/apis/import", json=both).status_code == 422
    assert client.post("/apis/import", json={"slug": "x", "owner_team_id": "t"}).status_code == 422
    bad_yaml = {"slug": "x", "owner_team_id": "t", "contract_yaml": "- just\n- a list"}
    assert client.post("/apis/import", json=bad_yaml).status_code == 422


def test_version_lifecycle_and_unknowns(client: TestClient) -> None:
    _import(client, GOOD)
    base = "/apis/payments/versions/1.0.0/lifecycle"
    assert client.post(base, json={"target": "published"}).json()["lifecycle"] == "published"
    assert client.post(base, json={"target": "draft"}).status_code == 409
    assert client.get("/apis/payments/versions/9.9.9").status_code == 404
    assert client.get("/apis/nope/versions").status_code == 404
    # el contrato no cambia al publicar
    assert client.get("/apis/payments/versions/1.0.0").json()["contract"] == GOOD


def test_import_is_atomic_when_version_write_fails(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from catalog.adapters.outbound.persistence.in_memory import InMemoryApiVersionRepository
    from catalog.adapters.outbound.persistence.sql_version_repository import (
        SqlApiVersionRepository,
    )

    def boom(self: object, version: object) -> None:
        raise RuntimeError("disk on fire")

    monkeypatch.setattr(InMemoryApiVersionRepository, "add", boom)
    monkeypatch.setattr(SqlApiVersionRepository, "add", boom)

    failing = TestClient(client.app, raise_server_exceptions=False)
    assert _import(failing, GOOD).status_code == 500
    assert client.get("/apis/payments").status_code == 404  # no quedó una API huérfana

    monkeypatch.undo()
    assert _import(client, GOOD).status_code == 201  # y el estado sigue limpio para reintentar
