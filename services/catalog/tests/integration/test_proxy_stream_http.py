import json
import socket
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import httpx
import pytest
import uvicorn
from fastapi import FastAPI

from tests.integration.test_proxy import Env, make
from tests.proxy_support import SECRET_KEY, Upstream, running_upstream, wiring


@pytest.fixture(scope="module")
def upstream() -> Iterator[Upstream]:
    with running_upstream() as up:
        yield up


@pytest.fixture(autouse=True)
def _clear(upstream: Upstream) -> None:
    upstream.requests.clear()
    upstream.disconnects = 0


def sse_events(text: str) -> list[tuple[str, dict[str, Any]]]:
    events = []
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        lines = block.split("\n")
        assert (
            lines[0].startswith("event: ") and lines[1].startswith("data: ") and len(lines) == 2
        ), block
        events.append((lines[0][7:], json.loads(lines[1][6:])))
    return events


def stream(env: Env, path: str = "/stream", **overrides: Any) -> Any:
    body = {"environment": "dev", "method": "GET", "path": path}
    body.update(overrides)
    return env.client.post("/apis/orders/versions/1.0.0/try/stream", json=body)


def text_of(events: list[tuple[str, dict[str, Any]]]) -> str:
    return "".join(d["text"] for name, d in events if name == "chunk")


def wait_for(predicate: Any, timeout: float = 5.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.05)
    return False


@pytest.fixture(params=["memory", "sql"])
def env(request: pytest.FixtureRequest, upstream: Upstream) -> Env:
    return make(request.param, request, upstream, wiring())


# ---------------- contenido ----------------


def test_stream_relays_events_in_order_and_injects_credentials(env: Env) -> None:
    r = stream(env, "/stream")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    assert r.headers["cache-control"] == "no-store" and r.headers["x-accel-buffering"] == "no"
    events = sse_events(r.text)
    assert events[0][0] == "start" and events[-1][0] == "end"
    start, end = events[0][1], events[-1][1]
    assert start["status"] == 200 and start["headers"]["content-type"] == "text/event-stream"
    assert start["request"]["headers"]["X-Key"] == "***" and start["request"]["method"] == "GET"
    assert text_of(events) == "".join(f"data: tick {i}\n\n" for i in range(5))
    assert end["bytes"] == len(text_of(events)) and end["truncated"] is False
    assert env.up.requests[0]["headers"]["x-key"] == SECRET_KEY  # el upstream sí la recibió
    assert SECRET_KEY not in r.text
    audit = env.audit()[0]
    assert audit["outcome"] == "ok" and audit["status"] == 200 and "streamed" in audit["detail"]


def test_secret_split_between_network_chunks_is_masked(env: Env) -> None:
    r = stream(env, "/stream-leak")
    assert r.status_code == 200
    events = sse_events(r.text)
    assert SECRET_KEY not in r.text and SECRET_KEY[:6] not in r.text
    assert "***" in text_of(events)


def test_multibyte_split_and_control_characters_survive_the_sse_framing(env: Env) -> None:
    r = stream(env, "/stream-multibyte")
    events = sse_events(r.text)  # falla si algún dato rompe el formato de una línea
    assert text_of(events) == "café ok\r\nline2"
    assert "\r" not in r.text  # los saltos viajan escapados dentro del JSON


# ---------------- errores antes del primer byte: HTTP normal ----------------


def test_prestream_errors_are_plain_json_http_errors(
    env: Env, request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    for kwargs, code in [
        ({"environment": "prod"}, 404),
        ({"path": "/not/in/contract"}, 422),
        ({"method": "TRACE"}, 422),
    ]:
        r = stream(env, **{"path": "/stream", **kwargs})
        assert r.status_code == code and r.headers["content-type"].startswith("application/json")
    assert upstream.requests == []

    disabled = make("memory", request, upstream, wiring(enabled=False))
    assert stream(disabled).status_code == 403
    blocked = make("memory", request, upstream, wiring(allowed=[]))
    r = stream(blocked)
    assert r.status_code == 403 and "not allowed" in r.json()["detail"]
    limited = make("memory", request, upstream, wiring(rate_per_client_per_minute=1))
    assert stream(limited, "/stream").status_code == 200
    r = stream(limited, "/stream")
    assert r.status_code == 429 and r.headers["retry-after"]
    no_creds = make("memory", request, upstream, wiring(), credentials={})
    assert stream(no_creds, "/stream").status_code == 409
    assert upstream.requests and len(upstream.requests) == 1  # solo el stream que sí pasó


# ---------------- límites sobre HTTP ----------------


def test_time_cap_ends_the_stream_and_releases_the_upstream(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(stream_max_seconds=0.4))
    events = sse_events(stream(e, "/stream-forever").text)
    end = events[-1]
    assert end[0] == "end" and end[1]["truncated"] and end[1]["reason"] == "max_seconds"
    assert wait_for(lambda: upstream.disconnects >= 1), "Mason no soltó al upstream"


def test_byte_cap_ends_the_stream_and_releases_the_upstream(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring(stream_max_bytes=100_000))
    end = sse_events(stream(e, "/stream-big").text)[-1]
    assert end[1]["reason"] == "max_bytes" and end[1]["bytes"] == 100_000
    assert wait_for(lambda: upstream.disconnects >= 1)


# ---------------- servidor real: streaming de verdad y desconexión ----------------


@contextmanager
def serve(app: FastAPI) -> Iterator[str]:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    assert wait_for(lambda: server.started), "uvicorn no arrancó"
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        thread.join(timeout=10)


def read_events(response: httpx.Response) -> Iterator[tuple[str, dict[str, Any], float]]:
    name = ""
    for line in response.iter_lines():
        if line.startswith("event: "):
            name = line[7:]
        elif line.startswith("data: "):
            yield name, json.loads(line[6:]), time.monotonic()


def body(path: str) -> dict[str, Any]:
    return {"environment": "dev", "method": "GET", "path": path}


def test_first_chunk_reaches_the_consumer_before_the_upstream_finishes(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring())
    with serve(e.client.app) as base, httpx.Client(timeout=15) as http:  # type: ignore[arg-type]
        t0 = time.monotonic()
        with http.stream(
            "POST", f"{base}/apis/orders/versions/1.0.0/try/stream", json=body("/stream-slow")
        ) as r:
            seen = [(n, d, t - t0) for n, d, t in read_events(r)]
    chunks = [(d["text"], t) for n, d, t in seen if n == "chunk"]
    assert [c[0] for c in chunks] == ["first\n", "second\n"]
    assert chunks[0][1] < 1.0, f"primer fragmento tardó {chunks[0][1]:.2f}s: Mason está acumulando"
    assert chunks[1][1] > 1.4  # el segundo llega cuando el upstream lo emite
    assert seen[-1][0] == "end"


def test_consumer_disconnect_releases_the_upstream_and_audits_aborted(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    e = make("memory", request, upstream, wiring())
    with serve(e.client.app) as base, httpx.Client(timeout=15) as http:  # type: ignore[arg-type]
        with http.stream(
            "POST", f"{base}/apis/orders/versions/1.0.0/try/stream", json=body("/stream-forever")
        ) as r:
            for name, _, _ in read_events(r):
                if name == "chunk":
                    break  # el consumidor se va con el stream a medias
        assert wait_for(lambda: upstream.disconnects >= 1), "el upstream sigue conectado"
        assert wait_for(lambda: bool(e.audit()) and e.audit()[0]["outcome"] == "aborted"), e.audit()
    assert (
        len([a for a in e.audit() if a["path"] == "/stream-forever"]) == 1
    )  # auditado una sola vez


def test_disconnect_releases_a_silent_upstream_immediately_not_at_its_idle_timeout(
    request: pytest.FixtureRequest, upstream: Upstream
) -> None:
    """The worker thread is blocked reading when the consumer leaves; closing must wake it."""
    e = make("memory", request, upstream, wiring())  # timeout inactivo del proxy: 5 s
    started = time.monotonic()
    with serve(e.client.app) as base, httpx.Client(timeout=15) as http:  # type: ignore[arg-type]
        with http.stream(
            "POST", f"{base}/apis/orders/versions/1.0.0/try/stream", json=body("/stream-silent")
        ) as r:
            for name, _, _ in read_events(r):
                if name == "chunk":
                    break
        assert wait_for(lambda: upstream.disconnects >= 1, timeout=2.5), (
            "el upstream no vio el cierre"
        )
        assert wait_for(
            lambda: bool(e.audit()) and e.audit()[0]["outcome"] == "aborted", timeout=2.5
        )
    assert time.monotonic() - started < 4.5  # muy por debajo del timeout de inactividad (5 s)
