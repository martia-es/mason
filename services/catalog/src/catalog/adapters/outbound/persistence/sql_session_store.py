from datetime import datetime

from sqlalchemy import Engine, delete, or_, update
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import LoginAttemptRow, WebSessionRow
from catalog.domain.entities.principal import Principal
from catalog.domain.entities.web_session import LoginAttempt, WebSession


class SqlSessionStore:
    """Sessions in Postgres: shared by every replica, and gone for good when deleted."""

    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def add(self, session: WebSession) -> None:
        p = session.principal
        with self._factory.begin() as s:
            s.add(
                WebSessionRow(
                    id_hash=session.id_hash,
                    subject=p.subject,
                    email=p.email,
                    name=p.name,
                    is_admin=p.is_admin,
                    id_token=session.id_token,
                    created_at=session.created_at,
                    last_seen_at=session.last_seen_at,
                    expires_at=session.expires_at,
                )
            )

    def get(self, id_hash: str) -> WebSession | None:
        with self._factory() as s:
            r = s.get(WebSessionRow, id_hash)
            if r is None:
                return None
            return WebSession(
                r.id_hash,
                Principal(r.subject, r.email, r.name, r.is_admin),
                r.created_at,
                r.last_seen_at,
                r.expires_at,
                r.id_token,
            )

    def touch(self, id_hash: str, at: datetime) -> None:
        with self._factory.begin() as s:
            s.execute(
                update(WebSessionRow)
                .where(WebSessionRow.id_hash == id_hash)
                .values(last_seen_at=at)
            )

    def remove(self, id_hash: str) -> None:
        with self._factory.begin() as s:
            s.execute(delete(WebSessionRow).where(WebSessionRow.id_hash == id_hash))

    def add_login(self, attempt: LoginAttempt) -> None:
        with self._factory.begin() as s:
            s.add(
                LoginAttemptRow(
                    state_hash=attempt.state_hash,
                    code_verifier=attempt.code_verifier,
                    nonce=attempt.nonce,
                    return_to=attempt.return_to,
                    created_at=attempt.created_at,
                )
            )

    def take_login(self, state_hash: str) -> LoginAttempt | None:
        with self._factory.begin() as s:
            # DELETE … RETURNING: two callbacks racing with the same state cannot both win.
            r = s.execute(
                delete(LoginAttemptRow)
                .where(LoginAttemptRow.state_hash == state_hash)
                .returning(
                    LoginAttemptRow.state_hash,
                    LoginAttemptRow.code_verifier,
                    LoginAttemptRow.nonce,
                    LoginAttemptRow.return_to,
                    LoginAttemptRow.created_at,
                )
            ).first()
            return LoginAttempt(*r) if r else None

    def purge(self, sessions_idle_before: datetime, logins_before: datetime, now: datetime) -> None:
        with self._factory.begin() as s:
            s.execute(
                delete(WebSessionRow).where(
                    or_(
                        WebSessionRow.expires_at <= now,
                        WebSessionRow.last_seen_at <= sessions_idle_before,
                    )
                )
            )
            s.execute(delete(LoginAttemptRow).where(LoginAttemptRow.created_at <= logins_before))
