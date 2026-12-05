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


def contract(version: str, mutate: Any = None) -> dict[str, Any]:
    out = copy.deepcopy(BASE)
    out["info"]["version"] = version
    if mutate:
        mutate(out)
    return out


def imp(c: TestClient, body: dict[str, Any], publish: bool = True) -> Any:
    r = c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": body})
    if r.status_code == 201 and publish:
        v = body["info"]["version"]
        report_ci_success(c, "orders", v)
        assert (
            c.post(f"/apis/orders/versions/{v}/lifecycle", json={"target": "published"}).status_code
            == 200
        )
    return r


def drop_total(x: dict[str, Any]) -> None:
    del x["components"]["schemas"]["Order"]["properties"]["total"]


def add_prop(x: dict[str, Any]) -> None:
    x["components"]["schemas"]["Order"]["properties"]["extra"] = {"type": "string"}


def test_first_version_has_nothing_to_compare_against(c: TestClient) -> None:
    r = imp(c, contract("1.0.0"))
    assert r.status_code == 201 and r.json()["compatibility"] is None


def test_non_breaking_change_in_a_minor_is_accepted_and_reported(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    r = imp(c, contract("1.1.0", add_prop))
    assert r.status_code == 201, r.text
    comp = r.json()["compatibility"]
    assert comp["against"] == "1.0.0" and comp["breaking"] == 0
    assert [x["rule"] for x in comp["changes"]] == ["response-prop-added"]


def test_breaking_change_without_a_major_bump_is_rejected_and_nothing_is_stored(
    c: TestClient,
) -> None:
    imp(c, contract("1.0.0"))
    r = imp(c, contract("1.1.0", drop_total))
    assert r.status_code == 409
    body = r.json()["detail"]
    assert body["against"] == "1.0.0"
    assert [x["rule"] for x in body["changes"]] == ["response-prop-removed"]
    assert "major" in body["errors"][0]
    assert [v["version"] for v in c.get("/apis/orders/versions").json()] == ["1.0.0"]


def test_a_patch_cannot_break_either(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    assert imp(c, contract("1.0.1", drop_total)).status_code == 409


def test_breaking_change_with_a_new_major_is_accepted_and_flagged(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    r = imp(c, contract("2.0.0", drop_total))
    assert r.status_code == 201
    assert r.json()["compatibility"]["breaking"] == 1


def test_zero_major_may_break_on_a_minor(c: TestClient) -> None:
    imp(c, contract("0.1.0"))
    assert imp(c, contract("0.2.0", drop_total)).status_code == 201


def test_only_published_versions_count_as_the_baseline(c: TestClient) -> None:
    imp(c, contract("1.0.0"), publish=False)  # still a draft: nobody depends on it
    assert imp(c, contract("1.1.0", drop_total)).status_code == 201


def test_a_deprecated_version_still_counts(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "deprecated"})
    assert imp(c, contract("1.1.0", drop_total)).status_code == 409


def test_the_baseline_is_the_closest_lower_version(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    imp(c, contract("2.0.0", drop_total))
    # 1.5.0 is a maintenance release of the old line: compared with 1.0.0, not with 2.0.0
    r = imp(c, contract("1.5.0", add_prop))
    assert r.status_code == 201 and r.json()["compatibility"]["against"] == "1.0.0"


def test_pre_release_ranks_below_its_release(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    r = imp(c, contract("1.1.0-rc.1", add_prop))
    assert r.json()["compatibility"]["against"] == "1.0.0"


@pytest.mark.parametrize("bad", ["1", "1.0", "v1.0.0", "latest", "01.0.0"])
def test_version_must_be_semver(c: TestClient, bad: str) -> None:
    r = imp(c, contract(bad))
    assert r.status_code == 422
    assert "semantic" in r.json()["detail"]["errors"][0]


def test_diff_endpoint(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    imp(c, contract("2.0.0", drop_total))
    r = c.get("/apis/orders/diff", params={"from": "1.0.0", "to": "2.0.0"})
    assert r.status_code == 200
    body = r.json()
    assert (body["old"], body["new"], body["breaking"], body["warnings"]) == (
        "1.0.0",
        "2.0.0",
        1,
        0,
    )
    assert body["changes"][0]["severity"] == "breaking"
    back = c.get("/apis/orders/diff", params={"from": "2.0.0", "to": "1.0.0"}).json()
    assert back["breaking"] == 0  # going back only adds a property


def test_diff_unknown_version_is_404(c: TestClient) -> None:
    imp(c, contract("1.0.0"))
    assert c.get("/apis/orders/diff", params={"from": "1.0.0", "to": "9.9.9"}).status_code == 404
    assert c.get("/apis/nope/diff", params={"from": "1.0.0", "to": "2.0.0"}).status_code == 404
    assert c.get("/apis/orders/diff", params={"from": "1.0.0"}).status_code == 422
