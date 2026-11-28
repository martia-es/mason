import socket
from contextlib import ExitStack
from typing import Any

from catalog.adapters.outbound.http.forwarder import _HttpxStream


class FakeSocket:
    def __init__(self, log: list[str]) -> None:
        self._log = log

    def shutdown(self, how: int) -> None:
        self._log.append(f"shutdown:{how == socket.SHUT_RDWR}")


class FakeNetworkStream:
    def __init__(self, sock: Any) -> None:
        self._sock = sock

    def get_extra_info(self, name: str) -> Any:
        return self._sock if name == "socket" else None


class FakeResponse:
    status_code = 200

    def __init__(self, extensions: dict[str, Any]) -> None:
        self.extensions = extensions
        self.headers = type("H", (), {"multi_items": lambda self: []})()


def make(extensions: dict[str, Any], log: list[str]) -> _HttpxStream:
    stack = ExitStack()
    stack.callback(log.append, "stack.close")
    return _HttpxStream(FakeResponse(extensions), stack)  # type: ignore[arg-type]


def test_close_shuts_the_socket_down_before_closing_so_a_blocked_read_wakes_up() -> None:
    log: list[str] = []
    make({"network_stream": FakeNetworkStream(FakeSocket(log))}, log).close()
    assert log == ["shutdown:True", "stack.close"]  # primero shutdown, después cierre


def test_close_is_safe_without_a_socket_and_when_shutdown_fails() -> None:
    log: list[str] = []
    make({}, log).close()  # sin network_stream
    assert log == ["stack.close"]

    class Broken:
        def shutdown(self, how: int) -> None:
            raise OSError("already closed")

    log2: list[str] = []
    make({"network_stream": FakeNetworkStream(Broken())}, log2).close()
    assert log2 == ["stack.close"]  # el error de shutdown no impide cerrar


def test_close_twice_is_harmless() -> None:
    log: list[str] = []
    s = make({"network_stream": FakeNetworkStream(FakeSocket(log))}, log)
    s.close()
    s.close()
    assert log.count("stack.close") == 1  # ExitStack solo ejecuta el callback una vez
