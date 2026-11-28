"""StreamSession / open_stream with a fake upstream whose chunk boundaries are fully controlled."""

import time
from collections.abc import Callable, Iterable, Iterator
from typing import Any

import pytest

from catalog.adapters.outbound.rate_limit.sliding_window import SlidingWindowRateLimiter
from catalog.adapters.outbound.secrets.env import EnvSecretResolver
from catalog.application.errors import (
    InvalidProxyRequest,
    ProxyDisabled,
    RateLimited,
    UpstreamError,
    UpstreamTimeout,
)
from catalog.application.ports.outbound.http_forwarder import ForwardRequest, ForwardResponse
from catalog.application.use_cases.proxy import ProxyPolicy, TryCommand
from catalog.application.use_cases.proxy_stream import (
    StreamChunk,
    StreamEnd,
    StreamError,
    StreamSession,
)
from catalog.bootstrap.container import ProxyWiring, build_memory_container
from tests.proxy_support import ENVIRON, PROXY_CONTRACT, SECRET_KEY


class FakeStream:
    def __init__(self, source: Callable[[], Iterable[bytes]], status: int = 200) -> None:
        self._source = source
        self.status = status
        self.headers = {"content-type": "text/event-stream", "x-echo": f"key={SECRET_KEY}"}
        self.closed = False
        self.close_calls = 0

    def chunks(self) -> Iterator[bytes]:
        yield from self._source()

    def close(self) -> None:
        self.closed = True
        self.close_calls += 1


class FakeForwarder:
    def __init__(self) -> None:
        self.stream: FakeStream | None = None
        self.opened: list[ForwardRequest] = []

    def send(self, request: ForwardRequest) -> ForwardResponse:
        raise AssertionError("not used")

    def open(self, request: ForwardRequest) -> FakeStream:
        self.opened.append(request)
        assert self.stream is not None
        return self.stream


class Rig:
    def __init__(self, **policy: Any) -> None:
        self.forwarder = FakeForwarder()
        proxy = ProxyWiring(
            policy=ProxyPolicy(enabled=policy.pop("enabled", True), **policy),
            secrets=EnvSecretResolver(ENVIRON),
            forwarder=self.forwarder,  # type: ignore[arg-type]
            limiter=SlidingWindowRateLimiter(),
        )
        self.c = build_memory_container(proxy)
        from catalog.application.use_cases.versions import ImportOpenApiCommand

        self.c.import_openapi.execute(ImportOpenApiCommand("orders", "t", PROXY_CONTRACT))
        self.c.put_environment.execute(
            "orders", "dev", "http://upstream.test", {"key": "env://MASON_SECRET_KEY"}
        )

    def stream(self, source: Callable[[], Iterable[bytes]], **kw: Any) -> FakeStream:
        self.forwarder.stream = FakeStream(source, **kw)
        return self.forwarder.stream

    def open(self, path: str = "/leak", client: str = "1.2.3.4") -> StreamSession:
        cmd = TryCommand("orders", "1.0.0", "dev", "GET", path, client)
        return self.c.try_operation.open_stream(cmd)

    def audit(self) -> list[Any]:
        return self.c.list_audit_events.execute()


def chunks_of(*pieces: bytes) -> Callable[[], Iterable[bytes]]:
    return lambda: list(pieces)


def collect(session: StreamSession) -> tuple[str, list[Any]]:
    events = list(session.events())
    text = "".join(e.text for e in events if isinstance(e, StreamChunk))
    return text, events


# ---------------- flujo normal ----------------


def test_chunks_are_relayed_in_order_with_masked_start_metadata() -> None:
    rig = Rig()
    stream = rig.stream(chunks_of(b"data: one\n\n", b"data: two\n\n"))
    session = rig.open()
    assert session.status == 200
    assert session.headers["x-echo"] == "key=***"  # el secreto no sale en las cabeceras
    assert session.request_headers["X-Key"] == "***"
    text, events = collect(session)
    assert text == "data: one\n\ndata: two\n\n"
    end = events[-1]
    assert isinstance(end, StreamEnd) and end.bytes == len(text) and not end.truncated
    assert stream.closed
    (event,) = rig.audit()
    assert (event.outcome, event.status) == (
        "ok",
        200,
    ) and f"streamed {len(text)} bytes" in event.detail


def test_secret_split_across_chunks_at_every_byte_position_never_leaks() -> None:
    payload = f"hello {SECRET_KEY} world".encode()
    for i in range(len(payload) + 1):
        rig = Rig()
        rig.stream(chunks_of(payload[:i], payload[i:]))
        text, _ = collect(rig.open())
        assert text == "hello *** world", i
        assert SECRET_KEY[:4] not in text


def test_multibyte_characters_split_across_chunks_are_not_torn() -> None:
    rig = Rig()
    rig.stream(chunks_of(b"caf\xc3", b"\xa9 \xf0\x9f", b"\x98\x80 ok"))  # é y 😀 partidos
    text, _ = collect(rig.open())
    assert text == "café 😀 ok" and "�" not in text


def test_invalid_utf8_is_replaced_not_fatal() -> None:
    rig = Rig()
    rig.stream(chunks_of(b"ok \xff\xfe end"))
    text, events = collect(rig.open())
    assert text.startswith("ok ") and text.endswith(" end") and isinstance(events[-1], StreamEnd)


def test_empty_stream_ends_cleanly() -> None:
    rig = Rig()
    rig.stream(chunks_of())
    _, events = collect(rig.open())
    assert events == [StreamEnd(False, None, events[0].duration_ms, 0)]


# ---------------- límites ----------------


def test_byte_cap_truncates_closes_upstream_and_does_not_leak_a_cut_secret() -> None:
    rig = Rig(stream_max_bytes=len(b"prefix: ") + 10)  # corta en mitad del secreto
    stream = rig.stream(chunks_of(f"prefix: {SECRET_KEY} suffix".encode(), b"never read"))
    text, events = collect(rig.open())
    end = events[-1]
    assert isinstance(end, StreamEnd) and end.truncated and end.reason == "max_bytes"
    assert end.bytes == len(b"prefix: ") + 10
    assert text == "prefix: ***" and SECRET_KEY[:4] not in text  # no queda medio secreto
    assert stream.closed
    assert "max_bytes" in rig.audit()[0].detail


def test_time_cap_stops_a_slow_drip_upstream() -> None:
    def drip() -> Iterator[bytes]:
        for _ in range(1000):
            time.sleep(0.05)
            yield b"."

    rig = Rig(stream_max_seconds=0.3)
    stream = rig.stream(drip)
    _, events = collect(rig.open())
    end = events[-1]
    assert isinstance(end, StreamEnd) and end.truncated and end.reason == "max_seconds"
    assert 0 < end.bytes < 100 and stream.closed


# ---------------- fallos y cierre ----------------


@pytest.mark.parametrize(
    ("error", "message"),
    [(UpstreamTimeout("x"), "timed out"), (UpstreamError("http://secret-url/"), "failed")],
)
def test_upstream_failure_mid_stream_is_reported_as_an_event_and_audited(
    error: Exception, message: str
) -> None:
    def broken() -> Iterator[bytes]:
        yield b"partial "
        yield b"data"
        raise error

    rig = Rig()
    stream = rig.stream(broken)
    text, events = collect(rig.open())
    assert text == "partial data"
    assert isinstance(events[-1], StreamError) and message in events[-1].message
    assert "secret-url" not in events[-1].message
    assert stream.closed
    (event,) = rig.audit()
    assert event.outcome == "upstream_error" and event.detail.startswith(type(error).__name__)
    assert "secret-url" not in event.detail


def test_unexpected_error_is_audited_and_still_closes_upstream() -> None:
    def bug() -> Iterator[bytes]:
        yield b"x"
        raise RuntimeError("boom")

    rig = Rig()
    stream = rig.stream(bug)
    with pytest.raises(RuntimeError):
        collect(rig.open())
    assert stream.closed and rig.audit()[0].outcome == "error"


def test_consumer_disconnect_closes_upstream_and_audits_exactly_once() -> None:
    def endless() -> Iterator[bytes]:
        while True:
            yield b"tick "

    rig = Rig()
    stream = rig.stream(endless)
    session = rig.open()
    events = session.events()
    assert isinstance(next(events), StreamChunk)
    events.close()  # el consumidor se va a mitad
    session.close()  # el router también llama a close(): no debe duplicar nada
    session.close()
    assert stream.closed and stream.close_calls == 1
    (event,) = rig.audit()
    assert event.outcome == "aborted" and event.status == 200


def test_session_closed_without_being_consumed_is_audited_as_aborted() -> None:
    rig = Rig()
    stream = rig.stream(chunks_of(b"never read"))
    session = rig.open()
    session.close()
    assert stream.closed and [e.outcome for e in rig.audit()] == ["aborted"]
    session.close()
    assert len(rig.audit()) == 1


def test_closing_after_completion_does_not_change_the_audit() -> None:
    rig = Rig()
    rig.stream(chunks_of(b"done"))
    session = rig.open()
    collect(session)
    session.close()
    assert [e.outcome for e in rig.audit()] == ["ok"]


# ---------------- comprobaciones previas (antes del primer byte) ----------------


def test_prestream_failures_raise_normally_audit_and_never_open_the_upstream() -> None:
    rig = Rig(rate_per_client_per_minute=1)
    rig.stream(chunks_of(b"x"))
    with pytest.raises(InvalidProxyRequest):
        rig.open(path="/not/in/contract")
    with pytest.raises(RateLimited):
        rig.open(path="/leak")
    assert rig.forwarder.opened == []
    assert [e.outcome for e in rig.audit()] == ["rate_limited", "rejected"]

    off = Rig(enabled=False)
    with pytest.raises(ProxyDisabled):
        off.open()
    assert off.forwarder.opened == [] and off.audit()[0].outcome == "disabled"


def test_credentials_are_injected_into_the_streamed_request() -> None:
    rig = Rig()
    rig.stream(chunks_of(b"x"))
    collect(rig.open())
    (sent,) = rig.forwarder.opened
    assert sent.headers["X-Key"] == SECRET_KEY and sent.url == "http://upstream.test/leak"
