from datetime import datetime
from typing import Protocol

from catalog.domain.entities.web_session import LoginAttempt, WebSession


class SessionStore(Protocol):
    def add(self, session: WebSession) -> None: ...

    def get(self, id_hash: str) -> WebSession | None: ...

    def touch(self, id_hash: str, at: datetime) -> None:
        """Record activity, which keeps an idle session alive."""
        ...

    def remove(self, id_hash: str) -> None: ...

    def add_login(self, attempt: LoginAttempt) -> None: ...

    def take_login(self, state_hash: str) -> LoginAttempt | None:
        """Return the attempt and delete it: a state is good for one callback only."""
        ...

    def purge(self, sessions_idle_before: datetime, logins_before: datetime, now: datetime) -> None:
        """Delete expired sessions and abandoned sign-ins."""
        ...
