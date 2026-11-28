"""Apply database migrations on startup (opt-in: MASON_AUTO_MIGRATE=true).

Run from the directory holding `alembic.ini` and `migrations/` (the service root, `/app` in the
image). Migrations take an advisory lock, so several replicas starting together are safe.
"""

from pathlib import Path

from alembic import command
from alembic.config import Config


def upgrade_to_head(root: Path | None = None) -> None:
    root = root or Path.cwd()
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "migrations"))
    command.upgrade(cfg, "head")  # env.py reads DATABASE_URL
