from fastapi.testclient import TestClient

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container


def _client() -> TestClient:
    return TestClient(create_app(build_memory_container()))


def test_generated_crud_contract_is_importable() -> None:
    c = _client()
    r = c.post(
        "/designer/generate",
        json={
            "pattern": "crud",
            "resource": "Shipping Label",
            "fields": [{"name": "carrier", "required": True}],
        },
    )
    assert r.status_code == 200, r.text
    imp = c.post(
        "/apis/import",
        json={"slug": "labels", "owner_team_id": "team-a", "contract": r.json()["contract"]},
    )
    assert imp.status_code == 201, imp.text


def test_invalid_pattern_parameters_give_422() -> None:
    r = _client().post(
        "/designer/generate",
        json={"pattern": "crud", "resource": "X", "fields": [{"name": "id"}]},
    )
    assert r.status_code == 422 and "id" in r.json()["detail"]["errors"][0]


def test_async_job_and_action_contracts_are_importable() -> None:
    c = _client()
    for slug, payload in (
        ("exports", {"pattern": "async_job", "resource": "Label Export"}),
        (
            "cancel",
            {
                "pattern": "action",
                "resource": "Shipping Label",
                "verb": "cancel",
                "input_fields": [{"name": "reason"}],
            },
        ),
    ):
        r = c.post("/designer/generate", json=payload)
        assert r.status_code == 200, r.text
        imp = c.post(
            "/apis/import",
            json={"slug": slug, "owner_team_id": "team-a", "contract": r.json()["contract"]},
        )
        assert imp.status_code == 201, imp.text


def test_unknown_pattern_rejected() -> None:
    r = _client().post("/designer/generate", json={"pattern": "nope", "resource": "X"})
    assert r.status_code == 422
