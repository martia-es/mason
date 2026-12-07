import base64
import json
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from catalog.bootstrap.app_factory import create_app
from catalog.bootstrap.container import build_memory_container, build_sql_container
from tests.proxy_support import (
    CREDENTIALS,
    PROXY_CONTRACT,
    SECRET_KEY,
    Upstream,
    running_upstream,
    wiring,
)
from tests.publishing import report_ci_success


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


@pytest.fixture(params=["memory", "sql"])
def c(request: pytest.FixtureRequest, upstream: Upstream) -> TestClient:
    proxy = wiring()
    if request.param == "memory":
        client = TestClient(create_app(build_memory_container(proxy)))
    else:
        engine: Engine = request.getfixturevalue("clean_pg")
        client = TestClient(create_app(build_sql_container(engine, proxy)))
    imp = {"slug": "orders", "owner_team_id": "t", "contract": PROXY_CONTRACT}
    assert client.post("/apis/import", json=imp).status_code == 201
    report_ci_success(client, "orders", "1.0.0")
    client.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    env = {"base_url": upstream.base_url, "credentials": CREDENTIALS}
    assert client.put("/apis/orders/environments/dev", json=env).status_code == 200
    return client


def call(c: TestClient, path: str, **kw: object) -> object:
    return c.post(
        "/apis/orders/versions/1.0.0/try",
        json={"environment": "dev", "method": "GET", "path": path, **kw},
    )


# ---------------- binarios ----------------


def test_binary_body_travels_as_base64_and_is_byte_exact(c: TestClient) -> None:
    r = call(c, "/binary-plain").json()  # type: ignore[attr-defined]
    assert r["body_encoding"] == "base64"
    assert base64.b64decode(r["body"]) == bytes(range(256))  # every byte value, nothing replaced


def test_a_secret_inside_a_binary_is_masked_before_encoding(c: TestClient) -> None:
    r = call(c, "/binary").json()  # type: ignore[attr-defined]
    raw = base64.b64decode(r["body"])
    assert r["body_encoding"] == "base64"
    assert SECRET_KEY.encode() not in raw and SECRET_KEY not in json.dumps(r)
    assert raw == b"\x00\x01\xff***\xfe\x80\x00"


def test_text_responses_are_unchanged(c: TestClient) -> None:
    r = call(c, "/public").json()  # type: ignore[attr-defined]
    assert r["body_encoding"] == "text" and json.loads(r["body"])["path"] == "/public"


# ---------------- SSE nativo ----------------


def stream(c: TestClient, path: str, fmt: str = "raw") -> object:
    return c.post(
        f"/apis/orders/versions/1.0.0/try/stream?format={fmt}",
        json={"environment": "dev", "method": "GET", "path": path},
    )


def test_raw_mode_forwards_the_upstream_sse_as_is(c: TestClient) -> None:
    r = stream(c, "/stream")
    assert r.status_code == 200  # type: ignore[attr-defined]
    assert r.headers["content-type"].startswith("text/event-stream")  # type: ignore[attr-defined]
    assert r.text == "".join(f"data: tick {i}\n\n" for i in range(5))  # type: ignore[attr-defined]


def test_default_mode_still_wraps_events(c: TestClient) -> None:
    body = stream(c, "/stream", fmt="mason").text  # type: ignore[attr-defined]
    assert body.startswith("event: start") and "event: chunk" in body and "event: end" in body


def test_raw_mode_masks_secrets_split_across_chunks(c: TestClient) -> None:
    r = stream(c, "/stream-leak")
    assert SECRET_KEY not in r.text  # type: ignore[attr-defined]
    assert "***" in r.text  # type: ignore[attr-defined]


def test_raw_mode_never_serves_upstream_html_as_html(c: TestClient) -> None:
    """The upstream controls this content; served from Mason's origin it must stay inert."""
    r = stream(c, "/stream-html")
    h = r.headers  # type: ignore[attr-defined]
    assert h["content-type"].startswith("text/plain")
    assert h["x-content-type-options"] == "nosniff"
    assert "sandbox" in h["content-security-policy"]
    assert "<script>" in r.text  # delivered as text, not interpreted  # type: ignore[attr-defined]


def test_raw_mode_plain_text_has_no_mason_trailers(c: TestClient) -> None:
    r = stream(c, "/stream-plain")
    assert r.text == "line one\nline two\n"  # type: ignore[attr-defined]
    assert r.headers["content-type"].startswith("text/plain")  # type: ignore[attr-defined]


def test_raw_mode_reports_truncation_as_an_sse_comment(upstream: Upstream) -> None:
    proxy = wiring(stream_max_bytes=40)
    c = TestClient(create_app(build_memory_container(proxy)))
    imp = {"slug": "orders", "owner_team_id": "t", "contract": PROXY_CONTRACT}
    c.post("/apis/import", json=imp)
    report_ci_success(c, "orders", "1.0.0")
    c.post("/apis/orders/versions/1.0.0/lifecycle", json={"target": "published"})
    c.put(
        "/apis/orders/environments/dev",
        json={"base_url": upstream.base_url, "credentials": CREDENTIALS},
    )
    r = stream(c, "/stream-forever")
    assert ": mason stopped the stream (max_bytes)" in r.text  # type: ignore[attr-defined]


def test_unknown_format_is_rejected(c: TestClient) -> None:
    assert stream(c, "/stream", fmt="xml").status_code == 422  # type: ignore[attr-defined]


def test_errors_before_the_first_byte_are_still_http_errors_in_raw_mode(c: TestClient) -> None:
    r = c.post(
        "/apis/orders/versions/1.0.0/try/stream?format=raw",
        json={"environment": "nope", "method": "GET", "path": "/stream"},
    )
    assert r.status_code == 404
