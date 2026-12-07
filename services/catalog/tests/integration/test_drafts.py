import copy
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.publishing import report_ci_success
from tests.unit.test_compat import BASE


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container()))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine)))


def contract(version: str) -> dict[str, Any]:
    out = copy.deepcopy(BASE)
    out["info"]["version"] = version
    return out


def publish_v1(c: TestClient) -> None:
    body = {"slug": "orders", "owner_team_id": "t", "contract": contract("1.0.0")}
    assert c.post("/apis/import", json=body).status_code == 201
    report_ci_success(c, "orders", "1.0.0")
    r = c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    assert r.status_code == 200


def draft_evidence(c: TestClient, draft_id: str) -> dict[str, Any]:
    detail = c.get(f"/apis/orders/drafts/{draft_id}").json()
    contract_body = detail["contract"]
    operations = [
        f"{method.upper()} {path}"
        for path, path_item in contract_body.get("paths", {}).items()
        for method, operation in path_item.items()
        if isinstance(operation, dict)
    ]
    total = max(1, len(operations))
    return {
        "contract_sha256": detail["contract_sha256"],
        "covered_operations": operations,
        "owner_tests_total": total,
        "owner_tests_passed": total,
    }


def open_draft(c: TestClient) -> dict[str, Any]:
    publish_v1(c)
    r = c.post("/apis/orders/drafts", json={"base_version": "1.0.0"})
    assert r.status_code == 201, r.text
    out: dict[str, Any] = r.json()
    return out


def test_a_new_draft_is_a_copy_of_its_base_with_nothing_changed(c: TestClient) -> None:
    d = open_draft(c)
    assert d["base_version"] == "1.0.0" and d["contract"] == contract("1.0.0")
    a = d["analysis"]
    assert a["errors"] == [] and a["changes"] == [] and a["suggested_version"] == "1.0.1"
    assert a["modified"] is False


def test_a_documentation_only_edit_is_a_modification_clients_cannot_notice(c: TestClient) -> None:
    d = open_draft(c)
    edited = contract("1.0.0")
    edited["paths"]["/orders"]["get"]["summary"] = "All the orders"
    a = c.put(f"/apis/orders/drafts/{d['id']}", json={"contract": edited}).json()["analysis"]
    assert a["modified"] is True and a["changes"] == [] and a["suggested_version"] == "1.0.1"
    back = c.put(f"/apis/orders/drafts/{d['id']}", json={"contract": contract("1.0.0")}).json()
    assert back["analysis"]["modified"] is False  # putting it back is no modification


def test_editing_shows_the_diff_and_the_version_it_calls_for(c: TestClient) -> None:
    d = open_draft(c)
    edited = contract("1.1.0")
    edited["components"]["schemas"]["Order"]["properties"]["extra"] = {"type": "string"}
    r = c.put(f"/apis/orders/drafts/{d['id']}", json={"contract": edited})
    assert r.status_code == 200, r.text
    a = r.json()["analysis"]
    assert [x["rule"] for x in a["changes"]] == ["response-prop-added"]
    assert a["breaking"] == 0 and a["suggested_version"] == "1.1.0"
    assert c.get(f"/apis/orders/drafts/{d['id']}").json()["contract"] == edited


def test_a_breaking_edit_calls_for_a_major(c: TestClient) -> None:
    d = open_draft(c)
    edited = contract("2.0.0")
    del edited["components"]["schemas"]["Order"]["properties"]["total"]
    a = c.put(f"/apis/orders/drafts/{d['id']}", json={"contract": edited}).json()["analysis"]
    assert a["breaking"] == 1 and a["suggested_version"] == "2.0.0"


def test_an_invalid_draft_is_saved_and_reports_why(c: TestClient) -> None:
    d = open_draft(c)
    broken = contract("1.1.0")
    broken["paths"]["/orders"]["get"]["responses"] = "nope"
    r = c.put(f"/apis/orders/drafts/{d['id']}", json={"contract": broken})
    assert r.status_code == 200
    a = r.json()["analysis"]
    assert a["errors"] and a["changes"] == [] and a["lint_score"] is None


def test_yaml_is_accepted_and_must_be_a_mapping(c: TestClient) -> None:
    d = open_draft(c)
    url = f"/apis/orders/drafts/{d['id']}"
    assert c.put(url, json={"contract_yaml": "- a\n- b\n"}).status_code == 422
    assert (
        c.put(
            url,
            json={
                "contract_yaml": "a: [",
            },
        ).status_code
        == 422
    )
    assert c.put(url, json={}).status_code == 422
    assert c.put(url, json={"contract": {}, "contract_yaml": "a: 1"}).status_code == 422


def test_only_published_or_deprecated_versions_can_be_evolved(c: TestClient) -> None:
    body = {"slug": "orders", "owner_team_id": "t", "contract": contract("1.0.0")}
    c.post("/apis/import", json=body)  # stays in draft lifecycle
    r = c.post("/apis/orders/drafts", json={"base_version": "1.0.0"})
    assert r.status_code == 409
    assert c.post("/apis/orders/drafts", json={"base_version": "9.9.9"}).status_code == 404
    assert c.post("/apis/nope/drafts", json={"base_version": "1.0.0"}).status_code == 404


def test_publishing_creates_a_published_version_and_discards_the_draft(c: TestClient) -> None:
    d = open_draft(c)
    edited = contract("1.1.0")
    edited["components"]["schemas"]["Order"]["properties"]["extra"] = {"type": "string"}
    c.put(f"/apis/orders/drafts/{d['id']}", json={"contract": edited})
    r = c.post(f"/apis/orders/drafts/{d['id']}/publish", json=draft_evidence(c, d["id"]))
    assert r.status_code == 201, r.text
    assert r.json()["version"]["version"] == "1.1.0"
    assert r.json()["version"]["lifecycle"] == "published"
    assert r.json()["compatibility"]["against"] == "1.0.0"
    assert c.get(f"/apis/orders/drafts/{d['id']}").status_code == 404
    assert c.get("/apis/orders/versions/1.1.0").json()["contract"] == edited
    assert c.get("/apis/orders/drafts").json() == []


def test_publishing_follows_the_import_rules(c: TestClient) -> None:
    d = open_draft(c)
    url = f"/apis/orders/drafts/{d['id']}"
    # the same version number as its base already exists
    assert c.post(f"{url}/publish", json=draft_evidence(c, d["id"])).status_code == 409
    # a breaking change without a major bump
    edited = contract("1.1.0")
    del edited["components"]["schemas"]["Order"]["properties"]["total"]
    c.put(url, json={"contract": edited})
    r = c.post(f"{url}/publish", json=draft_evidence(c, d["id"]))
    assert r.status_code == 409 and r.json()["detail"]["changes"]
    # an invalid contract
    c.put(url, json={"contract": {"openapi": "3.1.0"}})
    assert c.post(f"{url}/publish").status_code == 422
    # none of the failed attempts consumed the draft
    assert c.get(url).status_code == 200


def test_list_and_discard(c: TestClient) -> None:
    d = open_draft(c)
    listed = c.get("/apis/orders/drafts").json()
    assert [x["id"] for x in listed] == [d["id"]] and "contract" not in listed[0]
    assert c.delete(f"/apis/orders/drafts/{d['id']}").status_code == 204
    assert c.delete(f"/apis/orders/drafts/{d['id']}").status_code == 404
    assert c.get(f"/apis/orders/drafts/{d['id']}").status_code == 404
    assert c.get("/apis/nope/drafts").status_code == 404


def test_a_draft_of_another_api_is_not_reachable_through_this_one(c: TestClient) -> None:
    d = open_draft(c)
    other = {"slug": "other", "owner_team_id": "t", "contract": contract("1.0.0")}
    c.post("/apis/import", json=other)
    assert c.get(f"/apis/other/drafts/{d['id']}").status_code == 404
    assert c.delete(f"/apis/other/drafts/{d['id']}").status_code == 404
