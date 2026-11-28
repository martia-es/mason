"""Server-Sent Events delivery of a StreamSession, with deterministic cleanup.

Why not Starlette's StreamingResponse: when the consumer disconnects it cancels the task but leaves
the body generator suspended, so the upstream connection is only released whenever the garbage
collector gets to it (observed: seconds to minutes on an idle server). Here the disconnect is
watched explicitly and the session is closed in a `finally` that always runs.
"""

import json
from collections.abc import Iterator, Mapping
from typing import Any

import anyio
from starlette.responses import Response
from starlette.types import Receive, Scope, Send

from catalog.application.use_cases.proxy_stream import (
    StreamChunk,
    StreamEnd,
    StreamEvent,
    StreamSession,
)


def frame(event: str, data: dict[str, Any]) -> bytes:
    # json.dumps escapes every newline, so a payload can never break out of its `data:` line
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode()


def _event_frame(event: StreamEvent) -> bytes:
    if isinstance(event, StreamChunk):
        return frame("chunk", {"text": event.text})
    if isinstance(event, StreamEnd):
        return frame(
            "end",
            {
                "truncated": event.truncated,
                "reason": event.reason,
                "duration_ms": event.duration_ms,
                "bytes": event.bytes,
            },
        )
    return frame("error", {"message": event.message})


def frames(session: StreamSession) -> Iterator[bytes]:
    """Blocking iterator: the `start` frame, then one frame per event. Runs in a worker thread."""
    yield frame(
        "start",
        {
            "status": session.status,
            "headers": session.headers,
            "request": {
                "method": session.request_method,
                "url": session.request_url,
                "headers": session.request_headers,
            },
        },
    )
    for event in session.events():
        yield _event_frame(event)


class SessionSseResponse(Response):
    media_type = "text/event-stream"

    def __init__(self, session: StreamSession, headers: Mapping[str, str] | None = None) -> None:
        self._session = session
        self.status_code = 200
        self.background = None
        self.init_headers(headers)  # no `body`, so no Content-Length is added

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        iterator = frames(self._session)
        done = object()

        def next_frame() -> bytes | object:
            return next(iterator, done)

        async def watch_disconnect(scope_to_cancel: anyio.CancelScope) -> None:
            while (await receive())["type"] != "http.disconnect":
                pass
            scope_to_cancel.cancel()

        async with anyio.create_task_group() as tg:
            tg.start_soon(watch_disconnect, tg.cancel_scope)
            try:
                await send(
                    {"type": "http.response.start", "status": 200, "headers": self.raw_headers}
                )
                while True:
                    # abandon_on_cancel: do not wait for a read that may block until the upstream speaks
                    chunk = await anyio.to_thread.run_sync(next_frame, abandon_on_cancel=True)
                    if chunk is done:
                        break
                    assert isinstance(chunk, bytes)
                    await send({"type": "http.response.body", "body": chunk, "more_body": True})
                await send({"type": "http.response.body", "body": b"", "more_body": False})
            except OSError:
                pass  # the client went away while we were sending
            finally:
                # Runs on completion, error AND cancellation (consumer disconnect). Closing the
                # session closes the upstream, which also unblocks a read stuck in the worker thread.
                with anyio.CancelScope(shield=True):
                    await anyio.to_thread.run_sync(self._session.close)
            tg.cancel_scope.cancel()
