from datetime import UTC, datetime, timedelta

from sqlalchemy import Engine, delete, select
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
    def __init__(self, engine: Engine, retention_days: int | None = None) -> None:
        self._factory: sessionmaker[Session] = sessionmaker(engine, expire_on_commit=False)
        if retention_days is not None and retention_days < 1:
            raise ValueError("retention_days must be >= 1 or None")
        self._retention_days = retention_days

    def record(self, event: AuditEvent) -> None:
        with self._factory.begin() as s:
            s.add(AuditEventRow(**{f: getattr(event, f) for f in _FIELDS}))

    def recent(self, limit: int = 50, api_slug: str | None = None) -> list[AuditEvent]:
        stmt = select(AuditEventRow).order_by(AuditEventRow.at.desc()).limit(limit)
        if self._retention_days is not None:
            stmt = stmt.where(
                AuditEventRow.at >= datetime.now(UTC) - timedelta(days=self._retention_days)
            )
        if api_slug is not None:
            stmt = stmt.where(AuditEventRow.api_slug == api_slug)
        with self._factory() as s:
            return [
                AuditEvent(**{f: getattr(r, f) for f in _FIELDS}) for r in s.execute(stmt).scalars()
            ]

    def purge_expired(self, now: datetime | None = None) -> int:
        """Delete rows older than the configured retention window; return the number removed."""
        if self._retention_days is None:
            return 0
        cutoff = (now or datetime.now(UTC)) - timedelta(days=self._retention_days)
        with self._factory.begin() as s:
            result = s.execute(delete(AuditEventRow).where(AuditEventRow.at < cutoff))
            return int(result.rowcount or 0)  # type: ignore[attr-defined]
