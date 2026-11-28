import codecs
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass

from catalog.application.errors import UpstreamError, UpstreamTimeout
from catalog.application.ports.outbound.http_forwarder import ForwardStream
from catalog.domain.services.redaction import Redactor, StreamMasker


@dataclass(frozen=True)
class StreamChunk:
    text: str


@dataclass(frozen=True)
class StreamEnd:
    truncated: bool
    reason: str | None  # "max_bytes" | "max_seconds" | None
    duration_ms: int
    bytes: int


@dataclass(frozen=True)
class StreamError:
    message: str


StreamEvent = StreamChunk | StreamEnd | StreamError
Record = Callable[[str, int | None, str | None], None]


class StreamSession:
    """An open upstream stream, exposed as masked text events.

    Guarantees: secrets are masked even when split across chunks (or cut by a limit), multi-byte
    characters are never torn, total bytes and total time are capped, the upstream connection is
    always closed, and exactly one audit record is written (ok / aborted / upstream_error / error).
    """

    def __init__(
        self,
        stream: ForwardStream,
        redactor: Redactor,
        max_seconds: float,
        max_bytes: int,
        record: Record,
        request_method: str,
        request_url: str,
        request_headers: dict[str, str],
    ) -> None:
        self._stream = stream
        self._redactor = redactor
        self._max_seconds = max_seconds
        self._max_bytes = max_bytes
        self._record = record
        self._opened = time.monotonic()
        self._bytes = 0
        self._reason: str | None = None
        self._finished = False
        self._lock = threading.Lock()  # close() may race with events() running in a worker thread
        self.status = stream.status
        self.headers = {k: redactor.mask(v) for k, v in stream.headers.items()}
        self.request_method = request_method
        self.request_url = request_url
        self.request_headers = request_headers

    def events(self) -> Iterator[StreamEvent]:
        decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        masker = StreamMasker(self._redactor)
        deadline = self._opened + self._max_seconds
        outcome, detail, completed = "ok", None, False
        try:
            try:
                for chunk in self._stream.chunks():
                    room = self._max_bytes - self._bytes
                    cut = len(chunk) > room
                    if cut:
                        chunk, self._reason = chunk[:room], "max_bytes"
                    self._bytes += len(chunk)
                    text = masker.feed(decoder.decode(chunk))
                    if text:
                        yield StreamChunk(text)
                    if cut:
                        break
                    if time.monotonic() > deadline:
                        self._reason = "max_seconds"
                        break
            except (UpstreamTimeout, UpstreamError) as e:
                outcome, detail = "upstream_error", type(e).__name__
                rest = masker.feed(decoder.decode(b"", final=True)) + masker.finish()
                if rest:
                    yield StreamChunk(rest)
                completed = True
                yield StreamError(
                    "upstream timed out"
                    if isinstance(e, UpstreamTimeout)
                    else "upstream stream failed"
                )
                return
            rest = masker.feed(decoder.decode(b"", final=True)) + masker.finish()
            if rest:
                yield StreamChunk(rest)
            completed = True
            yield StreamEnd(
                self._reason is not None,
                self._reason,
                int((time.monotonic() - self._opened) * 1000),
                self._bytes,
            )
        except GeneratorExit:
            if not completed:
                outcome = "aborted"
            raise
        except Exception:
            outcome = "error"
            raise
        finally:
            self._finish(outcome, detail)

    def close(self) -> None:
        """Safe to call any number of times; records 'aborted' if the stream was not consumed."""
        self._finish("aborted", None)

    def _finish(self, outcome: str, detail: str | None) -> None:
        with self._lock:
            if self._finished:
                return
            self._finished = True
        try:
            self._stream.close()
        finally:
            parts = [detail] if detail else []
            parts.append(f"streamed {self._bytes} bytes")
            if self._reason:
                parts.append(f"stopped: {self._reason}")
            self._record(outcome, self.status, "; ".join(parts))
