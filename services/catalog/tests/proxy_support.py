"""Shared pieces for proxy tests: a real local upstream server, a contract and wiring helpers."""

import base64
import ipaddress
import json
import select
import socket
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlsplit

from catalog.adapters.outbound.http.forwarder import HttpxForwarder
from catalog.adapters.outbound.rate_limit.sliding_window import SlidingWindowRateLimiter
from catalog.adapters.outbound.secrets.env import EnvSecretResolver
from catalog.application.use_cases.proxy import ProxyPolicy
from catalog.bootstrap.container import ProxyWiring

SECRET_KEY = "sk-live-TOPSECRET-123456"
SECRET_TOKEN = "tok_abc.DEF-987654"
SECRET_BASIC = "alice:p4ssw0rd!"
SECRET_QUERY = "qk_9f8e7d6c5b4a"
ALL_SECRETS = [SECRET_KEY, SECRET_TOKEN, SECRET_BASIC, SECRET_QUERY]

ENVIRON = {
    "MASON_SECRET_KEY": SECRET_KEY,
    "MASON_SECRET_TOKEN": SECRET_TOKEN,
    "MASON_SECRET_BASIC": SECRET_BASIC,
    "MASON_SECRET_QUERY": SECRET_QUERY,
    "DATABASE_URL": "postgresql://must-never-be-readable",
}
CREDENTIALS = {
    "key": "env://MASON_SECRET_KEY",
    "bearer": "env://MASON_SECRET_TOKEN",
    "basic": "env://MASON_SECRET_BASIC",
    "qkey": "env://MASON_SECRET_QUERY",
}


def _ok(description: str = "ok") -> dict[str, Any]:
    return {"200": {"description": description}}


PROXY_CONTRACT: dict[str, Any] = {
    "openapi": "3.1.0",
    "info": {"title": "Upstream", "version": "1.0.0"},
    "components": {
        "securitySchemes": {
            "key": {"type": "apiKey", "in": "header", "name": "X-Key"},
            "bearer": {"type": "http", "scheme": "bearer"},
            "basic": {"type": "http", "scheme": "basic"},
            "qkey": {"type": "apiKey", "in": "query", "name": "api_key"},
        }
    },
    "paths": {
        "/echo/{id}": {
            "parameters": [
                {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
            ],
            "get": {"security": [{"key": []}], "responses": _ok()},
            "post": {"security": [{"bearer": []}], "responses": _ok()},
            "put": {"security": [{"basic": []}], "responses": _ok()},
        },
        "/qecho": {"get": {"security": [{"qkey": []}], "responses": _ok()}},
        "/public": {"get": {"security": [], "responses": _ok()}},
        "/either": {"get": {"security": [{"key": []}, {"bearer": []}], "responses": _ok()}},
        "/leak": {"get": {"security": [{"key": []}], "responses": _ok()}},
        "/redirect": {"get": {"security": [], "responses": _ok()}},
        "/slow": {"get": {"security": [], "responses": _ok()}},
        "/big": {"get": {"security": [], "responses": _ok()}},
        "/stream": {"get": {"security": [{"key": []}], "responses": _ok()}},
        "/stream-leak": {"get": {"security": [{"key": []}], "responses": _ok()}},
        "/stream-slow": {"get": {"security": [], "responses": _ok()}},
        "/stream-silent": {"get": {"security": [], "responses": _ok()}},
        "/stream-forever": {"get": {"security": [], "responses": _ok()}},
        "/stream-multibyte": {"get": {"security": [], "responses": _ok()}},
        "/stream-big": {"get": {"security": [], "responses": _ok()}},
        "/stream-html": {"get": {"security": [], "responses": _ok()}},
        "/stream-plain": {"get": {"security": [], "responses": _ok()}},
        "/binary": {"get": {"security": [{"key": []}], "responses": _ok()}},
        "/binary-plain": {"get": {"security": [], "responses": _ok()}},
    },
}


class Upstream:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.disconnects = 0  # streaming responses abandoned by the client
        upstream = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args: object) -> None:
                pass

            def _handle(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length else b""
                body = raw.decode(errors="replace")
                url = urlsplit(self.path)
                record = {
                    "method": self.command,
                    "path": url.path,
                    "raw_path": self.path,
                    "query": url.query,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "header_list": [[k.lower(), v] for k, v in self.headers.items()],
                    "body": body,
                    "body_b64": base64.b64encode(raw).decode(),
                }
                upstream.requests.append(record)
                if url.path.startswith("/stream"):
                    self._stream(url.path, record)
                    return
                if url.path == "/redirect":
                    self.send_response(302)
                    self.send_header("Location", "http://169.254.169.254/latest/meta-data")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if url.path == "/slow":
                    time.sleep(2.5)
                content_type = "application/json"
                if url.path == "/big":
                    payload = b"a" * (3 * 1024 * 1024)
                elif url.path == "/binary":  # raw bytes with the injected secret inside
                    key = record["headers"].get("x-key", "").encode()
                    payload = b"\x00\x01\xff" + key + b"\xfe\x80\x00"
                    content_type = "application/octet-stream"
                elif url.path == "/binary-plain":
                    payload = bytes(range(256))
                    content_type = "image/png"
                else:
                    payload = json.dumps(record).encode()
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("X-Upstream", "yes")
                self.end_headers()
                try:
                    self.wfile.write(payload)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def _write(self, data: bytes) -> bool:
                try:
                    self.wfile.write(data)
                    self.wfile.flush()
                    return True
                except (BrokenPipeError, ConnectionResetError, OSError):
                    upstream.disconnects += 1
                    return False

            def _stream(self, path: str, record: dict[str, Any]) -> None:
                self.close_connection = True
                self.send_response(200)
                kind = {
                    "/stream-html": "text/html",
                    "/stream-plain": "text/plain; charset=utf-8",
                }.get(path, "text/event-stream")
                self.send_header("Content-Type", kind)
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.flush()
                if path == "/stream":
                    for i in range(5):
                        if not self._write(f"data: tick {i}\n\n".encode()):
                            return
                        time.sleep(0.02)
                elif path == "/stream-leak":  # echoes the received headers, split in mid-secret
                    text = json.dumps(record["headers"])
                    cut = text.find(SECRET_KEY) + 10
                    if self._write(text[:cut].encode()):
                        time.sleep(0.15)
                        self._write(text[cut:].encode())
                elif path == "/stream-html":
                    self._write(b"<script>alert(document.cookie)</script>")
                elif path == "/stream-plain":
                    self._write(b"line one\nline two\n")
                elif path == "/stream-slow":
                    if self._write(b"first\n"):
                        time.sleep(1.5)
                        self._write(b"second\n")
                elif path == "/stream-multibyte":
                    if self._write(b"caf\xc3"):
                        time.sleep(0.15)
                        self._write(b"\xa9 ok\r\nline2")  # completes the split é
                elif (
                    path == "/stream-silent"
                ):  # one chunk, then silence; notices a closed connection
                    if self._write(b"first\n"):
                        deadline = time.monotonic() + 8
                        while time.monotonic() < deadline:
                            readable, _, _ = select.select([self.connection], [], [], 0.05)
                            if readable:
                                try:
                                    closed = self.connection.recv(1, socket.MSG_PEEK) == b""
                                except OSError:
                                    closed = True
                                if closed:
                                    upstream.disconnects += 1
                                    return
                elif path == "/stream-forever":
                    for _ in range(400):
                        if not self._write(b"data: tick\n\n"):
                            return
                        time.sleep(0.05)
                elif path == "/stream-big":
                    block = b"x" * 65536
                    for _ in range(2000):
                        if not self._write(block):
                            return

            do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = _handle

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        self.port = self._server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


LOOPBACK = [ipaddress.ip_network("127.0.0.0/8"), ipaddress.ip_network("::1/128")]


def wiring(
    *,
    enabled: bool = True,
    allowed: list[Any] | None = None,
    clock: Callable[[], float] | None = None,
    **policy: Any,
) -> ProxyWiring:
    base = ProxyPolicy(enabled=enabled, **{"timeout_s": 5.0, **policy})
    return ProxyWiring(
        policy=base,
        secrets=EnvSecretResolver(ENVIRON),
        forwarder=HttpxForwarder(LOOPBACK if allowed is None else allowed),
        limiter=SlidingWindowRateLimiter(clock or time.monotonic),
    )


@contextmanager
def running_upstream() -> Iterator[Upstream]:
    up = Upstream()
    try:
        yield up
    finally:
        up.close()
