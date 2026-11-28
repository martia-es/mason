from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from catalog.adapters.outbound.persistence.models import AuditEventRow
from catalog.domain.entities.audit_event import AuditEvent

_FIELDS = [
    "action",
    "outcome",
    "actor",
    "api_slug",
    "version",
    "environment",
    "method",
    "path",
    "status",
    "duration_ms",
    "detail",
    "at",
]


class SqlAuditLog:
    def __init__(self, engine: Engine) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)

    def record(self, event: AuditEvent) -> None:
        with self._factory.begin() as s:
            s.add(AuditEventRow(**{f: getattr(event, f) for f in _FIELDS}))

    def recent(self, limit: int = 50, api_slug: str | None = None) -> list[AuditEvent]:
        stmt = select(AuditEventRow).order_by(AuditEventRow.at.desc()).limit(limit)
        if api_slug is not None:
            stmt = stmt.where(AuditEventRow.api_slug == api_slug)
        with self._factory() as s:
            return [
                AuditEvent(**{f: getattr(r, f) for f in _FIELDS}) for r in s.execute(stmt).scalars()
            ]
