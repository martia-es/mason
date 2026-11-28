from catalog.application.ports.outbound.audit_log import AuditLog
from catalog.domain.entities.audit_event import AuditEvent


class ListAuditEvents:
    def __init__(self, audit: AuditLog) -> None:
        self._audit = audit

    def execute(self, limit: int = 50, api_slug: str | None = None) -> list[AuditEvent]:
        return self._audit.recent(limit, api_slug)
