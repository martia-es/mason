"""global environments (name, description, console rule) linked from environment.name"""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "global_environment",
        sa.Column("name", sa.String(length=32), primary_key=True),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("console_rule", sa.String(length=10), nullable=False, server_default="open"),
        sa.CheckConstraint(
            "console_rule IN ('open', 'confirm', 'readonly')", name="ck_global_environment_rule"
        ),
    )
    # existing per-API environments are grouped by name into global ones
    op.execute("INSERT INTO global_environment (name) SELECT DISTINCT name FROM environment")
    op.create_foreign_key(
        "fk_environment_name_global_environment",
        "environment",
        "global_environment",
        ["name"],
        ["name"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint("fk_environment_name_global_environment", "environment", type_="foreignkey")
    op.drop_table("global_environment")
