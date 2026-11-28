"""trigram indexes so substring search (ILIKE '%x%') uses an index instead of a scan"""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

INDEXES = [
    ("ix_api_slug_trgm", "api", "slug"),
    ("ix_api_name_trgm", "api", "name"),
    ("ix_api_description_trgm", "api", "description"),
    ("ix_api_operation_path_trgm", "api_operation", "path"),
    ("ix_api_operation_summary_trgm", "api_operation", "summary"),
    ("ix_api_operation_description_trgm", "api_operation", "description"),
]


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    for name, table, column in INDEXES:
        op.execute(f"CREATE INDEX {name} ON {table} USING gin ({column} gin_trgm_ops)")


def downgrade() -> None:
    for name, _, _ in INDEXES:
        op.execute(f"DROP INDEX {name}")
