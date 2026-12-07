from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest

from catalog.adapters.outbound.persistence.in_memory import InMemorySessionStore
from catalog.application.ports.outbound.oidc_client import SignInFailed
from catalog.application.use_cases.web_sessions import (
    SessionPolicy,
    WebSessions,
    digest,
    safe_return_to,
)
from catalog.domain.entities.principal import Principal
from tests import auth_support as a


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 5, 9, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


def make(
    idp: a.FakeIdp | None = None,
) -> tuple[WebSessions, InMemorySessionStore, Clock, list[Principal]]:
    store, clock = InMemorySessionStore(), Clock()
    seen: list[Principal] = []
    ws = WebSessions(
        idp or a.FakeIdp(),
        a.verifier(),
        store,
        seen.append,
        SessionPolicy(idle=timedelta(hours=1), absolute=timedelta(hours=8)),
        clock,
    )
    return ws, store, clock, seen


def sign_in(ws: WebSessions, return_to: str = "/apis/orders") -> str:
    start = ws.start_login(return_to)
    code = parse_qs(urlparse(start.redirect_url).query)["code"][0]
    return ws.finish_login(start.state, start.state, code).session_id


def test_sign_in_creates_a_session_whose_cookie_is_never_stored() -> None:
    ws, store, _, seen = make()
    start = ws.start_login("/apis/orders")
    code = parse_qs(urlparse(start.redirect_url).query)["code"][0]
    done = ws.finish_login(start.state, start.state, code)
    assert done.return_to == "/apis/orders"
    assert store.get(done.session_id) is None  # only the hash is a key
    assert store.get(digest(done.session_id)) is not None
    assert ws.resolve(done.session_id) == Principal("alice", "alice@example.com", "Alice", False)
    assert [p.subject for p in seen] == ["alice"]


def test_admin_comes_from_the_token_not_the_browser() -> None:
    ws, *_ = make(a.FakeIdp("root", {"realm_access": {"roles": ["mason-admin"]}}))
    who = ws.resolve(sign_in(ws))
    assert who is not None and who.is_admin


def test_callback_from_another_browser_is_refused() -> None:
    ws, *_ = make()
    start = ws.start_login("/")
    code = parse_qs(urlparse(start.redirect_url).query)["code"][0]
    with pytest.raises(SignInFailed, match="browser"):
        ws.finish_login(start.state, None, code)
    with pytest.raises(SignInFailed, match="browser"):
        ws.finish_login(start.state, "attacker-state", code)


def test_a_state_is_good_for_one_callback_only() -> None:
    ws, *_ = make()
    start = ws.start_login("/")
    code = parse_qs(urlparse(start.redirect_url).query)["code"][0]
    ws.finish_login(start.state, start.state, code)
    with pytest.raises(SignInFailed, match="unknown or expired"):
        ws.finish_login(start.state, start.state, code)


def test_an_abandoned_sign_in_expires() -> None:
    ws, _, clock, _ = make()
    start = ws.start_login("/")
    code = parse_qs(urlparse(start.redirect_url).query)["code"][0]
    clock.now += timedelta(minutes=11)
    with pytest.raises(SignInFailed, match="unknown or expired"):
        ws.finish_login(start.state, start.state, code)


def test_idle_session_ends() -> None:
    ws, _, clock, _ = make()
    sid = sign_in(ws)
    clock.now += timedelta(minutes=59)
    assert ws.resolve(sid) is not None  # activity keeps it alive…
    clock.now += timedelta(minutes=59)
    assert ws.resolve(sid) is not None
    clock.now += timedelta(hours=1)
    assert ws.resolve(sid) is None  # …but not an hour of silence


def test_session_ends_at_its_absolute_limit_even_when_active() -> None:
    ws, _, clock, _ = make()
    sid = sign_in(ws)
    for _ in range(8):
        clock.now += timedelta(minutes=59)
        ws.resolve(sid)
    clock.now += timedelta(minutes=30)
    assert ws.resolve(sid) is None


def test_logout_deletes_the_session_and_ends_the_idp_session() -> None:
    idp = a.FakeIdp()
    ws, *_ = make(idp)
    sid = sign_in(ws)
    assert ws.logout(sid) == "https://idp.example.com/logout"
    assert idp.logged_out_with == "id-token-of-alice"
    assert ws.resolve(sid) is None
    assert ws.logout(sid) is None and ws.logout(None) is None


def test_unknown_cookie_is_no_session() -> None:
    ws, *_ = make()
    assert ws.resolve("made-up") is None


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("/apis/orders?tab=docs#x", "/apis/orders?tab=docs#x"),
        ("https://evil.example.com", "/"),
        ("//evil.example.com", "/"),
        ("/\\evil.example.com", "/"),
        ("", "/"),
        (None, "/"),
    ],
)
def test_return_to_stays_inside_mason(raw: str | None, expected: str) -> None:
    assert safe_return_to(raw) == expected
