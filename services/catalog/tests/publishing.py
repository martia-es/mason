from typing import Any

from fastapi.testclient import TestClient

from tests.contracts import GOOD


def report_ci_success(
    c: TestClient, slug: str, version: str, headers: dict[str, str] | None = None
) -> None:
    detail = c.get(f"/apis/{slug}/versions/{version}", headers=headers)
    assert detail.status_code == 200, detail.text
    contract = detail.json()["contract"]
    operations = [
        f"{method.upper()} {path}"
        for path, path_item in contract.get("paths", {}).items()
        for method in ("get", "put", "post", "delete", "options", "head", "patch", "trace")
        if isinstance(path_item.get(method), dict)
    ]
    total = max(1, len(operations))
    response = c.put(
        f"/apis/{slug}/versions/{version}/test-results",
        json={
            "contract_sha256": detail.json()["contract_sha256"],
            "covered_operations": operations,
            "owner_tests_total": total,
            "owner_tests_passed": total,
        },
        headers=headers,
    )
    assert response.status_code == 200, response.text


def publish_api(c: TestClient, slug: str, headers: dict[str, str] | None = None) -> Any:
    """Publish an API the way the rules require: with a published version first.

    Returns the response of the API's own lifecycle call (so tests can assert on it).
    """
    team = c.get(f"/apis/{slug}", headers=headers).json()["owner_team_id"]
    imp = {"slug": slug, "owner_team_id": team, "contract": GOOD}
    r = c.post("/apis/import", json=imp, headers=headers)
    assert r.status_code == 201, r.text
    report_ci_success(c, slug, str(GOOD["info"]["version"]), headers)
    r = c.post(
        f"/apis/{slug}/versions/{GOOD['info']['version']}/lifecycle",
        json={"target": "published"},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    return c.post(f"/apis/{slug}/lifecycle", json={"target": "published"}, headers=headers)


def test_an_api_without_a_published_version_cannot_be_published() -> None:
    from catalog.bootstrap.app_factory import create_app
    from catalog.bootstrap.container import build_memory_container

    c = TestClient(create_app(build_memory_container()))
    c.post("/apis", json={"slug": "a", "name": "A", "owner_team_id": "t"})
    r = c.post("/apis/a/lifecycle", json={"target": "published"})
    assert r.status_code == 409 and "version" in r.text
    assert publish_api(c, "a").status_code == 200
