"""Bind CI evidence to the exact sampled consumer fixtures."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "consumer_test_sample",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "api_id",
            sa.Uuid(),
            sa.ForeignKey("api.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.String(length=100), nullable=False),
        sa.Column("contract_sha256", sa.String(length=64), nullable=False),
        sa.Column("case_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_consumer_test_sample_api_id", "consumer_test_sample", ["api_id"])


def downgrade() -> None:
    op.drop_table("consumer_test_sample")
