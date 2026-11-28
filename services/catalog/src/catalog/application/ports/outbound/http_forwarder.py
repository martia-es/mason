from collections.abc import Iterator
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class ForwardRequest:
    method: str
    url: str
    headers: dict[str, str]
    body: bytes | None
    timeout_s: float  # connect timeout and, when streaming, max silence between chunks
    max_response_bytes: int


@dataclass(frozen=True)
class ForwardResponse:
    status: int
    headers: dict[str, str]
    body: bytes
    truncated: bool


class ForwardStream(Protocol):
    """An open upstream response whose body is read incrementally. Always `close()` it."""

    @property
    def status(self) -> int: ...
    @property
    def headers(self) -> dict[str, str]: ...
    def chunks(self) -> Iterator[bytes]:
        """Raises UpstreamTimeout / UpstreamError if the upstream stalls or breaks."""
        ...

    def close(self) -> None: ...


class HttpForwarder(Protocol):
    def send(self, request: ForwardRequest) -> ForwardResponse:
        """Whole response in memory (capped). Raises DestinationBlocked, UpstreamTimeout, UpstreamError."""
        ...

    def open(self, request: ForwardRequest) -> ForwardStream:
        """Same checks as `send`, but returns as soon as the response headers arrive."""
        ...
