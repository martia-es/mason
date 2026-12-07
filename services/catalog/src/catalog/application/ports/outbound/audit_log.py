from typing import Protocol

from catalog.domain.entities.audit_event import AuditEvent


class AuditLog(Protocol):
    def record(self, event: AuditEvent) -> None: ...

    def begin(self, event: AuditEvent) -> str:
        """Write the intent *before* acting, with outcome "started"; return its id."""
        ...

    def complete(
        self,
        audit_id: str,
        outcome: str,
        status: int | None,
        duration_ms: int | None,
        detail: str | None,
    ) -> None:
        """Fill in the result. An event left at "started" means the result is unknown."""
        ...

    def recent(self, limit: int = 50, api_slug: str | None = None) -> list[AuditEvent]:
        """Newest first."""
        ...
