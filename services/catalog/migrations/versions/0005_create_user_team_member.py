"""create app_user, team and team_member"""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "app_user",
        sa.Column("subject", sa.String(length=255), nullable=False),
        sa.Column("email", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("last_seen", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("subject"),
    )
    op.create_table(
        "team",
        sa.Column("slug", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.PrimaryKeyConstraint("slug"),
    )
    op.create_table(
        "team_member",
        sa.Column("team_slug", sa.String(length=100), nullable=False),
        sa.Column("subject", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=20), nullable=False),
        sa.ForeignKeyConstraint(["team_slug"], ["team.slug"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["subject"], ["app_user.subject"]),
        sa.PrimaryKeyConstraint("team_slug", "subject"),
    )


def downgrade() -> None:
    op.drop_table("team_member")
    op.drop_table("team")
    op.drop_table("app_user")
