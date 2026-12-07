from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine

from catalog.adapters.outbound.persistence.in_memory import InMemoryAuditLog
from catalog.adapters.outbound.persistence.sql_audit_log import SqlAuditLog
from catalog.domain.entities.audit_event import AuditEvent


@pytest.fixture(params=["memory", "sql"])
def audit_log(request: pytest.FixtureRequest) -> InMemoryAuditLog | SqlAuditLog:
    if request.param == "memory":
        return InMemoryAuditLog(retention_days=30)
    engine: Engine = request.getfixturevalue("clean_pg")
    return SqlAuditLog(engine, retention_days=30)


def test_expired_audit_events_are_hidden_and_purged(
    audit_log: InMemoryAuditLog | SqlAuditLog,
) -> None:
    old = AuditEvent("proxy.request", "ok", "user", at=datetime.now(UTC) - timedelta(days=31))
    recent = AuditEvent("proxy.request", "ok", "user", at=datetime.now(UTC))
    audit_log.record(old)
    audit_log.record(recent)

    assert [event.at for event in audit_log.recent()] == [recent.at]
    assert audit_log.purge_expired() == 1
    assert [event.at for event in audit_log.recent()] == [recent.at]


def test_purge_is_disabled_without_a_retention_window() -> None:
    log = InMemoryAuditLog()
    log.record(
        AuditEvent("proxy.request", "ok", "user", at=datetime.now(UTC) - timedelta(days=1000))
    )
    assert log.purge_expired() == 0
    assert len(log.recent()) == 1
