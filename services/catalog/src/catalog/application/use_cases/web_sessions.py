"""Browser sign-in as a Backend for Frontend (RFC 10017 / BCP 212).

The identity provider's tokens never reach the browser: Mason redeems the code itself, builds the
principal from the tokens, and gives the browser only an opaque, HttpOnly session cookie.
"""

import base64
import hashlib
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from catalog.application.ports.outbound.oidc_client import OidcClient, SignInFailed
from catalog.application.ports.outbound.session_store import SessionStore
from catalog.application.ports.outbound.token_verifier import InvalidToken, TokenVerifier
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.web_session import LoginAttempt, WebSession

LOGIN_TTL = timedelta(minutes=10)


def digest(secret: str) -> str:
    """What is stored for a cookie or a state: a leaked table gives no usable value."""
    return hashlib.sha256(secret.encode()).hexdigest()


def safe_return_to(raw: str | None) -> str:
    """Only paths inside Mason: anything else would make the login an open redirect."""
    if not raw or not raw.startswith("/") or raw.startswith("//") or "\\" in raw:
        return "/"
    return raw


def _challenge(verifier: str) -> str:
    return (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    )


@dataclass(frozen=True)
class SessionPolicy:
    idle: timedelta = timedelta(hours=1)
    absolute: timedelta = timedelta(hours=8)
    principal_token: str = "access"  # "id" where the provider has no JWT access token (Google)


@dataclass(frozen=True)
class LoginStart:
    redirect_url: str
    state: str  # goes in a short-lived cookie that binds the callback to this browser


@dataclass(frozen=True)
class LoginDone:
    session_id: str  # the cookie value; only its hash is stored
    return_to: str


class WebSessions:
    def __init__(
        self,
        oidc: OidcClient,
        verifier: TokenVerifier,
        store: SessionStore,
        record_sign_in: Callable[[Principal], None],
        policy: SessionPolicy = SessionPolicy(),
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._oidc = oidc
        self._verifier = verifier
        self._store = store
        self._record = record_sign_in
        self._policy = policy
        self._now = clock

    @property
    def policy(self) -> SessionPolicy:
        return self._policy

    def start_login(self, return_to: str | None) -> LoginStart:
        state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)  # 86 chars: within PKCE's 43..128
        now = self._now()
        self._store.purge(now - self._policy.idle, now - LOGIN_TTL, now)
        self._store.add_login(
            LoginAttempt(digest(state), verifier, nonce, safe_return_to(return_to), now)
        )
        return LoginStart(self._oidc.authorization_url(state, nonce, _challenge(verifier)), state)

    def finish_login(self, state: str, state_cookie: str | None, code: str) -> LoginDone:
        # The state must come back to the same browser that started (login CSRF), and only once.
        if not state_cookie or not secrets.compare_digest(state, state_cookie):
            raise SignInFailed("state does not match this browser")
        attempt = self._store.take_login(digest(state))
        now = self._now()
        if attempt is None or now - attempt.created_at > LOGIN_TTL:
            raise SignInFailed("unknown or expired sign-in")
        tokens = self._oidc.exchange(code, attempt.code_verifier, attempt.nonce)
        token = tokens.id_token if self._policy.principal_token == "id" else tokens.access_token
        try:
            who = self._verifier.verify(token)
        except InvalidToken as e:
            raise SignInFailed(str(e)) from e
        self._record(who)
        session_id = secrets.token_urlsafe(32)
        self._store.add(
            WebSession(
                digest(session_id), who, now, now, now + self._policy.absolute, tokens.id_token
            )
        )
        return LoginDone(session_id, attempt.return_to)

    def resolve(self, session_id: str) -> Principal | None:
        """Who owns this cookie, or None when it is unknown, idle too long or past its end."""
        key = digest(session_id)
        session = self._store.get(key)
        now = self._now()
        if session is None:
            return None
        if now >= session.expires_at or now - session.last_seen_at >= self._policy.idle:
            self._store.remove(key)
            return None
        if now - session.last_seen_at >= timedelta(minutes=1):  # don't write on every request
            self._store.touch(key, now)
        return session.principal

    def logout(self, session_id: str | None) -> str | None:
        """End Mason's session; return the identity provider's logout URL to end its session too."""
        if not session_id:
            return None
        key = digest(session_id)
        session = self._store.get(key)
        self._store.remove(key)
        return self._oidc.logout_url(session.id_token) if session else None
