"""Example data sets for the test console, and the per-environment switch that allows them."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "global_environment",
        sa.Column("allows_example_sets", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_table(
        "example_set",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("api_id", sa.Uuid(), sa.ForeignKey("api.id", ondelete="CASCADE"), nullable=False),
        sa.Column(
            "environment",
            sa.String(length=32),
            sa.ForeignKey("global_environment.name", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("method", sa.String(length=10), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("request", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("updated_by", sa.String(length=255), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("api_id", "environment", "method", "path", "name"),
    )
    op.create_index("ix_example_set_api_id", "example_set", ["api_id"])


def downgrade() -> None:
    op.drop_table("example_set")
    op.drop_column("global_environment", "allows_example_sets")
