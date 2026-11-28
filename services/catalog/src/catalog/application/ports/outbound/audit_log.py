from typing import Protocol

from catalog.domain.entities.audit_event import AuditEvent


class AuditLog(Protocol):
    def record(self, event: AuditEvent) -> None: ...
    def recent(self, limit: int = 50, api_slug: str | None = None) -> list[AuditEvent]:
        """Newest first."""
        ...
