import copy
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.unit.test_compat import BASE


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        return TestClient(create_app(build_memory_container()))
    engine: Engine = request.getfixturevalue("clean_pg")
    return TestClient(create_app(build_sql_container(engine)))


def contract(version: str) -> dict[str, Any]:
    value = copy.deepcopy(BASE)
    value["info"]["version"] = version
    return value


def create_candidate(c: TestClient, version: str) -> dict[str, Any]:
    response = c.post(
        "/apis/import",
        json={"slug": "orders", "owner_team_id": "team-orders", "contract": contract(version)},
    )
    assert response.status_code == 201, response.text
    return response.json()["version"]


def evidence(version: dict[str, Any], operations: list[str], **extra: Any) -> dict[str, Any]:
    total = max(1, len(operations))
    return {
        "contract_sha256": version["contract_sha256"],
        "covered_operations": operations,
        "owner_tests_total": total,
        "owner_tests_passed": total,
        **extra,
    }


def test_ci_requires_complete_coverage_and_one_use_consumer_sample(client: TestClient) -> None:
    c = client
    first = create_candidate(c, "1.0.0")
    contract_body = c.get("/apis/orders/versions/1.0.0").json()["contract"]
    operations = [
        f"{method.upper()} {path}"
        for path, path_item in contract_body["paths"].items()
        for method, operation in path_item.items()
        if method in {"get", "post", "put", "patch", "delete", "head", "options", "trace"}
        and isinstance(operation, dict)
    ]
    assert operations

    missing_coverage = c.put(
        "/apis/orders/versions/1.0.0/test-results",
        json=evidence(first, operations[:-1]),
    )
    assert missing_coverage.status_code == 409
    owner_report = c.put(
        "/apis/orders/versions/1.0.0/test-results", json=evidence(first, operations)
    )
    assert owner_report.status_code == 200, owner_report.text
    assert (
        c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"}).status_code
        == 200
    )

    op = next(
        (method.upper(), path)
        for path, path_item in contract_body["paths"].items()
        for method, operation in path_item.items()
        if method in {"get", "post", "put", "patch", "delete", "head", "options", "trace"}
        and isinstance(operation, dict)
    )
    submitted = c.post(
        "/apis/orders/consumer-tests",
        json={
            "method": op[0],
            "path": op[1],
            "path_params": {},
            "query": {},
            "body": None,
            "expected_status": 200,
            "expected_body": {},
        },
    )
    assert submitted.status_code == 201, submitted.text
    case = submitted.json()
    assert case["approved"] is False
    assert c.get("/apis/orders/consumer-tests").json()[0]["id"] == case["id"]
    approved = c.post(f"/apis/orders/consumer-tests/{case['id']}/approve")
    assert approved.status_code == 200 and approved.json()["approved"] is True

    second = create_candidate(c, "1.1.0")
    sample = c.get("/apis/orders/versions/1.1.0/consumer-tests/sample").json()
    assert len(sample["cases"]) == 1 and sample["cases"][0]["id"] == case["id"]
    report = evidence(
        second,
        operations,
        consumer_tests_total=1,
        consumer_tests_passed=1,
        consumer_test_ids_sampled=[case["id"]],
        consumer_test_ids_passed=[case["id"]],
        consumer_sample_id=sample["sample_id"],
    )
    assert c.put("/apis/orders/versions/1.1.0/test-results", json=report).status_code == 200
    assert (
        c.post("/apis/orders/versions/1.1.0/lifecycle", json={"target": "published"}).status_code
        == 200
    )


def test_publishing_is_blocked_without_ci_evidence(client: TestClient) -> None:
    c = client
    create_candidate(c, "1.0.0")
    blocked = c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    assert blocked.status_code == 409
    assert "CI test evidence" in blocked.text
