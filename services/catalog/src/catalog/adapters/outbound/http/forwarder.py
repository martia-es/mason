import socket
import time
from collections.abc import Iterator, Sequence
from contextlib import ExitStack
from urllib.parse import urlsplit

import httpx

from catalog.adapters.outbound.http.ssrf import IPNetwork, resolve_and_check
from catalog.application.errors import UpstreamError, UpstreamTimeout
from catalog.application.ports.outbound.http_forwarder import ForwardRequest, ForwardResponse


class _HttpxStream:
    def __init__(self, response: httpx.Response, stack: ExitStack) -> None:
        self._response = response
        self._stack = stack
        self.status = response.status_code
        merged: dict[str, str] = {}
        for k, v in response.headers.multi_items():
            merged[k] = f"{merged[k]}, {v}" if k in merged else v
        self.headers = merged

    def chunks(self) -> Iterator[bytes]:
        try:
            yield from self._response.iter_bytes()
        except httpx.TimeoutException as e:
            raise UpstreamTimeout("upstream timed out") from e
        except (httpx.HTTPError, httpx.StreamError) as e:  # StreamError: closed from another thread
            raise UpstreamError("upstream stream failed") from e

    def close(self) -> None:
        # close() alone does not wake a read blocked in another thread (the kernel keeps the socket
        # open until that call returns), so the upstream would stay connected until its idle timeout.
        # shutdown() makes the blocked read fail at once and sends FIN to the upstream.
        try:
            stream = self._response.extensions.get("network_stream")
            sock = stream.get_extra_info("socket") if stream is not None else None
            if sock is not None:
                sock.shutdown(socket.SHUT_RDWR)
        except (OSError, AttributeError, KeyError):
            pass  # already closed or not a plain socket: closing the stack below is still correct
        self._stack.close()  # idempotent


class HttpxForwarder:
    """Sends the request to the IP validated by the SSRF policy. No redirects, bounded time and size."""

    def __init__(self, allowed_networks: Sequence[IPNetwork] = ()) -> None:
        self._allowed = list(allowed_networks)

    def open(self, request: ForwardRequest) -> _HttpxStream:
        parts = urlsplit(request.url)
        host = parts.hostname or ""
        port = parts.port or (443 if parts.scheme == "https" else 80)
        ip = resolve_and_check(host, port, self._allowed)  # raises DestinationBlocked

        ip_host = f"[{ip}]" if ":" in ip else ip
        target = parts._replace(netloc=f"{ip_host}:{port}").geturl()
        default_port = (parts.scheme == "https" and port == 443) or (
            parts.scheme == "http" and port == 80
        )
        host_header = host if default_port else f"{host}:{port}"
        headers = {**request.headers, "Host": host_header}

        stack = ExitStack()
        try:
            client = stack.enter_context(
                httpx.Client(
                    timeout=httpx.Timeout(request.timeout_s),
                    follow_redirects=False,
                    trust_env=False,  # ignore HTTP(S)_PROXY and netrc from the environment
                )
            )
            response = stack.enter_context(
                client.stream(
                    request.method,
                    target,
                    headers=headers,
                    content=request.body,
                    extensions={"sni_hostname": host},  # TLS name checked against the real host
                )
            )
            return _HttpxStream(response, stack)
        except httpx.TimeoutException as e:
            stack.close()
            raise UpstreamTimeout("upstream timed out") from e
        except httpx.HTTPError as e:
            stack.close()
            raise UpstreamError("upstream request failed") from e
        except BaseException:
            stack.close()
            raise

    def send(self, request: ForwardRequest) -> ForwardResponse:
        deadline = time.monotonic() + request.timeout_s
        stream = self.open(request)
        try:
            chunks: list[bytes] = []
            size = 0
            truncated = False
            for chunk in stream.chunks():
                if time.monotonic() > deadline:
                    raise UpstreamTimeout("overall deadline exceeded")
                room = request.max_response_bytes - size
                if len(chunk) > room:
                    chunks.append(chunk[:room])
                    truncated = True
                    break
                chunks.append(chunk)
                size += len(chunk)
            return ForwardResponse(stream.status, stream.headers, b"".join(chunks), truncated)
        finally:
            stream.close()
