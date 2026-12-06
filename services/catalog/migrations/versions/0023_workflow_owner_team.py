"""Workflows belong to a team: only its members (and admins) may change them."""

import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # "" = created before ownership existed: only platform admins can change those.
    op.add_column(
        "workflow",
        sa.Column("owner_team_id", sa.String(length=100), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("workflow", "owner_team_id")
