import os
import threading
import time
import uuid
from collections.abc import Iterator
from dataclasses import replace

import pytest
import redis
from fastapi.testclient import TestClient

from catalog.adapters.outbound.rate_limit.redis_limiter import RedisRateLimiter
from catalog.application.errors import RateLimiterUnavailable
from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container
from catalog.bootstrap.settings import load_proxy_settings
from tests.proxy_support import CREDENTIALS, PROXY_CONTRACT, Upstream, running_upstream, wiring
from tests.publishing import report_ci_success


@pytest.fixture(scope="module")
def client() -> Iterator["redis.Redis"]:
    url = os.environ.get("TEST_REDIS_URL")
    if not url:
        pytest.skip("TEST_REDIS_URL not set")
    c = redis.Redis.from_url(url)
    c.ping()
    yield c
    c.close()


@pytest.fixture
def prefix() -> str:
    return f"test:{uuid.uuid4().hex}:"


def limiter(client: "redis.Redis", prefix: str, window_s: float = 60.0) -> RedisRateLimiter:
    return RedisRateLimiter(client, window_s=window_s, prefix=prefix)


def test_blocks_after_limit_and_reports_retry_after(client: "redis.Redis", prefix: str) -> None:
    rl = limiter(client, prefix)
    assert all(rl.hit("k", 3).allowed for _ in range(3))
    denied = rl.hit("k", 3)
    assert not denied.allowed and 58 <= denied.retry_after_s <= 60


def test_window_slides_and_keys_expire(client: "redis.Redis", prefix: str) -> None:
    rl = limiter(client, prefix, window_s=1.5)
    assert rl.hit("k", 1).allowed and not rl.hit("k", 1).allowed
    assert 0 < client.pttl(prefix + "k") <= 1500  # no deja claves huérfanas
    time.sleep(1.7)
    assert rl.hit("k", 1).allowed
    time.sleep(1.7)
    assert client.exists(prefix + "k") == 0


def test_window_really_slides_old_hits_leave_while_recent_ones_stay(
    client: "redis.Redis", prefix: str
) -> None:
    rl = limiter(client, prefix, window_s=2.0)
    assert rl.hit("k", 2).allowed  # A  (t=0)
    time.sleep(1.0)
    assert rl.hit("k", 2).allowed  # B  (t=1)
    assert not rl.hit("k", 2).allowed  # C: A y B siguen dentro
    time.sleep(1.2)  # t=2.2: A salió de la ventana, B no
    assert rl.hit("k", 2).allowed  # D: cuenta B + D
    denied = rl.hit("k", 2)  # E: B y D dentro
    assert not denied.allowed and denied.retry_after_s == 1  # B sale en ~0.8 s


def test_keys_are_independent(client: "redis.Redis", prefix: str) -> None:
    rl = limiter(client, prefix)
    assert rl.hit("a", 1).allowed and not rl.hit("a", 1).allowed
    assert rl.hit("b", 1).allowed


def test_replicas_share_one_counter(client: "redis.Redis", prefix: str) -> None:
    replica_1, replica_2 = limiter(client, prefix), limiter(client, prefix)
    assert replica_1.hit("k", 4).allowed and replica_2.hit("k", 4).allowed
    assert replica_1.hit("k", 4).allowed and replica_2.hit("k", 4).allowed
    assert not replica_1.hit("k", 4).allowed and not replica_2.hit("k", 4).allowed


def test_limit_is_exact_under_concurrency(client: "redis.Redis", prefix: str) -> None:
    rl = limiter(client, prefix)
    results: list[bool] = []
    lock = threading.Lock()
    barrier = threading.Barrier(40)

    def worker() -> None:
        barrier.wait()
        allowed = rl.hit("k", 10).allowed
        with lock:
            results.append(allowed)

    threads = [threading.Thread(target=worker) for _ in range(40)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)
    assert len(results) == 40 and sum(results) == 10  # ni 9 ni 11


def test_fails_closed_when_redis_is_unreachable() -> None:
    dead = redis.Redis.from_url(
        "redis://127.0.0.1:1", socket_connect_timeout=0.3, socket_timeout=0.3
    )
    with pytest.raises(RateLimiterUnavailable):
        RedisRateLimiter(dead).hit("k", 5)


# ---------------- de extremo a extremo con el proxy ----------------


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


def _app(upstream: Upstream, rl: RedisRateLimiter, **policy: int) -> TestClient:
    proxy = replace(wiring(**policy), limiter=rl)
    app = TestClient(create_app(build_memory_container(proxy)))
    app.post(
        "/apis/import", json={"slug": "orders", "owner_team_id": "t", "contract": PROXY_CONTRACT}
    )
    report_ci_success(app, "orders", "1.0.0")
    app.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    app.put(
        "/apis/orders/environments/dev",
        json={"base_url": upstream.base_url, "credentials": CREDENTIALS},
    )
    return app


def _try(app: TestClient) -> int:
    body = {"environment": "dev", "method": "GET", "path": "/public"}
    return app.post("/apis/orders/versions/1.0.0/try", json=body).status_code


def test_two_proxy_replicas_enforce_a_single_client_limit(
    client: "redis.Redis", prefix: str, upstream: Upstream
) -> None:
    upstream.requests.clear()
    a = _app(upstream, limiter(client, prefix), rate_per_client_per_minute=4)
    b = _app(upstream, limiter(client, prefix), rate_per_client_per_minute=4)
    assert [_try(a), _try(b), _try(a), _try(b)] == [200, 200, 200, 200]
    assert _try(a) == 429 and _try(b) == 429  # con contadores locales habrían pasado 4 más
    assert len(upstream.requests) == 4


def test_proxy_fails_closed_and_audits_when_redis_is_down(upstream: Upstream) -> None:
    upstream.requests.clear()
    dead = redis.Redis.from_url(
        "redis://127.0.0.1:1", socket_connect_timeout=0.3, socket_timeout=0.3
    )
    app = _app(upstream, RedisRateLimiter(dead))
    body = {"environment": "dev", "method": "GET", "path": "/public"}
    r = app.post("/apis/orders/versions/1.0.0/try", json=body)
    assert r.status_code == 503 and "unavailable" in r.json()["detail"]
    assert upstream.requests == []  # sin límite fiable no se llama al destino
    assert app.get("/audit-events").json()[0]["outcome"] == "unavailable"


def test_redis_url_setting_is_validated() -> None:
    assert load_proxy_settings({}).redis_url is None
    assert (
        load_proxy_settings({"MASON_REDIS_URL": "redis://h:6379/0"}).redis_url == "redis://h:6379/0"
    )
    with pytest.raises(ValueError):
        load_proxy_settings({"MASON_REDIS_URL": "http://not-redis"})
