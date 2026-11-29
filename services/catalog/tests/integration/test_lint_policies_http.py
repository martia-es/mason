from fastapi.testclient import TestClient

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container


def test_policies_in_force_are_readable_and_read_only(
    tmp_path,
    monkeypatch,  # type: ignore[no-untyped-def]
) -> None:
    f = tmp_path / "p.yaml"
    f.write_text(
        "version: 1\n"
        "default:\n  block_below: 70\n  rules: {}\n"
        "organizations:\n  payments:\n    block_below: 85\n    rules:\n"
        "      operation-id: {enabled: true, severity: error}\n"
        "      request-example: {enabled: false}\n"
    )
    monkeypatch.setenv("CATALOG_LINT_POLICIES_FILE", str(f))
    c = TestClient(create_app(build_memory_container()))
    r = c.get("/lint-policies")
    assert r.status_code == 200
    assert r.json() == {
        "default": {"block_below": 70, "rules": {}},
        "organizations": {
            "payments": {
                "block_below": 85,
                "rules": {
                    "operation-id": {"enabled": True, "severity": "error"},
                    "request-example": {"enabled": False, "severity": None},
                },
            }
        },
    }
    assert (
        c.put("/lint-policies", json={}).status_code == 405
    )  # changed as code, not through the API
