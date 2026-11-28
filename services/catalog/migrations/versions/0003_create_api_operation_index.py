"""create api operation index (with backfill of existing versions)"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "api_operation",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("api_version_id", sa.Uuid(), nullable=False),
        sa.Column("method", sa.String(length=10), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("operation_id", sa.Text(), nullable=True),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("tags", postgresql.ARRAY(sa.String()), nullable=False),
        sa.Column("deprecated", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["api_version_id"],
            ["api_version.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_api_operation_api_version_id"), "api_operation", ["api_version_id"], unique=False
    )
    op.create_index(op.f("ix_api_operation_method"), "api_operation", ["method"], unique=False)

    _backfill()


def _backfill() -> None:
    """Index the operations of versions that existed before this table."""
    import uuid

    from catalog.domain.services.operations import extract_operations

    bind = op.get_bind()
    table = sa.table(
        "api_operation",
        sa.column("id", sa.Uuid()),
        sa.column("api_version_id", sa.Uuid()),
        sa.column("method", sa.String()),
        sa.column("path", sa.Text()),
        sa.column("operation_id", sa.Text()),
        sa.column("summary", sa.Text()),
        sa.column("description", sa.Text()),
        sa.column("tags", postgresql.ARRAY(sa.String())),
        sa.column("deprecated", sa.Boolean()),
    )
    rows = bind.execute(sa.text("SELECT id, contract FROM api_version")).all()
    for version_id, contract in rows:
        entries = extract_operations(contract)
        if entries:
            op.bulk_insert(
                table,
                [
                    {
                        "id": uuid.uuid4(),
                        "api_version_id": version_id,
                        "method": e.method,
                        "path": e.path,
                        "operation_id": e.operation_id,
                        "summary": e.summary,
                        "description": e.description,
                        "tags": e.tags,
                        "deprecated": e.deprecated,
                    }
                    for e in entries
                ],
            )


def downgrade() -> None:
    op.drop_index(op.f("ix_api_operation_method"), table_name="api_operation")
    op.drop_index(op.f("ix_api_operation_api_version_id"), table_name="api_operation")
    op.drop_table("api_operation")
