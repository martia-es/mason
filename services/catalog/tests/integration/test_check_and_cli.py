import copy
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.adapters.inbound.cli import mason
from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.publishing import report_ci_success
from tests.unit.test_compat import BASE


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest) -> TestClient:
    if request.param == "memory":
        client = TestClient(create_app(build_memory_container()))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        client = TestClient(create_app(build_sql_container(engine)))
    body = contract("1.0.0")
    r = client.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": body})
    assert r.status_code == 201, r.text
    report_ci_success(client, "orders", "1.0.0")
    lifecycle = {"target": "published"}
    assert client.post("/apis/orders/versions/1.0.0/lifecycle", json=lifecycle).status_code == 200
    return client


def contract(version: str) -> dict[str, Any]:
    out = copy.deepcopy(BASE)
    out["info"]["version"] = version
    return out


def drop_total(x: dict[str, Any]) -> dict[str, Any]:
    del x["components"]["schemas"]["Order"]["properties"]["total"]
    return x


def add_prop(x: dict[str, Any]) -> dict[str, Any]:
    x["components"]["schemas"]["Order"]["properties"]["extra"] = {"type": "string"}
    return x


def check(c: TestClient, body: dict[str, Any], **extra: Any) -> dict[str, Any]:
    r = c.post("/apis/orders/check", json={"contract": body, **extra})
    assert r.status_code == 200, r.text
    out: dict[str, Any] = r.json()
    return out


# ---------------------------------------------------------------- endpoint


def test_a_compatible_new_version_has_no_blockers_and_nothing_is_saved(c: TestClient) -> None:
    r = check(c, add_prop(contract("1.1.0")))
    assert r["blockers"] == [] and r["against"] == "1.0.0" and r["identical"] is False
    assert [x["rule"] for x in r["changes"]] == ["response-prop-added"]
    assert r["suggested_version"] == "1.1.0"
    assert [v["version"] for v in c.get("/apis/orders/versions").json()] == ["1.0.0"]


def test_breaking_without_a_major_is_a_blocker_and_with_one_it_is_not(c: TestClient) -> None:
    bad = check(c, drop_total(contract("1.1.0")))
    assert bad["breaking"] == 1 and any("major" in b for b in bad["blockers"])
    assert check(c, drop_total(contract("2.0.0")))["blockers"] == []


def test_the_same_version_with_the_same_contract_is_not_drift(c: TestClient) -> None:
    r = check(c, contract("1.0.0"))
    assert r["identical"] is True and r["blockers"] == [] and r["changes"] == []


def test_the_same_version_with_another_contract_is_blocked_and_shows_the_drift(
    c: TestClient,
) -> None:
    r = check(c, add_prop(contract("1.0.0")))
    assert r["identical"] is False and r["against"] == "1.0.0"
    assert any("immutable" in b for b in r["blockers"])
    assert [x["rule"] for x in r["changes"]] == ["response-prop-added"]


def test_an_explicit_base_wins(c: TestClient) -> None:
    r = check(c, add_prop(contract("1.0.0")), against="1.0.0")
    assert r["against"] == "1.0.0"
    assert (
        c.post("/apis/orders/check", json={"contract": BASE, "against": "9.9.9"}).status_code == 404
    )


def test_invalid_contracts_and_unknown_apis(c: TestClient) -> None:
    r = check(c, {"openapi": "3.1.0", "info": {"title": "x", "version": "1.1.0"}, "paths": 3})
    assert r["errors"] and r["blockers"] == r["errors"] and r["lint_score"] is None
    assert c.post("/apis/nope/check", json={"contract": BASE}).status_code == 404
    assert c.post("/apis/orders/check", json={}).status_code == 422


def test_a_first_version_of_a_known_api_below_all_published_has_no_base(c: TestClient) -> None:
    r = check(c, contract("0.9.0"))
    assert r["against"] is None and r["changes"] == [] and r["suggested_version"] is None


# ---------------------------------------------------------------- CLI


def send_via(c: TestClient) -> mason.Request:
    def send(method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any]:
        r = c.request(method, path, json=body)
        return r.status_code, r.json()

    return send


def run_cli(
    c: TestClient, tmp_path: Path, spec: dict[str, Any], *args: str
) -> tuple[int, str, str]:
    file = tmp_path / "openapi.json"
    file.write_text(json.dumps(spec))
    return file_cli(c, str(file), *args)


def file_cli(c: TestClient, path: str, *args: str) -> tuple[int, str, str]:
    import contextlib
    import io

    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = mason.main(["check", path, "--api", "orders", *args], send_via(c))
    return code, out.getvalue(), err.getvalue()


def test_cli_check_passes_for_a_compatible_change(c: TestClient, tmp_path: Path) -> None:
    code, out, _ = run_cli(c, tmp_path, add_prop(contract("1.1.0")))
    assert code == 0 and "1.1.0 can be published over 1.0.0" in out


def test_cli_check_fails_on_a_breaking_change_and_says_why(c: TestClient, tmp_path: Path) -> None:
    code, out, _ = run_cli(c, tmp_path, drop_total(contract("1.1.0")))
    assert code == 1 and "without a major version bump" in out and "response-prop-removed" in out
    assert "Suggested version for these changes: 2.0.0" in out


def test_cli_markdown_and_json_formats(c: TestClient, tmp_path: Path) -> None:
    code, out, _ = run_cli(c, tmp_path, drop_total(contract("1.1.0")), "--format", "markdown")
    assert code == 1 and out.startswith("### Mason: contract check")
    code, out, _ = run_cli(c, tmp_path, contract("1.0.0"), "--format", "json")
    assert code == 0 and json.loads(out)["identical"] is True


def test_cli_accepts_yaml_files(c: TestClient, tmp_path: Path) -> None:
    import yaml

    file = tmp_path / "openapi.yaml"
    file.write_text(yaml.safe_dump(add_prop(contract("1.1.0"))))
    assert file_cli(c, str(file))[0] == 0


def test_cli_usage_errors_exit_with_2(c: TestClient, tmp_path: Path) -> None:
    code, _, err = file_cli(c, str(tmp_path / "missing.yaml"))
    assert code == 2 and "Cannot read" in err
    bad = tmp_path / "bad.yaml"
    bad.write_text("- just\n- a list\n")
    code, _, err = file_cli(c, str(bad))
    assert code == 2 and "not a valid contract document" in err
    spec = tmp_path / "s.json"
    spec.write_text(json.dumps(BASE))
    out_code = mason.main(["check", str(spec), "--api", "nope"], send_via(c))
    assert out_code == 2


def test_cli_drift_compares_with_what_an_environment_serves(c: TestClient, tmp_path: Path) -> None:
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "deprecated"})
    c.post(
        "/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": contract("1.1.0")}
    )
    report_ci_success(c, "orders", "1.1.0")
    c.post("/apis/orders/versions/1.1.0/lifecycle", json={"target": "published"})
    c.put("/environments/prod", json={})
    c.post("/apis/orders/environments/prod/deployments", json={"version": "1.0.0"})
    code_nodrift, code_drift = (
        _drift(c, tmp_path, contract("1.0.0")),
        _drift(c, tmp_path, add_prop(contract("1.0.0"))),
    )
    assert code_nodrift == 0 and code_drift == 1
    assert _drift(c, tmp_path, contract("1.0.0"), "--env", "staging") == 2  # nothing deployed there
    assert _drift(c, tmp_path, contract("1.0.0"), "--against", "1.0.0") == 2  # both given


def _drift(c: TestClient, tmp_path: Path, spec: dict[str, Any], *extra: str) -> int:
    file = tmp_path / "d.json"
    file.write_text(json.dumps(spec))
    args = ["drift", str(file), "--api", "orders", *(extra or ("--env", "prod"))]
    if "--against" in extra:
        args += ["--env", "prod"]
    import contextlib
    import io

    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        return mason.main(args, send_via(c))
