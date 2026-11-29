"""variables per environment: key/secrecy (global or per API) and sparse values"""

import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "env_variable",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("api_id", sa.Uuid(), sa.ForeignKey("api.id", ondelete="CASCADE"), nullable=True),
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("is_secret", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_env_variable_api_id", "env_variable", ["api_id"])
    # NULL api_id is not equal to itself in a plain UNIQUE: one index per scope
    op.create_index(
        "uq_env_variable_global_key",
        "env_variable",
        ["key"],
        unique=True,
        postgresql_where=sa.text("api_id IS NULL"),
    )
    op.create_index(
        "uq_env_variable_api_key",
        "env_variable",
        ["api_id", "key"],
        unique=True,
        postgresql_where=sa.text("api_id IS NOT NULL"),
    )
    op.create_table(
        "env_variable_value",
        sa.Column(
            "variable_id",
            sa.Uuid(),
            sa.ForeignKey("env_variable.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "environment",
            sa.String(length=32),
            sa.ForeignKey("global_environment.name", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("value", sa.Text(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("env_variable_value")
    op.drop_table("env_variable")
