"""The audit trail is written before a request leaves, and completed after it."""

from collections.abc import Iterator
from typing import Any

import pytest

from catalog.adapters.outbound.persistence.in_memory import InMemoryAuditLog
from tests.integration.test_proxy import Env, make
from tests.proxy_support import Upstream, running_upstream, wiring


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


@pytest.fixture(params=["memory", "sql"])
def env(request: pytest.FixtureRequest, upstream: Upstream) -> Env:
    upstream.requests.clear()
    return make(request.param, request, upstream, wiring())


def _audit_log(env: Env) -> Any:
    return env.client.app.state.container.try_operation._audit  # type: ignore[attr-defined]


def test_a_call_leaves_one_completed_event(env: Env) -> None:
    assert env.call().status_code == 200
    events = [e for e in env.audit() if e["action"] == "proxy.request"]
    assert [e["outcome"] for e in events] == ["ok"]
    assert events[0]["status"] == 200


def test_if_the_audit_cannot_be_written_nothing_is_sent(env: Env, monkeypatch: Any) -> None:
    def boom(*_: Any, **__: Any) -> str:
        raise RuntimeError("db down")

    monkeypatch.setattr(_audit_log(env), "begin", boom)
    r = env.call()
    assert r.status_code == 503, r.text
    assert env.up.requests == []


def test_if_completing_fails_the_caller_still_gets_the_response(env: Env, monkeypatch: Any) -> None:
    def boom(*_: Any, **__: Any) -> None:
        raise RuntimeError("db down")

    monkeypatch.setattr(_audit_log(env), "complete", boom)
    assert env.call().status_code == 200
    # the intent was recorded and stays "started": the result is unknown, but not lost
    assert [e["outcome"] for e in env.audit() if e["action"] == "proxy.request"] == ["started"]


def test_in_memory_complete_ignores_unknown_ids() -> None:
    InMemoryAuditLog().complete("nope", "ok", 200, 1, None)
