"""API questions and team conversations"""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "discussion_thread",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("api_id", sa.Uuid(), sa.ForeignKey("api.id", ondelete="CASCADE"), nullable=False),
        sa.Column("audience", sa.String(length=10), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("created_by", sa.String(length=255), nullable=False),
        sa.Column("created_by_name", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("audience IN ('team', 'open')", name="ck_discussion_audience"),
    )
    op.create_index("ix_discussion_thread_api_id", "discussion_thread", ["api_id"])
    op.create_index("ix_discussion_thread_audience", "discussion_thread", ["audience"])
    op.create_index("ix_discussion_thread_created_by", "discussion_thread", ["created_by"])
    op.create_index("ix_discussion_thread_created_at", "discussion_thread", ["created_at"])
    op.create_table(
        "discussion_message",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "thread_id",
            sa.Uuid(),
            sa.ForeignKey("discussion_thread.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("author", sa.String(length=255), nullable=False),
        sa.Column("author_name", sa.Text(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_discussion_message_thread_id", "discussion_message", ["thread_id"])
    op.create_index("ix_discussion_message_created_at", "discussion_message", ["created_at"])


def downgrade() -> None:
    op.drop_table("discussion_message")
    op.drop_table("discussion_thread")
