"""Store consumer-submitted API test fixtures."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "consumer_test_case",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("api_id", sa.Uuid(), sa.ForeignKey("api.id", ondelete="CASCADE"), nullable=False),
        sa.Column("submitted_by", sa.String(length=255), nullable=False),
        sa.Column("method", sa.String(length=10), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("request", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("expected_status", sa.Integer(), nullable=False),
        sa.Column("expected_body", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("approved", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_consumer_test_case_api_id", "consumer_test_case", ["api_id"])
    op.create_index("ix_consumer_test_case_submitted_by", "consumer_test_case", ["submitted_by"])
    op.create_index("ix_consumer_test_case_approved", "consumer_test_case", ["approved"])


def downgrade() -> None:
    op.drop_table("consumer_test_case")
