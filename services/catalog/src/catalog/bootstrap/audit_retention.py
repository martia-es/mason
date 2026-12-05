"""Purge expired Mason audit events; schedule with the deployment's job runner."""

import os
import sys

from sqlalchemy import create_engine

from catalog.adapters.outbound.persistence.sql_audit_log import SqlAuditLog
from catalog.bootstrap.settings import load_proxy_settings


def main() -> int:
    try:
        retention = load_proxy_settings().audit_retention_days
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 2
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if retention is None:
        print("MASON_AUDIT_RETENTION_DAYS is not set; nothing was purged", file=sys.stderr)
        return 2
    if not database_url:
        print("DATABASE_URL is required", file=sys.stderr)
        return 2
    engine = create_engine(database_url)
    try:
        count = SqlAuditLog(engine, retention).purge_expired()
    finally:
        engine.dispose()
    print(f"Purged {count} audit event(s) older than {retention} day(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
