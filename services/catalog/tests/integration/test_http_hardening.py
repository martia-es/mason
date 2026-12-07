import json
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container
from catalog.bootstrap.settings import HttpSettings
from tests.proxy_support import CREDENTIALS, PROXY_CONTRACT, Upstream, running_upstream, wiring
from tests.publishing import report_ci_success


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


def app(*, max_body: int = 2_000, hops: int = 0, **policy: Any) -> TestClient:
    settings = HttpSettings(max_body_bytes=max_body, trusted_proxy_hops=hops)
    return TestClient(
        create_app(build_memory_container(wiring(**policy)), settings),
        client=("10.0.0.5", 4000),
    )


def setup_orders(c: TestClient, upstream: Upstream) -> None:
    imp = {"slug": "orders", "owner_team_id": "t", "contract": PROXY_CONTRACT}
    assert c.post("/apis/import", json=imp).status_code == 201
    report_ci_success(c, "orders", "1.0.0")
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    env = {"base_url": upstream.base_url, "credentials": CREDENTIALS}
    assert c.put("/apis/orders/environments/dev", json=env).status_code == 200


# ---------------- límite de cuerpo ----------------


def test_oversized_body_is_rejected_with_413_before_it_is_parsed() -> None:
    c = app(max_body=500)
    big = {"slug": "x", "name": "n", "owner_team_id": "t", "description": "d" * 5000}
    r = c.post("/apis", json=big)
    assert r.status_code == 413
    assert c.get("/apis/x").status_code == 404  # nothing was created


def test_body_within_the_limit_passes() -> None:
    c = app(max_body=5000)
    assert c.post("/apis", json={"slug": "x", "name": "n", "owner_team_id": "t"}).status_code == 201


def test_a_lying_content_length_cannot_bypass_the_limit() -> None:
    """Chunked bodies (no Content-Length) are counted while they stream."""
    c = app(max_body=500)

    def chunks() -> Iterator[bytes]:
        for _ in range(20):
            yield b'{"slug":"' + b"a" * 100 + b'"}'

    r = c.post("/apis", content=chunks(), headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_malformed_content_length_is_rejected() -> None:
    c = app()
    r = c.post("/apis", content=b"{}", headers={"content-length": "abc"})
    assert r.status_code in (400, 413)


def test_try_has_its_own_ceiling_derived_from_the_proxy_policy(upstream: Upstream) -> None:
    c = app(max_body=500, max_request_bytes=1000)  # general limit tiny, console allows 2*1000+64K
    setup_orders_big = {"slug": "orders", "owner_team_id": "t", "contract": PROXY_CONTRACT}
    c2 = app(max_body=10_000_000, max_request_bytes=1000)
    assert c2.post("/apis/import", json=setup_orders_big).status_code == 201
    huge = {
        "environment": "dev",
        "method": "POST",
        "path": "/echo/{id}",
        "path_params": {"id": "1"},
        "body": "x" * 200_000,
    }
    r = c.post("/apis/orders/versions/1.0.0/try", content=json.dumps(huge))
    assert r.status_code == 413


# ---------------- IP del cliente ----------------


def audit_actor(c: TestClient, upstream: Upstream, headers: dict[str, str]) -> str:
    call = {"environment": "dev", "method": "GET", "path": "/public"}
    r = c.post("/apis/orders/versions/1.0.0/try", json=call, headers=headers)
    assert r.status_code == 200, r.text
    return str(c.get("/audit-events").json()[0]["actor"])


def test_forwarded_for_is_ignored_without_trusted_proxies(upstream: Upstream) -> None:
    c = app(hops=0, max_body=1_000_000)
    setup_orders(c, upstream)
    assert audit_actor(c, upstream, {"X-Forwarded-For": "1.2.3.4"}) == "10.0.0.5"


def test_one_trusted_hop_reads_the_rightmost_entry(upstream: Upstream) -> None:
    c = app(hops=1, max_body=1_000_000)
    setup_orders(c, upstream)
    # The client forged "6.6.6.6"; our proxy appended the real address it saw.
    got = audit_actor(c, upstream, {"X-Forwarded-For": "6.6.6.6, 198.51.100.7"})
    assert got == "198.51.100.7"


def test_header_with_fewer_entries_than_hops_falls_back_to_the_peer(upstream: Upstream) -> None:
    c = app(hops=2, max_body=1_000_000)
    setup_orders(c, upstream)
    assert audit_actor(c, upstream, {"X-Forwarded-For": "198.51.100.7"}) == "10.0.0.5"


def test_garbage_in_forwarded_for_falls_back_to_the_peer(upstream: Upstream) -> None:
    c = app(hops=1, max_body=1_000_000)
    setup_orders(c, upstream)
    assert audit_actor(c, upstream, {"X-Forwarded-For": "not-an-ip"}) == "10.0.0.5"


def test_rate_limit_groups_by_real_client_not_by_the_proxy(upstream: Upstream) -> None:
    c = app(hops=1, max_body=1_000_000, rate_per_client_per_minute=1)
    setup_orders(c, upstream)
    call = {"environment": "dev", "method": "GET", "path": "/public"}
    url = "/apis/orders/versions/1.0.0/try"
    one = {"X-Forwarded-For": "198.51.100.1"}
    two = {"X-Forwarded-For": "198.51.100.2"}
    assert c.post(url, json=call, headers=one).status_code == 200
    assert c.post(url, json=call, headers=one).status_code == 429
    assert c.post(url, json=call, headers=two).status_code == 200
