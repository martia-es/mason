"""deprecation data on api_version: when, sunset date and successor"""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "api_version", sa.Column("deprecated_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("api_version", sa.Column("sunset", sa.Date(), nullable=True))
    op.add_column("api_version", sa.Column("successor", sa.String(length=100), nullable=True))


def downgrade() -> None:
    op.drop_column("api_version", "successor")
    op.drop_column("api_version", "sunset")
    op.drop_column("api_version", "deprecated_at")
