"""deployment history per environment and promotion rules on global environments"""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "global_environment",
        sa.Column("requires_published", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "global_environment", sa.Column("requires_deployed_in", sa.String(length=32), nullable=True)
    )
    op.create_table(
        "deployment",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("api_id", sa.Uuid(), sa.ForeignKey("api.id", ondelete="CASCADE"), nullable=False),
        sa.Column(
            "environment",
            sa.String(length=32),
            sa.ForeignKey("global_environment.name", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.String(length=100), nullable=False),
        sa.Column("by", sa.String(length=255), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_deployment_api_env_at", "deployment", ["api_id", "environment", "at"])


def downgrade() -> None:
    op.drop_table("deployment")
    op.drop_column("global_environment", "requires_deployed_in")
    op.drop_column("global_environment", "requires_published")
