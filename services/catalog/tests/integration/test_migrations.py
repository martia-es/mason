import json
import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from tests.contracts import RICH

ROOT = Path(__file__).resolve().parents[2]


def _cfg() -> Config:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    return cfg


def test_operation_index_migration_backfills_existing_versions(pg_engine: Engine) -> None:
    assert os.environ["DATABASE_URL"]  # lo fija el fixture pg_engine
    cfg = _cfg()
    with pg_engine.begin() as c:  # los datos de otros tests también se indexarían
        c.execute(
            text(
                "TRUNCATE audit_event, environment, api_operation, lint_report, api_version, api, team_member, team, app_user CASCADE"
            )
        )
    command.downgrade(cfg, "0002")  # esquema anterior a la tabla de operaciones
    api_id, version_id = uuid.uuid4(), uuid.uuid4()
    try:
        with pg_engine.begin() as c:
            c.execute(
                text(
                    "INSERT INTO api (id, slug, name, description, owner_team_id, lifecycle, tags)"
                    " VALUES (:id, 'orders', 'Orders', '', 't', 'published', '{}')"
                ),
                {"id": api_id},
            )
            c.execute(
                text(
                    "INSERT INTO api_version (id, api_id, version, contract, contract_sha256,"
                    " lifecycle, created_at) VALUES (:id, :api, '2.0.0', CAST(:contract AS JSONB),"
                    " 'x', 'published', now())"
                ),
                {"id": version_id, "api": api_id, "contract": json.dumps(RICH)},
            )
        command.upgrade(cfg, "head")
        with pg_engine.connect() as c:
            rows = c.execute(
                text("SELECT method, path FROM api_operation ORDER BY path, method")
            ).all()
        assert [(r[0], r[1]) for r in rows] == [
            ("GET", "/orders"),
            ("POST", "/orders"),
            ("DELETE", "/orders/{id}"),
            ("GET", "/orders/{id}"),
        ]
    finally:
        command.upgrade(cfg, "head")
        with pg_engine.begin() as c:
            c.execute(
                text(
                    "TRUNCATE audit_event, environment, api_operation, lint_report, api_version, api, team_member, team, app_user CASCADE"
                )
            )


def test_a_published_contract_cannot_be_changed_even_with_raw_sql(clean_pg: Engine) -> None:
    api_id, version_id = uuid.uuid4(), uuid.uuid4()
    with clean_pg.begin() as c:
        c.execute(
            text(
                "INSERT INTO api (id, slug, name, description, owner_team_id, lifecycle, tags)"
                " VALUES (:id, 'orders', 'Orders', '', 't', 'draft', '{}')"
            ),
            {"id": api_id},
        )
        c.execute(
            text(
                "INSERT INTO api_version (id, api_id, version, contract, contract_sha256,"
                " lifecycle, created_at) VALUES (:v, :a, '1.0.0', '{\"a\": 1}', 'abc', 'published', now())"
            ),
            {"v": version_id, "a": api_id},
        )
    for column, value in [
        ("contract", "'{\"a\": 2}'"),
        ("lifecycle", "'draft'"),
        ("contract_sha256", "'zzz'"),
        ("version", "'9.9.9'"),
        ("created_at", "now() + interval '1 day'"),
    ]:
        with pytest.raises(DBAPIError, match="immutable"), clean_pg.begin() as c:
            c.execute(
                text(f"UPDATE api_version SET {column} = {value} WHERE id = :v"), {"v": version_id}
            )
    with clean_pg.begin() as c:  # the lifecycle is the one thing that may change
        c.execute(
            text("UPDATE api_version SET lifecycle = 'published' WHERE id = :v"), {"v": version_id}
        )
        stored = c.execute(
            text("SELECT lifecycle, contract_sha256 FROM api_version WHERE id = :v"),
            {"v": version_id},
        ).one()
    assert tuple(stored) == ("published", "abc")


def test_upgrade_to_head_is_idempotent_across_concurrent_replicas(pg_engine: Engine) -> None:
    """Several processes starting together (replicas): the advisory lock serialises them."""
    import subprocess
    import sys

    code = (
        "from pathlib import Path\n"
        "from catalog.bootstrap.migrations import upgrade_to_head\n"
        f"upgrade_to_head(Path({str(ROOT)!r}))"
    )
    env = {**os.environ, "DATABASE_URL": str(pg_engine.url.render_as_string(hide_password=False))}
    procs = [
        subprocess.Popen([sys.executable, "-c", code], env=env, stderr=subprocess.PIPE)
        for _ in range(4)
    ]
    results = [(p.wait(timeout=60), (p.stderr.read() if p.stderr else b"")) for p in procs]
    assert [rc for rc, _ in results] == [0, 0, 0, 0], results
    with pg_engine.connect() as c:
        head = ScriptDirectory.from_config(Config(str(ROOT / "alembic.ini"))).get_current_head()
        assert c.execute(text("SELECT version_num FROM alembic_version")).scalar_one() == head


def test_global_environment_migration_groups_existing_environments_by_name(
    clean_pg: Engine,
) -> None:
    cfg = _cfg()
    command.downgrade(cfg, "0009")  # per-API environments only
    try:
        with clean_pg.begin() as c:
            for slug in ("orders", "billing"):
                c.execute(
                    text(
                        "INSERT INTO api (id, slug, name, description, owner_team_id, lifecycle,"
                        " tags) VALUES (:id, :slug, :slug, '', 't', 'draft', '{}')"
                    ),
                    {"id": uuid.uuid4(), "slug": slug},
                )
            c.execute(
                text(
                    "INSERT INTO environment (id, api_id, name, base_url, credentials)"
                    " SELECT gen_random_uuid(), id, n, 'https://x.example.com', '{}'::jsonb"
                    " FROM api, (VALUES ('dev'), ('prod')) AS v(n)"
                )
            )
        command.upgrade(cfg, "0010")
        with clean_pg.connect() as c:
            rows = c.execute(
                text("SELECT name, console_rule FROM global_environment ORDER BY name")
            ).all()
        assert [tuple(r) for r in rows] == [("dev", "open"), ("prod", "open")]  # 4 rows -> 2
        with clean_pg.begin() as c, pytest.raises(DBAPIError):  # linked: cannot be removed
            c.execute(text("DELETE FROM global_environment WHERE name = 'dev'"))
        with clean_pg.begin() as c, pytest.raises(DBAPIError):
            c.execute(text("UPDATE global_environment SET console_rule = 'weird'"))
    finally:
        command.upgrade(cfg, "head")
