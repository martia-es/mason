"""Executing workflows for real: against a local upstream, through the proxy."""

import copy
import json
import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from catalog.domain.entities.workflow_run import WorkflowRun
from tests import auth_support as a
from tests.proxy_support import (
    CREDENTIALS,
    PROXY_CONTRACT,
    Upstream,
    running_upstream,
    wiring,
)
from tests.publishing import report_ci_success

CONTRACT = copy.deepcopy(PROXY_CONTRACT)
CONTRACT["paths"]["/public"]["get"]["operationId"] = "getPublic"
CONTRACT["paths"]["/echo/{id}"]["post"]["operationId"] = "postEcho"


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


def _prepare(c: TestClient, up: Upstream) -> None:
    r = c.post("/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": CONTRACT})
    assert r.status_code == 201, r.text
    report_ci_success(c, "orders", "1.0.0")
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    r = c.put(
        "/apis/orders/environments/dev",
        json={"base_url": up.base_url, "credentials": CREDENTIALS},
    )
    assert r.status_code == 200, r.text
    # `ghost` shares the contract but its environment points at a closed port: calls fail
    r = c.post("/apis/import", json={"slug": "ghost", "owner_team_id": "t", "contract": CONTRACT})
    assert r.status_code == 201, r.text
    report_ci_success(c, "ghost", "1.0.0")
    c.post("/apis/ghost/versions/1.0.0/lifecycle", json={"target": "published"})
    r = c.put("/apis/ghost/environments/dev", json={"base_url": "http://127.0.0.1:9"})
    assert r.status_code == 200, r.text


@pytest.fixture(params=["memory", "sql"])
def client(request: pytest.FixtureRequest, upstream: Upstream) -> TestClient:
    upstream.requests.clear()
    if request.param == "memory":
        c = TestClient(create_app(build_memory_container(wiring())))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        c = TestClient(create_app(build_sql_container(engine, wiring())))
    _prepare(c, upstream)
    return c


def step(sid: str, op: str, **kw: Any) -> dict[str, Any]:
    return {"id": sid, "api_slug": "orders", "operation_id": op, "name": f"Step {sid}", **kw}


def bad(sid: str, **kw: Any) -> dict[str, Any]:
    """A step whose call always fails (nothing listens there)."""
    return step(sid, "getPublic", api_slug="ghost", **kw)


def workflow(c: TestClient, steps: list[dict[str, Any]]) -> str:
    r = c.post("/workflows", json={"name": "w", "owner_team_id": "t", "steps": steps})
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


def run(c: TestClient, wid: str, **body: Any) -> dict[str, Any]:
    r = c.post(f"/workflows/{wid}/runs", json={"environment": "dev", **body})
    assert r.status_code == 202, r.text
    assert r.json()["status"] == "running"
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        got = c.get(f"/workflows/{wid}/runs/{r.json()['id']}").json()
        if got["status"] != "running":
            return got  # type: ignore[no-any-return]
        time.sleep(0.05)
    raise AssertionError("the run never finished")


def statuses(result: dict[str, Any]) -> list[tuple[str, str, str]]:
    return [(x["step_id"], x["kind"], x["status"]) for x in result["results"]]


def test_a_step_feeds_the_next(client: TestClient, upstream: Upstream) -> None:
    wid = workflow(
        client,
        [
            step("s1", "getPublic", input_mapping={"query": {"x": "{{input.n}}"}}),
            step(
                "s2",
                "postEcho",
                input_mapping={
                    "path_params": {"id": "{{steps.s1.body.method}}"},
                    "body": {"status": "{{steps.s1.status}}", "n": "{{input.n}}"},
                },
            ),
        ],
    )
    result = run(client, wid, inputs={"n": 7})
    assert result["status"] == "succeeded", result
    assert statuses(result) == [("s1", "step", "succeeded"), ("s2", "step", "succeeded")]
    first, second = upstream.requests
    assert first["query"] == "x=7"
    assert second["path"] == "/echo/GET"  # the first response's `method`
    assert json.loads(second["body"]) == {"status": 200, "n": 7}  # types survive
    assert result["input_keys"] == ["n"]
    assert "body" not in json.dumps(result)  # no payloads in the history
    assert [r["id"] for r in client.get(f"/workflows/{wid}/runs").json()] == [result["id"]]


def test_fail_stops_and_skips_the_rest(client: TestClient, upstream: Upstream) -> None:
    wid = workflow(client, [bad("s1"), step("s2", "getPublic")])
    result = run(client, wid)
    assert result["status"] == "failed"
    assert statuses(result) == [("s1", "step", "failed"), ("s2", "step", "skipped")]
    assert upstream.requests == []


def test_continue_keeps_going_and_ends_partial(client: TestClient) -> None:
    wid = workflow(client, [bad("s1", on_error="continue"), step("s2", "getPublic")])
    result = run(client, wid)
    assert result["status"] == "partial"
    assert statuses(result) == [("s1", "step", "failed"), ("s2", "step", "succeeded")]


def test_compensate_undoes_completed_steps_newest_first(
    client: TestClient, upstream: Upstream
) -> None:
    undo = {
        "api_slug": "orders",
        "operation_id": "getPublic",
        "input_mapping": {"query": {"u": "{{steps.s1.status}}"}},
    }
    wid = workflow(
        client,
        [
            step("s1", "postEcho", input_mapping={"path_params": {"id": "a"}}, compensation=undo),
            bad("s2", on_error="compensate"),
            step("s3", "getPublic"),
        ],
    )
    result = run(client, wid)
    assert result["status"] == "compensated", result
    assert statuses(result) == [
        ("s1", "step", "succeeded"),
        ("s2", "step", "failed"),
        ("s3", "step", "skipped"),
        ("s1", "compensation", "succeeded"),
    ]
    assert upstream.requests[-1]["query"] == "u=200"


def test_compensate_without_anything_to_undo_is_just_failed(client: TestClient) -> None:
    wid = workflow(client, [step("s1", "getPublic"), bad("s2", on_error="compensate")])
    assert run(client, wid)["status"] == "failed"


def test_an_unresolved_reference_fails_the_step_before_sending(
    client: TestClient, upstream: Upstream
) -> None:
    wid = workflow(
        client, [step("s1", "getPublic", input_mapping={"query": {"x": "{{input.nope}}"}})]
    )
    result = run(client, wid)
    assert result["status"] == "failed"
    assert "input.nope" in result["results"][0]["error"]
    assert upstream.requests == []


def test_definitions_are_checked_when_saved(client: TestClient) -> None:
    def save(steps: list[dict[str, Any]]) -> int:
        body = {"name": "w", "owner_team_id": "t", "steps": steps}
        return client.post("/workflows", json=body).status_code

    later = step("s1", "getPublic", input_mapping={"query": {"x": "{{steps.s2.status}}"}})
    assert save([later, step("s2", "getPublic")]) == 422  # reads a step that runs after it
    assert save([step("s1", "getPublic", input_mapping={"nonsense": {}})]) == 422
    assert save([step("a.b", "getPublic")]) == 422  # dots would break `steps.a.b.…`
    ok = step("s2", "getPublic", input_mapping={"query": {"x": "{{steps.s1.status}}"}})
    assert save([step("s1", "getPublic"), ok]) == 201


def test_start_errors(client: TestClient) -> None:
    wid = workflow(client, [step("s1", "getPublic")])
    assert client.post(f"/workflows/{wid}/runs", json={"environment": "nope"}).status_code == 422
    assert client.post("/workflows/missing/runs", json={"environment": "dev"}).status_code == 404
    assert client.get(f"/workflows/{wid}/runs/missing").status_code == 404
    body = {"name": "w", "owner_team_id": "t", "steps": [step("s1", "getPublic", version="9.9.9")]}
    assert client.post("/workflows", json=body).status_code == 422  # unknown version


def test_a_silent_executor_is_reported_as_interrupted(client: TestClient) -> None:
    wid = workflow(client, [step("s1", "getPublic")])
    old = datetime.now(UTC) - timedelta(hours=1)
    runs = client.app.state.container.workflow_runs._runs  # type: ignore[attr-defined]
    runs.add(WorkflowRun("r1", wid, "w", "dev", "x", old, old))
    got = client.get(f"/workflows/{wid}/runs/r1").json()
    assert got["status"] == "interrupted" and got["finished_at"] is not None


def test_the_proxy_must_be_enabled(upstream: Upstream) -> None:
    c = TestClient(create_app(build_memory_container(wiring(enabled=False))))
    _prepare_without_proxy = c.post(
        "/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": CONTRACT}
    )
    assert _prepare_without_proxy.status_code == 201
    wid = workflow(c, [step("s1", "getPublic", version="1.0.0")])
    assert c.post(f"/workflows/{wid}/runs", json={"environment": "dev"}).status_code == 409


def test_only_the_team_runs_it() -> None:
    c = TestClient(create_app(build_memory_container(wiring(), auth=a.auth_wiring())))
    bob, eve = a.bearer("bob"), a.bearer("eve")
    c.post("/teams", json={"slug": "pay", "name": "Pay"}, headers=bob)
    r = c.post(
        "/apis/import",
        json={"slug": "orders", "owner_team_id": "pay", "contract": CONTRACT},
        headers=bob,
    )
    assert r.status_code == 201, r.text
    body = {
        "name": "w",
        "owner_team_id": "pay",
        "steps": [step("s1", "getPublic", version="1.0.0")],
    }
    wid = c.post("/workflows", json=body, headers=bob).json()["id"]
    assert (
        c.post(f"/workflows/{wid}/runs", json={"environment": "dev"}, headers=eve).status_code
        == 403
    )


def _second_api(c: TestClient, up: Upstream) -> None:
    r = c.post("/apis/import", json={"slug": "billing", "owner_team_id": "t", "contract": CONTRACT})
    assert r.status_code == 201, r.text
    report_ci_success(c, "billing", "1.0.0")
    c.post("/apis/billing/versions/1.0.0/lifecycle", json={"target": "published"})
    c.put(
        "/apis/billing/environments/dev",
        json={"base_url": up.base_url, "credentials": CREDENTIALS},
    )


def test_a_cross_api_data_flow_is_inferred_as_a_dependency(
    client: TestClient, upstream: Upstream
) -> None:
    _second_api(client, upstream)
    use = step("s2", "postEcho", api_slug="billing")
    use["input_mapping"] = {"path_params": {"id": "{{steps.s1.body.method}}"}}
    wid = workflow(client, [step("s1", "getPublic"), use])
    assert run(client, wid)["status"] == "succeeded"
    got = client.get("/apis/billing/dependencies").json()
    assert [(d["depends_on_slug"], d["source"]) for d in got] == [("orders", "observed")]
    assert got[0]["last_seen"] is not None
    assert client.get("/apis/orders/dependencies").json() == []  # same-API flows add nothing


def test_an_observed_edge_never_overwrites_a_declared_one(
    client: TestClient, upstream: Upstream
) -> None:
    _second_api(client, upstream)
    client.put("/apis/billing/dependencies/orders", json={"note": "hand written"})
    use = step("s2", "postEcho", api_slug="billing")
    use["input_mapping"] = {"path_params": {"id": "{{steps.s1.body.method}}"}}
    run(client, workflow(client, [step("s1", "getPublic"), use]))
    (d,) = client.get("/apis/billing/dependencies").json()
    assert (d["source"], d["note"]) == ("declared", "hand written")
    assert d["last_seen"] is not None
