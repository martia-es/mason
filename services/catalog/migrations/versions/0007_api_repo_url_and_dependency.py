"""api.repo_url and api_dependency"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("api", sa.Column("repo_url", sa.Text(), nullable=True))
    op.create_table(
        "api_dependency",
        sa.Column("api_id", sa.Uuid(), nullable=False),
        sa.Column("depends_on_id", sa.Uuid(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(["api_id"], ["api.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["depends_on_id"], ["api.id"], ondelete="CASCADE"),
        sa.CheckConstraint("api_id <> depends_on_id", name="ck_api_dependency_not_self"),
        sa.PrimaryKeyConstraint("api_id", "depends_on_id"),
    )
    op.create_index(
        op.f("ix_api_dependency_depends_on_id"), "api_dependency", ["depends_on_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_api_dependency_depends_on_id"), table_name="api_dependency")
    op.drop_table("api_dependency")
    op.drop_column("api", "repo_url")
